import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { isReady, useConnection, useNow } from "@vitals/app/state/useVitals.ts";
import type { Alert, AlertRuleKind, CalmPlanGroup, CalmState, GroupTotals, ProcessGroupId } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { useState } from "react";

import { Txt } from "../../kit/Text.tsx";
import { Button, Note, Row, Screen, Section, Status, TextAction, Waiting } from "../../kit/parts.tsx";
import { alertTitle, send, useAccess, useCores } from "../../lib/remote.ts";
import { HEAT, PRESSURE } from "../../lib/words.ts";
import { useReach } from "../../Reach.tsx";
import type { AlertsStackParams, SortBy } from "../../navigation.ts";
import { byteItem, Stats } from "../mac/ChannelDetails.tsx";
import { ago } from "../mac/freshness.ts";
import { usePausedCount } from "./CalmedScreen.tsx";
import { type Pending, useGuard, usePending } from "./guard.ts";
import { cpu, GROUP, gb, LEFT_ALONE_REASON, STATE, UNDO_WORD, usage, usageLine, WILL } from "./groups.ts";

type AlertsNav = NativeStackNavigationProp<AlertsStackParams>;

type Nav = AlertsNav;

/** The process group an alert is about, so its row opens that group. Rules about the whole Mac have none. */
const RULE_GROUP: Partial<Record<AlertRuleKind, ProcessGroupId>> = { agentOverload: "agents", emulatorStack: "emulators" };

const UNDO_ALL = { command: { _tag: "UndoCalm" }, done: "Back to normal priority" } as const;

/** A memory or swap alert is about memory; the rest are about CPU. The plan is sorted, "Uses the most" picked, and Apps opened by that. */
const byMemory = (alert: Alert): boolean => alert.rule === "memoryPressure" || alert.rule === "swapGrowth";

const sortOf = (alert: Alert | undefined): SortBy => (alert !== undefined && byMemory(alert) ? "memory" : "cpu");

/** For a group's alert: quit what isn't needed or slow the rest in the group; without quitting (`canQuit`), only the slowing. */
const quitOrSlow = (what: string, group: ProcessGroupId) => (canQuit: boolean): string => (canQuit ? `Quit ${what} you don't need, or slow them in ${GROUP[group].name}` : `Slow them in ${GROUP[group].name}`);

/** What to do about an alert Calm it down can't act on, in the rule's own terms: the action first, then the other way out or why it is yours to do. */
const CANT_CALM: Record<AlertRuleKind, (canQuit: boolean) => string> = {
  agentOverload: quitOrSlow("agents", "agents"),
  emulatorStack: quitOrSlow("emulators", "emulators"),
  memoryPressure: () => "Quit an app to free memory. Vitals can't calm this one.",
  swapGrowth: () => "Quit an app to free memory. Vitals can't calm this one.",
  cpuSaturated: () => "Quit an app to free the CPU. Vitals can't calm this one.",
  thermal: () => "Quit an app to let your Mac cool down. Vitals can't calm this one.",
  overheat: () => "Quit an app to let your Mac cool down. Vitals can't calm this one.",
};

const totalsOf = (groups: ReadonlyArray<GroupTotals>, group: ProcessGroupId): GroupTotals | undefined => groups.find((entry) => entry.group === group);

/** "25 running · 11% CPU · 4.6 GB", the reading the list is sorted by last; empty while the group is unknown. */
const runningLine = (totals: GroupTotals | undefined, cores: number, sortBy: SortBy): string => (totals === undefined ? "" : `${String(totals.count)} running · ${usageLine(totals, cores, sortBy)}`);

/** What the button will do, in the plan's own words. */
const planNote = (plan: ReadonlyArray<CalmPlanGroup>): string => {
  const pauses = plan.some((entry) => entry.action === "pause");
  const slows = plan.filter((entry) => entry.action === "throttle").map((entry) => GROUP[entry.group].name.toLowerCase());
  const doing = [pauses ? "pauses idle emulators" : null, slows.length > 0 ? `slows ${slows.join(" and ")}` : null].filter((part) => part !== null).join(" and ");
  return `${doing === "" ? "Lowers the priority of what's using your Mac" : `${doing.charAt(0).toUpperCase()}${doing.slice(1)}`}, so macOS has room to catch up. Nothing is closed. Undo puts it all back.`;
};

