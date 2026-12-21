import { useFocusEffect } from "@react-navigation/native";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { isReady, useConnection } from "@vitals/app/state/useVitals.ts";
import type { CalmAction, CalmState, ProcessesSnapshot, ProcessGroupId, ProcessRef } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { useCallback, useState } from "react";

import { Button, Empty, Note, Row, Screen, Section, TextAction, Waiting } from "../../kit/parts.tsx";
import { toast } from "../../kit/toast.tsx";
import { send, useAccess } from "../../lib/remote.ts";
import { Reach } from "../../Reach.tsx";
import { useGuard, usePending } from "./guard.ts";
import { forAll, GROUP, gb, STATE } from "./groups.ts";

/**
 * Paused or slowed processes of one name, so twenty node workers read as one row. `calmed`: Calm it down did it, so
 * putting it back goes through the calm (`UndoCalm`); the rest were paused or slowed by hand and get the plain order.
 */
type Bunch = { readonly key: string; readonly name: string; readonly group: ProcessGroupId; readonly action: CalmAction; readonly calmed: boolean; readonly members: ReadonlyArray<ProcessRef>; readonly memoryBytes: number };

type Paused = { readonly process: ProcessRef; readonly name: string; readonly group: ProcessGroupId; readonly action: CalmAction; readonly memoryBytes: number; readonly calmed: boolean };

/** What puts each state back: the row's control, the order for a process paused or slowed by hand, and the toast. */
const BACK: Record<CalmAction, { readonly label: string; readonly order: "resume" | "unthrottle"; readonly done: string }> = {
  pause: { label: "Resume", order: "resume", done: "resumed" },
  throttle: { label: "Normal priority", order: "unthrottle", done: "back to normal priority" },
};

const STATES: ReadonlyArray<CalmAction> = ["pause", "throttle"];

const same = (left: ProcessRef, right: ProcessRef): boolean => left.pid === right.pid && left.startTimeMs === right.startTimeMs;

/** One process, whatever row or state it shows in: its pid and start time. */
const keyOf = (process: ProcessRef): string => `${String(process.pid)}:${String(process.startTimeMs)}`;

/** How many processes these are, each counted once (a process both paused and slowed is one). */
const unique = (processes: ReadonlyArray<ProcessRef>): number => new Set(processes.map(keyOf)).size;

/** The list Paused and slowed reads, and Alerts counts from: your Mac's busiest 200 processes by memory. */
const LIST = { sortBy: "memory", limit: 200 } as const;

/**
 * Every paused or slowed process: what Calm it down changed, then whatever else the process list reports paused or
 * throttled (one process can be both, so it can show in both sections).
 */
const pausedOf = (calm: CalmState | null, snapshot: ProcessesSnapshot): ReadonlyArray<Paused> => {
  const calmed = (calm?.processes ?? []).map((process) => ({ ...process, calmed: true }));
  const byHand = snapshot.rows.flatMap((row) => {
    const process = { pid: row.pid, startTimeMs: row.startTimeMs };
    return STATES.filter((action) => (action === "pause" ? row.paused : row.throttled))
      .filter((action) => !calmed.some((entry) => entry.action === action && same(entry.process, process)))
      .map((action) => ({ process, name: row.name, group: row.group, action, memoryBytes: row.memoryBytes, calmed: false }));
  });
  return [...calmed, ...byHand];
};

const bunch = (processes: ReadonlyArray<Paused>): ReadonlyArray<Bunch> => {
  const byKey = new Map<string, Bunch>();
  for (const process of processes) {
    const key = `${process.calmed ? "calm" : "hand"}|${process.group}|${process.action}|${process.name}`;
    const current = byKey.get(key);
    byKey.set(key, {
      key,
      name: process.name,
      group: process.group,
      action: process.action,
      calmed: process.calmed,
      members: [...(current?.members ?? []), process.process],
      memoryBytes: (current?.memoryBytes ?? 0) + process.memoryBytes,
    });
  }
  return [...byKey.values()].sort((left, right) => right.memoryBytes - left.memoryBytes);
};

/**
 * How many processes are paused or slowed, each counted once, from the same list and calm Paused and slowed reads;
 * null until the list arrives. Watches only while the screen is focused, and keeps only the marked processes' keys,
 * so a new list with the same ones renders nothing again.
 */
