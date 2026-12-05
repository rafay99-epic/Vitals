import { useFocusEffect } from "@react-navigation/native";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { RULES } from "@vitals/app/features/alarms/rules.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { bytes } from "@vitals/app/state/vitals.ts";
import type { Alert, GuardSettings, GuardState, MemoryPressure, ThermalState } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { useCallback, useRef, useState } from "react";
import { View } from "react-native";

import { Txt, type Tone } from "../../kit/Text.tsx";
import { Banner, Button, Grid, Row, Screen, Section, Status } from "../../kit/parts.tsx";
import { ALERT_TITLE, send, useAccess } from "../../lib/remote.ts";
import { toast } from "../../ui/index.ts";

type Edit = (settings: GuardSettings) => GuardSettings;

const calm = (remote: ReturnType<typeof useRemote>, alert: Alert) =>
  void send(remote, { _tag: "CalmDown", alertId: alert.id }, "Calming the Mac", { command: { _tag: "UndoCalm" }, done: "Back to normal priority" });

const PRESSURE: Record<MemoryPressure, { readonly word: string; readonly tone: Tone }> = {
  normal: { word: "Normal", tone: "text" },
  warning: { word: "Tight", tone: "warning" },
  critical: { word: "Full", tone: "error" },
};

const HEAT: Record<ThermalState, { readonly word: string; readonly tone: Tone }> = {
  nominal: { word: "Cool", tone: "text" },
  fair: { word: "Warm", tone: "text" },
  serious: { word: "Hot", tone: "warning" },
  critical: { word: "Too hot", tone: "error" },
};

function AlertItem({ alert, calmed, canAct }: { readonly alert: Alert; readonly calmed: boolean; readonly canAct: boolean }) {
  const remote = useRemote();
  const critical = alert.severity === "critical";
  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      <Status icon="warningCircle" tone={critical ? "error" : "warning"} title={ALERT_TITLE[alert.rule]} detail={`${alert.summary}. Since ${formatClock(alert.raisedAt)}.`} />
      <Txt variant="footnote" tone="text3">Calming lowers the priority of what is crowding the Mac. Nothing gets closed.</Txt>
      {canAct ? <Button label={calmed ? "Calm again" : "Calm it down"} onPress={() => calm(remote, alert)} /> : null}
    </View>
  );
}

function Stat({ label, value, tone = "text" }: { readonly label: string; readonly value: string; readonly tone?: Tone }) {
  return (
    <View style={{ paddingVertical: 8, gap: 2 }}>
      <Txt variant="caption" tone="text3">{label}</Txt>
      <Txt variant="headline" tone={tone}>{value}</Txt>
    </View>
  );
}

function Rules({ guard, locked, onChange }: { readonly guard: GuardState | null; readonly locked: boolean; readonly onChange: (edit: Edit) => void }) {
  if (guard === null) return <Section title="Tell me when"><Row title="Reading the rules" detail="They load once the Mac is connected." /></Section>;
  const settings = guard.settings;
  return (
    <Section title="Tell me when">
      <Row
        icon="bellRinging"
        title="Watch this Mac"
        detail={settings.enabled ? "Alerts are on" : "Off: no alerts, no calming"}
        disabled={locked}
        trailing={{ kind: "switch", on: settings.enabled, onChange: (enabled) => onChange((latest) => ({ ...latest, enabled })) }}
      />
      {settings.rules.map((rule) => (
        <Row
          key={rule.kind}
          title={ALERT_TITLE[rule.kind]}
          detail={RULES[rule.kind].detail(rule)}
          disabled={locked || !settings.enabled}
          trailing={{ kind: "switch", on: rule.enabled, onChange: (enabled) => onChange((latest) => ({ ...latest, rules: latest.rules.map((item) => (item.kind === rule.kind ? { ...item, enabled } : item)) })) }}
        />
      ))}
      <Row title={ALERT_TITLE.overheat} detail="Threshold and switch live in Vitals on the Mac" trailing={{ kind: "value", text: "Set on Mac" }} />
    </Section>
  );
}

