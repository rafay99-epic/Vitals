import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { connect, type ClientHttp2Session } from "node:http2";
import { isAbsolute, join } from "node:path";

import { type Alert, type Drop, type PushEnvironment, type PushTarget, dropLabel } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";

/**
 * The owner's APNs key, installed on this Mac only (never shipped in the app). `apns.json` in the data
 * folder names it: { "keyId": "…", "teamId": "…", "keyFile": "AuthKey_….p8" }, keyFile relative to that folder.
 */
export interface ApnsKey {
  readonly keyId: string;
  readonly teamId: string;
  readonly key: KeyObject;
}

/** No key installed is normal; a key that is there but unusable is worth telling the owner about. */
export type ApnsKeyLoad = { readonly _tag: "None" } | { readonly _tag: "Invalid"; readonly reason: string } | { readonly _tag: "Ready"; readonly key: ApnsKey };

export const loadApnsKey = (dataDir: string): ApnsKeyLoad => {
  const path = join(dataDir, "apns.json");
  if (!existsSync(path)) return { _tag: "None" };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { _tag: "Invalid", reason: "apns.json is not valid JSON" };
  }
  if (typeof raw !== "object" || raw === null || !("keyId" in raw) || !("teamId" in raw) || !("keyFile" in raw)) return { _tag: "Invalid", reason: "apns.json needs keyId, teamId and keyFile" };
  const { keyId, teamId, keyFile } = raw;
  if (typeof keyId !== "string" || !/^[A-Z0-9]{10}$/.test(keyId)) return { _tag: "Invalid", reason: "keyId must be the 10-character Key ID" };
  if (typeof teamId !== "string" || !/^[A-Z0-9]{10}$/.test(teamId)) return { _tag: "Invalid", reason: "teamId must be the 10-character Team ID" };
  if (typeof keyFile !== "string") return { _tag: "Invalid", reason: "keyFile must name the .p8 file" };
  let key: KeyObject;
  try {
    key = createPrivateKey(readFileSync(isAbsolute(keyFile) ? keyFile : join(dataDir, keyFile), "utf8"));
  } catch {
    return { _tag: "Invalid", reason: "the .p8 named by keyFile can't be read as a private key" };
  }
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return { _tag: "Invalid", reason: "the .p8 must be an Apple APNs key (EC P-256)" };
  return { _tag: "Ready", key: { keyId, teamId, key } };
};

const base64url = (input: string | Buffer): string => Buffer.from(input).toString("base64url");

/** The ES256 provider token APNs takes as a bearer. Apple wants it refreshed at most every 20 minutes and at least every hour. */
export const providerToken = (apns: ApnsKey, nowSeconds: number): string => {
  const head = base64url(JSON.stringify({ alg: "ES256", kid: apns.keyId }));
  const body = base64url(JSON.stringify({ iss: apns.teamId, iat: nowSeconds }));
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key: apns.key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${base64url(signature)}`;
};

export interface ApnsRequest {
  readonly target: PushTarget;
  readonly pushType: "alert" | "liveactivity";
  readonly priority: 5 | 10;
  readonly collapseId?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface ApnsResult {
  readonly status: number;
  readonly reason: string | null;
}

export type ApnsTransport = (request: ApnsRequest, bearer: string) => Promise<ApnsResult>;

const HOSTS: Readonly<Record<PushEnvironment, string>> = { production: "api.push.apple.com", sandbox: "api.sandbox.push.apple.com" };

/** Apple's HTTP/2 API, one connection per host kept open between pushes. */
export const http2Transport = (): ApnsTransport => {
  const sessions = new Map<string, ClientHttp2Session>();
  const session = (host: string): ClientHttp2Session => {
    const open = sessions.get(host);
    if (open !== undefined && !open.closed && !open.destroyed) return open;
    const created = connect(`https://${host}`);
    const drop = () => {
      if (sessions.get(host) === created) sessions.delete(host);
    };
    created.on("error", drop);
    created.on("goaway", drop);
    created.unref();
    sessions.set(host, created);
    return created;
  };
  return (request, bearer) =>
    new Promise((resolve) => {
      const topic = request.pushType === "liveactivity" ? `${request.target.topic}.push-type.liveactivity` : request.target.topic;
      const headers: Record<string, string | number> = {
        ":method": "POST",
        ":path": `/3/device/${request.target.token}`,
        authorization: `bearer ${bearer}`,
        "apns-topic": topic,
        "apns-push-type": request.pushType,
        "apns-priority": request.priority,
        "apns-expiration": Math.floor(Date.now() / 1000) + 3600,
        ...(request.collapseId === undefined ? {} : { "apns-collapse-id": request.collapseId }),
      };
      let status = 0;
      let body = "";
      try {
        const stream = session(HOSTS[request.target.environment]).request(headers);
        stream.setEncoding("utf8");
        stream.setTimeout(15_000, () => stream.close());
        stream.on("response", (response) => {
          status = Number(response[":status"] ?? 0);
        });
        stream.on("data", (chunk: string) => {
          if (body.length < 4096) body += chunk;
        });
        stream.on("close", () => resolve({ status, reason: reasonOf(body) }));
        stream.on("error", () => resolve({ status: 0, reason: null }));
        stream.end(JSON.stringify(request.payload));
      } catch {
        resolve({ status: 0, reason: null });
      }
    });
};

