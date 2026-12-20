import { bytes } from "@vitals/app/state/vitals.ts";
import type { CalmAction, Command, ProcessGroupId, ProcessRef } from "@vitals/contracts";

import type { IconName } from "../../kit/Icon.tsx";

/** One name per process group, the same on every screen. */
export const GROUP: Record<ProcessGroupId, { readonly name: string; readonly icon: IconName }> = {
  agents: { name: "AI agents", icon: "sparkle" },
  devServers: { name: "Dev servers", icon: "terminalWindow" },
  emulators: { name: "Emulators", icon: "deviceMobile" },
  browsers: { name: "Browsers", icon: "globe" },
  other: { name: "Other apps", icon: "gridFour" },
  protected: { name: "System", icon: "desktopTower" },
};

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

export const percent = (value: number): string => `${String(Math.round(value))}%`;

/** What something uses, the same words everywhere: "107% CPU · 4.6 GB". */
export const usage = ({ cpuPercent, memoryBytes }: { readonly cpuPercent: number; readonly memoryBytes: number }): string => `${percent(cpuPercent)} CPU · ${gb(memoryBytes)}`;

/** The most actions one `Processes` command may carry (`packages/contracts` commands). */
const MAX_ACTIONS = 64;

/** Quits (`terminate`) or force quits (`kill`) every process of one program: one command, or one per 64 processes. */
export const endAll = (targets: ReadonlyArray<ProcessRef>, action: "terminate" | "kill"): ReadonlyArray<Command> => {
  const commands: Array<Command> = [];
  for (let start = 0; start < targets.length; start += MAX_ACTIONS) {
    commands.push({ _tag: "Processes", actions: targets.slice(start, start + MAX_ACTIONS).map((target) => ({ target, action })) });
  }
  return commands;
};
