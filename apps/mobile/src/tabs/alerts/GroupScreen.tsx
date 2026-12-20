import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { isReady, useConnection } from "@vitals/app/state/useVitals.ts";
import type { ProcessesSnapshot, ProcessGroupId } from "@vitals/contracts";
import { useCallback, useEffect, useState } from "react";

import { Empty, Row, Screen, Section } from "../../kit/parts.tsx";
import { Reach } from "../../Reach.tsx";
import { QuitAnApp } from "./AlertsScreen.tsx";
import { GROUP, gb, percent } from "./groups.ts";
import type { AlertsStackParams } from "../../navigation.ts";

type Props = NativeStackScreenProps<AlertsStackParams, "Group">;

/** One row per program: its processes added up. */
type Program = { readonly name: string; readonly count: number; readonly cpuPercent: number; readonly memoryBytes: number; readonly calmed: boolean };

const programs = (snapshot: ProcessesSnapshot, group: string): ReadonlyArray<Program> => {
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
    });
  }
  return [...byName.values()].sort((left, right) => right.memoryBytes - left.memoryBytes);
};

const isGroup = (value: string): value is ProcessGroupId => Object.hasOwn(GROUP, value);

/** What one process group is made of right now, biggest first. Read only: each program opens Apps filtered to it, where it can be quit. */
export function GroupScreen({ route, navigation }: Props) {
  // A deep link carries any string here, whatever the param type says.
  const raw: string = route.params.group;
  if (!isGroup(raw)) return <Screen><Empty icon="question" title="Unknown group" detail="This link points at a group Vitals doesn't have." /></Screen>;
  return <GroupList group={raw} navigation={navigation} />;
}

function GroupList({ group, navigation }: { readonly group: ProcessGroupId; readonly navigation: Props["navigation"] }) {
  const remote = useRemote();
  const online = useConnection(isReady);
  const [snapshot, setSnapshot] = useState<ProcessesSnapshot | null>(null);
  useEffect(() => navigation.setOptions({ title: GROUP[group].name }), [navigation, group]);
  useFocusEffect(useCallback(() => remote.connection.watch((client) => client["processes.watch"]({ sortBy: "memory", limit: 200 }), setSnapshot), [remote]));
  if (!online) return <Screen><Reach /></Screen>;
  if (snapshot === null) return <Screen><Empty icon="clock" title="Asking your Mac" detail="The list shows once it answers." /></Screen>;
  const list = programs(snapshot, group);
  const totals = snapshot.groups.find((entry) => entry.group === group);
  return (
    <Screen>
      {list.length === 0 && (totals?.count ?? 0) > 0 ? (
        <Empty icon="info" title={`${String(totals?.count ?? 0)} running`} detail="None of them is among the busiest processes your Mac lists, so they aren't shown one by one." />
      ) : list.length === 0 ? (
        <Empty icon="checkCircle" title="Nothing running" />
      ) : (
        <Section title="Running" meta={totals === undefined ? undefined : `${percent(totals.cpuPercent)} · ${gb(totals.memoryBytes)}`}>
          {list.map((program) => (
            <Row
              key={program.name}
              icon={GROUP[group].icon}
              title={program.name}
              detail={`${program.count === 1 ? "1 process" : `${String(program.count)} processes`}${program.calmed ? " · calmed" : ""}`}
              trailing={{ kind: "value", text: `${percent(program.cpuPercent)} · ${gb(program.memoryBytes)}`, tone: "text2" }}
              onPress={() => navigation.navigate("Apps", { query: program.name })}
            />
          ))}
        </Section>
      )}
      {list.length > 0 ? (
        <Section>
          <QuitAnApp sortBy="memory" />
        </Section>
      ) : null}
    </Screen>
  );
}
