import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { bytes } from "@vitals/app/state/vitals.ts";
import type { Alert, GroupTotals, MemoryPressure, ProcessGroupId, ThermalState } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { View } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Txt, type Tone } from "../../kit/Text.tsx";
import { Banner, Button, Grid, Note, Row, Screen, Section, Status } from "../../kit/parts.tsx";
import { ALERT_TITLE, send, useAccess } from "../../lib/remote.ts";
import { navigationRef } from "../../navigation.ts";
import { useGuard } from "./guard.ts";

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

const GROUP: Record<ProcessGroupId, { readonly name: string; readonly icon: IconName }> = {
  agents: { name: "Agents", icon: "sparkle" },
  emulators: { name: "Emulators", icon: "deviceMobile" },
  devServers: { name: "Dev servers", icon: "terminalWindow" },
  browsers: { name: "Browsers", icon: "appWindow" },
  other: { name: "Other apps", icon: "gridFour" },
  protected: { name: "System", icon: "shieldCheck" },
};

const UNDO = { command: { _tag: "UndoCalm" }, done: "Back to normal priority" } as const;

const calm = (remote: ReturnType<typeof useRemote>, alert: Alert) => void send(remote, { _tag: "CalmDown", alertId: alert.id }, "Calmed. Nothing was closed.", UNDO);

const stepIcon = (step: string): IconName => (step.toLowerCase().startsWith("pause") ? "pause" : "arrowDown");

/** The Mac's own calm plan, one step per row, so it's clear what the button does before pressing it. */
function CalmPlan({ alert, canAct }: { readonly alert: Alert; readonly canAct: boolean }) {
  const remote = useRemote();
  const steps = alert.plan.actions.length === 0 ? [] : alert.plan.summary.split(", ").map((step) => step.charAt(0).toUpperCase() + step.slice(1));
  if (steps.length === 0) return <Note>Nothing here Vitals can calm. Close something on the Mac to free it up.</Note>;
  return (
    <>
      <Section title="Calm it down">
        {steps.map((step) => (
          <Row key={step} icon={stepIcon(step)} title={step} />
        ))}
        <Row icon="arrowCounterClockwise" title="Nothing is closed" detail="Undo puts everything back" />
      </Section>
      {canAct ? <View style={{ paddingTop: 8 }}><Button label="Calm it down" onPress={() => calm(remote, alert)} /></View> : <Note>This phone can only watch. Turn on control for it in Vitals on the Mac.</Note>}
    </>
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

const usage = (group: GroupTotals): string => {
  const memory = bytes(group.memoryBytes, 1);
  return `${String(Math.round(group.cpuPercent))}% CPU · ${memory.value} ${memory.unit}`;
};

function Usage({ groups }: { readonly groups: ReadonlyArray<GroupTotals> }) {
  const shown = groups.filter((group) => group.count > 0).sort((a, b) => b.cpuPercent - a.cpuPercent);
  if (shown.length === 0) return null;
  return (
    <Section title="Using the Mac">
      {shown.map((group) => (
        <Row key={group.group} icon={GROUP[group.group].icon} title={GROUP[group.group].name} detail={`${String(group.count)} running`} trailing={{ kind: "value", text: usage(group) }} />
      ))}
    </Section>
  );
}

function Earlier() {
  const entries = useStore(useRemote().events.log).filter((entry) => entry.clearedAt !== null);
  if (entries.length === 0) return null;
  return (
    <Section title="Earlier">
      {entries.slice(0, 8).map((entry) => (
        <Row key={entry.id} title={entry.summary} trailing={{ kind: "value", text: `${formatClock(entry.raisedAt)} to ${formatClock(entry.clearedAt ?? entry.raisedAt)}` }} />
      ))}
    </Section>
  );
}

const openRules = () => {
  if (navigationRef.isReady()) navigationRef.navigate("SettingsTab", { screen: "AlertRules", initial: false });
};

/** What's wrong on the Mac now and the one fix, then what's using it, then what happened earlier. Rules live in Settings. */
export function AlertsScreen() {
  const remote = useRemote();
  const access = useAccess();
  const events = useStore(remote.events.alerts);
  const guard = useGuard().state;
  const open = guard?.active ?? events;
  const top = open.find((alert) => alert.severity === "critical") ?? open[0];
  const others = open.filter((alert) => alert !== top);
  const swap = bytes(guard?.swapUsedBytes);
  const watching = guard?.settings.enabled !== false;

  return (
    <Screen>
      {top === undefined && guard === null ? (
        <Status icon="clock" tone="neutral" title="Waiting for your Mac" detail="Alerts show once it answers" />
      ) : top === undefined ? (
        <Status icon="checkCircle" tone="success" title="All clear" detail={watching ? "You get a notification when your Mac needs a hand" : "Alerts are off in Settings"} />
      ) : (
        <Status icon="warningCircle" tone={top.severity === "critical" ? "error" : "warning"} title={ALERT_TITLE[top.rule]} detail={`${top.summary} · since ${formatClock(top.raisedAt)}`} />
      )}
      {guard?.calmApplied === true ? (
        <Banner
          icon="checkCircle"
          tone="success"
          title="Calmed"
          detail="Nothing was closed. Undo puts it all back"
          {...(access.operate ? { action: "Undo", onAction: () => void send(remote, UNDO.command, UNDO.done) } : {})}
        />
      ) : top === undefined ? null : (
        <CalmPlan alert={top} canAct={access.operate} />
      )}
      {others.length === 0 ? null : (
        <Section title="Also">
          {others.map((alert) => (
            <Row key={alert.id} icon="warningCircle" title={ALERT_TITLE[alert.rule]} detail={alert.summary} trailing={{ kind: "value", text: formatClock(alert.raisedAt) }} />
          ))}
        </Section>
      )}
      <Section title="Right now">
        <Grid columns={3}>
          <Stat label="Memory" value={guard === null ? "--" : PRESSURE[guard.pressure].word} tone={guard === null ? "text" : PRESSURE[guard.pressure].tone} />
          <Stat label="Swap" value={swap.unit === "" ? swap.value : `${swap.value} ${swap.unit}`} />
          <Stat label="Heat" value={guard === null ? "--" : HEAT[guard.thermal].word} tone={guard === null ? "text" : HEAT[guard.thermal].tone} />
        </Grid>
      </Section>
      <Usage groups={guard?.groups ?? []} />
      <Earlier />
      <Section>
        <Row icon="slidersHorizontal" title="Alert rules" trailing={{ kind: "value", text: watching ? "On" : "Off" }} onPress={openRules} />
      </Section>
    </Screen>
  );
}
