import { Canvas, Path, Skia } from "@shopify/react-native-skia";
import { type Channel, type GridSource, useGridValue } from "@vitals/ui";
import { useMemo, useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";
import { useDerivedValue } from "react-native-reanimated";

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

const PAIR: Partial<Record<Channel, keyof Theme["chart"]>> = { tele: "battery", disk: "temperature" };

/** A reading's color in the current theme, so charts read in light and dark. */
export const channelColor = (theme: Theme, channel: Channel): string => {
  const accent = ACCENT[channel];
  return accent === "info" ? theme.info : theme.chart[accent];
};

/** The second line's color for channels that draw two (network up, disk write). */
export const pairColor = (theme: Theme, channel: Channel): string | undefined => {
  const pair = PAIR[channel];
  return pair === undefined ? undefined : theme.chart[pair];
};

export interface Bucket {
  readonly t: number;
  readonly min: number;
  readonly avg: number;
  readonly max: number;
}

const GRID = [0.25, 0.5, 0.75];
const NO_BUCKETS: ReadonlyArray<Bucket> = [];

const geometry = (buckets: ReadonlyArray<Bucket>, pair: ReadonlyArray<Bucket>, from: number, to: number, width: number, height: number, floor: number, top: number) => {
  const x = (t: number) => ((t - from) / Math.max(to - from, 1)) * width;
  const y = (value: number) => height - ((Math.min(Math.max(value, floor), top) - floor) / Math.max(top - floor, 1e-6)) * height;
  const band = Skia.PathBuilder.Make();
  const line = Skia.PathBuilder.Make();
  const second = Skia.PathBuilder.Make();
  const grid = Skia.PathBuilder.Make();
  for (const level of GRID) grid.moveTo(0, height * level).lineTo(width, height * level);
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
  return { band: band.build(), line: line.build(), pair: second.build(), grid: grid.build(), peak, peakX: peak === null ? 0 : x(peak.t) };
};

/** History as a min/max band with the average on top, the peak labelled, time along the bottom. */
export function HistoryChart({
  channel,
  buckets,
  pair = NO_BUCKETS,
  from,
  to,
  labels,
  format,
  floor = 0,
  ceiling,
  height = 140,
}: {
  readonly channel: Channel;
  readonly buckets: ReadonlyArray<Bucket>;
  readonly pair?: ReadonlyArray<Bucket>;
  readonly from: number;
  readonly to: number;
  readonly labels: ReadonlyArray<string>;
  readonly format: (value: number) => string;
  readonly floor?: number;
  readonly ceiling?: number | undefined;
  readonly height?: number;
}) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const color = channelColor(theme, channel);
  const second = pairColor(theme, channel);
  const shapes = useMemo(() => {
    const top = ceiling ?? Math.max(floor + 1e-6, ...buckets.map((bucket) => bucket.max), ...pair.map((bucket) => bucket.avg));
    return geometry(buckets, pair, from, to, width, height, floor, top);
  }, [buckets, pair, from, to, width, height, floor, ceiling]);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ height: 18 }}>
        {shapes.peak === null ? null : (
          <View style={{ position: "absolute", left: Math.min(Math.max(shapes.peakX - 60, 0), Math.max(width - 120, 0)), width: 120 }}>
            <Txt variant="caption" tone="text2" align="center" tabular>{`Peak ${format(shapes.peak.max)}`}</Txt>
          </View>
        )}
      </View>
      <View style={{ height }} onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}>
        {width === 0 ? null : (
          <Canvas style={{ width, height }}>
            <Path path={shapes.grid} style="stroke" strokeWidth={StyleSheet.hairlineWidth} color={theme.line} />
            <Path path={shapes.band} color={color} opacity={0.14} />
            <Path path={shapes.line} style="stroke" strokeWidth={1.5} color={color} strokeJoin="round" />
            {pair.length === 0 || second === undefined ? null : <Path path={shapes.pair} style="stroke" strokeWidth={1.3} color={second} strokeJoin="round" />}
          </Canvas>
        )}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {labels.map((label) => (
          <Txt key={label} variant="caption" tone="text3">{label}</Txt>
        ))}
      </View>
    </View>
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
  readonly display: string;
}

/** One bar split into parts, with a legend row per part under it. */
export function StackBar({ parts, total }: { readonly parts: ReadonlyArray<Part>; readonly total: number }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 10, paddingVertical: 8 }}>
      <View style={{ flexDirection: "row", height: 8, borderRadius: radius.full, overflow: "hidden", backgroundColor: theme.surface2 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {parts.map((part) => (
          <View key={part.key} style={{ width: `${(Math.max(0, part.value) / Math.max(total, 1)) * 100}%`, backgroundColor: part.color }} />
        ))}
      </View>
      {parts.map((part) => (
        <View key={part.key} style={{ flexDirection: "row", alignItems: "center", gap: 10 }} accessible accessibilityLabel={`${part.label}, ${part.display}`}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: part.color }} />
          <Txt variant="callout" style={{ flex: 1 }}>{part.label}</Txt>
          <Txt variant="callout" tone="text3" tabular>{part.display}</Txt>
        </View>
      ))}
    </View>
  );
}
