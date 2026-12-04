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
import { type ApnsRequest, type ApnsTransport, activityPush, activityStateOf, alertPush, http2Transport, isDeadToken, loadApnsKey, offerPush, providerToken, sentPush } from "./apns.ts";

/** Live Activity updates go out at most this often while a drop moves; state changes go at once. */
const ACTIVITY_EVERY_MS = 5_000;
const TOKEN_EVERY_S = 40 * 60;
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
    readonly enabled: boolean;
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
      const apns = loadApnsKey(config.dataDir);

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
        if (apns === null) return null;
        const now = Math.floor(Date.now() / 1000);
        if (bearer === null || now - bearer.at > TOKEN_EVERY_S) bearer = { value: providerToken(apns, now), at: now };
        return bearer.value;
      };

      const send = (request: ApnsRequest, deviceId: string): Effect.Effect<void> =>
        Effect.promise(async () => {
          const token = bearerNow();
          if (token === null) return;
          const result = await transport(request, token);
          if (result.status === 200) return;
          if (isDeadToken(result)) forget.run(request.target.token);
          activityLog.record({ at: Date.now(), source: "gateway", level: "warn", kind: "push.failed", commandId: null, deviceId, data: { status: result.status, reason: result.reason, type: request.pushType } });
        });

      const targetFor = (deviceId: string): PushTarget | null => (live(deviceId) ? targetOf(one.get(deviceId)) : null);

      const notify = (deviceId: string, payload: ApnsRequest["payload"], collapseId: string) => {
        const target = targetFor(deviceId);
        return target === null ? Effect.void : send({ target, pushType: "alert", priority: 10, collapseId, payload }, deviceId);
      };

      const ACTIVITY_LIFE_MS = 8 * 60 * 60 * 1000;
      const activities = new Map<string, { readonly deviceId: string; readonly target: PushTarget; readonly since: number; sentAt: number; state: string }>();
      const offered = new Set<string>();
      const sent = new Set<string>();

      const onDrop = (deviceId: string, drop: Drop): Effect.Effect<void> =>
        Effect.gen(function* () {
          const toPhone = drop.to._tag === "Device";
          const final = drop.state === "done" || drop.state === "failed" || drop.state === "cancelled" || drop.state === "declined";
          if (toPhone && (drop.state === "asking" || drop.state === "waiting") && !offered.has(drop.id) && targetFor(deviceId) !== null) {
            offered.add(drop.id);
            yield* notify(deviceId, offerPush(drop), `transfer:${drop.id}`);
          }
          if (!toPhone && drop.state === "done" && !sent.has(drop.id) && targetFor(deviceId) !== null) {
            sent.add(drop.id);
            const oldest = sent.values().next();
            if (sent.size > SENT_KEPT && oldest.done !== true) sent.delete(oldest.value);
            yield* notify(deviceId, sentPush(drop), `sent:${drop.id}`);
          }
          if (final) offered.delete(drop.id);
          const activity = activities.get(drop.id);
          if (activity === undefined || toPhone) return;
          const state = activityStateOf(drop);
          const now = Date.now();
          const changed = state !== activity.state;
          if (!changed && now - activity.sentAt < ACTIVITY_EVERY_MS) return;
          activity.sentAt = now;
          activity.state = state;
          if (final) activities.delete(drop.id);
          yield* send({ target: activity.target, pushType: "liveactivity", priority: changed || final ? 10 : 5, payload: activityPush(drop, Math.floor(now / 1000)) }, activity.deviceId);
        });

      if (apns !== null) {
        yield* drops.changes.pipe(
          Stream.runForEach(({ deviceId, drop }) => onDrop(deviceId, drop)),
          Effect.forkScoped,
        );
        yield* events.published.pipe(
          Stream.runForEach(({ event }) => {
            if (event._tag !== "AlertRaised") return Effect.void;
            const rows = all.all();
            return Effect.forEach(rows, (row) => notify(row.device_id, alertPush(event.alert), event.alert.id), { discard: true, concurrency: 4 });
          }),
          Effect.forkScoped,
        );
      }

      return Push.of({
        enabled: apns !== null,
        register: (deviceId, target) =>
          Effect.sync(() => {
            upsert.run(deviceId, target.token, target.environment, target.topic, Date.now());
          }),
        activity: (deviceId, dropId, target) =>
          Effect.sync(() => {
            if (!drops.isParty(deviceId, dropId)) return;
            const now = Date.now();
            for (const [id, entry] of activities) if (now - entry.since > ACTIVITY_LIFE_MS) activities.delete(id);
            activities.set(dropId, { deviceId, target, since: now, sentAt: 0, state: "" });
          }),
      });
    }),
  );
