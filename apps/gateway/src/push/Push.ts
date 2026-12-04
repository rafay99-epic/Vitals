import type { Database } from "bun:sqlite";
import { type Drop, type PushTarget, PushTarget as PushTargetSchema } from "@vitals/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ActivityLog } from "../activity/ActivityLog.ts";
import { GatewayConfig } from "../config.ts";
import { DropStore } from "../drop/DropStore.ts";
import { EventLog } from "../events/EventLog.ts";
import { Store } from "../persistence/Store.ts";
import { type ApnsKey, type ApnsRequest, type ApnsTransport, activityPush, activityStateOf, alertPush, http2Transport, isDeadToken, loadApnsKey, offerPush, providerToken, sentPush } from "./apns.ts";

/** Live Activity updates go out at most this often while a drop moves; state changes go at once. */
const ACTIVITY_EVERY_MS = 5_000;
const TOKEN_EVERY_S = 40 * 60;
const KEY_LOOK_EVERY_MS = 60_000;
const END_TRIES = 3;
const END_RETRY_MS = 30_000;
/** Finished sends remembered so a repeated "done" never pushes twice. */
const SENT_KEPT = 1_000;

const decodeTarget = Schema.decodeUnknownOption(PushTargetSchema);

/**
 * Pushes from this Mac through Apple, with the owner's key installed on the Mac (see loadApnsKey). Without a key it
 * keeps tokens and sends nothing, and phones fall back to their own notifications and Live Activity updates.
 */
export class Push extends Context.Service<
  Push,
  {
    readonly register: (deviceId: string, target: PushTarget) => Effect.Effect<void>;
    readonly activity: (deviceId: string, dropId: string, target: PushTarget) => Effect.Effect<void>;
  }
>()("@vitals/gateway/Push") {}

interface TokenRow {
  readonly device_id: string;
  readonly token: string;
  readonly environment: string;
  readonly topic: string;
}