/** Before calming: each group the plan touches, what will happen to it, and which uses the most. */
function Plan({ alert, groups, refused, canAct, canQuit, online }: { readonly alert: Alert; readonly groups: ReadonlyArray<GroupTotals>; readonly refused: number; readonly canAct: boolean; readonly canQuit: boolean; readonly online: boolean }) {
  const remote = useRemote();
  const navigation = useNavigation<Nav>();
  const cores = useCores();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const memory = byMemory(alert);
  const weight = (entry: CalmPlanGroup) => {
    const totals = totalsOf(groups, entry.group);
    return totals === undefined ? 0 : memory ? totals.memoryBytes : totals.cpuPercent;
  };
  const plan = [...(alert.plan.groups ?? [])].sort((left, right) => weight(right) - weight(left));
  const sortBy = sortOf(alert);
  if (alert.plan.actions.length === 0) {
    const group = RULE_GROUP[alert.rule];
    // The note points at the rows under it, and those need the Mac, so offline neither shows.
    if (!online) return null;
    return (
      <>
        <Txt variant="footnote" tone="text2">{CANT_CALM[alert.rule](canQuit)}</Txt>
        <Section>
          {group === undefined ? null : <GroupRow group={group} totals={totalsOf(groups, group)} sortBy={sortBy} />}
          <QuitAnApp sortBy={sortBy} />
        </Section>
      </>
    );
  }
  const calm = () => {
    setBusy(true);
    setFailed(false);
    void send(remote, { _tag: "CalmDown", alertId: alert.id }, "Calmed. Nothing was closed.", UNDO_ALL).then((ok) => {
      setBusy(false);
      setFailed(!ok);
    });
  };
  return (
    <>
      <Section title="The plan" action={plan.length > 1 ? (memory ? "Sorted by memory" : "Sorted by CPU") : undefined}>
        {plan.length === 0 ? (
          <Row icon="hourglassMedium" title={alert.plan.summary} disabled={!online} />
        ) : (
          plan.map((entry, index) => {
            const totals = totalsOf(groups, entry.group);
            const most = index === 0 && plan.length > 1 && totals !== undefined;
            const detail = most ? `Uses the most · ${memory ? gb(totals.memoryBytes) : cpu(totals.cpuPercent, cores)} · ${String(totals.count)} running` : runningLine(totals, cores, sortBy);
            return (
              <Row
                key={`${entry.group}-${entry.action}`}
                icon={GROUP[entry.group].icon}
                title={GROUP[entry.group].name}
                detail={detail === "" ? undefined : detail}
                detailTone={most ? "text" : "text3"}
                trailing={{ kind: "value", text: WILL[entry.action] }}
                disabled={!online}
                onPress={() => navigation.navigate("Group", { group: entry.group, sortBy })}
              />
            );
          })
        )}
      </Section>
      {failed ? <Note>Didn&apos;t reach your Mac. Nothing changed.</Note> : refused > 0 ? <Note>{`macOS refused to change ${String(refused)} process${refused === 1 ? "" : "es"}, so nothing was calmed. Try again, or quit something on your Mac.`}</Note> : <Note>{planNote(plan)}</Note>}
      {canAct ? <Button label={busy ? "Calming" : failed ? "Try again" : "Calm it down"} busy={busy} disabled={!online} onPress={calm} /> : <Note>This phone can only watch. Turn on control for it in Vitals on your Mac.</Note>}
    </>
  );
}

/** Groups the alert's plan would calm that the calm so far didn't, e.g. agents after an emulator-only calm. */
const notCalmedYet = (calm: CalmState, alert: Alert | undefined): ReadonlyArray<CalmPlanGroup> =>
  (alert?.plan.groups ?? []).filter((entry) => !calm.groups.some((group) => group.group === entry.group && group.action === entry.action && group.count > 0));

