import { Store } from "@vitals/client-runtime";
import { useStore } from "@vitals/app/state/useStore.ts";
import { type ReactNode, useEffect } from "react";
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, FadeInDown, FadeOut, LinearTransition, SlideInDown, useAnimatedKeyboard, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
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
  readonly onExpire: (() => void) | null;
};

const ease = Easing.bezier(0.2, 0.8, 0.2, 1);

export type ToastOptions = {
  readonly tone?: ToastTone;
  readonly action?: string;
  readonly onAction?: () => void;
  /** Runs when the toast leaves without its action pressed (timed out, swiped, replaced): where an Undo commits. */
  readonly onExpire?: () => void;
};

/** A plain confirmation stays 4 s; one with an action, or any error, 8 s (inside Material's 4 to 10 s). */
const HOLD_MS = 4000;
const LONG_HOLD_MS = 8000;

const current = new Store<Message | null>(null);

/** How tall the pinned strips above the tabs are right now, so scrolling screens can end above them. */
export const pinnedHeight = new Store<number>(0);
let nextId = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

const weighty = (message: Message): boolean => message.tone === "bad" || message.action !== null;

/**
 * One message at a time, at the bottom above the pinned dock and the tab bar, on both platforms (the council's call:
 * Material's snackbar place, near the thumb that acted, never over a screen's first rows). On Android it is a flat band
 * flush on the dock; on iOS, whose tab bar floats, a rounded bar as wide as the tab bar, 8 pt over it. It goes away on a sideways swipe, so a tap meant for the
 * row behind it is never eaten. An error or a message with
 * an action replaces anything; a plain confirmation never pushes one of those off early.
 */
export const toast = {
  show(text: string, options: ToastOptions = {}): void {
    const action = options.action !== undefined && options.onAction !== undefined ? { label: options.action, run: options.onAction } : null;
    const message: Message = { id: ++nextId, text, tone: options.tone ?? "ok", action, onExpire: options.onExpire ?? null };
    const showing = current.get();
    // A plain confirmation waits behind an Undo or an error instead of being lost: it shows when that one leaves.
    if (showing !== null && weighty(showing) && !weighty(message)) {
      queued = message;
      return;
    }
    present(message);
  },
  hide(): void {
    leave(null);
  },
};

/** A plain confirmation that arrived while an Undo or error was up. Another Undo or error drops it: by then it is old news. */
let queued: Message | null = null;

/** Replaces the toast on screen. One that leaves without its action pressed gets its `onExpire`. */
const leave = (next: Message | null, acted = false): void => {
  const previous = current.get();
  if (previous !== null && previous !== next && !acted) previous.onExpire?.();
  current.set(next);
  if (next === null && queued !== null) {
    const waiting = queued;
    queued = null;
    present(waiting);
  }
};

const present = (message: Message): void => {
  if (weighty(message)) queued = null;
  leave(message);
  const hold = weighty(message) ? LONG_HOLD_MS : HOLD_MS;
  const schedule = (ms: number) => {
    if (current.get() !== message) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      if (current.get() === message) leave(null);
    }, ms);
  };
  schedule(hold);
  // Android lets people ask for longer timeouts in its accessibility settings; honor that.
  if (Platform.OS === "android") void AccessibilityInfo.getRecommendedTimeoutMillis(hold).then(schedule);
};

const ios = Platform.OS === "ios";

/** What the native tab bar takes above the bottom safe-area inset: Android's solid bar, or iOS's floating one and the 8 pt over it. */
export const TAB_BAR = ios ? 58 : 80;

/**
 * Pinned strips (transfers, countdowns) sit on the tab bar while work is under way; a toast sits right on top of
 * them, or 8 dp above the keyboard when that is higher. Screen readers hear it without focus moving: a live region on Android,
 * an announcement on iOS, assertive for errors.
 */