export const layer = (db: Database, transport: ApnsTransport = http2Transport()) =>
  Layer.effect(
    Push,
    Effect.gen(function* () {
      const config = yield* GatewayConfig;
      const store = yield* Store;
      const events = yield* EventLog;
      const drops = yield* DropStore;
      const activityLog = yield* ActivityLog;
      // The key is looked for again (at most once a minute) until one loads, so installing it needs no restart.
      let apns: ApnsKey | null = null;
      let lookedAt = 0;
      let lastProblem: string | null = null;
      const keyNow = (): ApnsKey | null => {
        if (apns !== null || Date.now() - lookedAt < KEY_LOOK_EVERY_MS) return apns;
        lookedAt = Date.now();
        const loaded = loadApnsKey(config.dataDir);
        if (loaded._tag === "Ready") apns = loaded.key;
        if (loaded._tag === "Invalid" && loaded.reason !== lastProblem) {
          activityLog.record({ at: Date.now(), source: "gateway", level: "warn", kind: "push.key", commandId: null, deviceId: null, data: { reason: loaded.reason } });
        }
        lastProblem = loaded._tag === "Invalid" ? loaded.reason : null;
        return apns;
      };

      const upsert = db.prepare<TokenRow, [string, string, string, string, number]>("INSERT INTO push_tokens (device_id, token, environment, topic, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(device_id) DO UPDATE SET token = excluded.token, environment = excluded.environment, topic = excluded.topic, updated_at = excluded.updated_at");
      const forget = db.prepare<TokenRow, [string]>("DELETE FROM push_tokens WHERE token = ?");
      const all = db.prepare<TokenRow, []>("SELECT device_id, token, environment, topic FROM push_tokens");
      const one = db.prepare<TokenRow, [string]>("SELECT device_id, token, environment, topic FROM push_tokens WHERE device_id = ?");

      const targetOf = (row: TokenRow | null): PushTarget | null => {
        if (row === null) return null;
        const decoded = decodeTarget({ token: row.token, environment: row.environment, topic: row.topic });
        return decoded._tag === "Some" ? decoded.value : null;
      };
      const live = (deviceId: string) => {
        const device = store.device(deviceId);
        return device !== null && device.revokedAt === null && device.scopes.includes("read");
      };

      let bearer: { readonly value: string; readonly at: number } | null = null;
      const bearerNow = (): string | null => {
        const key = keyNow();
        if (key === null) return null;
        const now = Math.floor(Date.now() / 1000);
        if (bearer === null || now - bearer.at > TOKEN_EVERY_S) bearer = { value: providerToken(key, now), at: now };
        return bearer.value;
      };

      /** Hands one push to Apple without holding up the stream it came from; `settled` hears whether Apple took it. */
      const dispatch = (request: ApnsRequest, deviceId: string, settled: (accepted: boolean) => void = () => {}): void => {
        const token = bearerNow();
        if (token === null) return settled(false);
        void transport(request, token).then((result) => {
          if (result.status === 200) return settled(true);
          if (isDeadToken(result)) forget.run(request.target.token);
          activityLog.record({ at: Date.now(), source: "gateway", level: "warn", kind: "push.failed", commandId: null, deviceId, data: { status: result.status, reason: result.reason, type: request.pushType } });
          settled(false);
        });
      };

      const targetFor = (deviceId: string): PushTarget | null => (live(deviceId) ? targetOf(one.get(deviceId)) : null);

      const inFlight = new Set<string>();

      /**
       * Pushes a notification once per key: `seen` holds keys pushed or on their way, a refused push frees its key to
       * try again, and only answered keys are forgotten when the set grows past SENT_KEPT.
       */
      const notifyOnce = (seen: Set<string>, key: string, deviceId: string, payload: ApnsRequest["payload"], collapseId: string) => {
        const target = targetFor(deviceId);
        if (target === null || seen.has(key)) return;
        seen.add(key);
        inFlight.add(key);
        for (const old of seen) {
          if (seen.size <= SENT_KEPT) break;
          if (!inFlight.has(old)) seen.delete(old);
        }
        dispatch({ target, pushType: "alert", priority: 10, collapseId, payload }, deviceId, (accepted) => {
          inFlight.delete(key);
          if (!accepted) seen.delete(key);
        });
      };

      const ACTIVITY_LIFE_MS = 8 * 60 * 60 * 1000;
      interface Watched {
        readonly deviceId: string;
        readonly target: PushTarget;
        readonly since: number;
        sentAt: number;
        state: string;
        latest: Drop | null;
        timer: ReturnType<typeof setTimeout> | null;
      }
      const activities = new Map<string, Watched>();
      const offered = new Set<string>();
      const sent = new Set<string>();

      const retries = new Set<ReturnType<typeof setTimeout>>();

      /** The last Live Activity update for a drop; a refused one is tried again a few times, or the Lock Screen stays stuck until it goes stale. */
      const sendEnd = (request: ApnsRequest, deviceId: string, attempt = 1) =>
        dispatch(request, deviceId, (accepted) => {
          if (accepted || attempt >= END_TRIES || !live(deviceId)) return;
          const timer = setTimeout(() => {
            retries.delete(timer);
            sendEnd(request, deviceId, attempt + 1);
          }, END_RETRY_MS * attempt);
          retries.add(timer);
        });

      const unwatch = (dropId: string) => {
        const activity = activities.get(dropId);
        if (activity?.timer != null) clearTimeout(activity.timer);
        activities.delete(dropId);
      };

      const pushActivity = (drop: Drop) => {
        const activity = activities.get(drop.id);
        if (activity === undefined) return;
        if (!live(activity.deviceId)) return unwatch(drop.id);
        const state = activityStateOf(drop);
        const final = state === "done" || state === "failed" || state === "cancelled";
        const now = Date.now();
        const changed = state !== activity.state;
        const wait = activity.sentAt + ACTIVITY_EVERY_MS - now;
        if (!changed && !final && wait > 0) {
          activity.latest = drop;
          activity.timer ??= setTimeout(() => {
            activity.timer = null;
            const latest = activity.latest;
            activity.latest = null;
            if (latest !== null) pushActivity(latest);
          }, wait);
          return;
        }
        activity.sentAt = now;
        activity.state = state;
        activity.latest = null;
        const request: ApnsRequest = { target: activity.target, pushType: "liveactivity", priority: changed || final ? 10 : 5, payload: activityPush(drop, Math.floor(now / 1000)) };
        if (!final) return dispatch(request, activity.deviceId);
        unwatch(drop.id);
        sendEnd(request, activity.deviceId);
      };

      const onDrop = (deviceId: string, drop: Drop) => {
        const toPhone = drop.to._tag === "Device";
        if (toPhone && (drop.state === "asking" || drop.state === "waiting")) notifyOnce(offered, drop.id, deviceId, offerPush(drop), `transfer:${drop.id}`);
        if (!toPhone && drop.state === "done") notifyOnce(sent, drop.id, deviceId, sentPush(drop), `sent:${drop.id}`);
        if (drop.state === "done" || drop.state === "failed" || drop.state === "cancelled" || drop.state === "declined") offered.delete(drop.id);
        if (!toPhone) pushActivity(drop);
      };

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const id of activities.keys()) unwatch(id);
          for (const timer of retries) clearTimeout(timer);
        }),
      );

      {
        yield* drops.changes.pipe(
          Stream.runForEach(({ deviceId, drop }) => Effect.sync(() => onDrop(deviceId, drop))),
          Effect.forkScoped,
        );
        yield* events.published.pipe(
          Stream.runForEach(({ event }) =>
            Effect.sync(() => {
              if (event._tag !== "AlertRaised") return;
              for (const row of all.all()) {
                const target = targetFor(row.device_id);
                if (target !== null) dispatch({ target, pushType: "alert", priority: 10, collapseId: event.alert.id, payload: alertPush(event.alert) }, row.device_id);
              }
            }),
          ),
          Effect.forkScoped,
        );
      }

      return Push.of({
        register: (deviceId, target) =>
          Effect.sync(() => {
            upsert.run(deviceId, target.token, target.environment, target.topic, Date.now());
          }),
        activity: (deviceId, dropId, target) =>
          Effect.sync(() => {
            if (!drops.isParty(deviceId, dropId)) return;
            const now = Date.now();
            for (const [id, entry] of activities) if (now - entry.since > ACTIVITY_LIFE_MS) unwatch(id);
            unwatch(dropId);
            activities.set(dropId, { deviceId, target, since: now, sentAt: 0, state: "", latest: null, timer: null });
          }),
      });
    }),
  );
