import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { Remote } from "@vitals/app/state/remote.ts";
import { useLive } from "@vitals/app/state/useVitals.ts";
import { bytes } from "@vitals/app/state/vitals.ts";
import { Store } from "@vitals/client-runtime";
import type { Command, Emulator, ProcessActionKind, ProcessRef, ProcessRow, RunningApp } from "@vitals/contracts";
import { formatCpuShare } from "@vitals/shared";
import { Alert } from "react-native";

import { List, Note, Row } from "../../kit/parts.tsx";
import { sheet, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { GROUP_NAME, send, useAccess } from "../../lib/remote.ts";

const act = (row: ProcessRow, action: ProcessActionKind): Command => ({
  _tag: "Processes",
  actions: [{ target: { pid: row.pid, startTimeMs: row.startTimeMs }, action }],
});

/**
 * A process row's usage, its CPU as a share of the whole Mac's `cores`, split so the metric the list is sorted by
 * comes last and sits on the right edge: by CPU "1.2 GB" then "4% CPU", by memory "4% CPU" then "1.2 GB".
 */
export const usage = (row: ProcessRow, cores: number, sortBy: "cpu" | "memory"): { readonly other: string; readonly sorted: string } => {
  const memory = bytes(row.memoryBytes);
  const cpu = `${formatCpuShare(row.cpuPercent, cores)} CPU`;
  const size = `${memory.value} ${memory.unit}`;
  return sortBy === "cpu" ? { other: size, sorted: cpu } : { other: cpu, sorted: size };
};

/**
 * The process this phone last kept the Mac awake for, with its name: the Mac's keep-awake state names a process
 * only by pid and start time, so Keep awake on the Mac tab reads its name from here when the two match.
 */
export const awakeFor = new Store<(ProcessRef & { readonly name: string }) | null>(null);

/**
 * Orders on their way from a process or app sheet, by `orderKey`: that row in Apps shows busy until the Mac's receipt
 * lands, so a second tap can't send the same order twice.
 */
export const inFlight = new Store<ReadonlySet<string>>(new Set());

/** A process's key in `inFlight`: its pid and start time, or the pid alone for an open app the Mac lists no process for. */
export const orderKey = (pid: number, startTimeMs: number | null): string => `${String(pid)}-${startTimeMs === null ? "app" : String(startTimeMs)}`;

/** Marks `key` in flight until `sent` settles. */
const track = (key: string, sent: Promise<boolean>): void => {
  inFlight.set(new Set([...inFlight.get(), key]));
  void sent.finally(() => inFlight.set(new Set([...inFlight.get()].filter((each) => each !== key))));
};

/** What a sheet says under its title while the Mac doesn't answer, its actions greyed. */
const OFFLINE = "Needs your Mac";

export const EMULATOR_KIND: Record<Emulator["kind"], string> = { ios: "iOS Simulator", android: "Android emulator" };

const WATCH_ONLY = "This phone can only watch. Turn on control for it in Vitals on your Mac.";

type Run = (command: Command, done: string, undo?: { readonly command: Command; readonly done: string }) => void;

/**
 * Sends a reversible order and confirms it only once the Mac reports it done, with Undo, which confirms the same way.
 * A refusal or failure is shown by `Remote.run`; an order still pending or running says nothing yet.
 */
const reversible = async (remote: Remote, command: Command, done: string, undo: { readonly command: Command; readonly done: string }): Promise<boolean> => {
  const receipt = await remote.run(command);
  if (receipt?.status !== "done") return false;
  toast.show(done, { action: "Undo", onAction: () => void reversible(remote, undo.command, undo.done, { command, done }) });
  return true;
};

/**
 * Closes the sheet and sends an order for the process under `key`, whose row stays busy until its receipt lands. With
 * `undo` it is reversible and confirms only once done.
 */
const useRun = (key: string): Run => {
  const remote = useRemote();
  return (command, done, undo) => {
    sheet.close();
    track(key, undo === undefined ? send(remote, command, done) : reversible(remote, command, done, undo));
  };
};

/** Asks with a native alert, over the sheet, before something that can lose work; the sheet closes only on yes. */
const confirm = (title: string, message: string, action: string, onConfirm: () => void) => {
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    {
      text: action,
      style: "destructive",
      onPress: () => {
        sheet.close();
        onConfirm();
      },
    },
  ]);
};

