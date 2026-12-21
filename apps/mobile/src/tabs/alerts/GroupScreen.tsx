import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { isReady, useConnection, useLive } from "@vitals/app/state/useVitals.ts";
import { Store } from "@vitals/client-runtime";
import type { CommandReceipt, ProcessesSnapshot, ProcessGroupId, ProcessRef } from "@vitals/contracts";
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";

import { Empty, List, Note, Row, Screen, Section, Waiting } from "../../kit/parts.tsx";
import { sheet, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { QUIT_OFF, useAccess, useCores } from "../../lib/remote.ts";
import { Reach } from "../../Reach.tsx";
import { QuitAnApp } from "./AlertsScreen.tsx";
import { forAll, GROUP, isGroup, stateTags, usage, usageLine } from "./groups.ts";
import type { AlertsStackParams, SortBy } from "../../navigation.ts";

type Props = NativeStackScreenProps<AlertsStackParams, "Group">;

/** One row per program: its processes added up, and each one's pid and start time for the commands; `paused` and `slowed` are the ones the Mac reports as such. */
type Program = {
  readonly name: string;
  readonly count: number;
  readonly cpuPercent: number;
  readonly memoryBytes: number;
  readonly targets: ReadonlyArray<ProcessRef>;
  readonly paused: ReadonlyArray<ProcessRef>;
  readonly slowed: ReadonlyArray<ProcessRef>;
};

const programs = (snapshot: ProcessesSnapshot, group: string, sortBy: SortBy): ReadonlyArray<Program> => {
  const byName = new Map<string, Program>();
  for (const row of snapshot.rows) {
    if (row.group !== group) continue;
    const current = byName.get(row.name);
    const target = { pid: row.pid, startTimeMs: row.startTimeMs };
    byName.set(row.name, {
      name: row.name,
      count: (current?.count ?? 0) + 1,
      cpuPercent: (current?.cpuPercent ?? 0) + row.cpuPercent,
      memoryBytes: (current?.memoryBytes ?? 0) + row.memoryBytes,
      targets: [...(current?.targets ?? []), target],
      paused: row.paused ? [...(current?.paused ?? []), target] : (current?.paused ?? []),
      slowed: row.throttled ? [...(current?.slowed ?? []), target] : (current?.slowed ?? []),
    });
  }
  const weight = (program: Program): number => (sortBy === "memory" ? program.memoryBytes : program.cpuPercent);
  return [...byName.values()].sort((left, right) => weight(right) - weight(left));
};

type EndAction = "terminate" | "kill";

/**
 * A quit or force quit sent for one program: what it was sent to, and `from`, the Mac's clock time after which a
 * process list can tell which of them are still running (null while the order is on its way).
 */
type Ending = { readonly name: string; readonly label: string; readonly action: EndAction; readonly targets: ReadonlyArray<ProcessRef>; readonly from: number | null };

/** How long a quit gets to close its processes before the list is read for what is left. */
const SETTLE_MS = 3000;

/** The Mac took the order and tried it, even if some processes refused. Rejected or cancelled orders touched nothing. */
const tried = (receipt: CommandReceipt | null): receipt is CommandReceipt => receipt !== null && receipt.status !== "rejected" && receipt.status !== "cancelled";

/** The reversible orders a program's sheet sends: pause and slow down, and the two that put them back. */
type Calm = "pause" | "resume" | "throttle" | "unthrottle";

/**
 * Per order: the one that puts it back, and what its toasts say. `done` when every process did it, `some` when only
 * part did ("Paused 9 of 11 claude processes"), `didnt` when an Undo or a Try again did nothing.
 */
const CALM: Record<Calm, { readonly undo: Calm; readonly done: (label: string) => string; readonly some: (done: number, all: number, name: string) => string; readonly didnt: (label: string) => string }> = {
  pause: { undo: "resume", done: (label) => `${label} paused`, some: (done, all, name) => `Paused ${String(done)} of ${String(all)} ${name} processes`, didnt: (label) => `${label} didn't pause. Try again.` },
  resume: { undo: "pause", done: (label) => `${label} resumed`, some: (done, all, name) => `Resumed ${String(done)} of ${String(all)} ${name} processes`, didnt: (label) => `${label} didn't resume. Try again.` },
  throttle: { undo: "unthrottle", done: (label) => `${label} slowed down`, some: (done, all, name) => `Slowed ${String(done)} of ${String(all)} ${name} processes`, didnt: (label) => `${label} didn't slow down. Try again.` },
  unthrottle: { undo: "throttle", done: (label) => `${label} back to normal`, some: (done, all, name) => `${String(done)} of ${String(all)} ${name} processes back to normal`, didnt: (label) => `${label} didn't go back to normal. Try again.` },
};

/** Which of a program's processes an order acts on: Resume only the paused ones, Normal priority only the slowed ones, the rest all of them. */
const targetsOf = (program: Program, action: Calm): ReadonlyArray<ProcessRef> => (action === "resume" ? program.paused : action === "unthrottle" ? program.slowed : program.targets);

/** Said once the Mac takes the quit, the same words Apps uses. */
const sentText = (action: EndAction, label: string): string => `${action === "kill" ? "Force quit" : "Quit"} sent to ${label}`;

/**
 * What is left of a sent quit, from a list taken after it settled, or null when nothing the list shows is left. Only
 * what the list proves is said: a process still listed hasn't closed. One no longer listed may also have dropped out
 * of the busiest 200, so it isn't counted as closed.
 */
const leftOver = (ending: Ending, snapshot: ProcessesSnapshot): string | null => {
  const left = ending.targets.filter((target) => snapshot.rows.some((row) => row.pid === target.pid && row.startTimeMs === target.startTimeMs)).length;
  if (left === 0) return null;
  const all = ending.targets.length;
  if (all === 1) return `${ending.name} hasn't closed`;
  return `${String(left)} of ${String(all)} ${ending.name} processes ${left === 1 ? "hasn't" : "haven't"} closed`;
};

/** What one process group is made of right now, sorted by what the alert is about. Each program opens a sheet to pause, slow, quit all of it or see it in Apps. */
export function GroupScreen({ route, navigation }: Props) {
  const remote = useRemote();
  // Try again starts the list over, watch and all.
  const [attempt, setAttempt] = useState(0);
  // A deep link carries any string here, whatever the param type says.
  const raw: string = route.params.group;
  if (!isGroup(raw)) return <Screen><Empty icon="question" title="Unknown group" detail="This link points at a group Vitals doesn't have" /></Screen>;
  const retry = () => {
    remote.connection.wake("manual");
    setAttempt((last) => last + 1);
  };
  return <GroupList key={attempt} group={raw} sortBy={route.params.sortBy === "cpu" ? "cpu" : "memory"} navigation={navigation} onRetry={retry} />;
}

function GroupList({ group, sortBy, navigation, onRetry }: { readonly group: ProcessGroupId; readonly sortBy: SortBy; readonly navigation: Props["navigation"]; readonly onRetry: () => void }) {
  const remote = useRemote();
  const online = useConnection(isReady);
  const cores = useCores();
  // The latest list, in a store so an open program sheet reads it too and never shows a row captured at press.
  const [latest] = useState(() => new Store<ProcessesSnapshot | null>(null));
  const snapshot = useStore(latest);
  // Quits under way: their rows show busy until a list taken after they settled says what is left.
  const endings = useRef<ReadonlyArray<Ending>>([]);
  const [ending, setEnding] = useState<ReadonlySet<string>>(() => new Set());
  // Pauses, slowdowns and their undos on their way, one entry per order so two orders never clear each other's busy.
  const [orders, setOrders] = useState<ReadonlyArray<{ readonly id: number; readonly name: string }>>([]);
  const nextOrder = useRef(0);
  const track = useCallback((next: ReadonlyArray<Ending>) => {
    endings.current = next;
    setEnding(new Set(next.map((entry) => entry.name)));
  }, []);
  const receive = useCallback(
    (next: ProcessesSnapshot) => {
      latest.set(next);
      const due = endings.current.filter((entry) => entry.from !== null && next.at >= entry.from);
      if (due.length === 0) return;
      track(endings.current.filter((entry) => !due.includes(entry)));
      for (const entry of due) {
        const left = leftOver(entry, next);
        if (left !== null) toast.show(left, { tone: "bad" });
      }
    },
    [latest, track],
  );
  // Leaving the screen ends the list, so a quit still settling says nothing more: its "sent" toast already showed.
  const watch = useCallback(() => {
    const stop = remote.connection.watch((client) => client["processes.watch"]({ sortBy, limit: 200 }), receive);
    return () => {
      stop();
      track([]);
    };
  }, [remote, sortBy, receive, track]);
  useFocusEffect(watch);
  /**
   * Sends the quit (one command per 64 processes) and says it was sent once the Mac takes it; later only what hasn't
   * closed is said. Failures the Mac reports are shown by `Remote.run`.
   */
  const end = (program: Program, action: EndAction) => {
    const sent: Ending = { name: program.name, label: named(program.name, program.count), action, targets: program.targets, from: null };
    track([...endings.current, sent]);
    void Promise.all(forAll(program.targets, action).map((command) => remote.run(command))).then((receipts) => {
      const landed = receipts.filter(tried);
      if (landed.length > 0) toast.show(sentText(action, sent.label));
      // The screen was left: no list to read what is left from.
      if (!endings.current.includes(sent)) return;
      const rest = endings.current.filter((entry) => entry !== sent);
      track(landed.length === 0 ? rest : [...rest, { ...sent, from: Math.max(...landed.map((receipt) => receipt.finishedAt ?? receipt.createdAt)) + SETTLE_MS }]);
    });
  };
  /**
   * Sends one order to `targets` and resolves how many processes the Mac says it did: only commands whose receipt is
   * `done` count. The program's row shows busy until it settles; failures the Mac reports are shown by `Remote.run`.
   */
  const order = (name: string, targets: ReadonlyArray<ProcessRef>, action: Calm): Promise<number> => {
    const id = ++nextOrder.current;
    setOrders((last) => [...last, { id, name }]);
    return Promise.all(forAll(targets, action).map((command) => remote.run(command).then((receipt) => (receipt?.status === "done" ? command.actions.length : 0))))
      .then((counts) => counts.reduce((sum, count) => sum + count, 0))
      .finally(() => setOrders((last) => last.filter((entry) => entry.id !== id)));
  };
  /**
   * Pauses, slows or puts back the processes of one program. A first order's toast offers Undo; `again` marks an Undo
   * or a Try again, whose failure says so and offers Try again. Part done is said in the error tone with its count.
   */
  const calm = (name: string, targets: ReadonlyArray<ProcessRef>, action: Calm, again = false) => {
    const words = CALM[action];
    const label = named(name, targets.length);
    const undo = { action: "Undo", onAction: () => calm(name, targets, words.undo, true) };
    const retry = { action: "Try again", onAction: () => calm(name, targets, action, true) };
    void order(name, targets, action).then((done) => {
      if (done === targets.length) toast.show(words.done(label), again ? {} : undo);
      else if (done > 0) toast.show(words.some(done, targets.length, name), { tone: "bad", ...(again ? retry : undo) });
      else if (again) toast.show(words.didnt(label), { tone: "bad", ...retry });
    });
  };
  if (!online) {
    return (
      <Screen>
        <Reach />
        <Empty icon={GROUP[group].icon} title={`${GROUP[group].name} ${group === "protected" || group === "other" ? "comes" : "come"} back with your Mac`} />
      </Screen>
    );
  }
  if (snapshot === null) return <Screen><Waiting onRetry={onRetry} /></Screen>;
  const list = programs(snapshot, group, sortBy);
  const totals = snapshot.groups.find((entry) => entry.group === group);
  return (
    <Screen>
      {list.length === 0 && (totals?.count ?? 0) > 0 ? (
        <Empty icon="info" title={`${String(totals?.count ?? 0)} running`} detail="None of them is among the busiest processes your Mac lists, so they aren't shown one by one" />
      ) : list.length === 0 ? (
        <Empty icon="checkCircle" title="Nothing running" />
      ) : (
        <Section title="Running" meta={totals === undefined ? undefined : usageLine(totals, cores, sortBy)}>
          {list.map((program) => {
            const state = stateTags({ paused: program.paused.length > 0, throttled: program.slowed.length > 0 });
            return (
              <Row
                key={program.name}
                title={program.name}
                detail={[program.count === 1 ? "1 process" : `${String(program.count)} processes`, ...state.tags].join(" · ")}
                detailTone={state.tone}
                trailing={{ kind: "value", ...usage(program, cores, sortBy), more: true }}
                busy={ending.has(program.name) || orders.some((entry) => entry.name === program.name)}
                onPress={() =>
                  sheet.open(
                    programSheet(program.name, group, sortBy, latest, {
                      onEnd: end,
                      onCalm: (current, action) => calm(current.name, targetsOf(current, action), action),
                      onShow: () => navigation.navigate("Apps", { query: program.name }),
                    }),
                  )
                }
              />
            );
          })}
        </Section>
      )}
      {list.length > 0 ? (
        <Section>
          <QuitAnApp sortBy={sortBy} />
        </Section>
      ) : null}
    </Screen>
  );
}

/** "3 node processes" or "node": how the sheet, its confirms and toasts name the `count` processes they act on. */
const named = (name: string, count: number): string => (count === 1 ? name : `${String(count)} ${name} processes`);

/** Asks with a native alert before something that can lose work. The sheet stays under it; only confirming closes it. */
const confirm = (title: string, message: string, action: string, onConfirm: () => void) =>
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

type SheetActions = { readonly onEnd: (program: Program, action: EndAction) => void; readonly onCalm: (program: Program, action: Calm) => void; readonly onShow: () => void };

/**
 * Every process of one program at once: Pause all, or Resume all when any is paused; Slow all down, or Normal priority
 * for all when any is slowed (`onCalm`, each undone from its toast); Quit all and Force quit all (`onEnd`, asked
 * first); and Show in Apps. Pausing and slowing need the operate scope, quitting the destructive one; none of them
 * touches System processes. While the Mac isn't live the title says "Needs your Mac" and the orders are greyed.
 * The program is read from the group's latest list on every render, so its counts and Pause or Resume stay current;
 * once it's no longer listed the sheet says so and offers nothing.
 */
function programSheet(name: string, group: ProcessGroupId, sortBy: SortBy, latest: Store<ProcessesSnapshot | null>, { onEnd, onCalm, onShow }: SheetActions) {
  return function ProgramSheet() {
    const access = useAccess();
    const theme = useTheme();
    const live = useLive();
    const snapshot = useStore(latest);
    const program = snapshot === null ? undefined : programs(snapshot, group, sortBy).find((entry) => entry.name === name);
    if (program === undefined) {
      return (
        <>
          <SheetTitle title={name} detail="No longer in your Mac's list" />
          <SheetCancel />
        </>
      );
    }
    const canCalm = access.operate && group !== "protected";
    const canEnd = access.destructive && group !== "protected";
    const one = program.count === 1;
    const paused = program.paused.length;
    const slowed = program.slowed.length;
    const show = () => {
      sheet.close();
      onShow();
    };
    const calm = (action: Calm) => {
      sheet.close();
      onCalm(program, action);
    };
    return (
      <>
        <SheetTitle title={program.name} detail={!live ? "Needs your Mac" : one ? "1 process" : `${String(program.count)} processes`} />
        {group === "protected" ? <Note>macOS needs these. Vitals doesn't quit them.</Note> : null}
        {group !== "protected" && !access.destructive ? <Note>{QUIT_OFF}</Note> : null}
        <List>
          {canCalm && paused > 0 ? <Row icon="play" title={paused === 1 ? "Resume" : `Resume all ${String(paused)}`} detail={paused === 1 ? "Picks up where it stopped" : "Picks up where they stopped"} disabled={!live} onPress={() => calm("resume")} /> : null}
          {canCalm && paused === 0 ? <Row icon="pause" title={one ? "Pause" : `Pause all ${String(program.count)}`} detail={one ? "Freezes it. Resume any time." : "Freezes them. Resume any time."} disabled={!live} onPress={() => calm("pause")} /> : null}
          {canCalm && slowed > 0 ? <Row icon="arrowUp" title={slowed === 1 ? "Normal priority" : `Normal priority for all ${String(slowed)}`} detail="Back to full speed" disabled={!live} onPress={() => calm("unthrottle")} /> : null}
          {canCalm && slowed === 0 ? <Row icon="hourglassMedium" title={one ? "Slow it down" : `Slow all ${String(program.count)} down`} detail="Lets other apps go first" disabled={!live} onPress={() => calm("throttle")} /> : null}
          {canEnd ? (
            <Row
              icon="x"
              title={one ? "Quit" : `Quit all ${String(program.count)}`}
              detail={one ? "Lets it save and close" : "Lets each save and close"}
              disabled={!live}
              onPress={() => confirm(`Quit ${named(program.name, program.count)}?`, one ? "It gets the chance to save and close." : "Each gets the chance to save and close.", "Quit", () => onEnd(program, "terminate"))}
            />
          ) : null}
          {canEnd ? (
            <Row
              icon="prohibit"
              iconTone={theme.error}
              title={one ? "Force quit" : `Force quit all ${String(program.count)}`}
              titleTone="error"
              detail="Stops at once. Unsaved work is lost."
              disabled={!live}
              onPress={() => confirm(`Force quit ${named(program.name, program.count)}?`, one ? "It stops at once. Unsaved work is lost." : "They stop at once. Unsaved work is lost.", "Force quit", () => onEnd(program, "kill"))}
            />
          ) : null}
          <Row icon="appWindow" title="Show in Apps" trailing={{ kind: "chevron" }} onPress={show} />
        </List>
        <SheetCancel />
      </>
    );
  };
}
