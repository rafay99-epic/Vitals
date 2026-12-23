import { Canvas, Path, Skia } from "@shopify/react-native-skia";
import { type Channel, type GridSource, useGridValue } from "@vitals/ui";
import { type ParamListBase, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useMemo, useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";
import Animated, { Easing, FadeIn, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming } from "react-native-reanimated";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { TextAction } from "../../kit/parts.tsx";
import { Txt } from "../../kit/Text.tsx";
import { radius, type Theme, useTheme } from "../../kit/theme.ts";

const ACCENT: Record<Channel, keyof Theme["chart"] | "info"> = {
  pulse: "cpu",
  eeg: "gpu",
  press: "memory",
  temp: "temperature",
  resp: "fans",
  oxy: "battery",
  drip: "power",
  tele: "network",
  disk: "info",
};

/** Channels that draw a second line (network up, disk write). */
const PAIRED: ReadonlySet<Channel> = new Set(["tele", "disk"]);

/** `#RRGGBB` at an opacity, for a line drawn fainter than its channel's own. */
const faded = (hex: string, opacity: number): string => {
  const channel = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return `rgba(${String(channel(1))}, ${String(channel(3))}, ${String(channel(5))}, ${String(opacity)})`;
};

/**
 * `#RRGGBB` at HSL lightness `lightness` (0 to 1), its hue and saturation kept: a darker or lighter step of one color
 * that stays opaque, so on a light page each step keeps its own contrast instead of washing out like an opacity.
 */
export const withLightness = (hex: string, lightness: number): string => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  if (r === undefined || g === undefined || b === undefined) return hex;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(max + min - 1));
  const hue = delta === 0 ? 0 : max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs((hue % 2) - 1));
  const m = lightness - chroma / 2;
  const sector = Math.floor(hue);
  const [red, green, blue] = sector === 0 ? [chroma, x, 0] : sector === 1 ? [x, chroma, 0] : sector === 2 ? [0, chroma, x] : sector === 3 ? [0, x, chroma] : sector === 4 ? [x, 0, chroma] : [chroma, 0, x];
  const byte = (value: number) => Math.round((value + m) * 255).toString(16).padStart(2, "0");
  return `#${byte(red)}${byte(green)}${byte(blue)}`;
};

/** A reading's color in the current theme, so charts read in light and dark. */
export const channelColor = (theme: Theme, channel: Channel): string => {
  const accent = ACCENT[channel];
  return accent === "info" ? theme.info : theme.chart[accent];
};

/** The second line's color for channels that draw two (network up, disk write): the channel's own hue, fainter. */
export const pairColor = (theme: Theme, channel: Channel): string | undefined => (PAIRED.has(channel) ? faded(channelColor(theme, channel), 0.55) : undefined);

export interface Bucket {
  readonly t: number;
  readonly min: number;
  readonly avg: number;
  readonly max: number;
}

/** Hairlines across a history chart: its floor, its top and the quarters between. */
const GRID = [0, 0.25, 0.5, 0.75, 1];
const NO_BUCKETS: ReadonlyArray<Bucket> = [];

const geometry = (buckets: ReadonlyArray<Bucket>, pair: ReadonlyArray<Bucket>, from: number, to: number, width: number, height: number, floor: number, top: number) => {
  const x = (t: number) => ((t - from) / Math.max(to - from, 1)) * width;
  const y = (value: number) => height - ((Math.min(Math.max(value, floor), top) - floor) / Math.max(top - floor, 1e-6)) * height;
  const band = Skia.PathBuilder.Make();
  const line = Skia.PathBuilder.Make();
  const second = Skia.PathBuilder.Make();
  buckets.forEach((bucket, index) => {
    if (index === 0) {
      band.moveTo(x(bucket.t), y(bucket.max));
      line.moveTo(x(bucket.t), y(bucket.avg));
      return;
    }
    band.lineTo(x(bucket.t), y(bucket.max));
    line.lineTo(x(bucket.t), y(bucket.avg));
  });
  [...buckets].reverse().forEach((bucket) => band.lineTo(x(bucket.t), y(bucket.min)));
  band.close();
  pair.forEach((bucket, index) => (index === 0 ? second.moveTo(x(bucket.t), y(bucket.avg)) : second.lineTo(x(bucket.t), y(bucket.avg))));
  const peak = buckets.reduce<Bucket | null>((best, bucket) => (best === null || bucket.max > best.max ? bucket : best), null);
  return { band: band.build(), line: line.build(), pair: second.build(), peak };
};

