import { bytes } from "@vitals/app/state/vitals.ts";
import type { CalmAction, Command, ProcessActionKind, ProcessGroupId, ProcessRef } from "@vitals/contracts";
import { formatCpuShare } from "@vitals/shared";

import type { IconName } from "../../kit/Icon.tsx";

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

/** Why Calm it down leaves a group alone. */
export const LEFT_ALONE_REASON: Partial<Record<ProcessGroupId, string>> = {
  other: "Slowing these could lose your work.",
  browsers: "Slowing these could lose your work.",
  protected: "These keep macOS and Vitals running.",
};

export const WILL: Record<CalmAction, string> = { pause: "Will pause", throttle: "Will slow" };
export const UNDO_WORD: Record<CalmAction, string> = { pause: "Resume", throttle: "Undo" };

export const gb = (value: number): string => {
  const reading = bytes(value);
  return reading.unit === "" ? reading.value : `${reading.value} ${reading.unit}`;
};

/** The paired Mac's core count, which turns per-core CPU into a share of the whole Mac; 0 while unknown. */
/** CPU as a share of the whole Mac, so groups add up toward the Mac tab's CPU reading: "22% CPU". */
export const cpu = (cpuPercent: number, cores: number): string => `${formatCpuShare(cpuPercent, cores)} CPU`;

/** What something uses, the same words everywhere: "11% CPU · 4.6 GB". */
export const usage = ({ cpuPercent, memoryBytes }: { readonly cpuPercent: number; readonly memoryBytes: number }, cores: number): string => `${cpu(cpuPercent, cores)} · ${gb(memoryBytes)}`;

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