export function ToastHost({ pinned }: { readonly pinned?: ReactNode }) {
  const message = useStore(current);
  const dock = useStore(pinnedHeight);
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const keyboard = useAnimatedKeyboard();
  const base = insets.bottom + TAB_BAR + dock;
  const swipe = useSharedValue(0);
  const pan = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-12, 12])
    .onUpdate((event) => {
      swipe.set(event.translationX);
    })
    .onEnd((event) => {
      if (Math.abs(event.translationX) > 80 || Math.abs(event.velocityX) > 800) {
        scheduleOnRN(toast.hide);
        return;
      }
      swipe.set(withTiming(0, { duration: 160 }));
    });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: swipe.get() }], opacity: 1 - Math.min(Math.abs(swipe.get()) / 240, 0.6) }));
  const lift = useAnimatedStyle(() => ({ bottom: Math.max(base, keyboard.height.get() + 8) }));
  useEffect(
    () => () => {
      if (timer !== null) clearTimeout(timer);
      leave(null);
    },
    [],
  );
  useEffect(() => {
    swipe.set(0);
    if (message === null || !ios) return;
    AccessibilityInfo.announceForAccessibilityWithOptions(message.action === null ? message.text : `${message.text}. ${message.action.label} available.`, { queue: message.tone !== "bad" });
  }, [message, swipe]);
  const bad = message?.tone === "bad";
  // A toast is always a dark band: raised grey on the black page, near black on the white one.
  const tone = themes.dark;
  return (
    <>
      <View pointerEvents="box-none" onLayout={(event) => pinnedHeight.set(Math.round(event.nativeEvent.layout.height))} style={[styles.bottom, { bottom: insets.bottom + TAB_BAR }]}>
        {pinned}
      </View>
      {message === null ? null : (
        <Animated.View pointerEvents="box-none" style={[styles.stack, lift]}>
          {/* Arrival and leaving animate the outer view, the swipe the inner one, so neither overwrites the other's opacity. */}
          <Animated.View key={message.id} entering={FadeInDown.duration(200).easing(ease)} exiting={FadeOut.duration(160)} layout={LinearTransition.duration(200)} style={styles.full}>
          <GestureDetector gesture={pan}>
          <Animated.View
            accessibilityRole="alert"
            accessibilityLiveRegion={bad ? "assertive" : "polite"}
            accessibilityActions={[{ name: "dismiss", label: "Dismiss" }]}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === "dismiss") toast.hide();
            }}
            style={[styles.toast, ios ? styles.floating : styles.band, { backgroundColor: theme.scheme === "dark" ? tone.surface2 : theme.toast, borderColor: tone.line2 }, slide]}
          >
            <View accessible accessibilityLabel={message.text} accessibilityHint="Swipe sideways to dismiss" style={styles.body}>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Icon name={bad ? "warningCircle" : "checkCircle"} size={20} color={bad ? tone.error : tone.brand} />
              </View>
              <Txt variant="label" lines={3} style={{ color: tone.text, flex: 1 }}>{message.text}</Txt>
            </View>
            {message.action === null ? null : (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const run = message.action?.run;
                  leave(null, true);
                  run?.();
                }}
                android_ripple={{ color: tone.selected }}
                style={({ pressed }) => [styles.action, { opacity: pressed ? 0.82 : 1 }]}
              >
                <Txt variant="label" style={{ color: tone.brandText }}>{message.action.label}</Txt>
              </Pressable>
            )}
          </Animated.View>
          </GestureDetector>
          </Animated.View>
        </Animated.View>
      )}
    </>
  );
}

/**
 * What everything pinned above the tabs sits in. On Android a flat band flush on the tab bar: full width, the page's
 * own background and a hairline on top, so nothing scrolls visibly underneath it. On iOS the tab bar floats, so this
 * does too: rounded, as wide as the tab bar and 8 pt apart from it and from whatever sits above.
 */
export function Dock({ children, accent }: { readonly children: ReactNode; readonly accent?: string | undefined }) {
  const theme = useTheme();
  return (
    <Animated.View entering={SlideInDown.duration(260).easing(ease)} exiting={FadeOut.duration(160)} style={[styles.dock, ios ? [styles.floating, styles.floatingDock] : styles.band, { backgroundColor: ios ? theme.surface : theme.bg, borderColor: accent ?? theme.line }]}>
      {children}
    </Animated.View>
  );
}

/** A strip pinned above the tabs while something runs (a countdown). Text updates in place; `busy` while its action is on the way. */
export function Strip({ text, action, onAction, tone = "ink", busy = false }: { readonly text: string; readonly action?: string; readonly onAction?: () => void; readonly tone?: "ink" | "warn"; readonly busy?: boolean }) {
  const theme = useTheme();
  const warn = tone === "warn";
  return (
    <Dock accent={warn ? theme.warning : undefined}>
      <View accessibilityRole="alert" style={styles.strip}>
      {warn ? <Icon name="clock" size={18} color={theme.warning} /> : null}
      <Txt variant="label" lines={2} style={{ flex: 1 }}>{text}</Txt>
      {action === undefined || onAction === undefined ? null : (
        <Pressable
          key={busy ? "busy" : "idle"}
          onPress={onAction}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={action}
          accessibilityState={busy ? { busy: true, disabled: true } : {}}
          hitSlop={12}
          android_ripple={{ color: theme.selected }}
          style={({ pressed }) => [styles.pill, { backgroundColor: warn ? theme.warning : theme.surface2, opacity: pressed || busy ? 0.82 : 1 }]}
        >
          {busy ? <ActivityIndicator size="small" color={warn ? theme.onBrand : theme.text} /> : <Txt variant="label" style={{ color: warn ? theme.onBrand : theme.text }}>{action}</Txt>}
        </Pressable>
      )}
      </View>
    </Dock>
  );
}

const styles = StyleSheet.create({
  stack: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  // The band spans the screen: the animated wrapper has no width of its own inside the centred stack.
  full: { alignSelf: "stretch" },
  toast: { flexDirection: "row", alignItems: "center", gap: 12, alignSelf: "stretch", paddingHorizontal: 16, paddingVertical: 10, minHeight: 48 },
  band: { borderTopWidth: StyleSheet.hairlineWidth },
  // The iOS tab bar's own side margin, so the two line up.
  floating: { marginHorizontal: 21, borderWidth: StyleSheet.hairlineWidth, borderRadius: 26 },
  floatingDock: { marginTop: 8, overflow: "hidden" },
  body: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  action: { paddingHorizontal: 8, minHeight: 48, minWidth: 48, alignItems: "center", justifyContent: "center" },
  bottom: { position: "absolute", left: 0, right: 0 },
  dock: { paddingHorizontal: 16, paddingVertical: 10 },
  strip: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 },
  pill: { minHeight: 48, minWidth: 88, paddingHorizontal: 16, borderRadius: radius.full, overflow: "hidden", alignItems: "center", justifyContent: "center" },
});
