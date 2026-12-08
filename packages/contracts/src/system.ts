import * as Schema from "effect/Schema";

import { Scope } from "./auth.ts";
import { CommandReceipt } from "./commands.ts";
import { EpochMs, NonNegativeInt, ProcessRef } from "./ids.ts";
import { Alert } from "./guard.ts";
import { MacRoutes } from "./lan.ts";
import { ThermalState } from "./stats.ts";

export const PROTOCOL_VERSION = 3 as const;

/**
 * Which side is behind when the Mac speaks `macProtocol`. There is no backward compatibility:
 * the phone and the Mac must speak the same protocol, so any difference blocks until one updates.
 * Unknown, or the same protocol reported on a refusal, can't name a side.
 */
export type OutdatedSide = "phone" | "mac" | "unknown";
export const outdatedSide = (macProtocol: number | null): OutdatedSide =>
  macProtocol === null || macProtocol === PROTOCOL_VERSION ? "unknown" : macProtocol > PROTOCOL_VERSION ? "phone" : "mac";
export const BRIDGE_VERSION = 1 as const;

export const MacInfo = Schema.Struct({
  name: Schema.String,
  model: Schema.String,
  chip: Schema.String,
  os: Schema.String,
  coreCount: NonNegativeInt,
  memoryBytes: Schema.Number,
  hasBattery: Schema.Boolean,
  hasFans: Schema.Boolean,
  vitalsVersion: Schema.String,
  channel: Schema.Literals(["stable", "nightly", "dev"]),
});
export type MacInfo = typeof MacInfo.Type;

export const KeepAwakeState = Schema.Struct({
  active: Schema.Boolean,
  display: Schema.Boolean,
  until: Schema.NullOr(EpochMs),
  whileProcess: Schema.NullOr(ProcessRef),
});
export type KeepAwakeState = typeof KeepAwakeState.Type;

/** The Mac's output volume (0 to 1) and mute. Null when the output doesn't expose one. */
export const AudioState = Schema.Struct({
  volume: Schema.NullOr(Schema.Number),
  muted: Schema.NullOr(Schema.Boolean),
});
export type AudioState = typeof AudioState.Type;

export const SystemEvent = Schema.Union([
  Schema.TaggedStruct("WillSleep", { at: EpochMs }),
  Schema.TaggedStruct("DidWake", { at: EpochMs }),
  Schema.TaggedStruct("WillPowerOff", { at: EpochMs }),
  Schema.TaggedStruct("ThermalChanged", { at: EpochMs, state: ThermalState }),
  Schema.TaggedStruct("KeepAwakeChanged", { at: EpochMs, state: KeepAwakeState }),
  Schema.TaggedStruct("AlertRaised", { at: EpochMs, alert: Alert }),
  Schema.TaggedStruct("AlertCleared", { at: EpochMs, alert: Alert }),
  Schema.TaggedStruct("CommandUpdated", { at: EpochMs, receipt: CommandReceipt }),
]);
export type SystemEvent = typeof SystemEvent.Type;

export const SequencedEvent = Schema.Struct({
  seq: NonNegativeInt,
  event: SystemEvent,
});
export type SequencedEvent = typeof SequencedEvent.Type;

export const SystemEventsInput = Schema.Struct({
  afterSeq: Schema.NullOr(NonNegativeInt),
});
export type SystemEventsInput = typeof SystemEventsInput.Type;

export const Hello = Schema.Struct({
  protocol: Schema.Literal(PROTOCOL_VERSION),
  mac: Schema.NullOr(MacInfo),
  keepAwake: Schema.NullOr(KeepAwakeState),
  lastEventSeq: NonNegativeInt,
  alerts: Schema.Array(Alert),
  serverTime: EpochMs,
  scopes: Schema.Array(Scope),
  routes: Schema.optional(MacRoutes),
  /** Present and true when this Mac's gateway serves the `clips.*` RPCs. */
  clips: Schema.optional(Schema.Boolean),
  drop: Schema.optional(Schema.Boolean),
  fs: Schema.optional(Schema.Boolean),
  terminal: Schema.optional(Schema.Boolean),
  /** Present and true when this Mac's gateway serves `system.audio`. */
  audio: Schema.optional(Schema.Boolean),
});
export type Hello = typeof Hello.Type;
