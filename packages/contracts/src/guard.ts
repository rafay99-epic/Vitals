import * as Schema from "effect/Schema";

import { AlertId, EpochMs, NonNegativeInt, PositiveInt, ProcessRef } from "./ids.ts";
import { ProcessAction } from "./commands.ts";
import { GroupTotals, ProcessGroupId } from "./processes.ts";
import { MemoryPressure, ThermalState } from "./stats.ts";

const GUARD_RULE_KINDS = ["memoryPressure", "swapGrowth", "cpuSaturated", "agentOverload", "emulatorStack", "thermal"] as const;

export const GuardRuleKind = Schema.Literals(GUARD_RULE_KINDS);
export type GuardRuleKind = typeof GuardRuleKind.Type;

export const AlertRuleKind = Schema.Literals([...GUARD_RULE_KINDS, "overheat"]);
export type AlertRuleKind = typeof AlertRuleKind.Type;

export const Severity = Schema.Literals(["warning", "critical"]);
export type Severity = typeof Severity.Type;

export const GuardRule = Schema.Struct({
  kind: GuardRuleKind,
  enabled: Schema.Boolean,
  threshold: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  holdSeconds: NonNegativeInt,
});
export type GuardRule = typeof GuardRule.Type;

export const GuardSettings = Schema.Struct({
  enabled: Schema.Boolean,
  cooldownSeconds: PositiveInt,
  rules: Schema.Array(GuardRule),
});
export type GuardSettings = typeof GuardSettings.Type;

/** What Calm it down does to a process: pause it, or lower its priority. */
export const CalmAction = Schema.Literals(["pause", "throttle"]);
export type CalmAction = typeof CalmAction.Type;

/** One group in a calm plan: what will happen to how many of its processes. */
export const CalmPlanGroup = Schema.Struct({ group: ProcessGroupId, action: CalmAction, count: NonNegativeInt });
export type CalmPlanGroup = typeof CalmPlanGroup.Type;

export const CalmPlan = Schema.Struct({
  actions: Schema.Array(ProcessAction),
  summary: Schema.String,
  /** The plan by group, so a phone can show it row by row. Older Macs leave it out. */
  groups: Schema.optionalKey(Schema.Array(CalmPlanGroup)),
});
export type CalmPlan = typeof CalmPlan.Type;

export const Alert = Schema.Struct({
  id: AlertId,
  rule: AlertRuleKind,
  severity: Severity,
  summary: Schema.String,
  raisedAt: EpochMs,
  clearedAt: Schema.NullOr(EpochMs),
  groups: Schema.Array(GroupTotals),
  plan: CalmPlan,
});
export type Alert = typeof Alert.Type;

export const OpenAlerts = Schema.Struct({
  lastSeq: NonNegativeInt,
  alerts: Schema.Array(Alert),
});
export type OpenAlerts = typeof OpenAlerts.Type;

/** A process Calm it down touched (or tried to and macOS refused). */
export const CalmedProcess = Schema.Struct({ process: ProcessRef, name: Schema.String, group: ProcessGroupId, action: CalmAction, memoryBytes: Schema.Number });
export type CalmedProcess = typeof CalmedProcess.Type;

/** One calmed group now: how many of its processes are paused or slowed, how many macOS refused, and what they use. */
export const CalmedGroup = Schema.Struct({
  group: ProcessGroupId,
  action: CalmAction,
  count: NonNegativeInt,
  refused: NonNegativeInt,
  memoryBytes: Schema.Number,
  cpuPercent: Schema.Number,
});
export type CalmedGroup = typeof CalmedGroup.Type;

/** Processes in a calmed group that started after the calm, so they were never calmed. */
export const NewSinceCalm = Schema.Struct({ group: ProcessGroupId, count: NonNegativeInt, memoryBytes: Schema.Number });
export type NewSinceCalm = typeof NewSinceCalm.Type;

/** Everything Calm it down changed and that is still in place, until it is undone. */
export const CalmState = Schema.Struct({
  at: EpochMs,
  groups: Schema.Array(CalmedGroup),
  processes: Schema.Array(CalmedProcess),
  refused: Schema.Array(CalmedProcess),
  fresh: Schema.Array(NewSinceCalm),
});
export type CalmState = typeof CalmState.Type;

export const GuardState = Schema.Struct({
  settings: GuardSettings,
  pressure: MemoryPressure,
  thermal: ThermalState,
  swapUsedBytes: Schema.Number,
  groups: Schema.Array(GroupTotals),
  active: Schema.Array(Alert),
  calmApplied: Schema.Boolean,
  /** What is calmed right now. Older Macs leave it out; `calmApplied` still says whether anything is. */
  calm: Schema.optionalKey(Schema.NullOr(CalmState)),
});
export type GuardState = typeof GuardState.Type;
