import { Store } from "@vitals/client-runtime";
import { useStore } from "@vitals/app/state/useStore.ts";
import { type ReactNode, useEffect } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, { Easing, FadeOut, SlideInDown, SlideInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "./Icon.tsx";
import { Txt } from "./Text.tsx";
import { radius, themes, useTheme } from "./theme.ts";

export type ToastTone = "ok" | "bad";

type Message = {
  readonly id: number;
  readonly text: string;
  readonly tone: ToastTone;
  readonly action: { readonly label: string; readonly run: () => void } | null;
};

export type ToastOptions = {
  readonly tone?: ToastTone;
  readonly action?: string;
  readonly onAction?: () => void;
};

const HOLD_MS = 3200;
const ACTION_HOLD_MS = 8000;
const ease = Easing.bezier(0.2, 0.9, 0.3, 1);

const current = new Store<Message | null>(null);

/** How tall the pinned strips above the tabs are right now, so scrolling screens can end above them. */
export const pinnedHeight = new Store<number>(0);
let nextId = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

/** One message at a time, dropping in under the status bar. Every action with no other visible result ends here. */
export const toast = {
  show(text: string, options: ToastOptions = {}): void {
    const action = options.action !== undefined && options.onAction !== undefined ? { label: options.action, run: options.onAction } : null;
    const message: Message = { id: ++nextId, text, tone: options.tone ?? "ok", action };
    current.set(message);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      if (current.get() === message) current.set(null);
    }, action === null ? HOLD_MS : ACTION_HOLD_MS);
  },
  hide(): void {
    current.set(null);
  },
};

/** The native header's height under the status bar: toasts drop in below it so they never cover Back or a title. */
const HEADER = Platform.OS === "ios" ? 44 : 64;

/** Height the native tab bar takes above the bottom safe-area inset. */
export const TAB_BAR = Platform.OS === "ios" ? 74 : 80;

/**
 * Transient toasts at the top, where they never cover the tab bar or the transfer bar;
 * `pinned` strips (transfers, countdowns) stay at the bottom above the tabs while work is under way.
 */
export function ToastHost({ pinned }: { readonly pinned?: ReactNode }) {
  const message = useStore(current);
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  useEffect(
    () => () => {
      if (timer !== null) clearTimeout(timer);
      current.set(null);
    },
    [],
  );
  const bad = message?.tone === "bad";
  // A toast is always a dark surface: raised grey on the black page, black on the white one.
  const dark = theme.scheme === "dark";
  const tone = themes.dark;
  const surface = dark ? tone.toast : tone.bg;
  return (
    <>
      {message === null ? null : (
        <View pointerEvents="box-none" style={[styles.top, { top: insets.top + HEADER + 6 }]}>
          <Animated.View
            key={message.id}
            entering={SlideInUp.duration(260).easing(ease)}
            exiting={FadeOut.duration(160)}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={[styles.toast, { backgroundColor: surface, borderColor: dark ? tone.line2 : surface }]}
          >
            <Pressable onPress={toast.hide} accessibilityRole="button" accessibilityLabel={message.text} style={styles.body}>
              <Icon name={bad ? "warningCircle" : "checkCircle"} size={20} color={bad ? tone.error : tone.brand} />
              <Txt variant="label" lines={3} style={{ color: tone.text, flex: 1 }}>{message.text}</Txt>
            </Pressable>
            {message.action === null ? null : (
              <Pressable
                hitSlop={14}
                accessibilityRole="button"
                onPress={() => {
                  const run = message.action?.run;
                  current.set(null);
                  run?.();
                }}
                style={styles.action}
              >
                <Txt variant="label" style={{ color: tone.brandText }}>{message.action.label}</Txt>
              </Pressable>
            )}
          </Animated.View>
        </View>
      )}
      <View pointerEvents="box-none" onLayout={(event) => pinnedHeight.set(Math.round(event.nativeEvent.layout.height))} style={[styles.bottom, { bottom: insets.bottom + TAB_BAR }]}>
        {pinned}
      </View>
    </>
  );
}

/**
 * The flat band everything pinned above the tabs sits in: full width, the page's own background and a hairline on
 * top, so nothing scrolls visibly underneath it and it never reads as a floating card.
 */
export function Dock({ children, accent }: { readonly children: ReactNode; readonly accent?: string | undefined }) {
  const theme = useTheme();
  return (
    <Animated.View entering={SlideInDown.duration(260).easing(ease)} exiting={FadeOut.duration(160)} style={[styles.dock, { backgroundColor: theme.bg, borderTopColor: accent ?? theme.line }]}>
      {children}
    </Animated.View>
  );
}

/** A strip pinned above the tabs while something runs (a countdown). Text updates in place. */
export function Strip({ text, action, onAction, tone = "ink" }: { readonly text: string; readonly action?: string; readonly onAction?: () => void; readonly tone?: "ink" | "warn" }) {
  const theme = useTheme();
  const warn = tone === "warn";
  return (
    <Dock accent={warn ? theme.warning : undefined}>
      <View accessibilityRole="alert" style={styles.strip}>
      {warn ? <Icon name="clock" size={18} color={theme.warning} /> : null}
      <Txt variant="label" lines={2} style={{ flex: 1 }}>{text}</Txt>
      {action === undefined || onAction === undefined ? null : (
        <Pressable onPress={onAction} accessibilityRole="button" hitSlop={12} style={[styles.pill, { backgroundColor: warn ? theme.warning : theme.surface2 }]}>
          <Txt variant="label" style={{ color: warn ? theme.onBrand : theme.text }}>{action}</Txt>
        </Pressable>
      )}
      </View>
    </Dock>
  );
}

const styles = StyleSheet.create({
  top: { position: "absolute", left: 12, right: 12, alignItems: "center" },
  toast: { flexDirection: "row", alignItems: "center", gap: 12, maxWidth: 520, alignSelf: "stretch", borderRadius: radius.l, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 12, minHeight: 48, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  body: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  action: { paddingLeft: 4, minHeight: 44, justifyContent: "center" },
  bottom: { position: "absolute", left: 0, right: 0 },
  dock: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 10 },
  strip: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 },
  pill: { minHeight: 48, paddingHorizontal: 16, borderRadius: radius.full, alignItems: "center", justifyContent: "center" },
});