export const CHART_HEIGHT = 140;

/** The hairlines a history chart sits on, drawn with plain views so a placeholder needs no canvas. */
function GridLines() {
  const theme = useTheme();
  return (
    <>
      {GRID.map((level) => (
        <View key={level} style={{ position: "absolute", left: 0, right: 0, top: `${level * 100}%`, marginTop: level === 1 ? -StyleSheet.hairlineWidth : 0, height: StyleSheet.hairlineWidth, backgroundColor: theme.line }} />
      ))}
    </>
  );
}

/** What a history chart's box says instead of a chart: nothing logged for the range, or history that didn't load. */
type ChartMessage = { readonly icon: IconName; readonly title: string; readonly detail?: string | undefined; readonly action?: { readonly label: string; readonly onPress: () => void } | undefined };

/**
 * The space a history chart takes, so nothing jumps when one lands or fails: only its grid while history loads, or
 * `message` in the middle instead of the grid (nothing logged, or didn't load with Try again). A taller `height`
 * also covers what sits above the chart (the range control, while the Mac is away).
 */
export function ChartPlaceholder({ label, message, height = CHART_HEIGHT }: { readonly label: string; readonly message?: ChartMessage; readonly height?: number }) {
  const theme = useTheme();
  // The action stays its own control for screen readers, so the box groups only the words around it.
  const spoken = message === undefined ? label : [message.title, message.detail].filter((part) => part !== undefined).join(". ");
  return (
    <View accessible={message?.action === undefined} accessibilityLabel={message?.action === undefined ? spoken : undefined}>
      <View style={{ height }}>
        {message === undefined ? (
          <GridLines />
        ) : (
          <View style={styles.empty}>
            <View style={styles.message} accessible={message.action !== undefined} accessibilityLabel={spoken}>
              <Icon name={message.icon} size={32} color={theme.text3} />
              <Txt variant="title" align="center">{message.title}</Txt>
              {message.detail === undefined ? null : <Txt variant="footnote" tone="text3" align="center">{message.detail}</Txt>}
            </View>
            {message.action === undefined ? null : <TextAction label={message.action.label} onPress={message.action.onPress} />}
          </View>
        )}
      </View>
      <Txt variant="caption" tone="text3" style={{ marginTop: 4 }}>{" "}</Txt>
    </View>
  );
}

/** A clean scale top just above `value`: 1, 2, 2.5 or 5 times a power of ten, so an auto scale reads as a round number. */
const niceAbove = (value: number): number => {
  if (!(value > 0)) return value;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((mark) => mark * power >= value) ?? 10;
  return step * power;
};

/** The longest the canvas waits for the screen's transition to end, for a screen that never reports one. */
const SETTLE_MS = 300;

/**
 * Whether the screen holding the chart has finished sliding in. A static Skia canvas that mounts mid-transition can
 * miss its first frame on Android and stay blank, so the band and line wait for the slide; the grid (plain views)
 * never waits. Call it where it lives as long as the screen (History), so a range switch never waits again.
 */
export const useSettled = (): boolean => {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const done = () => setSettled(true);
    const timer = setTimeout(done, SETTLE_MS);
    const off = navigation.addListener("transitionEnd", done);
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [navigation]);
  return settled;
};

