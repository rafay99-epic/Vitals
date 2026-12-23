import { type ReactNode, useEffect, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, type IconName } from "../kit/Icon.tsx";
import { Txt } from "../kit/Text.tsx";
import type { StatusTone } from "../kit/parts.tsx";
import { type Theme, useTheme } from "../kit/theme.ts";

const ios = Platform.OS === "ios";

/** Android back while a pairing is busy: taken, and nothing happens, as the back arrow is greyed then. */
export const ignoreBack = () => {};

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

/** How long the Mac gets to answer before the status says it is still being waited for. */
const SLOW_MS = 5000;

/** True once `asking` has held for 5 s; false as soon as it stops, and each new ask starts the 5 s over. */
export const useSlow = (asking: boolean): boolean => {
  const [round, setRound] = useState(0);
  const [wasAsking, setWasAsking] = useState(asking);
  const [slowRound, setSlowRound] = useState(-1);
  if (asking !== wasAsking) {
    setWasAsking(asking);
    if (asking) setRound(round + 1);
  }
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setSlowRound(round), SLOW_MS);
    return () => clearTimeout(timer);
  }, [asking, round]);
  return asking && slowRound === round;
};

/** What a pairing that the Mac hasn't answered for 5 s says. */
export const STILL_WAITING = "Still waiting for your Mac";

/** How tall the footer is above its bottom padding: 12 dp on top, the 50 dp primary, an 8 dp gap and the 48 dp secondary. */
export const FOOTER_HEIGHT = 118;

/**
 * One full-screen onboarding page: an optional back button, scrolling content, and the actions pinned at the bottom
 * above the home indicator. While `busy` (a pairing runs) the back arrow and Android back run `onCancel`, or, without
 * one, the arrow is greyed and neither does anything. The footer has the same two slots on every page, a 50 dp primary and a 48 dp secondary
 * (empty when a page has none), so the primary button sits at the same height on every step. The content fades in
 * once (180 ms) whenever `title`, the page's title, changes; the footer stays put.
 */
export function Page({ title, children, primary, secondary, onBack, onCancel, busy = false }: { readonly title: string; readonly children: ReactNode; readonly primary?: ReactNode; readonly secondary?: ReactNode; readonly onBack?: (() => void) | undefined; /** Stops the pairing that makes the page busy. */ readonly onCancel?: (() => void) | undefined; readonly busy?: boolean }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const back = busy ? onCancel : onBack;
  const locked = back === undefined;
  useHardwareBack(busy ? (onCancel ?? ignoreBack) : onBack);
  // On the footer, not the outer view: KeyboardAvoidingView sets its own bottom padding and would drop this one.
  const bottom = { paddingBottom: Math.max(insets.bottom, 16) };
  return (
    <KeyboardAvoidingView behavior={ios ? "padding" : undefined} style={[styles.fill, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <View style={styles.bar}>
        {onBack === undefined ? null : (
          <Pressable onPress={back} disabled={locked} accessibilityRole="button" accessibilityLabel={busy && !locked ? "Cancel pairing" : "Back"} accessibilityState={{ disabled: locked }} hitSlop={8} android_ripple={{ color: theme.selected, borderless: true, radius: 24 }} style={({ pressed }) => [styles.back, { opacity: pressed && ios ? 0.5 : 1 }]}>
            <Icon name="arrowLeft" size={22} color={locked ? theme.textDisabled : theme.text} />
          </Pressable>
        )}
      </View>
      <ScrollView style={styles.fill} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" alwaysBounceVertical={false}>
        <Animated.View key={title} entering={FadeIn.duration(180)} style={styles.stack}>
          {children}
        </Animated.View>
      </ScrollView>
      <View style={[styles.footer, bottom]}>
        <View style={styles.primary}>{primary}</View>
        <View style={styles.secondary}>{secondary}</View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** The icon above a title: drawn in its slot, or the slot kept empty so titles line up across pages. */
export type HeadIcon = { readonly name: IconName; readonly color: string };

/**
 * An icon slot, the step (in `text2`: brand means tappable), a large title and one short explainer, at the top of a page. The 40 dp icon slot and the
 * step line are kept even when empty, so the title sits at the same height on every page.
 */
export function Headline({ step, icon, title, detail }: { readonly step?: string | undefined; readonly icon?: HeadIcon | undefined; readonly title: string; readonly detail?: string | undefined }) {
  return (
    <View style={styles.headline}>
      <View style={styles.icon}>{icon === undefined ? null : <Icon name={icon.name} size={36} color={icon.color} />}</View>
      <View accessibilityElementsHidden={step === undefined} importantForAccessibility={step === undefined ? "no-hide-descendants" : "auto"}>
        <Txt variant="caption" tone="text2">{step ?? " "}</Txt>
      </View>
      <Txt variant="hero" accessibilityRole="header">{title}</Txt>
      {detail === undefined ? null : <Txt tone="text2">{detail}</Txt>}
    </View>
  );
}

type OutcomeTone = Exclude<StatusTone, "info">;

const toneColor = (theme: Theme, tone: OutcomeTone): string => {
  switch (tone) {
    case "neutral": return theme.text2;
    case "success": return theme.success;
    case "warning": return theme.warning;
    case "error": return theme.error;
  }
};

/**
 * An outcome: a bare icon in its tone, the step label, then the title and a few lines, and the page's actions.
 * It is a `Headline` with its icon, so nothing moves between pages. Success, every failure and each ask use it.
 * `children` sits under the text, for a way out that doesn't fit the two footer slots.
 */
export function Outcome({ icon, tone, step, title, body, primary, secondary, onBack, onCancel, busy = false, children }: { readonly icon: IconName; readonly tone: OutcomeTone; readonly step?: string | undefined; readonly title: string; readonly body: string; readonly primary: ReactNode; readonly secondary?: ReactNode; readonly onBack?: (() => void) | undefined; readonly onCancel?: (() => void) | undefined; readonly busy?: boolean; readonly children?: ReactNode }) {
  const theme = useTheme();
  return (
    <Page title={title} primary={primary} secondary={secondary} onBack={onBack} onCancel={onCancel} busy={busy}>
      <View accessibilityLiveRegion="polite">
        <Headline step={step} icon={{ name: icon, color: toneColor(theme, tone) }} title={title} detail={body} />
      </View>
      {children}
    </Page>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // 4 dp plus the arrow's 48 dp target puts the glyph where the native header draws its back arrow.
  bar: { height: 48, paddingHorizontal: 4, flexDirection: "row", alignItems: "center" },
  back: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  stack: { gap: 24 },
  // FOOTER_HEIGHT follows these numbers.
  footer: { paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  primary: { minHeight: 50, justifyContent: "center" },
  secondary: { minHeight: 48, justifyContent: "center" },
  headline: { gap: 8 },
  icon: { height: 40, justifyContent: "center" },
});
