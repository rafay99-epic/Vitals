import { type ReactNode, useEffect } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, type IconName } from "../kit/Icon.tsx";
import { Txt } from "../kit/Text.tsx";
import type { StatusTone } from "../kit/parts.tsx";
import { type Theme, useTheme } from "../kit/theme.ts";

const ios = Platform.OS === "ios";

/** Android's back button runs `onBack` while the page is up. */
export const useHardwareBack = (onBack: (() => void) | undefined) => {
  useEffect(() => {
    if (onBack === undefined) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);
};

/**
 * One full-screen onboarding page: an optional back button, scrolling content, and the actions
 * pinned at the bottom above the home indicator. Every onboarding and pairing screen uses it.
 */
export function Page({ children, footer, onBack, center = false }: { readonly children: ReactNode; readonly footer?: ReactNode; readonly onBack?: (() => void) | undefined; readonly center?: boolean }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  useHardwareBack(onBack);
  // On the footer, not the outer view: KeyboardAvoidingView sets its own bottom padding and would drop this one.
  const bottom = { paddingBottom: Math.max(insets.bottom, 16) };
  const contentBottom = { paddingBottom: styles.content.paddingBottom + bottom.paddingBottom };
  return (
    <KeyboardAvoidingView behavior={ios ? "padding" : undefined} style={[styles.fill, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <View style={styles.bar}>
        {onBack === undefined ? null : (
          <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={({ pressed }) => [styles.back, { backgroundColor: pressed ? theme.surface : "transparent" }]}>
            <Icon name="arrowLeft" size={22} color={theme.text} />
          </Pressable>
        )}
      </View>
      <ScrollView style={styles.fill} contentContainerStyle={[styles.content, center ? styles.center : null, footer === undefined ? contentBottom : null]} keyboardShouldPersistTaps="handled" alwaysBounceVertical={false}>
        {children}
      </ScrollView>
      {footer === undefined ? null : <View style={[styles.footer, bottom]}>{footer}</View>}
    </KeyboardAvoidingView>
  );
}

/** The step, a large title and one short explainer, at the top of a page. */
export function Headline({ step, title, detail }: { readonly step?: string | undefined; readonly title: string; readonly detail?: string | undefined }) {
  return (
    <View style={styles.headline}>
      {step === undefined ? null : <Txt variant="caption" tone="brandText">{step}</Txt>}
      <Txt variant="hero" accessibilityRole="header">{title}</Txt>
      {detail === undefined ? null : <Txt tone="text2">{detail}</Txt>}
    </View>
  );
}

type OutcomeTone = Exclude<StatusTone, "info">;

const badgeColors = (theme: Theme, tone: OutcomeTone): { readonly bg: string; readonly fg: string } => {
  switch (tone) {
    case "neutral": return { bg: theme.surface2, fg: theme.text2 };
    case "success": return { bg: theme.brandSubtle, fg: theme.brandText };
    case "warning": return { bg: theme.warningSubtle, fg: theme.warning };
    case "error": return { bg: theme.errorSubtle, fg: theme.error };
  }
};

/** A centered outcome: a round badge, a title, a few lines, and the page's actions. Success, every failure and each ask use it; `step` shows where it sits in pairing. */
export function Outcome({ icon, tone, step, title, body, footer, onBack }: { readonly icon: IconName; readonly tone: OutcomeTone; readonly step?: string | undefined; readonly title: string; readonly body: string; readonly footer: ReactNode; readonly onBack?: (() => void) | undefined }) {
  const theme = useTheme();
  const colors = badgeColors(theme, tone);
  return (
    <Page center footer={footer} onBack={onBack}>
      <View style={styles.outcome} accessibilityLiveRegion="polite">
        <View style={[styles.badge, { backgroundColor: colors.bg }]}>
          <Icon name={icon} size={36} color={colors.fg} />
        </View>
        {step === undefined ? null : <Txt variant="caption" tone="brandText">{step}</Txt>}
        <Txt variant="title" align="center" accessibilityRole="header" style={styles.outcomeTitle}>{title}</Txt>
        <Txt variant="callout" tone="text2" align="center">{body}</Txt>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { height: 44, paddingHorizontal: 8, flexDirection: "row", alignItems: "center" },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 24 },
  center: { flexGrow: 1, justifyContent: "center" },
  footer: { paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  headline: { gap: 8 },
  outcome: { alignItems: "center", gap: 12, paddingHorizontal: 16 },
  badge: { width: 80, height: 80, borderRadius: 40, alignItems: "center", justifyContent: "center", marginBottom: 8 },
  outcomeTitle: { fontSize: 24, lineHeight: 30, fontWeight: "700" },
});
