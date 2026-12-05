import { Store } from "@vitals/client-runtime";
import { useStore } from "@vitals/app/state/useStore.ts";
import { type ComponentType, type ReactNode, useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard, type LayoutChangeEvent, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedKeyboard, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { Txt } from "./Text.tsx";
import { Button } from "./parts.tsx";
import { radius, useTheme } from "./theme.ts";

type Entry = { readonly id: number; readonly Content: ComponentType };

const wanted = new Store<Entry | null>(null);
let nextId = 0;

/** `sheet.open(Component)` slides a sheet up over everything; opening another closes the current one first. */
export const sheet = {
  open: (Content: ComponentType): void => {
    Keyboard.dismiss();
    wanted.set({ id: ++nextId, Content });
  },
  close: (): void => wanted.set(null),
  showing: (): boolean => wanted.get() !== null,
  onChange: (listener: () => void): (() => void) => wanted.subscribe(listener),
};

export const useSheetOpen = (): boolean => useStore(wanted) !== null;

const DISMISS_DISTANCE = 90;
const DISMISS_VELOCITY = 800;
const IN_MS = 280;
const OUT_MS = 200;
const tray = Easing.bezier(0.32, 0.72, 0, 1);

/** Renders the active sheet. Mount once, above the tabs. */
export function SheetHost() {
  const theme = useTheme();
  const [shown, setShown] = useState<Entry | null>(null);
  const insets = useSafeAreaInsets();
  const { height: screen } = useWindowDimensions();
  const keyboard = useAnimatedKeyboard();
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const size = useSharedValue(screen);
  const current = useRef<Entry | null>(null);
  const opening = useRef(false);
  const [overflow, setOverflow] = useState(false);
  const viewport = useRef(0);
  const content = useRef(0);
  const checkOverflow = () => setOverflow(content.current > viewport.current + 1);

  useEffect(() => {
    const show = (entry: Entry | null) => {
      current.current = entry;
      opening.current = entry !== null;
      drag.set(0);
      setOverflow(false);
      setShown(entry);
    };
    const settle = () => show(wanted.get());
    if (wanted.get() !== null) show(wanted.get());
    return wanted.subscribe(() => {
      const next = wanted.get();
      if (current.current === null) {
        if (next !== null) show(next);
        return;
      }
      if (next?.id === current.current.id) return;
      progress.set(
        withTiming(0, { duration: OUT_MS, easing: tray }, (finished) => {
          if (finished === true) scheduleOnRN(settle);
        }),
      );
    });
  }, [progress, drag]);

  useEffect(() => {
    if (shown === null) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      sheet.close();
      return true;
    });
    return () => subscription.remove();
  }, [shown]);

  const measure = (event: LayoutChangeEvent) => {
    size.set(event.nativeEvent.layout.height);
    if (!opening.current) return;
    opening.current = false;
    progress.set(withTiming(1, { duration: IN_MS, easing: tray }));
  };

  const close = sheet.close;
  const pan = Gesture.Pan()
    .enabled(!overflow)
    .activeOffsetY(8)
    .failOffsetX([-24, 24])
    .onUpdate((event) => {
      drag.set(Math.max(0, event.translationY));
    })
    .onEnd((event) => {
      if (drag.get() > DISMISS_DISTANCE || event.velocityY > DISMISS_VELOCITY) {
        scheduleOnRN(close);
        return;
      }
      drag.set(withTiming(0, { duration: OUT_MS, easing: tray }));
    });

  const body = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.get()) * size.get() + drag.get() - keyboard.height.get() }],
  }));
  const scrim = useAnimatedStyle(() => ({
    opacity: progress.get() * Math.max(0, 1 - drag.get() / Math.max(1, size.get())),
  }));

  if (shown === null) return null;
  const Content = shown.Content;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }, scrim]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={sheet.close} accessibilityRole="button" accessibilityLabel="Close" />
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View
          key={shown.id}
          onLayout={measure}
          accessibilityViewIsModal
          style={[styles.sheet, { backgroundColor: theme.surface, maxHeight: screen - insets.top - 24, paddingBottom: Math.max(insets.bottom, 12) + 8 }, body]}
        >
          <View style={[styles.grab, { backgroundColor: theme.line2 }]} />
          <ScrollView
            bounces={false}
            scrollEnabled={overflow}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            onLayout={(event) => {
              viewport.current = event.nativeEvent.layout.height;
              checkOverflow();
            }}
            onContentSizeChange={(_, height) => {
              content.current = height;
              checkOverflow();
            }}
          >
            <Content />
          </ScrollView>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** Title and one optional line under it, at the top of a sheet. */
export function SheetTitle({ title, detail }: { readonly title: string; readonly detail?: string | undefined }) {
  return (
    <View style={styles.title}>
      <Txt variant="title" accessibilityRole="header">{title}</Txt>
      {detail === undefined ? null : <Txt variant="footnote" tone="text3">{detail}</Txt>}
    </View>
  );
}

/** Buttons stacked at the bottom of a sheet, primary first. */
export function SheetActions({ children }: { readonly children: ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}

/** Closes the sheet. Every sheet that asks something ends with it. */
export function SheetCancel({ label = "Cancel", onPress = sheet.close }: { readonly label?: string; readonly onPress?: () => void }) {
  return <Button type="tertiary" label={label} onPress={onPress} />;
}

const styles = StyleSheet.create({
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: 8 },
  grab: { width: 36, height: 5, borderRadius: 3, alignSelf: "center", marginBottom: 12 },
  content: { paddingHorizontal: 16 },
  title: { gap: 4, paddingBottom: 12 },
  actions: { gap: 8, paddingTop: 16 },
});
