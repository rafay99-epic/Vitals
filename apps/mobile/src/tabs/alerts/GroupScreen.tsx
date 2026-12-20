import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { isReady, useConnection } from "@vitals/app/state/useVitals.ts";
import type { ProcessesSnapshot, ProcessGroupId, ProcessRef } from "@vitals/contracts";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "react-native";

import { Away, Empty, List, Note, Row, Screen, Section, Waiting } from "../../kit/parts.tsx";
import { sheet, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { send, useAccess } from "../../lib/remote.ts";
import { Reach } from "../../Reach.tsx";
import { QuitAnApp } from "./AlertsScreen.tsx";
import { endAll, GROUP, usage } from "./groups.ts";
import type { AlertsStackParams, SortBy } from "../../navigation.ts";

type Props = NativeStackScreenProps<AlertsStackParams, "Group">;

/** One row per program: its processes added up, and each one's pid and start time for the commands. */
type Program = { readonly name: string; readonly count: number; readonly cpuPercent: number; readonly memoryBytes: number; readonly calmed: boolean; readonly targets: ReadonlyArray<ProcessRef> };

const programs = (snapshot: ProcessesSnapshot, group: string, sortBy: SortBy): ReadonlyArray<Program> => {
  const byName = new Map<string, Program>();
  for (const row of snapshot.rows) {
    if (row.group !== group) continue;
    const current = byName.get(row.name);
    byName.set(row.name, {
      name: row.name,
      count: (current?.count ?? 0) + 1,
      cpuPercent: (current?.cpuPercent ?? 0) + row.cpuPercent,
      memoryBytes: (current?.memoryBytes ?? 0) + row.memoryBytes,
      calmed: (current?.calmed ?? false) || row.throttled || row.paused,
      targets: [...(current?.targets ?? []), { pid: row.pid, startTimeMs: row.startTimeMs }],
    });
  }
  const weight = (program: Program): number => (sortBy === "memory" ? program.memoryBytes : program.cpuPercent);
  return [...byName.values()].sort((left, right) => weight(right) - weight(left));
};

const isGroup = (value: string): value is ProcessGroupId => Object.hasOwn(GROUP, value);

/** What one process group is made of right now, sorted by what the alert is about. Each program opens a sheet to quit all of it or see it in Apps. */
export function GroupScreen({ route, navigation }: Props) {
  const remote = useRemote();
  // Try again starts the list over, watch and all.
  const [attempt, setAttempt] = useState(0);
  // A deep link carries any string here, whatever the param type says.
  const raw: string = route.params.group;
  if (!isGroup(raw)) return <Screen><Empty icon="question" title="Unknown group" detail="This link points at a group Vitals doesn't have." /></Screen>;
  const retry = () => {
    remote.connection.wake("manual");
    setAttempt((last) => last + 1);
  };
  return <GroupList key={attempt} group={raw} sortBy={route.params.sortBy === "cpu" ? "cpu" : "memory"} navigation={navigation} onRetry={retry} />;
}

function GroupList({ group, sortBy, navigation, onRetry }: { readonly group: ProcessGroupId; readonly sortBy: SortBy; readonly navigation: Props["navigation"]; readonly onRetry: () => void }) {
  const remote = useRemote();
  const online = useConnection(isReady);
  const [snapshot, setSnapshot] = useState<ProcessesSnapshot | null>(null);
  useEffect(() => navigation.setOptions({ title: GROUP[group].name }), [navigation, group]);
  const watch = useCallback(() => remote.connection.watch((client) => client["processes.watch"]({ sortBy, limit: 200 }), setSnapshot), [remote, sortBy]);
  useFocusEffect(watch);
  if (!online) {
    return (
      <Screen>
        <Reach />
        <Away what={GROUP[group].name} one={group === "protected"} />
      </Screen>
    );
  }
  if (snapshot === null) return <Screen><Waiting onRetry={onRetry} /></Screen>;
  const list = programs(snapshot, group, sortBy);
  const totals = snapshot.groups.find((entry) => entry.group === group);
  return (
    <Screen>
      {list.length === 0 && (totals?.count ?? 0) > 0 ? (
        <Empty icon="info" title={`${String(totals?.count ?? 0)} running`} detail="None of them is among the busiest processes your Mac lists, so they aren't shown one by one." />
      ) : list.length === 0 ? (
        <Empty icon="checkCircle" title="Nothing running" />
      ) : (
        <Section title="Running" meta={totals === undefined ? undefined : usage(totals)}>
          {list.map((program) => (
            <Row
              key={program.name}
              icon={GROUP[group].icon}
              title={program.name}
              detail={`${program.count === 1 ? "1 process" : `${String(program.count)} processes`}${program.calmed ? " · calmed" : ""}`}
              trailing={{ kind: "value", text: usage(program), tone: "text2" }}
              onPress={() => sheet.open(programSheet(program, group, () => navigation.navigate("Apps", { query: program.name })))}
            />
          ))}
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

/** "3 node processes" or "node": how the sheet and its confirms name what they act on. */
const named = (program: Program): string => (program.count === 1 ? program.name : `${String(program.count)} ${program.name} processes`);

/** Closes the sheet, then asks with a native alert before something that can lose work. */
const confirm = (title: string, message: string, action: string, onConfirm: () => void) => {
  sheet.close();
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: onConfirm },
  ]);
};

/**
 * Every process of one program at once: Quit all and Force quit all (one `Processes` command for all of them, asked
 * first), and Show in Apps. Quitting needs the destructive scope and never touches System processes.
 */
function programSheet(program: Program, group: ProcessGroupId, onShow: () => void) {
  return function ProgramSheet() {
    const remote = useRemote();
    const access = useAccess();
    const theme = useTheme();
    const canEnd = access.destructive && group !== "protected";
    const one = program.count === 1;
    const end = (action: "terminate" | "kill", done: string) =>
      void Promise.all(endAll(program.targets, action).map((command) => send(remote, command, null))).then((results) => {
        if (results.every(Boolean)) toast.show(done);
      });
    const show = () => {
      sheet.close();
      onShow();
    };
    return (
      <>
        <SheetTitle title={program.name} detail={`${one ? "1 process" : `${String(program.count)} processes`} · ${usage(program)}`} />
        {group === "protected" ? <Note>macOS needs these. Vitals does not quit them.</Note> : null}
        {group !== "protected" && !access.destructive ? <Note>Quitting is off for this phone. Turn it on in Vitals on the Mac.</Note> : null}
        <List>
          {canEnd ? (
            <Row
              icon="x"
              title={one ? "Quit" : `Quit all ${String(program.count)}`}
              detail="Lets each save and close"
              onPress={() => confirm(`Quit ${named(program)}?`, one ? "It gets the chance to save." : "Each gets the chance to save.", "Quit", () => end("terminate", `Asked ${named(program)} to quit`))}
            />
          ) : null}
          {canEnd ? (
            <Row
              icon="xCircle"
              iconTone={theme.error}
              title={one ? "Force quit" : `Force quit all ${String(program.count)}`}
              titleTone="error"
              detail="Stops at once. Unsaved work is lost."
              onPress={() => confirm(`Force quit ${named(program)}?`, one ? "It stops at once. Unsaved work is lost." : "They stop at once. Unsaved work is lost.", "Force Quit", () => end("kill", `${named(program)} force quit`))}
            />
          ) : null}
          <Row icon="appWindow" title="Show in Apps" trailing={{ kind: "chevron" }} onPress={show} />
        </List>
        <SheetCancel />
      </>
    );
  };
}
