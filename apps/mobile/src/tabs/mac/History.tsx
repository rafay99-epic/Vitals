import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { LABELS, type Range, type Status, useHistory } from "@vitals/app/features/chart/History.tsx";
import type { Channel } from "@vitals/ui";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Segmented } from "../../kit/parts.tsx";
import { ChartPlaceholder, HistoryChart, useSettled } from "./Chart.tsx";

const RANGES: ReadonlyArray<{ readonly value: Range; readonly label: string }> = [
  { value: "1h", label: "1 hour" },
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
];

/** The range as a screen reader hears it after the reading's name: "CPU, last hour". */
const SPAN: Record<Range, string> = { "1h": "last hour", "24h": "last 24 hours", "7d": "last 7 days" };

type Loaded = Extract<Status, { readonly _tag: "loaded" }>["data"];

/** The last history that landed and the range it was for, so the chart stays (dimmed) while the next range loads. */
type Shown = { readonly range: Range; readonly data: Loaded };

/** The logged history of one reading, for a range picked above it. While the Mac is away it shows nothing: the reading screen says history comes back. */
export function History({ channel }: { readonly channel: Channel }) {
  const [range, setRange] = useState<Range>("1h");
  const { status, retry } = useHistory(channel, range);
  const settled = useSettled();
  const [shown, setShown] = useState<Shown | null>(null);
  if (status._tag === "loaded" && shown?.data !== status.data) setShown({ range, data: status.data });
  if (status._tag === "offline") return null;
  return (
    <View style={{ gap: 12 }}>
      {/* The trace above already pads 8 under itself and the screen gaps 8, so the picker drops its own top margin: 16 dp under every trace. */}
      <View style={styles.picker}>
        <Segmented label="History range" options={RANGES} value={range} onChange={setRange} />
      </View>
      <Body channel={channel} status={status} shown={shown} settled={settled} onRetry={retry} />
    </View>
  );
}

function Body({ channel, status, shown, settled, onRetry }: { readonly channel: Channel; readonly status: Exclude<Status, { readonly _tag: "offline" }>; readonly shown: Shown | null; readonly settled: boolean; readonly onRetry: () => void }) {
  const def = CHANNELS[channel];
  if (status._tag === "failed") return <ChartPlaceholder label="History didn't load" message={{ icon: "warningCircle", title: "History didn't load", action: { label: "Try again", onPress: onRetry } }} />;
  const loading = status._tag === "loading";
  if (shown === null || (loading && shown.data.buckets.length === 0)) return <ChartPlaceholder label="Loading history" />;
  if (shown.data.buckets.length === 0) return <ChartPlaceholder label="Nothing logged yet" message={{ icon: "chartLine", title: "Nothing logged yet", detail: "Vitals on your Mac records history while it runs." }} />;
  return (
    <HistoryChart
      channel={channel}
      name={`${def.label}, ${SPAN[shown.range]}`}
      buckets={shown.data.buckets}
      pair={shown.data.pair}
      from={shown.data.from}
      to={shown.data.to}
      labels={LABELS[shown.range](shown.data.from)}
      format={def.historyFormat}
      floor={def.floor}
      ceiling={def.ceiling}
      settled={settled}
      range={shown.range}
      dim={loading}
    />
  );
}

const styles = StyleSheet.create({
  // Cancels the Segmented's 8 dp top margin.
  picker: { marginTop: -8 },
});