export const usePausedCount = (calm: CalmState | null): number | null => {
  const remote = useRemote();
  const [marked, setMarked] = useState<string | null>(null);
  useFocusEffect(
    useCallback(
      () =>
        remote.connection.watch(
          (client) => client["processes.watch"](LIST),
          (snapshot) => setMarked(pausedOf(null, snapshot).map((entry) => keyOf(entry.process)).sort().join(" ")),
        ),
      [remote],
    ),
  );
  if (marked === null) return null;
  return new Set([...(calm?.processes ?? []).map((entry) => keyOf(entry.process)), ...marked.split(" ").filter((key) => key !== "")]).size;
};

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;

const RESUME_ALL = "resumeAll";

/**
 * Every process your Mac reports as paused or slowed, Calm it down's and the ones paused or slowed by hand, each with
 * its own way back (Resume or Normal priority) and one button for all of them; then the ones macOS wouldn't let Calm
 * it down touch.
 * The process list covers your Mac's busiest 200 by memory.
 */
export function CalmedScreen() {
  const remote = useRemote();
  // Try again starts the screen over, both watches and all.
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    remote.connection.wake("manual");
    setAttempt((last) => last + 1);
  };
  return <CalmedList key={attempt} onRetry={retry} />;
}

function CalmedList({ onRetry }: { readonly onRetry: () => void }) {
  const remote = useRemote();
  const access = useAccess();
  const guard = useGuard().state;
  const online = useConnection(isReady);
  const [snapshot, setSnapshot] = useState<ProcessesSnapshot | null>(null);
  useFocusEffect(useCallback(() => remote.connection.watch((client) => client["processes.watch"](LIST), setSnapshot), [remote]));
  // Each Resume, Normal priority and the button for all shows busy while its order is on the way and can't be sent twice.
  const orders = usePending();
  /**
   * Puts processes back and resolves how many didn't go: through the calm for its own (`wholeCalm`: one undo for
   * everything Calm it down did, named or not), by plain order for the rest (only a `done` receipt counts). Failures
   * the Mac reports are shown by `Remote.run`.
   */
  const putBack = (entries: ReadonlyArray<Bunch>, wholeCalm: boolean): Promise<{ readonly failed: number; readonly of: number }> => {
    const calmed = entries.filter((entry) => entry.calmed).flatMap((entry) => entry.members);
    const calm = wholeCalm ? [send(remote, { _tag: "UndoCalm" }, null).then((ok) => (ok ? 0 : Math.max(calmed.length, 1)))] : calmed.map((process) => send(remote, { _tag: "UndoCalm", target: { _tag: "Process", process } }, null).then((ok) => (ok ? 0 : 1)));
    const byHand = entries
      .filter((entry) => !entry.calmed)
      .flatMap((entry) => forAll(entry.members, BACK[entry.action].order))
      .map((command) => remote.run(command).then((receipt) => (receipt?.status === "done" ? 0 : command.actions.length)));
    const of = entries.reduce((sum, entry) => sum + entry.members.length, 0);
    return Promise.all([...calm, ...byHand]).then((failed) => ({ failed: failed.reduce((sum, count) => sum + count, 0), of }));
  };
  // What didn't go back is said once, last, in the error tone, so it replaces the Mac's own errors, with Try again
  // (`again`). `name` names it when it is one program; a part of several says how many. The row stays as it was.
  const report = ({ failed, of }: { readonly failed: number; readonly of: number }, done: string, name: string | null, again: () => void) => {
    if (failed === 0) return void toast.show(done);
    const text = name !== null && (failed === of || of === 1) ? `${name} didn't go back. Try again.` : `${String(failed)} of ${String(of)}${name === null ? "" : ` ${name} processes`} didn't go back. Try again.`;
    toast.show(text, { tone: "bad", action: "Try again", onAction: again });
  };
  if (!online) {
    return (
      <Screen>
        <Reach />
        <Empty icon="wifiSlash" title="Paused and slowed comes back with your Mac" />
      </Screen>
    );
  }
  if (guard === null || snapshot === null) return <Screen><Waiting onRetry={onRetry} /></Screen>;
  const calm = guard.calm ?? null;
  // Your Mac's Vitals is older: it says something is calmed, not what.
  const unnamed = calm === null && guard.calmApplied;
  const entries = bunch(pausedOf(calm, snapshot));
  const refused = calm?.refused ?? [];
  if (entries.length === 0 && refused.length === 0 && !unnamed) return <Screen><Empty icon="pause" title="Nothing paused or slowed" detail="Pause or slow an app from its sheet, or use Calm it down on an alert." /></Screen>;
  const paused = entries.filter((entry) => entry.action === "pause");
  const slowed = entries.filter((entry) => entry.action === "throttle");
  // Every count is of processes, each once: one both paused and slowed counts in each section but once in all.
  const count = (list: ReadonlyArray<Bunch>): number => unique(list.flatMap((entry) => entry.members));
  const pausedCount = count(paused);
  const slowedCount = count(slowed);
  const total = count(entries);
  const calmedCount = count(entries.filter((entry) => entry.calmed));
  const refusedCount = calm?.groups.reduce((sum, group) => sum + group.refused, 0) ?? 0;
  const one = (entry: Bunch): void => orders.run(entry.key, () => putBack([entry], false).then((result) => report(result, `${entry.name}: ${BACK[entry.action].done}`, entry.name, () => one(entry))));
  const all = (): void => orders.run(RESUME_ALL, () => (entries.length === 0 ? send(remote, { _tag: "UndoCalm" }, "Back to normal priority") : putBack(entries, unnamed || calmedCount > 0).then((result) => report(result, "All back to normal", entries.length === 1 ? (entries[0]?.name ?? null) : null, all))));
  const mixed = pausedCount > 0 && slowedCount > 0;
  // Says what it does: resume when all are paused, normal priority when all are slowed, back when it's both.
  const allLabel = total === 0 ? "Put all back" : mixed ? `Put all ${String(total)} back` : pausedCount > 0 ? `Resume all ${String(total)}` : `Normal priority for all ${String(total)}`;
  const rows = (list: ReadonlyArray<Bunch>) =>
    list.map((entry) => (
      <Row
        key={entry.key}
        icon={GROUP[entry.group].icon}
        title={entry.name}
        detail={`${GROUP[entry.group].name} · ${plural(entry.members.length, "process", "processes")} · ${gb(entry.memoryBytes)}`}
        detailTone={STATE[entry.action].tone}
        trailing={access.operate ? { kind: "custom", node: <TextAction label={BACK[entry.action].label} spoken={`${entry.name}, ${BACK[entry.action].label.toLowerCase()}`} busy={orders.busy(entry.key) || orders.busy(RESUME_ALL)} onPress={() => one(entry)} /> } : { kind: "none" }}
      />
    ));
  const counts = mixed ? `${plural(total, "process", "processes")}: ${String(pausedCount)} paused, ${String(slowedCount)} slowed` : pausedCount > 0 ? `${String(pausedCount)} paused` : slowedCount > 0 ? `${String(slowedCount)} slowed` : "";
  const byCalm = calm === null || calmedCount === 0 ? "" : ` Calm it down did ${calmedCount === total ? (total === 1 ? "it" : "all of them") : String(calmedCount)} at ${formatClock(calm.at)}.`;
  return (
    <Screen>
      {counts === "" ? null : <Note>{`${counts}.${byCalm} Nothing was closed.`}</Note>}
      {unnamed ? (
        <Section>
          <Row icon="hourglassMedium" title="Some processes run at a lower priority" detail="Your Mac's Vitals is older and doesn't say which. Update it for the details." />
        </Section>
      ) : null}
      {paused.length > 0 ? <Section title="Paused" action={String(pausedCount)}>{rows(paused)}</Section> : null}
      {slowed.length > 0 ? <Section title="Slowed" action={String(slowedCount)}>{rows(slowed)}</Section> : null}
      {refused.length > 0 ? (
        <Section title="Couldn't change" action={String(refusedCount)}>
          <Row icon="shieldCheck" title={plural(refusedCount, "process", "processes")} detail={`macOS refused to change these: ${refused.map((process) => process.name).slice(0, 4).join(", ")}${refusedCount > 4 ? " and more" : ""}`} />
        </Section>
      ) : null}
      {access.operate && (unnamed || total > 0) ? <Button type="secondary" label={allLabel} busy={orders.busy(RESUME_ALL)} onPress={all} /> : null}
    </Screen>
  );
}
