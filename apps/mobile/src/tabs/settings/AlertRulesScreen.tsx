import { isReady, useConnection } from "@vitals/app/state/useVitals.ts";
import type { GuardRule, GuardRuleKind } from "@vitals/contracts";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Choice, Empty, List, MORE_SIZE, Note, Row, Screen, Section, Waiting } from "../../kit/parts.tsx";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { Txt } from "../../kit/Text.tsx";
import { toast } from "../../kit/toast.tsx";
import { ALERT_TITLE, MEMORY_TIGHT, useAccess } from "../../lib/remote.ts";
import { HEAT, PRESSURE } from "../../lib/words.ts";
import { Reach } from "../../Reach.tsx";
import { GROUP } from "../alerts/groups.ts";
import { type Edit, type Guard, useGuard } from "../alerts/guard.ts";

/** A setting's preset values and how each reads. A value the Mac holds that isn't a preset is shown as it is, never rounded to one. */
type Scale = { readonly values: ReadonlyArray<number>; readonly label: (value: number) => string };

/** A level's name. One set between two levels fires at the higher, so it reads as that one. */
const named = (names: Readonly<Record<number, string>>) => (value: number): string => names[Math.ceil(value)] ?? `Level ${String(value)}`;
const orMore = (value: number): string => `${String(value)} or more`;

