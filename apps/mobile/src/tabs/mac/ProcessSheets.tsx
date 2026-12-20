import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { bytes } from "@vitals/app/state/vitals.ts";
import { Store } from "@vitals/client-runtime";
import type { Command, Emulator, ProcessActionKind, ProcessRef, ProcessRow, RunningApp } from "@vitals/contracts";
import { formatCpuShare } from "@vitals/shared";
import { Alert } from "react-native";

import { List, Note, Row } from "../../kit/parts.tsx";
import { sheet, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { GROUP_NAME, send, useAccess } from "../../lib/remote.ts";

const act = (row: ProcessRow, action: ProcessActionKind): Command => ({
  _tag: "Processes",
  actions: [{ target: { pid: row.pid, startTimeMs: row.startTimeMs }, action }],
});

/** "4% CPU · 1.2 GB" for a process row, its CPU as a share of the whole Mac's `cores`. */
export const usage = (row: ProcessRow, cores: number): string => {
  const memory = bytes(row.memoryBytes);
  return `${formatCpuShare(row.cpuPercent, cores)} CPU · ${memory.value} ${memory.unit}`;
};

/**
 * The process this phone last kept the Mac awake for, with its name: the Mac's keep-awake state names a process
 * only by pid and start time, so Keep awake on the Mac tab reads its name from here when the two match.
 */
export const awakeFor = new Store<(ProcessRef & { readonly name: string }) | null>(null);

export const EMULATOR_KIND: Record<Emulator["kind"], string> = { ios: "iOS Simulator", android: "Android emulator" };

const WATCH_ONLY = "This phone can only watch. Turn on control for it in Vitals on the Mac.";

type Run = (command: Command, done: string, undo?: { readonly command: Command; readonly done: string }) => void;

const useRun = (): Run => {
  const remote = useRemote();
  return (command, done, undo) => {
    sheet.close();
    void send(remote, command, done, undo);
  };
};

/** Closes the sheet, then asks with a native alert before something that can lose work. */
const confirm = (title: string, message: string, action: string, onConfirm: () => void) => {
  sheet.close();
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: onConfirm },
  ]);
};

/**
 * Actions for one process. Reversible ones are taps with Undo; ending it asks first. `started` tells apart processes
 * of one name. The title leaves out usage: the sheet is a snapshot, and a number that never moves would mislead.
 */
