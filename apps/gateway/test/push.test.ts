import { afterEach, describe, expect, test } from "bun:test";
import { createPublicKey, generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DropFileOffer } from "@vitals/contracts";

import type { ApnsRequest, ApnsResult } from "../src/push/apns.ts";
import { type Gateway, alertFixture, pairDevice, startGateway, withClient } from "./harness.ts";

const TOPIC = "com.syntaxlabtechnology.vitals.remote.dev";
const TOKEN = "ab".repeat(32);
const ACTIVITY = "cd".repeat(40);

let gateway: Gateway | null = null;

afterEach(async () => {
  await gateway?.stop();
  gateway = null;
});

interface Sent {
  readonly request: ApnsRequest;
  readonly bearer: string;
}

const withKey = (namedCurve = "prime256v1") => {
  const dataDir = mkdtempSync(join(tmpdir(), "vitals-push-"));
  const { privateKey } = generateKeyPairSync("ec", { namedCurve });
  writeFileSync(join(dataDir, "AuthKey.p8"), privateKey.export({ type: "pkcs8", format: "pem" }));
  writeFileSync(join(dataDir, "apns.json"), JSON.stringify({ keyId: "ABCDE12345", teamId: "MGH5K382YN", keyFile: "AuthKey.p8" }));
  return { dataDir, publicKey: createPublicKey(privateKey) };
};

const fakeApple = (answer: (request: ApnsRequest) => ApnsResult = () => ({ status: 200, reason: null })) => {
  const sent: Array<Sent> = [];
  return {
    sent,
    transport: async (request: ApnsRequest, bearer: string) => {
      sent.push({ request, bearer });
      return answer(request);
    },
  };
};

const waitFor = async <A>(find: () => A | undefined): Promise<A> => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const found = find();
    if (found !== undefined) return found;
    await Bun.sleep(10);
  }
  throw new Error("timed out");
};

const register = (target: Gateway, token: string) =>
  withClient(target, token, (client) => client["push.register"]({ token: TOKEN, environment: "sandbox", topic: TOPIC }));

const raise = (target: Gateway, id: string) => target.app.emit({ t: "event", event: { _tag: "AlertRaised", at: Date.now(), alert: alertFixture(id) } });

const offered = (bytes: Uint8Array): DropFileOffer => ({ name: "clip.mov", path: null, size: bytes.length, mime: "video/quicktime", sha256: null });

describe("push from the Mac", () => {
  test("an alert reaches a registered phone, signed with the key on this Mac", async () => {
    const { dataDir, publicKey } = withKey();
    const apple = fakeApple();
    gateway = await startGateway(dataDir, undefined, {}, { apns: apple.transport });
    const { token } = await pairDevice(gateway);
    await register(gateway, token);
    raise(gateway, "alert-push");
    const { request, bearer } = await waitFor(() => apple.sent[0]);
    expect(request).toMatchObject({ pushType: "alert", priority: 10, collapseId: "alert-push", target: { token: TOKEN, environment: "sandbox", topic: TOPIC } });
    expect(request.payload).toMatchObject({ aps: { alert: { title: "Mac under pressure", body: "6 agents. Lower priority." }, category: "pressure" }, body: { alertId: "alert-push", quiet: false } });
    const [head, claims, signature] = bearer.split(".");
    expect(JSON.parse(Buffer.from(head ?? "", "base64url").toString())).toEqual({ alg: "ES256", kid: "ABCDE12345" });
    expect(JSON.parse(Buffer.from(claims ?? "", "base64url").toString())).toMatchObject({ iss: "MGH5K382YN" });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature ?? "", "base64url"))).toBe(true);
  });

  test("a finished send ends its Live Activity with the Mac's own counts and says it was sent", async () => {
    const { dataDir } = withKey();
    const apple = fakeApple();
    gateway = await startGateway(dataDir, undefined, {}, { apns: apple.transport });
    const { token } = await pairDevice(gateway);
    await register(gateway, token);
    const bytes = new Uint8Array(randomBytes(4_096));
    const { drop, ticket } = await withClient(gateway, token, (client) => client["drop.offer"]({ files: [offered(bytes)] }));
    await withClient(gateway, token, (client) => client["drop.activity"]({ id: drop.id, token: ACTIVITY, environment: "sandbox", topic: TOPIC }));
    const url = `${gateway.base}/api/drop/${drop.id}/0`;
    const response = await fetch(url, { method: "PUT", headers: { authorization: `Drop ${ticket.ticket}`, "content-range": `bytes 0-${String(bytes.length - 1)}/${String(bytes.length)}` }, body: bytes });
    expect(response.status).toBe(204);
    const end = await waitFor(() => apple.sent.find((item) => item.request.pushType === "liveactivity" && JSON.stringify(item.request.payload).includes('"event":"end"')));
    expect(end.request.target.token).toBe(ACTIVITY);
    expect(end.request.payload).toMatchObject({ aps: { "content-state": { title: "Sending clip.mov to your Mac", files: 1, filesDone: 1, bytes: 4_096, bytesDone: 4_096, state: "done" } } });
    const sent = await waitFor(() => apple.sent.find((item) => item.request.collapseId === `sent:${drop.id}`));
    expect(sent.request.payload).toMatchObject({ aps: { alert: { title: "Sent clip.mov to your Mac" } }, body: { dropId: drop.id, kind: "sent" } });
  });

  test("a key that isn't an APNs key (EC P-256) sends nothing", async () => {
    const { dataDir } = withKey("secp384r1");
    const apple = fakeApple();
    gateway = await startGateway(dataDir, undefined, {}, { apns: apple.transport });
    const { token } = await pairDevice(gateway);
    await register(gateway, token);
    raise(gateway, "alert-wrong-key");
    await Bun.sleep(150);
    expect(apple.sent).toEqual([]);
  });

  test("a token Apple says is gone is forgotten", async () => {
    const { dataDir } = withKey();
    const apple = fakeApple(() => ({ status: 410, reason: "Unregistered" }));
    gateway = await startGateway(dataDir, undefined, {}, { apns: apple.transport });
    const { token } = await pairDevice(gateway);
    await register(gateway, token);
    raise(gateway, "alert-one");
    await waitFor(() => apple.sent[0]);
    raise(gateway, "alert-two");
    await Bun.sleep(150);
    expect(apple.sent).toHaveLength(1);
  });

  test("without a key on this Mac nothing is sent, and a stranger can't watch someone else's drop", async () => {
    const apple = fakeApple();
    gateway = await startGateway(undefined, undefined, {}, { apns: apple.transport });
    const owner = await pairDevice(gateway);
    const other = await pairDevice(gateway);
    await register(gateway, owner.token);
    raise(gateway, "alert-quiet");
    const bytes = new Uint8Array(randomBytes(64));
    const { drop } = await withClient(gateway, owner.token, (client) => client["drop.offer"]({ files: [offered(bytes)] }));
    await withClient(gateway, other.token, (client) => client["drop.activity"]({ id: drop.id, token: ACTIVITY, environment: "sandbox", topic: TOPIC }));
    await Bun.sleep(150);
    expect(apple.sent).toEqual([]);
  });
});