/** True once at least one process is really paused or slowed; a calm macOS refused entirely is not one. */
const calmedAny = (calm: CalmState | null): calm is CalmState => calm !== null && calm.groups.some((group) => group.count > 0);

/** The orders the Calm and Undo controls send; controls that send the same order share its key, so it goes once. */
const CALM_KEY = "calm";
const UNDO_ALL_KEY = "undoAll";

/**
 * After calming: each calmed group as it is now, with its own Undo or Resume, and what the calm hasn't reached yet.
 * Every control shows busy while its order is on the way (`orders`).
 */
function Calmed({ calm, alert, groups, canAct, online, orders }: { readonly calm: CalmState; readonly alert: Alert | undefined; readonly groups: ReadonlyArray<GroupTotals>; readonly canAct: boolean; readonly online: boolean; readonly orders: Pending }) {
  const remote = useRemote();
  const navigation = useNavigation<Nav>();
  const cores = useCores();
  const since = formatClock(calm.at);
  const pending = notCalmedYet(calm, alert);
  const retry = alert === undefined ? [] : calm.groups.filter((group) => group.refused > 0);
  const calmThese = (done: string, group: string | null, label = "Calm these") =>
    canAct && alert !== undefined
      ? { kind: "custom" as const, node: <TextAction label={label} spoken={group === null ? undefined : `${group}, ${label.toLowerCase()}`} busy={orders.busy(CALM_KEY)} onPress={() => orders.run(CALM_KEY, () => send(remote, { _tag: "CalmDown", alertId: alert.id }, done))} /> }
      : { kind: "none" as const };
  const total = calm.groups.reduce((sum, group) => sum + group.count, 0);
  const undoGroup = (group: ProcessGroupId, word: string) => orders.run(`undo:${group}`, () => send(remote, { _tag: "UndoCalm", target: { _tag: "Group", group } }, `${GROUP[group].name}: ${word === "Resume" ? "resumed" : "back to normal priority"}`));
  return (
    <>
      {alert !== undefined && calm.fresh.length > 0 ? (
        <Section title={`New since ${since}`}>
          {calm.fresh.map((fresh) => (
            <Row
              key={fresh.group}
              icon={GROUP[fresh.group].icon}
              title={GROUP[fresh.group].name}
              detail={`${String(fresh.count)} started after ${since} · ${gb(fresh.memoryBytes)}`}
              trailing={calmThese("Calmed the new ones too", GROUP[fresh.group].name)}
            />
          ))}
        </Section>
      ) : null}
      {pending.length > 0 ? (
        <Section title="Not calmed yet">
          {pending.map((entry) => {
            const detail = runningLine(totalsOf(groups, entry.group), cores, sortOf(alert));
            return (
              <Row
                key={`${entry.group}-${entry.action}`}
                icon={GROUP[entry.group].icon}
                title={GROUP[entry.group].name}
                detail={detail === "" ? undefined : detail}
                trailing={calmThese(`${GROUP[entry.group].name}: calmed`, GROUP[entry.group].name)}
                onPress={() => navigation.navigate("Group", { group: entry.group, sortBy: sortOf(alert) })}
              />
            );
          })}
        </Section>
      ) : null}
      <Section title={alert === undefined ? "Still calmed" : `Calmed at ${since}`} action={total > 0 ? `${String(total)} process${total === 1 ? "" : "es"}` : undefined} onAction={() => navigation.navigate("Calmed")}>
        {calm.groups.map((group) => {
          const detail =
            group.action === "pause"
              ? `${String(group.count)} paused${group.refused > 0 ? ` · macOS refused ${String(group.refused)}` : ""} · ${gb(group.memoryBytes)}`
              : group.refused > 0
                ? `${String(group.count)} of ${String(group.count + group.refused)} slowed · macOS refused ${String(group.refused)}`
                : `${String(group.count)} slowed · now ${cpu(group.cpuPercent, cores)} · ${gb(group.memoryBytes)}`;
          const word = UNDO_WORD[group.action];
          return (
            <Row
              key={`${group.group}-${group.action}`}
              icon={group.action === "pause" ? "pause" : "hourglassMedium"}
              title={GROUP[group.group].name}
              detail={detail}
              detailTone={STATE[group.action].tone}
              trailing={canAct && group.count > 0 ? { kind: "custom", node: <TextAction label={word} busy={orders.busy(`undo:${group.group}`)} onPress={() => undoGroup(group.group, word)} /> } : { kind: "none" }}
            />
          );
        })}
      </Section>
      {retry.length > 0 ? (
        <Section title="macOS refused">
          {retry.map((group) => (
            <Row
              key={`${group.group}-${group.action}`}
              icon="shieldCheck"
              title={GROUP[group.group].name}
              detail={`${String(group.refused)} not ${group.action === "pause" ? "paused" : "slowed"}`}
              trailing={calmThese(`${GROUP[group.group].name}: tried again`, GROUP[group.group].name, "Try again")}
            />
          ))}
        </Section>
      ) : null}
      {canAct && total > 0 ? <UndoAll orders={orders} /> : null}
      <Note>{alert === undefined ? "They stay calmed until you undo" : "Already calmed. If something new starts using your Mac, you can calm that too."}</Note>
      {alert === undefined || !online ? null : (
        <Section title="Still not enough?">
          <QuitAnApp sortBy={sortOf(alert)} />
        </Section>
      )}
    </>
  );
}

