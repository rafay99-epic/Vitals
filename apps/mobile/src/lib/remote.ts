import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { Remote } from "@vitals/app/state/remote.ts";
import { useScopes } from "@vitals/app/state/useScopes.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { macOf, useConnection } from "@vitals/app/state/useVitals.ts";
import type { Command, CommandReceipt, MacInfo, ProcessGroupId } from "@vitals/contracts";

import type { IconName } from "../kit/Icon.tsx";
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

/** The one way to draw a Mac: a laptop when it has a battery, a desktop otherwise (and a laptop while unknown). */
export const macIcon = (mac: MacInfo | null): IconName => (mac === null || mac.hasBattery ? "laptop" : "desktopTower");

/** The Mac's core count for `formatCpuShare`, or 0 while unknown (the reading then stays as the Mac sent it). */
export const useCores = (): number => useMac()?.coreCount ?? 0;

const LANDED: ReadonlySet<string> = new Set(["done", "running", "pending"]);

export interface Undo {
  readonly command: Command;
  readonly done: string;
  /** Runs once the undo landed, for what the phone keeps beside the Mac's own state. */
  readonly landed?: () => void;
}

/** Statuses that end an order without it happening. */
const STOPPED: ReadonlySet<string> = new Set(["failed", "cancelled", "rejected"]);

/** How long an accepted order may stay pending or running before it counts as landed anyway. */
const SETTLE_MS = 15_000;

/**
 * Whether an accepted order really happened: at once when it is done or timed (a countdown is its own confirmation),
 * otherwise when the Mac's next receipt says done (true) or failed (false, shown), or after `SETTLE_MS`.
 */
const settled = (remote: Remote, receipt: CommandReceipt): Promise<boolean> => {
  if (receipt.status === "done" || receipt.deadlineAt !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let finished = false;
    const finish = (ok: boolean) => {
      if (finished) return;
      finished = true;
      stop();
      clearTimeout(timer);
      resolve(ok);
    };
    const check = () => {
      const now = remote.events.receipts.get().find((item) => item.id === receipt.id);
      if (now?.status === "done") finish(true);
      else if (now !== undefined && STOPPED.has(now.status)) {
        toast.show(now.error ?? "Your Mac couldn't do that. Try again.", { tone: "bad" });
        finish(false);
      }
    };
    const stop = remote.events.receipts.subscribe(check);
    const timer = setTimeout(() => finish(true), SETTLE_MS);
    check();
  });
};

/**
 * Sends a command and confirms it in a toast, with Undo when the action is reversible, only once the Mac reports it
 * done (a timed order confirms at once). Failures are shown by `Remote.run` or by the receipt that reports them.
 */
export const send = async (remote: Remote, command: Command, done: string | null, undo?: Undo): Promise<boolean> => {
  const receipt = await remote.run(command);
  if (receipt === null || !LANDED.has(receipt.status)) return false;
  if (!(await settled(remote, receipt))) return false;
  if (done !== null) {
    toast.show(done, undo === undefined ? {} : { action: "Undo", onAction: () => void send(remote, undo.command, undo.done).then((ok) => (ok ? undo.landed?.() : undefined)) });
  }
  return true;
};

/** Plain-language names for alert rules, shared with the notification shade. `alertTitle` names one open alert. */
export { ALERT_TITLE, alertTitle, MEMORY_TIGHT } from "@vitals/app/notifications/titles.ts";

/** Where a phone turns on what its Mac has turned off for it; every "off for this phone" note ends with it. */
export const TURN_ON = "Turn it on in Vitals on your Mac, under Remote.";
/** Why a sheet has no Quit or Force quit: the phone lacks the destructive scope. One sentence everywhere. */
export const QUIT_OFF = `Quitting is off for this phone. ${TURN_ON}`;

/** Plain-language names for one process of a group; the group names themselves live in tabs/alerts/groups.ts. */
export const GROUP_NAME: Record<ProcessGroupId, string> = {
  agents: "AI agent",
  emulators: "Emulator",
  devServers: "Dev server",
  browsers: "Browser",
  other: "Background process",
  protected: "System process",
};