/**
 * History as a min/max band with the average on top, time along the bottom, and two labels at the right edge: the
 * scale's floor at the bottom and, at the top, the peak ("Peak 90%") in place of the scale's top when one shows. Screen readers hear one summary: `name` ("CPU, last hour"), the peak and the scale.
 * The band and line fade in once `settled` (see `useSettled`), and again whenever `range` changes; `dim` eases the
 * last chart to 0.4 (160 ms) while the next loads.
 */
export function HistoryChart({
  channel,
  name,
  buckets,
  pair = NO_BUCKETS,
  from,
  to,
  labels,
  format,
  floor = 0,
  ceiling,
  height = CHART_HEIGHT,
  settled,
  range,
  dim = false,
}: {
  readonly channel: Channel;
  readonly name: string;
  readonly buckets: ReadonlyArray<Bucket>;
  readonly pair?: ReadonlyArray<Bucket>;
  readonly from: number;
  readonly to: number;
  readonly labels: ReadonlyArray<string>;
  readonly format: (value: number) => string;
  readonly floor?: number;
  readonly ceiling?: number | undefined;
  readonly height?: number;
  readonly settled: boolean;
  /** Which span the buckets cover: a new one fades its band and line in. */
  readonly range: string;
  readonly dim?: boolean;
}) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const color = channelColor(theme, channel);
  const second = pairColor(theme, channel);
  const top = ceiling ?? niceAbove(Math.max(floor + 1e-6, ...buckets.map((bucket) => bucket.max), ...pair.map((bucket) => bucket.avg)));
  const shapes = useMemo(() => geometry(buckets, pair, from, to, width, height, floor, top), [buckets, pair, from, to, width, height, floor, top]);
  // A peak that reads the same as the top of the scale says nothing new.
  const peak = shapes.peak === null || format(shapes.peak.max) === format(top) ? null : shapes.peak;
  const opacity = useSharedValue(dim ? 0.4 : 1);
  useEffect(() => {
    opacity.set(withTiming(dim ? 0.4 : 1, { duration: 160, easing: Easing.out(Easing.quad) }));
  }, [opacity, dim]);
  const dimmed = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  const summary = [name, shapes.peak === null ? null : `peak ${format(shapes.peak.max)}`, `${format(floor)} to ${format(top)}`].filter((part) => part !== null).join(", ");
  return (
    <Animated.View accessible accessibilityRole="image" accessibilityLabel={summary} style={dimmed}>
      <View style={{ height }} onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}>
        <GridLines />
        {width === 0 || !settled ? null : (
          <Animated.View key={range} entering={FadeIn.duration(180)}>
            <Canvas key={theme.scheme} style={{ width, height }}>
              <Path path={shapes.band} color={color} opacity={theme.scheme === "dark" ? 0.14 : 0.24} />
              <Path path={shapes.line} style="stroke" strokeWidth={1.5} color={color} strokeJoin="round" />
              {pair.length === 0 || second === undefined ? null : <Path path={shapes.pair} style="stroke" strokeWidth={1.3} color={second} strokeJoin="round" />}
            </Canvas>
          </Animated.View>
        )}
        {/* Clear, and just inside the grid's edges: the newest values run under these, and a line at 0 must still show. */}
        <View style={[styles.scale, { top: 3 }]}>
          {peak === null ? <Txt variant="caption" tone="text3" tabular>{format(top)}</Txt> : <Txt variant="caption" tone="text2" tabular lines={1}>{`Peak ${format(peak.max)}`}</Txt>}
        </View>
        <View style={[styles.scale, { bottom: 3 }]}>
          <Txt variant="caption" tone="text3" tabular>{format(floor)}</Txt>
        </View>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
        {labels.map((label) => (
          <Txt key={label} variant="caption" tone="text3">{label}</Txt>
        ))}
      </View>
    </Animated.View>
  );
}

export interface Spot {
  readonly x: number;
  readonly y: number;
}

interface SparkBox {
  readonly width: number;
  readonly height: number;
  readonly max: number;
}

