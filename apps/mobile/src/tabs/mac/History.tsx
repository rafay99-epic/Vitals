import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { LABELS, type Range, type Status, useHistory } from "@vitals/app/features/chart/History.tsx";
import type { Channel } from "@vitals/ui";
import { useState } from "react";
import { View } from "react-native";

import { Empty, Segmented } from "../../kit/parts.tsx";
import { ChartPlaceholder, HistoryChart } from "./Chart.tsx";

const RANGES: ReadonlyArray<{ readonly value: Range; readonly label: string }> = [
  { value: "1h", label: "1 h" },
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
];

/** The logged history of one reading, for a range picked above it. The range waits for the Mac. */
export function History({ channel }: { readonly channel: Channel }) {
  const [range, setRange] = useState<Range>("1h");
  const { status, retry } = useHistory(channel, range);
  return (
    <View style={{ gap: 12 }}>
      <Segmented options={RANGES} value={range} onChange={setRange} disabled={status._tag === "offline"} />
      <Body channel={channel} status={status} range={range} onRetry={retry} />
    </View>
  );
}

function Body({ channel, status, range, onRetry }: { readonly channel: Channel; readonly status: Status; readonly range: Range; readonly onRetry: () => void }) {
  const def = CHANNELS[channel];
  if (status._tag === "loading") return <ChartPlaceholder label="Loading history" />;
  if (status._tag === "offline") return <ChartPlaceholder label="History comes back with your Mac" message="History comes back with your Mac" />;
  if (status._tag === "failed") return <ChartPlaceholder label="History didn't load" message="History didn't load" action="Try again" onAction={onRetry} />;
  if (status.data.buckets.length === 0) return <Empty icon="chartLine" title="Nothing logged yet" detail="Vitals on the Mac records history while it runs." />;
  return (
    <HistoryChart
      channel={channel}
      buckets={status.data.buckets}
      pair={status.data.pair}
      from={status.data.from}
      to={status.data.to}
      labels={LABELS[range](status.data.from)}
      format={def.historyFormat}
      floor={def.floor}
      ceiling={def.ceiling}
    />
  );
}
