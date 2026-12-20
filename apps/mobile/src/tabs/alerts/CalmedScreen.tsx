import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { isReady, useConnection } from "@vitals/app/state/useVitals.ts";
import type { CalmedProcess } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { Pressable } from "react-native";

import { Txt } from "../../kit/Text.tsx";
import { Button, Empty, Note, Row, Screen, Section } from "../../kit/parts.tsx";
import { send, useAccess } from "../../lib/remote.ts";
import { Reach } from "../../Reach.tsx";
import { useGuard } from "./guard.ts";
import { GROUP, gb, UNDO_WORD } from "./groups.ts";

/** Calmed processes of one name, so twenty node workers read as one row. */
type Bunch = { readonly name: string; readonly group: CalmedProcess["group"]; readonly action: CalmedProcess["action"]; readonly members: ReadonlyArray<CalmedProcess>; readonly memoryBytes: number };

const bunch = (processes: ReadonlyArray<CalmedProcess>): ReadonlyArray<Bunch> => {
  const byKey = new Map<string, Bunch>();
  for (const process of processes) {
    const key = `${process.group}|${process.action}|${process.name}`;
    const current = byKey.get(key);
    byKey.set(key, {
      name: process.name,
      group: process.group,
      action: process.action,
      members: [...(current?.members ?? []), process],
      memoryBytes: (current?.memoryBytes ?? 0) + process.memoryBytes,
    });
  }
  return [...byKey.values()].sort((left, right) => right.memoryBytes - left.memoryBytes);
};

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;

/** Every process Calm it down paused or slowed, each with its own way back, and the ones macOS wouldn't let it touch. */
export function CalmedScreen() {
  const remote = useRemote();
  const access = useAccess();
  const guard = useGuard().state;
  const online = useConnection(isReady);
  if (!online) return <Screen><Reach /></Screen>;
  if (guard === null) return <Screen><Empty icon="clock" title="Asking your Mac" detail="The list shows once it answers." /></Screen>;
  const calm = guard.calm ?? null;
  if (calm === null && guard.calmApplied) {
    return (
      <Screen>
        <Section>
          <Row icon="arrowDown" title="Some processes run at a lower priority" detail="Your Mac's Vitals is older and doesn't say which. Update it for the details." />
        </Section>
        {access.operate ? <Button type="secondary" label="Undo all" onPress={() => void send(remote, { _tag: "UndoCalm" }, "Back to normal priority")} /> : null}
      </Screen>
    );
  }
  if (calm === null || (calm.processes.length === 0 && calm.refused.length === 0)) return <Screen><Empty icon="checkCircle" title="Nothing is calmed" detail="Every process runs at its normal priority." /></Screen>;
  const refusedCount = calm.groups.reduce((sum, group) => sum + group.refused, 0);
  const paused = bunch(calm.processes.filter((process) => process.action === "pause"));
  const slowed = bunch(calm.processes.filter((process) => process.action === "throttle"));
  const pausedCount = paused.reduce((sum, entry) => sum + entry.members.length, 0);
  const slowedCount = slowed.reduce((sum, entry) => sum + entry.members.length, 0);
  const undo = (entry: Bunch) => {
    const word = UNDO_WORD[entry.action];
    void Promise.all(entry.members.map((member) => send(remote, { _tag: "UndoCalm", target: { _tag: "Process", process: member.process } }, null))).then((done) => {
      if (done.every(Boolean)) remote.show(`${entry.name}: ${word === "Resume" ? "resumed" : "back to normal priority"}`);
    });
  };
  const rows = (entries: ReadonlyArray<Bunch>) =>
    entries.map((entry) => (
      <Row
        key={`${entry.group}|${entry.action}|${entry.name}`}
        icon={GROUP[entry.group].icon}
        title={entry.name}
        detail={`${GROUP[entry.group].name} · ${plural(entry.members.length, "process", "processes")} · ${gb(entry.memoryBytes)}`}
        trailing={access.operate ? { kind: "custom", node: <Pressable onPress={() => undo(entry)} hitSlop={12} accessibilityRole="button"><Txt variant="label" tone="brandText">{UNDO_WORD[entry.action]}</Txt></Pressable> } : { kind: "none" }}
      />
    ));
  return (
    <Screen>
      <Note>{`${[pausedCount > 0 ? `${String(pausedCount)} paused` : null, slowedCount > 0 ? `${String(slowedCount)} slowed` : null].filter((part) => part !== null).join(", ") || "Nothing changed"} since ${formatClock(calm.at)}. Nothing was closed.`}</Note>
      {paused.length > 0 ? <Section title="Paused" action={String(pausedCount)}>{rows(paused)}</Section> : null}
      {slowed.length > 0 ? <Section title="Slowed" action={String(slowedCount)}>{rows(slowed)}</Section> : null}
      {calm.refused.length > 0 ? (
        <Section title="Couldn't change" action={String(refusedCount)}>
          <Row icon="shieldCheck" title={plural(refusedCount, "process", "processes")} detail={`macOS refused to change these: ${calm.refused.map((process) => process.name).slice(0, 4).join(", ")}${refusedCount > 4 ? " and more" : ""}`} />
        </Section>
      ) : null}
      {access.operate && pausedCount + slowedCount > 0 ? <Button type="secondary" label={`Undo all ${String(pausedCount + slowedCount)}`} onPress={() => void send(remote, { _tag: "UndoCalm" }, "Back to normal priority")} /> : null}
    </Screen>
  );
}
