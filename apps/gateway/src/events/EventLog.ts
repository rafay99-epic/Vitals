import type { Database } from "bun:sqlite";
import { type Alert, type OpenAlerts, type SequencedEvent, type SystemEvent, SystemEvent as SystemEventSchema } from "@vitals/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ActivityLog } from "../activity/ActivityLog.ts";
import { Bridge } from "../bridge/Bridge.ts";

const REPLAY_PAGE = 256;

interface EventRow {
  readonly seq: number;
  readonly event_json: string;
}

const encodeEvent = Schema.encodeSync(Schema.fromJsonString(SystemEventSchema));
const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(SystemEventSchema));

const eventKind = (event: SystemEvent): string => {
  switch (event._tag) {
    case "WillSleep":
      return "mac.willSleep";
    case "DidWake":
      return "mac.didWake";
    case "WillPowerOff":
      return "mac.willPowerOff";
    case "ThermalChanged":
      return "mac.thermal";
    case "KeepAwakeChanged":
      return "mac.keepAwake";
    case "AlertRaised":
      return "alert.raised";
    case "AlertCleared":
      return "alert.cleared";
    case "CommandUpdated":
      return `command.${event.receipt.status}`;
  }
};

export class EventLog extends Context.Service<
  EventLog,
  {
    readonly append: (event: SystemEvent) => Effect.Effect<SequencedEvent>;
    readonly subscribe: (afterSeq: number | null) => Stream.Stream<SequencedEvent>;
    readonly lastSeq: Effect.Effect<number>;
    readonly openAlerts: (afterSeq: number) => Effect.Effect<OpenAlerts>;
    readonly published: Stream.Stream<SequencedEvent>;
  }
>()("@vitals/gateway/EventLog") {}

export const layer = (db: Database) =>
  Layer.effect(
    EventLog,
    Effect.gen(function* () {
      const activity = yield* ActivityLog;
      const bridge = yield* Bridge;
      const hub = yield* PubSub.unbounded<SequencedEvent>();
      const insert = db.prepare("INSERT INTO system_events (at, event_json) VALUES (?, ?)");
      const after = db.prepare<EventRow, [number, number]>("SELECT seq, event_json FROM system_events WHERE seq > ? ORDER BY seq LIMIT ?");
      const latest = db.prepare<{ seq: number }, []>("SELECT coalesce(max(seq), 0) AS seq FROM system_events");

      const append = (event: SystemEvent) =>
        Effect.gen(function* () {
          const seq = Number(insert.run(event.at, encodeEvent(event)).lastInsertRowid);
          const sequenced = { seq, event };
          track(sequenced);
          const commandId = event._tag === "CommandUpdated" ? event.receipt.id : null;
          const level = event._tag === "CommandUpdated" && event.receipt.status === "failed" ? "warn" : "info";
          activity.record({
            at: event.at,
            source: "desktop",
            level,
            kind: eventKind(event),
            commandId,
            deviceId: event._tag === "CommandUpdated" ? event.receipt.deviceId : null,
            data: { seq },
          });
          yield* PubSub.publish(hub, sequenced);
          return sequenced;
        });

      const alertRows = db.prepare<EventRow, []>(
        "SELECT seq, event_json FROM system_events WHERE json_extract(event_json, '$._tag') IN ('AlertRaised', 'AlertCleared') ORDER BY seq",
      );
      const openAlerts = new Map<string, { readonly seq: number; readonly alert: Alert }>();
      const track = ({ seq, event }: SequencedEvent) => {
        if (event._tag === "AlertRaised") openAlerts.set(event.alert.id, { seq, alert: event.alert });
        if (event._tag === "AlertCleared") openAlerts.delete(event.alert.id);
      };
      for (const row of alertRows.all()) {
        track({ seq: row.seq, event: decodeEvent(row.event_json) });
      }
      const lastSeq = Effect.sync(() => latest.get()?.seq ?? 0);

      const now = Date.now();
      for (const { alert } of openAlerts.values()) {
        yield* append({ _tag: "AlertCleared", at: now, alert: { ...alert, clearedAt: now } });
      }

      yield* bridge.messages.pipe(
        Stream.runForEach((message) => (message.t === "event" ? Effect.asVoid(append(message.event)) : Effect.void)),
        Effect.forkScoped,
      );

      const replayAfter = (afterSeq: number): Array<SequencedEvent> => {
        const rows: Array<SequencedEvent> = [];
        for (let cursor = afterSeq; ; ) {
          const page = after.all(cursor, REPLAY_PAGE);
          for (const row of page) rows.push({ seq: row.seq, event: decodeEvent(row.event_json) });
          if (page.length < REPLAY_PAGE) return rows;
          cursor = rows.at(-1)?.seq ?? cursor;
        }
      };

      const subscribe = (afterSeq: number | null) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = yield* PubSub.subscribe(hub);
            const newest = yield* lastSeq;
            const from = afterSeq !== null && afterSeq > newest ? 0 : afterSeq;
            const replay = from === null ? [] : replayAfter(from);
            const floor = replay.at(-1)?.seq ?? from ?? -1;
            return Stream.concat(
              Stream.fromIterable(replay),
              Stream.fromSubscription(subscription).pipe(Stream.filter((item) => item.seq > floor)),
            );
          }),
        );

      return EventLog.of({
        append,
        subscribe,
        lastSeq,
        openAlerts: (afterSeq) =>
          Effect.map(lastSeq, (seq) => {
            const from = afterSeq > seq ? 0 : afterSeq;
            return { lastSeq: seq, alerts: [...openAlerts.values()].filter((entry) => entry.seq > from).map((entry) => entry.alert) };
          }),
        published: Stream.fromPubSub(hub),
      });
    }),
  );