const reasonOf = (body: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === "object" && parsed !== null && "reason" in parsed && typeof parsed.reason === "string" ? parsed.reason : null;
  } catch {
    return null;
  }
};

/** A token Apple will never deliver to again; the Mac forgets it. */
export const isDeadToken = (result: ApnsResult): boolean => result.status === 410 || result.reason === "BadDeviceToken" || result.reason === "Unregistered" || result.reason === "DeviceTokenNotForTopic";

/**
 * The phone app (expo-notifications) reads a remote notification's `body` as its data, the same fields its own
 * notifications carry, so taps, Accept and Decline behave the same either way.
 */
const notification = (title: string, body: string, data: Readonly<Record<string, unknown>>, category?: string) => ({
  aps: { alert: { title, body }, sound: "default", ...(category === undefined ? {} : { category }) },
  body: { ...data, quiet: false },
});

export const alertPush = (alert: Alert) =>
  notification(alert.severity === "critical" ? "Mac under heavy pressure" : "Mac under pressure", `${alert.summary}. ${alert.plan.summary}.`, { alertId: alert.id }, "pressure");

const senderOf = (drop: Drop): string => (drop.from._tag === "Mac" ? "Your Mac" : drop.from.name);

export const offerPush = (drop: Drop) => {
  const names = drop.files
    .slice(0, 2)
    .map((file) => file.name)
    .join(", ");
  const more = drop.files.length > 2 ? ` and ${String(drop.files.length - 2)} more` : "";
  return notification(`${senderOf(drop)} wants to send ${dropLabel(drop)}`, `${names}${more} · ${formatBytes(drop.bytes)}`, { dropId: drop.id }, "transfer");
};

export const sentPush = (drop: Drop) => notification(`Sent ${dropLabel(drop)} to your Mac`, formatBytes(drop.bytes), { dropId: drop.id, kind: "sent" });

export type ActivityState = "moving" | "paused" | "done" | "failed" | "cancelled";

export const activityStateOf = (drop: Drop): ActivityState => {
  switch (drop.state) {
    case "done":
      return "done";
    case "failed":
      return "failed";
    case "cancelled":
    case "declined":
      return "cancelled";
    case "paused":
      return "paused";
    default:
      return "moving";
  }
};

// ActivityKit decodes content-state with a default JSONDecoder, which reads a Date as seconds since 2001-01-01.
const APPLE_EPOCH = 978_307_200;

/**
 * A phone-to-Mac drop for the phone's Live Activity, matching TransferAttributes.ContentState. The counts are the
 * Mac's own: whole parts it has on disk, so they never run ahead of what arrived.
 */
export const activityPush = (drop: Drop, nowSeconds: number) => {
  const state = activityStateOf(drop);
  const final = state === "done" || state === "failed" || state === "cancelled";
  const filesDone = drop.files.filter((file) => file.done >= file.size && (file.size > 0 || drop.state === "done")).length;
  return {
    aps: {
      timestamp: nowSeconds,
      event: final ? "end" : "update",
      "content-state": {
        title: `Sending ${dropLabel(drop)} to your Mac`,
        files: drop.files.length,
        filesDone: state === "done" ? drop.files.length : filesDone,
        bytes: drop.bytes,
        bytesDone: state === "done" ? drop.bytes : Math.min(drop.bytes, drop.done),
        state,
        updatedAt: nowSeconds - APPLE_EPOCH,
      },
      "stale-date": nowSeconds + 600,
      ...(final ? { "dismissal-date": nowSeconds + 300 } : {}),
    },
  };
};