/** Puts every calmed process back to normal; busy while the order is on the way. */
function UndoAll({ orders }: { readonly orders: Pending }) {
  const remote = useRemote();
  return <Button type="secondary" label="Undo all" busy={orders.busy(UNDO_ALL_KEY)} onPress={() => orders.run(UNDO_ALL_KEY, () => send(remote, UNDO_ALL.command, UNDO_ALL.done))} />;
}

/**
 * Opens Apps on the Alerts stack, sorted by what the alert is about, so Back returns here. Alerts and a group's list
 * both end with it, only while the Mac is reachable. Without the destructive scope it says quitting is off.
 */
export function QuitAnApp({ sortBy }: { readonly sortBy: SortBy }) {
  const navigation = useNavigation<Nav>();
  const access = useAccess();
  return <Row icon="appWindow" title="Quit an app" detail={access.destructive ? "Pick what to close" : "Quitting is off for this phone"} trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Apps", { sortBy })} />;
}

/** A process group as every group row reads: "25 running" under its name, its usage on the right, opening the group. */
function GroupRow({ group, totals, sortBy }: { readonly group: ProcessGroupId; readonly totals: GroupTotals | undefined; readonly sortBy: SortBy }) {
  const navigation = useNavigation<Nav>();
  const cores = useCores();
  return (
    <Row
      icon={GROUP[group].icon}
      title={GROUP[group].name}
      detail={totals === undefined ? undefined : `${String(totals.count)} running`}
      trailing={totals === undefined ? { kind: "chevron" } : { kind: "value", ...usage(totals, cores, sortBy) }}
      onPress={() => navigation.navigate("Group", { group, sortBy })}
    />
  );
}

/** Groups Calm it down doesn't touch, and why: one reason reads as one sentence, more keep their periods. */
function LeftAlone({ groups, touched, sortBy }: { readonly groups: ReadonlyArray<GroupTotals>; readonly touched: ReadonlySet<ProcessGroupId>; readonly sortBy: SortBy }) {
  const shown = groups.filter((group) => group.count > 0 && !touched.has(group.group)).sort((a, b) => b.memoryBytes - a.memoryBytes);
  if (shown.length === 0) return null;
  const reasons = [...new Set(shown.map((group) => LEFT_ALONE_REASON[group.group]).filter((reason) => reason !== undefined))];
  return (
    <>
      <Section title="Left alone">
        {shown.map((group) => (
          <GroupRow key={group.group} group={group.group} totals={group} sortBy={sortBy} />
        ))}
      </Section>
      {reasons.length === 0 ? null : <Note>{reasons.length > 1 ? reasons.map((reason) => `${reason}.`).join(" ") : reasons.join("")}</Note>}
    </>
  );
}