function Earlier() {
  const entries = useStore(useRemote().events.log).filter((entry) => entry.clearedAt !== null);
  return (
    <Section title="Earlier">
      {entries.length === 0 ? <Row title="Nothing yet" detail="Alerts that clear while the app is open show here." /> : null}
      {entries.slice(0, 8).map((entry) => (
        <Row key={entry.id} title={entry.summary} trailing={{ kind: "value", text: `${formatClock(entry.raisedAt)} to ${formatClock(entry.clearedAt ?? entry.raisedAt)}` }} />
      ))}
    </Section>
  );
}

export function AlertsScreen() {
  const remote = useRemote();
  const access = useAccess();
  const events = useStore(remote.events.alerts);
  const calmedRecently = useStore(remote.events.calmed);
  const ready = useStore(remote.connection.state)._tag === "Ready";
  const [watched, setWatched] = useState<GuardState | null>(null);
  // Edits wait for a snapshot taken since this screen last gained focus, so they never build on stale rules.
  const [fresh, setFresh] = useState(false);
  const confirmed = useRef<GuardSettings | null>(null);
  const queue = useRef<Promise<void> | null>(null);
  const guard = ready ? watched : null;

  const receive = useCallback((next: GuardState) => {
    confirmed.current = next.settings;
    setWatched(next);
    setFresh(true);
  }, []);
  useFocusEffect(
    useCallback(() => {
      setFresh(false);
      return remote.connection.watch((client) => client["guard.watch"]({}), receive);
    }, [remote, receive]),
  );

  const revert = () => setWatched((current) => (current === null || confirmed.current === null ? current : { ...current, settings: confirmed.current }));
  const save = async (edit: Edit) => {
    const base = confirmed.current;
    if (base === null) return;
    const result = await remote.connection.call((client) => client["guard.update"](edit(base)));
    if (!result.ok) {
      toast.show(result.error.message, { tone: "bad" });
      revert();
      return;
    }
    confirmed.current = result.value;
    setWatched((current) => (current === null ? current : { ...current, settings: result.value }));
  };
  // Shows the change at once so a quick second tap toggles back, then saves in order against what the Mac confirmed.
  const update = (edit: Edit) => {
    setWatched((current) => (current === null ? current : { ...current, settings: edit(current.settings) }));
    queue.current = (queue.current ?? Promise.resolve()).then(() => save(edit)).catch(() => {
      toast.show("The rule did not change. Try again.", { tone: "bad" });
      revert();
    });
  };

  const open = guard?.active ?? events;
  const calmed = guard?.calmApplied === true || calmedRecently;
  const swap = bytes(guard?.swapUsedBytes);

  return (
    <Screen>
      {open.map((alert) => (
        <AlertItem key={alert.id} alert={alert} calmed={calmed} canAct={access.operate} />
      ))}
      {guard?.calmApplied === true ? (
        <Banner
          icon="checkCircle"
          tone="success"
          title="Calmed"
          detail="Agents run at low priority and idle emulators are paused."
          {...(access.operate ? { action: "Undo", onAction: () => void send(remote, { _tag: "UndoCalm" }, "Back to normal priority") } : {})}
        />
      ) : null}
      {open.length === 0 && guard?.calmApplied !== true ? <Status icon="checkCircle" tone="success" title="No alerts right now" detail="You get a notification when your Mac needs a hand." /> : null}
      <Grid columns={3}>
        <Stat label="Memory" value={guard === null ? "--" : PRESSURE[guard.pressure].word} tone={guard === null ? "text" : PRESSURE[guard.pressure].tone} />
        <Stat label="Swap" value={swap.unit === "" ? swap.value : `${swap.value} ${swap.unit}`} />
        <Stat label="Heat" value={guard === null ? "--" : HEAT[guard.thermal].word} tone={guard === null ? "text" : HEAT[guard.thermal].tone} />
      </Grid>
      <Rules guard={guard} locked={!access.operate || !fresh} onChange={update} />
      <Earlier />
    </Screen>
  );
}