/**
 * Actions for one process: pause, slow down, then the endings, and keeping the Mac awake for it last. Reversible
 * ones are taps with Undo; ending it asks first. `started` tells apart processes of one name. The title leaves out
 * usage: the sheet is a snapshot, and a number that never moves would mislead.
 */
export function processSheet(row: ProcessRow, emulator: Emulator | null, started: string | null) {
  return function ProcessSheet() {
    const remote = useRemote();
    const access = useAccess();
    const theme = useTheme();
    const live = useLive();
    const key = orderKey(row.pid, row.startTimeMs);
    const run = useRun(key);
    const fire = (command: Command, done: string) => track(key, send(remote, command, done));
    const canEnd = access.destructive && row.group !== "protected";
    return (
      <>
        <SheetTitle title={row.name} detail={live ? [GROUP_NAME[row.group], started].filter((part) => part !== null).join(" · ") : OFFLINE} />
        {row.group === "protected" ? <Note>macOS needs this one. Vitals doesn't pause, slow or quit it.</Note> : null}
        {row.group !== "protected" && !access.operate ? <Note>{WATCH_ONLY}</Note> : null}
        <List>
          {row.group !== "protected" && access.operate && row.paused ? (
            <Row icon="play" title="Resume" disabled={!live} detail="Picks up where it stopped" onPress={() => run(act(row, "resume"), `${row.name} resumed`, { command: act(row, "pause"), done: `${row.name} paused` })} />
          ) : null}
          {row.group !== "protected" && access.operate && !row.paused ? (
            <Row icon="pause" title="Pause" disabled={!live} detail="Freezes it. Resume any time." onPress={() => run(act(row, "pause"), `${row.name} paused`, { command: act(row, "resume"), done: `${row.name} resumed` })} />
          ) : null}
          {row.group !== "protected" && access.operate ? (
            row.throttled ? (
              <Row icon="arrowUp" title="Normal priority" disabled={!live} detail="Back to full speed" onPress={() => run(act(row, "unthrottle"), `${row.name} back to normal`, { command: act(row, "throttle"), done: `${row.name} slowed down` })} />
            ) : (
              <Row icon="hourglassMedium" title="Slow it down" disabled={!live} detail="Lets other apps go first" onPress={() => run(act(row, "throttle"), `${row.name} slowed down`, { command: act(row, "unthrottle"), done: `${row.name} back to normal` })} />
            )
          ) : null}
          {canEnd && emulator !== null ? (
            <Row
              icon="stop"
              iconTone={theme.error}
              title="Stop emulator"
              titleTone="error"
              disabled={!live}
              onPress={() => confirm(`Stop ${emulator.name}?`, "Anything unsaved in it is lost.", "Stop", () => fire({ _tag: "StopEmulator", kind: emulator.kind, id: emulator.id }, `Stopping ${emulator.name}`))}
            />
          ) : null}
          {canEnd ? (
            <Row icon="x" title="Quit" detail="Lets it save and close" disabled={!live} onPress={() => confirm(`Quit ${row.name}?`, "It gets the chance to save and close.", "Quit", () => fire(act(row, "terminate"), `Asked ${row.name} to quit`))} />
          ) : null}
          {canEnd ? (
            <Row icon="prohibit" iconTone={theme.error} title="Force quit" titleTone="error" detail="Stops at once. Unsaved work is lost." disabled={!live} onPress={() => confirm(`Force quit ${row.name}?`, "It stops at once. Unsaved work is lost.", "Force quit", () => fire(act(row, "kill"), `${row.name} force quit`))} />
          ) : null}
          {row.group !== "protected" && access.operate ? (
            <Row
              icon="coffee"
              title="Keep your Mac awake"
              detail={`Until ${row.name} quits`}
              disabled={!live}
              onPress={() => {
                const target = { pid: row.pid, startTimeMs: row.startTimeMs };
                sheet.close();
                void send(remote, { _tag: "KeepAwake", until: null, display: false, whileProcess: target }, `Keeping your Mac awake until ${row.name} quits`, { command: { _tag: "AllowSleep" }, done: "Your Mac can sleep again" }).then((ok) => {
                  if (ok) awakeFor.set({ ...target, name: row.name });
                });
              }}
            />
          ) : null}
        </List>
        <SheetCancel />
      </>
    );
  };
}

/** Stops an emulator the Mac lists without a matching process. */
export function emulatorSheet(emulator: Emulator) {
  return function EmulatorSheet() {
    const remote = useRemote();
    const access = useAccess();
    const theme = useTheme();
    const live = useLive();
    return (
      <>
        <SheetTitle title={emulator.name} detail={live ? EMULATOR_KIND[emulator.kind] : OFFLINE} />
        {access.destructive ? null : <Note>Stopping emulators is off for this phone.</Note>}
        <List>
          {access.destructive ? (
            <Row
              icon="stop"
              iconTone={theme.error}
              title="Stop emulator"
              titleTone="error"
              disabled={!live}
              onPress={() => confirm(`Stop ${emulator.name}?`, "Anything unsaved in it is lost.", "Stop", () => void send(remote, { _tag: "StopEmulator", kind: emulator.kind, id: emulator.id }, `Stopping ${emulator.name}`))}
            />
          ) : null}
        </List>
        <SheetCancel />
      </>
    );
  };
}

/** Actions for an open app: hide is a tap, quit and force quit ask first. Apps macOS needs never offer either. Like the process sheet, no usage in the title. */
export function appSheet(app: RunningApp, row: ProcessRow | null, started: string | null) {
  return function AppSheet() {
    const remote = useRemote();
    const access = useAccess();
    const theme = useTheme();
    const live = useLive();
    const key = orderKey(app.pid, row?.startTimeMs ?? null);
    const run = useRun(key);
    const fire = (command: Command, done: string) => track(key, send(remote, command, done));
    const ref = { pid: app.pid, bundleId: app.bundleId };
    const isProtected = row?.group === "protected";
    const detail = live ? [app.active ? "In front" : app.hidden ? "Hidden" : "Open", started].filter((part) => part !== null).join(" · ") : OFFLINE;
    return (
      <>
        <SheetTitle title={app.name} detail={detail} />
        {isProtected ? <Note>macOS needs this one. Vitals doesn't quit it.</Note> : null}
        {access.operate ? null : <Note>{WATCH_ONLY}</Note>}
        <List>
          {access.operate && !app.hidden ? <Row icon="eye" title="Hide" detail="Keeps running out of sight" disabled={!live} onPress={() => run({ _tag: "HideApp", app: ref }, `${app.name} hidden`)} /> : null}
          {access.destructive && !isProtected ? (
            <Row icon="x" title="Quit" detail="Lets it save and close" disabled={!live} onPress={() => confirm(`Quit ${app.name}?`, "It gets the chance to save and close.", "Quit", () => fire({ _tag: "QuitApp", app: ref }, `Asked ${app.name} to quit`))} />
          ) : null}
          {access.destructive && !isProtected ? (
            <Row icon="prohibit" iconTone={theme.error} title="Force quit" titleTone="error" detail="Stops at once. Unsaved work is lost." disabled={!live} onPress={() => confirm(`Force quit ${app.name}?`, "It stops at once. Unsaved work is lost.", "Force quit", () => fire({ _tag: "ForceQuitApp", app: ref }, `${app.name} force quit`))} />
          ) : null}
        </List>
        <SheetCancel />
      </>
    );
  };
}