const plural = (count: number, unit: string): string => `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
const duration = (seconds: number): string => {
  if (seconds === 0) return "At once";
  if (seconds % 3600 === 0) return plural(seconds / 3600, "hour");
  if (seconds % 60 === 0) return plural(seconds / 60, "minute");
  return plural(seconds, "second");
};

const memoryLevel = named({ 1: PRESSURE.warning.word, 2: PRESSURE.critical.word });
const heatLevel = named({ 1: HEAT.fair.word, 2: HEAT.serious.word, 3: HEAT.critical.word });

/** Per rule: the sheet's question, its presets, and `watches`, what the rule watches for at a limit ("When 8 or more AI agents run"). */
const LIMITS: Record<GuardRuleKind, { readonly question: string; readonly scale: Scale; readonly watches: (value: number) => string }> = {
  memoryPressure: { question: "When memory is", scale: { values: [1, 2], label: memoryLevel }, watches: (level) => `When memory is ${memoryLevel(level).toLowerCase()}` },
  swapGrowth: { question: "When memory on disk is above", scale: { values: [2, 4, 8, 16], label: (gb) => `${String(gb)} GB and growing` }, watches: (gb) => `When memory on disk is above ${String(gb)} GB and growing` },
  cpuSaturated: { question: "When CPU is above", scale: { values: [80, 90, 95], label: (percent) => `${String(percent)}%` }, watches: (percent) => `When CPU is above ${String(percent)}%` },
  agentOverload: { question: `When this many ${GROUP.agents.name} run`, scale: { values: [4, 6, 8, 12, 16], label: orMore }, watches: (count) => `When ${orMore(count)} ${GROUP.agents.name} run` },
  emulatorStack: { question: `When this many ${GROUP.emulators.name.toLowerCase()} run under pressure`, scale: { values: [2, 3, 4], label: orMore }, watches: (count) => `When ${orMore(count)} ${GROUP.emulators.name.toLowerCase()} run under pressure` },
  thermal: { question: "When your Mac is", scale: { values: [2, 3], label: heatLevel }, watches: (level) => `When your Mac is ${heatLevel(level).toLowerCase()}` },
};

const HOLDS: Scale = { values: [0, 30, 60, 120, 300], label: duration };

const REMIND: Scale = { values: [900, 1800, 3600, 10800], label: duration };

/** The presets, plus the current value in order when it isn't one. */
const choices = (scale: Scale, current: number): ReadonlyArray<number> => (scale.values.includes(current) ? scale.values : [...scale.values, current].sort((a, b) => a - b));

/** A hold as it reads after "for": "a minute" for one of a unit, else the preset's own words ("30 seconds"). */
const span = (seconds: number): string => {
  const words = duration(seconds);
  return words.startsWith("1 ") ? `${words.endsWith("hour") ? "an" : "a"} ${words.slice(2)}` : words;
};

/** One sentence per rule, starting with what it watches: "When memory is tight for 30 seconds", "When CPU is above 90%, right away". */
const summary = (rule: GuardRule): string => `${LIMITS[rule.kind].watches(rule.threshold)}${rule.holdSeconds === 0 ? ", right away" : ` for ${span(rule.holdSeconds)}`}`;

/** The memory rule set to fire at Tight is named for that; every other rule keeps its alert's name. */
const ruleTitle = (rule: GuardRule): string => (rule.kind === "memoryPressure" && rule.threshold === 1 ? MEMORY_TIGHT : ALERT_TITLE[rule.kind]);

const withRule = (kind: GuardRuleKind, change: Partial<GuardRule>): Edit => (settings) => ({ ...settings, rules: settings.rules.map((rule) => (rule.kind === kind ? { ...rule, ...change } : rule)) });

/**
 * Turns a rule on or off (its switch is labelled with its name, its summary under it) and picks its limit and how long
 * it has to last. Saves on each tap; the sheet stays so all can be set, and
 * goes back to what the Mac holds when a change didn't save.
 */
const ruleSheet = (kind: GuardRuleKind, update: Guard["update"], initial: GuardRule) =>
  function RuleSheet() {
    const [rule, setRule] = useState(initial);
    const pick = (change: Partial<GuardRule>) => {
      setRule((current) => ({ ...current, ...change }));
      update(withRule(kind, change), (held) => setRule((current) => held.rules.find((entry) => entry.kind === kind) ?? current));
    };
    return (
      <>
        <Row title={ruleTitle(rule)} detail={summary(rule)} trailing={{ kind: "switch", on: rule.enabled, onChange: (enabled) => pick({ enabled }) }} />
        <Txt variant="label" tone="text2">{LIMITS[kind].question}</Txt>
        <List inset={0}>
          {choices(LIMITS[kind].scale, rule.threshold).map((value) => (
            <Choice key={value} label={LIMITS[kind].scale.label(value)} on={rule.threshold === value} onPress={() => pick({ threshold: value })} />
          ))}
        </List>
        <Txt variant="label" tone="text2">For at least</Txt>
        <List inset={0}>
          {choices(HOLDS, rule.holdSeconds).map((value) => (
            <Choice key={value} label={HOLDS.label(value)} on={rule.holdSeconds === value} onPress={() => pick({ holdSeconds: value })} />
          ))}
        </List>
        <SheetActions>
          <SheetCancel label="Done" />
        </SheetActions>
      </>
    );
  };

const remindSheet = (update: Guard["update"], current: number) =>
  function RemindSheet() {
    return (
      <>
        <SheetTitle title="Remind again after" detail="How long an alert stays quiet before it can fire again" />
        <List inset={0}>
          {choices(REMIND, current).map((value) => (
            <Choice
              key={value}
              label={REMIND.label(value)}
              on={current === value}
              onPress={() => {
                update((settings) => ({ ...settings, cooldownSeconds: value }));
                sheet.close();
              }}
            />
          ))}
        </List>
        <SheetActions>
          <SheetCancel />
        </SheetActions>
      </>
    );
  };

/** The overheat rule's value, with the empty width of the other rules' dots after it, so the right edges line up. */
function OnYourMac() {
  return (
    <View style={styles.onYourMac}>
      <Txt tone="text3" lines={1}>On your Mac</Txt>
      <View style={styles.markSlot} />
    </View>
  );
}

/** Which problems raise an alert, at what limit, and how often. Saved on the Mac, so every paired phone shares them. */
export function AlertRulesScreen() {
  const access = useAccess();
  const { state, fresh, update, retry, attempt } = useGuard();
  const online = useConnection(isReady);
  if (state === null) {
    return (
      <Screen>
        <Reach />
        {online ? <Waiting key={attempt} onRetry={() => void retry()} /> : <Empty icon="slidersHorizontal" title="Alert rules come back with your Mac" />}
      </Screen>
    );
  }
  const settings = state.settings;
  const locked = !access.operate || !fresh;
  // The switch is shared by every paired phone, so turning it off says so and offers the way back.
  const watch = (enabled: boolean) => {
    update((latest) => ({ ...latest, enabled }));
    if (!enabled) toast.show("Alerts are off for every paired phone", { action: "Undo", onAction: () => update((latest) => ({ ...latest, enabled: true })) });
  };
  // Every rule keeps its place in the Mac's order; one that is off says "Off" on the right and opens its sheet to turn it back on.
  const row = (rule: GuardRule) => (
    <Row
      key={rule.kind}
      title={ruleTitle(rule)}
      detail={summary(rule)}
      disabled={locked || !settings.enabled}
      trailing={rule.enabled ? { kind: "more" } : { kind: "value", text: "Off", more: true }}
      onPress={() => sheet.open(ruleSheet(rule.kind, update, rule))}
    />
  );
  return (
    <Screen>
      <Section>
        <Row
          title="Watch your Mac"
          detail={settings.enabled ? "Alerts and calming are on" : "Off: no alerts, no calming"}
          disabled={locked}
          trailing={{ kind: "switch", on: settings.enabled, onChange: watch }}
        />
      </Section>
      <Section title="Tell me when">
        {settings.rules.map(row)}
        <Row title={ALERT_TITLE.overheat} detail="When your Mac passes its heat limit" trailing={{ kind: "custom", node: <OnYourMac /> }} />
      </Section>
      <Section title="Reminders">
        <Row title="Remind again after" disabled={locked || !settings.enabled} trailing={{ kind: "value", text: REMIND.label(settings.cooldownSeconds), more: true }} onPress={() => sheet.open(remindSheet(update, settings.cooldownSeconds))} />
      </Section>
      {access.operate ? <Note>Saved on your Mac and shared by every paired phone</Note> : <Note>This phone can only watch. Turn on control for it in Vitals on your Mac to change these.</Note>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The kit Row's gap between a value and its mark, and the width of its dots.
  onYourMac: { flexDirection: "row", alignItems: "center", gap: 14 },
  markSlot: { width: MORE_SIZE },
});
