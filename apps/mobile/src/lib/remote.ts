import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { Remote } from "@vitals/app/state/remote.ts";
import { useScopes } from "@vitals/app/state/useScopes.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { macOf, useConnection } from "@vitals/app/state/useVitals.ts";
import type { AlertRuleKind, Command, MacInfo, ProcessGroupId } from "@vitals/contracts";

import { toast } from "../kit/toast.tsx";

export interface Access {
  readonly operate: boolean;
  readonly destructive: boolean;
  readonly clipboard: boolean;
  readonly files: boolean;
  readonly browse: boolean;
  readonly change: boolean;
  readonly terminal: boolean;
}

/** What this phone may do on the Mac, as granted in Vitals on the Mac. */
export const useAccess = (): Access => {
  const scopes = useScopes();
  return {
    operate: scopes.includes("operate"),
    destructive: scopes.includes("destructive"),
    clipboard: scopes.includes("clipboard"),
    files: scopes.includes("files"),
    browse: scopes.includes("fsRead"),
    change: scopes.includes("fsWrite"),
    terminal: scopes.includes("terminal"),
  };
};

/** The paired Mac's hardware info: live once connected, otherwise as it last introduced itself. */
export const useMac = (): MacInfo | null => {
  const live = useConnection(macOf);
  const link = useStore(useRemote().link);
  return live ?? link.mac ?? null;
};

const LANDED: ReadonlySet<string> = new Set(["done", "running", "pending"]);

export interface Undo {
  readonly command: Command;
  readonly done: string;
}

/**
 * Sends a command and confirms it in a toast, with Undo when the action is reversible.
 * Failures are already shown by `Remote.run`, so this only reports success.
 */
export const send = async (remote: Remote, command: Command, done: string | null, undo?: Undo): Promise<boolean> => {
  const receipt = await remote.run(command);
  if (receipt === null || !LANDED.has(receipt.status)) return false;
  if (done !== null) {
    toast.show(done, undo === undefined ? {} : { action: "Undo", onAction: () => void send(remote, undo.command, undo.done) });
  }
  return true;
};

/** Plain-language names for alarm rules. */
export const ALERT_TITLE: Record<AlertRuleKind, string> = {
  memoryPressure: "Memory is full",
  swapGrowth: "Swap keeps growing",
  cpuSaturated: "CPU is maxed out",
  agentOverload: "Too many agents",
  emulatorStack: "Emulators fighting",
  thermal: "Mac is throttling",
  overheat: "Mac is running hot",
};

/** Plain-language names for one process of a group; the group names themselves live in tabs/alerts/groups.ts. */
export const GROUP_NAME: Record<ProcessGroupId, string> = {
  agents: "AI agent",
  emulators: "Emulator",
  devServers: "Dev server",
  browsers: "Browser",
  other: "Background process",
  protected: "System process",
};