export function processSheet(row: ProcessRow, emulator: Emulator | null, started: string | null) {
  return function ProcessSheet() {
    const remote = useRemote();
    const access = useAccess();
    const theme = useTheme();
    const run = useRun();
    const fire = (command: Command, done: string) => void send(remote, command, done);
    const canEnd = access.destructive && row.group !== "protected";
    return (
      <>
        <SheetTitle title={row.name} detail={[GROUP_NAME[row.group], started].filter((part) => part !== null).join(" · ")} />
        {row.group === "protected" ? <Note>macOS needs this one. Vitals does not pause, slow or quit it.</Note> : null}
        {row.group !== "protected" && !access.operate ? <Note>{WATCH_ONLY}</Note> : null}
        <List>
          {row.group !== "protected" && access.operate && row.paused ? (
            <Row icon="play" title="Resume" detail="Picks up where it stopped" onPress={() => run(act(row, "resume"), `${row.name} resumed`, { command: act(row, "pause"), done: `${row.name} paused` })} />
          ) : null}
          {row.group !== "protected" && access.operate && !row.paused ? (
            <Row icon="pause" title="Pause" detail="Freezes it. Resume any time." onPress={() => run(act(row, "pause"), `${row.name} paused`, { command: act(row, "resume"), done: `${row.name} resumed` })} />
          ) : null}
          {row.group !== "protected" && access.operate ? (
            row.throttled ? (
              <Row icon="arrowUp" title="Normal priority" detail="Back to full speed" onPress={() => run(act(row, "unthrottle"), `${row.name} back to normal`, { command: act(row, "throttle"), done: `${row.name} slowed down` })} />
            ) : (
              <Row icon="hourglassMedium" title="Slow it down" detail="Lets other apps go first" onPress={() => run(act(row, "throttle"), `${row.name} slowed down`, { command: act(row, "unthrottle"), done: `${row.name} back to normal` })} />
            )
          ) : null}
          {row.group !== "protected" && access.operate ? (
            <Row
              icon="coffee"
              title="Keep Mac awake"
              detail={`Until ${row.name} quits`}
              onPress={() => {
                const target = { pid: row.pid, startTimeMs: row.startTimeMs };
                sheet.close();
                void send(remote, { _tag: "KeepAwake", until: null, display: false, whileProcess: target }, `Keeping your Mac awake until ${row.name} quits`).then((ok) => {
                  if (ok) awakeFor.set({ ...target, name: row.name });
                });
              }}
            />
          ) : null}
          {canEnd && emulator !== null ? (
            <Row
              icon="stop"
              iconTone={theme.error}
              title="Stop emulator"
              titleTone="error"
              onPress={() => confirm(`Stop ${emulator.name}?`, "Anything unsaved in it is lost.", "Stop", () => fire({ _tag: "StopEmulator", kind: emulator.kind, id: emulator.id }, `Stopping ${emulator.name}`))}
            />
          ) : null}
          {canEnd ? (
            <Row icon="x" title="Quit" detail="Lets it save and close" onPress={() => confirm(`Quit ${row.name}?`, "It gets the chance to save and close.", "Quit", () => fire(act(row, "terminate"), `Asked ${row.name} to quit`))} />
          ) : null}
          {canEnd ? (
            <Row icon="prohibit" iconTone={theme.error} title="Force quit" titleTone="error" detail="Stops at once. Unsaved work is lost." onPress={() => confirm(`Force quit ${row.name}?`, "It stops at once. Unsaved work is lost.", "Force Quit", () => fire(act(row, "kill"), `${row.name} force quit`))} />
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
    return (
      <>
        <SheetTitle title={emulator.name} detail={EMULATOR_KIND[emulator.kind]} />
        {access.destructive ? null : <Note>Stopping emulators is off for this phone.</Note>}
        <List>
          {access.destructive ? (
            <Row
              icon="stop"
              iconTone={theme.error}
              title="Stop emulator"
              titleTone="error"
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
    const run = useRun();
    const ref = { pid: app.pid, bundleId: app.bundleId };
    const isProtected = row?.group === "protected";
    const detail = [app.active ? "In front" : app.hidden ? "Hidden" : "Open", started].filter((part) => part !== null).join(" · ");
    return (
      <>
        <SheetTitle title={app.name} detail={detail} />
        {isProtected ? <Note>macOS needs this one. Vitals does not quit it.</Note> : null}
        {access.operate ? null : <Note>{WATCH_ONLY}</Note>}
        <List>
          {access.operate && !app.hidden ? <Row icon="eye" title="Hide" detail="Keeps running out of sight" onPress={() => run({ _tag: "HideApp", app: ref }, `${app.name} hidden`)} /> : null}
          {access.destructive && !isProtected ? (
            <Row icon="x" title="Quit" detail="Lets it save and close" onPress={() => confirm(`Quit ${app.name}?`, "It gets the chance to save and close.", "Quit", () => void send(remote, { _tag: "QuitApp", app: ref }, `Asked ${app.name} to quit`))} />
          ) : null}
          {access.destructive && !isProtected ? (
            <Row icon="prohibit" iconTone={theme.error} title="Force quit" titleTone="error" detail="Stops at once. Unsaved work is lost." onPress={() => confirm(`Force quit ${app.name}?`, "It stops at once. Unsaved work is lost.", "Force Quit", () => void send(remote, { _tag: "ForceQuitApp", app: ref }, `${app.name} force quit`))} />
          ) : null}
        </List>
        <SheetCancel />
      </>
    );
  };
}
