import { bytes } from "@vitals/app/state/vitals.ts";
import type { CalmAction, Command, ProcessActionKind, ProcessGroupId, ProcessRef } from "@vitals/contracts";
import { formatCpuShare } from "@vitals/shared";

import type { IconName } from "../../kit/Icon.tsx";
import type { Tone } from "../../kit/Text.tsx";
import type { SortBy } from "../../navigation.ts";

/** One name per process group, the same on every screen. */
export const GROUP: Record<ProcessGroupId, { readonly name: string; readonly icon: IconName }> = {
  agents: { name: "AI agents", icon: "sparkle" },
  devServers: { name: "Dev servers", icon: "terminalWindow" },
  emulators: { name: "Emulators", icon: "deviceMobile" },
  browsers: { name: "Browsers", icon: "globe" },
  other: { name: "Background", icon: "gridFour" },
  protected: { name: "System", icon: "gearSix" },
};

/** A deep link carries any string where a group goes, whatever the param type says. */
export const isGroup = (value: string): value is ProcessGroupId => Object.hasOwn(GROUP, value);

/** Why Calm it down leaves a group alone, one sentence each with no final period (Alerts adds them when it shows two). */
export const LEFT_ALONE_REASON: Partial<Record<ProcessGroupId, string>> = {
  other: "Slowing these could lose your work",
  browsers: "Slowing these could lose your work",
  protected: "These keep macOS and Vitals running",
};

/** How a paused or slowed state reads on every screen: Paused stands out in warning, Slowed reads like the rest of the line. */
export const STATE: Record<CalmAction, { readonly tag: string; readonly tone: Tone }> = { pause: { tag: "Paused", tone: "warning" }, throttle: { tag: "Slowed", tone: "text3" } };

/** A process's state words for its row's detail ("Paused", "Slowed") and the tone that detail is set in. */
export const stateTags = ({ paused, throttled }: { readonly paused: boolean; readonly throttled: boolean }): { readonly tags: ReadonlyArray<string>; readonly tone: Tone } => ({
  tags: [paused ? STATE.pause.tag : null, throttled ? STATE.throttle.tag : null].filter((tag) => tag !== null),
  tone: paused ? STATE.pause.tone : STATE.throttle.tone,
});

export const WILL: Record<CalmAction, string> = { pause: "Will pause", throttle: "Will slow" };
export const UNDO_WORD: Record<CalmAction, string> = { pause: "Resume", throttle: "Undo" };

export const gb = (value: number): string => {
  const reading = bytes(value);
  return reading.unit === "" ? reading.value : `${reading.value} ${reading.unit}`;
};

/** CPU as a share of the whole Mac (`cores`, 0 while unknown), so groups add up toward the Mac tab's CPU reading: "22% CPU". */
export const cpu = (cpuPercent: number, cores: number): string => `${formatCpuShare(cpuPercent, cores)} CPU`;

type Use = { readonly cpuPercent: number; readonly memoryBytes: number };

/**
 * What something uses, the same words everywhere, split for a kit row value: `text` is the reading the list is
 * sorted by, `lead` the other one, set quieter before it ("11% CPU · 4.6 GB" sorted by memory).
 */
export const usage = ({ cpuPercent, memoryBytes }: Use, cores: number, sortBy: SortBy): { readonly lead: string; readonly text: string } =>
  sortBy === "memory" ? { lead: cpu(cpuPercent, cores), text: gb(memoryBytes) } : { lead: gb(memoryBytes), text: cpu(cpuPercent, cores) };

/** `usage` as one line, for details and section meta, with the sorted reading last. */
export const usageLine = (use: Use, cores: number, sortBy: SortBy): string => {
  const { lead, text } = usage(use, cores, sortBy);
  return `${lead} · ${text}`;
};

/** The most actions one `Processes` command may carry (`packages/contracts` commands). */
const MAX_ACTIONS = 64;

/** The one command that acts on processes, so its actions can be counted. */
export type ProcessesCommand = Extract<Command, { readonly _tag: "Processes" }>;

/** One action (quit, force quit, pause, slow down, or their undo) for every process of one program: one command, or one per 64 processes. */
export const forAll = (targets: ReadonlyArray<ProcessRef>, action: ProcessActionKind): ReadonlyArray<ProcessesCommand> => {
  const commands: Array<ProcessesCommand> = [];
  for (let start = 0; start < targets.length; start += MAX_ACTIONS) {
    commands.push({ _tag: "Processes", actions: targets.slice(start, start + MAX_ACTIONS).map((target) => ({ target, action })) });
  }
  return commands;
};