function Usage({ groups }: { readonly groups: ReadonlyArray<GroupTotals> }) {
  const shown = groups.filter((group) => group.count > 0).sort((a, b) => b.cpuPercent - a.cpuPercent);
  if (shown.length === 0) return null;
  return (
    <Section title="Using your Mac">
      {shown.map((group) => (
        <GroupRow key={group.group} group={group.group} totals={group} sortBy="cpu" />
      ))}
    </Section>
  );
}

const DAY_MS = 86_400_000;

const startOfDay = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** Nothing for today, "Yesterday", or the date: what goes before a time that isn't today's. */
const dayOf = (at: number, now: number): string => {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
  if (days <= 0) return "";
  return days === 1 ? "Yesterday" : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
};

/** "7:05 to 8:01 PM": the start drops its AM or PM when the end has the same one. */
const spanOf = (from: number, to: number): string => {
  const start = formatClock(from);
  const end = formatClock(to);
  const cut = end.search(/\s\D+$/);
  const suffix = cut === -1 ? "" : end.slice(cut);
  return `${suffix !== "" && start.endsWith(suffix) ? start.slice(0, -suffix.length) : start} to ${end}`;
};

/** When an alert ran: "7:05 to 8:01 PM" today, "Yesterday 7:05 to 8:01 PM" or "Dec 18 7:05 to 8:01 PM" before. */
const whenOf = (from: number, to: number, now: number): string => {
  const day = dayOf(from, now);
  return `${day === "" ? "" : `${day} `}${spanOf(from, to)}`;
};

/** How many earlier alerts show before "Show all". */
const EARLIER_SHOWN = 8;

/** Alerts that cleared, newest first: the first 8, and "Show all" expands the rest in place. */
function Earlier() {
  const entries = useStore(useRemote().events.log).filter((entry) => entry.clearedAt !== null);
  const now = useNow(60_000);
  const [all, setAll] = useState(false);
  if (entries.length === 0) return null;
  const more = !all && entries.length > EARLIER_SHOWN;
  return (
    <Section title="Earlier" action={more ? `Show all ${String(entries.length)}` : undefined} onAction={() => setAll(true)}>
      {(all ? entries : entries.slice(0, EARLIER_SHOWN)).map((entry) => (
        <Row key={entry.id} icon="checkCircle" title={alertTitle(entry)} detail={`${entry.summary} · ${whenOf(entry.raisedAt, entry.clearedAt ?? entry.raisedAt, now)}`} />
      ))}
    </Section>
  );
}


/**
 * What's wrong on the Mac now, the plan or what was calmed, what is left alone, then what happened earlier, the way to
 * Paused and slowed while anything is, and the way to Alert rules. Offline it shows only what the Mac last said.
 */