const sparkLine = (builder: ReturnType<typeof Skia.PathBuilder.Make>, values: ReadonlyArray<number>, at: Spot, box: SparkBox): void => {
  "worklet";
  let top = Math.max(box.max, 1e-6);
  for (const value of values) top = Math.max(top, value);
  const step = box.width / Math.max(values.length - 1, 1);
  values.forEach((value, index) => {
    const x = at.x + index * step;
    const y = at.y + box.height - 2 - (Math.max(value, 0) / top) * (box.height - 4);
    if (index === 0) builder.moveTo(x, y);
    else builder.lineTo(x, y);
  });
};

/**
 * Small lines of recent values, one per row of `source` up to `count`, all in one canvas laid over their parent.
 * Row i draws at `cells[i]` plus `offset` (where the line sits inside a cell); rows without a cell are skipped.
 * The path builds on the UI thread from the source, so a new sample never renders React.
 */
export function SparkGrid({ source, count, cells, offset, color, width, height, max }: { readonly source: GridSource; readonly count: number; readonly cells: ReadonlyArray<Spot | undefined>; readonly offset: Spot | null; readonly color: string; readonly width: number; readonly height: number; readonly max: number }) {
  const rows = useGridValue(source);
  const path = useDerivedValue(() => {
    const builder = Skia.PathBuilder.Make();
    if (offset === null) return builder.build();
    const box = { width, height, max };
    rows.get().slice(0, count).forEach((values, index) => {
      const cell = cells[index];
      if (cell !== undefined) sparkLine(builder, values, { x: cell.x + offset.x, y: cell.y + offset.y }, box);
    });
    return builder.build();
  });
  return (
    <Canvas style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path path={path} style="stroke" strokeWidth={1.5} color={color} strokeJoin="round" />
    </Canvas>
  );
}

export interface Part {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
  /** How strong `color` shows, so parts of one family step from full to faint. */
  readonly shade?: number;
  /** Drawn as the bar's empty track (free space): its segment and legend dot get an edge so they show on the page. */
  readonly track?: boolean;
  readonly display: string;
}

/**
 * One bar split into parts, with a legend row per part under it: its swatch, its name, its size. Parts sit on the page
 * with a 1 dp gap between them, so neighbouring shades of one hue stay apart; any size the parts don't cover ends the
 * bar as an empty track. `live` false greys the sizes of a kept reading.
 */
export function StackBar({ parts, total, live = true }: { readonly parts: ReadonlyArray<Part>; readonly total: number; readonly live?: boolean }) {
  const theme = useTheme();
  const shown = parts.filter((part) => part.value > 0);
  const rest = total - shown.reduce((sum, part) => sum + part.value, 0);
  return (
    <View style={{ gap: 10, paddingVertical: 8 }}>
      <View style={{ flexDirection: "row", columnGap: 1, height: 8, borderRadius: radius.full, overflow: "hidden", backgroundColor: theme.bg }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {shown.map((part) => (
          <View key={part.key} style={[{ flexGrow: part.value, flexBasis: 0, backgroundColor: part.color, opacity: part.shade ?? 1 }, part.track === true ? { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.ring } : null]} />
        ))}
        {rest > 0 ? <View style={{ flexGrow: rest, flexBasis: 0, backgroundColor: theme.line2 }} /> : null}
      </View>
      {parts.map((part) => (
        <View key={part.key} style={{ flexDirection: "row", alignItems: "center", gap: 10 }} accessible accessibilityLabel={`${part.label}, ${part.display}`}>
          <View style={[styles.dot, { backgroundColor: part.color, opacity: part.shade ?? 1 }, part.track === true ? { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.ring } : null]} />
          <Txt variant="body" tone="text2" style={{ flex: 1 }}>{part.label}</Txt>
          <Txt variant="body" tone={live ? "text" : "textStale"} tabular>{part.display}</Txt>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dot: { width: 10, height: 10, borderRadius: 5 },
  scale: { position: "absolute", right: 0, paddingLeft: 4, pointerEvents: "none" },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 24 },
  message: { alignItems: "center", gap: 8 },
});
