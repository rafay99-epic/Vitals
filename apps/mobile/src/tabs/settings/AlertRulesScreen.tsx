import type { GuardRule, GuardRuleKind } from "@vitals/contracts";
import { useState } from "react";

import { Choice, List, Note, Row, Screen, Section } from "../../kit/parts.tsx";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { Txt } from "../../kit/Text.tsx";
import { ALERT_TITLE, useAccess } from "../../lib/remote.ts";
import { type Edit, useGuard } from "../alerts/guard.ts";

type Option = { readonly value: number; readonly label: string };

const LIMITS: Record<GuardRuleKind, { readonly question: string; readonly options: ReadonlyArray<Option> }> = {
  memoryPressure: { question: "When memory is", options: [{ value: 1, label: "Tight" }, { value: 2, label: "Full" }] },
  swapGrowth: { question: "When swap is above", options: [2, 4, 8, 16].map((gb) => ({ value: gb, label: `${String(gb)} GB and growing` })) },
  cpuSaturated: { question: "When CPU is above", options: [80, 90, 95].map((percent) => ({ value: percent, label: `${String(percent)}%` })) },
  agentOverload: { question: "When this many agents run", options: [4, 8, 12, 16].map((count) => ({ value: count, label: `${String(count)} or more` })) },
  emulatorStack: { question: "When this many emulators run under pressure", options: [2, 3, 4].map((count) => ({ value: count, label: `${String(count)} or more` })) },
  thermal: { question: "When the Mac is", options: [{ value: 2, label: "Hot" }, { value: 3, label: "Too hot" }] },
};

const HOLDS: ReadonlyArray<Option> = [
  { value: 0, label: "At once" },
  { value: 30, label: "30 seconds" },
  { value: 60, label: "1 minute" },
  { value: 120, label: "2 minutes" },
  { value: 300, label: "5 minutes" },
];

const REMIND: ReadonlyArray<Option> = [
  { value: 900, label: "15 minutes" },
  { value: 1800, label: "30 minutes" },
  { value: 3600, label: "1 hour" },
  { value: 10800, label: "3 hours" },
];

const nearest = (options: ReadonlyArray<Option>, value: number): Option => options.reduce((best, option) => (Math.abs(option.value - value) < Math.abs(best.value - value) ? option : best), options[0] ?? { value, label: String(value) });

const labelOf = (options: ReadonlyArray<Option>, value: number): string => options.find((option) => option.value === value)?.label ?? nearest(options, value).label;

const summary = (rule: GuardRule): string => `${LIMITS[rule.kind].question.replace(/^When /, "")} ${labelOf(LIMITS[rule.kind].options, rule.threshold).toLowerCase()}, ${labelOf(HOLDS, rule.holdSeconds).toLowerCase()}`;

const withRule = (kind: GuardRuleKind, change: Partial<GuardRule>): Edit => (settings) => ({ ...settings, rules: settings.rules.map((rule) => (rule.kind === kind ? { ...rule, ...change } : rule)) });

/** Picks a rule's limit and how long it has to last. Saves on each tap; the sheet stays so both can be set. */
const ruleSheet = (kind: GuardRuleKind, update: (edit: Edit) => void, initial: GuardRule) =>
  function RuleSheet() {
    const [rule, setRule] = useState(initial);
    const pick = (change: Partial<GuardRule>) => {
      setRule((current) => ({ ...current, ...change }));
      update(withRule(kind, change));
    };
    return (
      <>
        <SheetTitle title={ALERT_TITLE[kind]} />
        <Txt variant="label" tone="text2">{LIMITS[kind].question}</Txt>
        <List inset={0}>
          {LIMITS[kind].options.map((option) => (
            <Choice key={option.value} label={option.label} on={nearest(LIMITS[kind].options, rule.threshold).value === option.value} onPress={() => pick({ threshold: option.value })} />
          ))}
        </List>
        <Txt variant="label" tone="text2">For at least</Txt>
        <List inset={0}>
          {HOLDS.map((option) => (
            <Choice key={option.value} label={option.label} on={nearest(HOLDS, rule.holdSeconds).value === option.value} onPress={() => pick({ holdSeconds: option.value })} />
          ))}
        </List>
        <SheetActions>
          <SheetCancel label="Done" />
        </SheetActions>
      </>
    );
  };

const remindSheet = (update: (edit: Edit) => void, current: number) =>
  function RemindSheet() {
    return (
      <>
        <SheetTitle title="Remind again after" detail="How long an alert stays quiet before it can fire again" />
        <List inset={0}>
          {REMIND.map((option) => (
            <Choice
              key={option.value}
              label={option.label}
              on={nearest(REMIND, current).value === option.value}
              onPress={() => {
                update((settings) => ({ ...settings, cooldownSeconds: option.value }));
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

/** Which problems raise an alert, at what limit, and how often. Saved on the Mac, so every paired phone shares them. */
export function AlertRulesScreen() {
  const access = useAccess();
  const { state, fresh, update } = useGuard();
  if (state === null) {
    return (
      <Screen>
        <Section>
          <Row title="Reading the rules" detail="They load once the Mac is connected" titleTone="text3" />
        </Section>
      </Screen>
    );
  }
  const settings = state.settings;
  const locked = !access.operate || !fresh;
  return (
    <Screen>
      <Section>
        <Row
          icon="bellRinging"
          title="Watch this Mac"
          detail={settings.enabled ? "Alerts and calming are on" : "Off: no alerts, no calming"}
          disabled={locked}
          trailing={{ kind: "switch", on: settings.enabled, onChange: (enabled) => update((latest) => ({ ...latest, enabled })) }}
        />
      </Section>
      <Section title="Tell me when">
        {settings.rules.map((rule) => (
          <Row
            key={rule.kind}
            title={ALERT_TITLE[rule.kind]}
            detail={summary(rule)}
            disabled={locked || !settings.enabled}
            trailing={{ kind: "switch", on: rule.enabled, onChange: (enabled) => update(withRule(rule.kind, { enabled })) }}
            onPress={() => sheet.open(ruleSheet(rule.kind, update, rule))}
          />
        ))}
        <Row title={ALERT_TITLE.overheat} detail="Limit and switch live in Vitals on the Mac" trailing={{ kind: "value", text: "On Mac" }} />
      </Section>
      <Section>
        <Row title="Remind again after" disabled={locked || !settings.enabled} trailing={{ kind: "value", text: labelOf(REMIND, settings.cooldownSeconds) }} onPress={() => sheet.open(remindSheet(update, settings.cooldownSeconds))} />
      </Section>
      {access.operate ? <Note>Tap a rule to change its limit. Rules are saved on the Mac and shared by every paired phone.</Note> : <Note>This phone can only watch. Turn on control for it in Vitals on the Mac to change rules.</Note>}
    </Screen>
  );
}