export function AlertsScreen() {
  const remote = useRemote();
  const navigation = useNavigation<Nav>();
  const access = useAccess();
  const orders = usePending();
  const online = useConnection(isReady);
  const lastHeard = useStore(remote.live.readingAt);
  const reach = useReach();
  const now = useNow(60_000);
  const events = useStore(remote.events.alerts);
  const watch = useGuard();
  const guard = watch.state;
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    void watch.retry().then(() => setRefreshing(false));
  };
  const open = guard?.active ?? events;
  const top = open.find((alert) => alert.severity === "critical") ?? open[0];
  const others = open.filter((alert) => alert !== top);
  const reported = guard?.calm ?? null;
  const calm = calmedAny(reported) ? reported : null;
  const refusedAll = calm === null ? (reported?.groups.reduce((sum, group) => sum + group.refused, 0) ?? 0) : 0;
  const groups = guard?.groups ?? top?.groups ?? [];
  const watching = guard?.settings.enabled !== false;
  // The switch as the Mac last reported it, so offline the Alert rules row keeps its value, dimmed.
  const [kept, setKept] = useState<boolean | null>(null);
  if (guard !== null && guard.settings.enabled !== kept) setKept(guard.settings.enabled);
  const touched = new Set<ProcessGroupId>([...(calm?.groups.map((group) => group.group) ?? []), ...(top?.plan.groups?.map((group) => group.group) ?? [])]);
  const swap = byteItem("Memory on disk", guard?.swapUsedBytes, "fixed");
  const swapText = swap.unit === undefined ? swap.value : `${swap.value} ${swap.unit}`;
  // From the same list Paused and slowed reads, so the two always agree; by hand or by a calm, alert or not.
  const pausedCount = usePausedCount(guard?.calm ?? null);

  const status = () => {
    // Offline, an alert from before the drop is only what the Mac last said, never a live one, so it carries its age.
    if (!online) return top === undefined ? null : <Status icon="warningCircle" tone={top.severity === "critical" ? "error" : "warning"} dim title={alertTitle(top)} detail={`${top.summary} · last seen ${ago(lastHeard ?? top.raisedAt, now)}`} />;
    if (top === undefined && guard === null) return <Waiting key={watch.attempt} label="Loading alerts" onRetry={() => void watch.retry()} />;
    if (top === undefined) {
      const detail = guard === null ? undefined : `Memory ${PRESSURE[guard.pressure].word.toLowerCase()} · ${swapText} on disk`;
      return <Status icon="checkCircle" tone="success" title="All clear" detail={watching ? detail : "Alerts are off in Alert rules"} />;
    }
    if (calm !== null) return <Status icon="warningCircle" tone="warning" title={`Calmed · ${alertTitle(top)}`} detail={`${top.summary} · calmed ${formatClock(calm.at)}. It clears on its own once your Mac settles.`} />;
    return <Status icon="warningCircle" tone={top.severity === "critical" ? "error" : "warning"} title={alertTitle(top)} detail={`${top.summary} · since ${formatClock(top.raisedAt)}`} />;
  };

  return (
    <Screen refresh={{ refreshing, onRefresh: refresh, enabled: online }}>
      {reach}
      {status()}
      {calm !== null ? (
        <Calmed calm={calm} alert={top} groups={groups} canAct={access.operate} online={online} orders={orders} />
      ) : guard?.calmApplied === true ? (
        <>
          <Section title="Calmed">
            <Row icon="hourglassMedium" title="Some processes run at a lower priority" detail="Your Mac's Vitals is older and doesn't say which. Update it for the details." />
          </Section>
          {access.operate ? <UndoAll orders={orders} /> : null}
        </>
      ) : top === undefined ? null : (
        <Plan alert={top} groups={groups} refused={refusedAll} canAct={access.operate} canQuit={access.destructive} online={online} />
      )}
      {others.length === 0 ? null : (
        <Section title="Also">
          {others.map((alert) => {
            const group = RULE_GROUP[alert.rule];
            return (
              <Row
                key={alert.id}
                icon="warningCircle"
                title={alertTitle(alert)}
                detail={alert.summary}
                disabled={!online}
                trailing={{ kind: "value", text: formatClock(alert.raisedAt) }}
                onPress={group === undefined ? undefined : () => navigation.navigate("Group", { group, sortBy: sortOf(alert) })}
              />
            );
          })}
        </Section>
      )}
      {!online || top === undefined || (calm === null && (top.plan.groups === undefined || top.plan.actions.length === 0)) ? null : <LeftAlone groups={groups} touched={touched} sortBy={sortOf(top)} />}
      {guard === null ? null : (
        <Section title="Right now">
          <Stats items={[{ key: "Memory pressure", value: PRESSURE[guard.pressure].word, tone: PRESSURE[guard.pressure].tone }, { key: "Heat", value: HEAT[guard.thermal].word, tone: HEAT[guard.thermal].tone }, swap]} />
        </Section>
      )}
      {top === undefined && calm === null && guard !== null ? <Usage groups={groups} /> : null}
      <Earlier />
      <Section>
        {guard === null || pausedCount === null || pausedCount === 0 ? null : <Row icon="pause" title="Paused and slowed" trailing={{ kind: "value", text: String(pausedCount) }} onPress={() => navigation.navigate("Calmed")} />}
        <Row icon="slidersHorizontal" title="Alert rules" trailing={kept === null ? { kind: "chevron" } : { kind: "value", text: kept ? "On" : "Off", tone: guard === null ? "textStale" : undefined }} onPress={() => navigation.navigate("AlertRules")} />
      </Section>
    </Screen>
  );
}
