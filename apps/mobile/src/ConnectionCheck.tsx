import { sessions } from "@vitals/app/connection/session.ts";
import { useSession } from "@vitals/app/connection/useRemote.ts";
import { journal } from "@vitals/app/state/journal.ts";
import { CLIENT_VERSION } from "@vitals/app/state/remote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { Store } from "@vitals/client-runtime";
import { useEffect } from "react";
import { ActivityIndicator, Linking, Modal, Platform, Pressable, ScrollView, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { IconName } from "./kit/Icon.tsx";
import { Txt } from "./kit/Text.tsx";
import { Banner, Button, Note, Row, Section } from "./kit/parts.tsx";
import { type Theme, useTheme } from "./kit/theme.ts";
import { connectionCheck, runCheck } from "./lib/check.ts";
import { type CheckRun, fixFor, LABELS, type Mark, reportOf } from "./lib/checkModel.ts";

const open = new Store(false);

/** Opens the connection check, which runs at once. */
export const openCheck = (): void => open.set(true);

const close = () => open.set(false);

const MARKS: Record<Mark, { readonly icon: IconName; readonly tint: (theme: Theme) => string; readonly said: string }> = {
  ok: { icon: "checkCircle", tint: (theme) => theme.success, said: "passed" },
  warn: { icon: "warningCircle", tint: (theme) => theme.warning, said: "passed with a warning" },
  failed: { icon: "xCircle", tint: (theme) => theme.error, said: "failed" },
  running: { icon: "hourglassMedium", tint: (theme) => theme.text3, said: "running" },
  waiting: { icon: "clock", tint: (theme) => theme.textDisabled, said: "waiting" },
  skipped: { icon: "clock", tint: (theme) => theme.textDisabled, said: "not run" },
};

const EARLIER = 12;

const time = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const ranFor = (run: CheckRun): string => (run.finishedAt === null ? "Checking" : `Ran at ${time(run.startedAt)} in ${((run.finishedAt - run.startedAt) / 1000).toFixed(1)} s`);

function Fix({ run }: { readonly run: CheckRun }) {
  const session = useSession();
  const fix = fixFor(run);
  if (run.finishedAt === null) return null;
  if (fix === null) return <Banner icon="checkCircle" tone="success" title="Every check passed" />;
  return (
    <>
      <Banner icon="warningCircle" tone="error" title={fix.title} detail={fix.detail} />
      {fix.action === "settings" ? <Button type="secondary" label="Open phone settings" onPress={() => void Linking.openSettings()} /> : null}
      {fix.action === "pair" && session.status === "paired" ? (
        <Button
          type="secondary"
          label="Pair again"
          onPress={() => {
            close();
            void sessions.forget();
          }}
        />
      ) : null}
    </>
  );
}

/** The connection check from Settings, Connection and from "Why?" under a pairing error. */
export function ConnectionCheck() {
  const visible = useStore(open);
  const run = useStore(connectionCheck);
  const lines = useStore(journal);
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (visible) void runCheck();
  }, [visible]);

  if (!visible) return null;
  const share = () => {
    if (run !== null) void Share.share({ message: reportOf(run, CLIENT_VERSION, journal.get()) });
  };
  const sheet = Platform.OS === "ios";
  return (
    <Modal animationType="slide" presentationStyle={sheet ? "pageSheet" : "fullScreen"} statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: sheet ? 0 : insets.top }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>
          <Txt variant="title" accessibilityRole="header">Connection check</Txt>
          <Pressable onPress={close} accessibilityRole="button" hitSlop={12}>
            <Txt variant="label" tone="brandText">Done</Txt>
          </Pressable>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 8 }}>
          <Note>{run === null ? "Checking" : ranFor(run)}</Note>
          {run === null ? null : (
            <Section>
              {run.steps.map((step) => {
                const mark = MARKS[step.mark];
                return (
                  <View key={step.id} accessible accessibilityLabel={`${LABELS[step.id]}, ${mark.said}${step.detail === null ? "" : `. ${step.detail}`}`}>
                    <Row
                      icon={mark.icon}
                      iconTone={mark.tint(theme)}
                      title={LABELS[step.id]}
                      titleTone={step.mark === "waiting" || step.mark === "skipped" ? "text3" : "text"}
                      detail={step.detail ?? undefined}
                      {...(step.mark === "running" ? { trailing: { kind: "custom", node: <ActivityIndicator color={theme.text3} /> } as const } : {})}
                    />
                  </View>
                );
              })}
            </Section>
          )}
          {run === null ? null : <Fix run={run} />}
          <View style={{ gap: 8, paddingTop: 8 }}>
            <Button label="Check again" disabled={run !== null && run.finishedAt === null} onPress={() => void runCheck()} />
            <Button type="secondary" label="Share report" disabled={run === null} onPress={share} />
          </View>
          <Section title="Earlier">
            {lines.length === 0 ? <Row title="Nothing logged yet" titleTone="text3" /> : null}
            {lines
              .slice(-EARLIER)
              .toReversed()
              .map((entry) => (
                <Row key={`${String(entry.at)}${entry.kind}${entry.text}`} title={entry.kind} detail={entry.text} trailing={{ kind: "value", text: time(entry.at) }} />
              ))}
          </Section>
        </ScrollView>
      </View>
    </Modal>
  );
}
