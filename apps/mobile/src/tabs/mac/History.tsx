import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { LABELS, type Range, type Status, useHistory } from "@vitals/app/features/chart/History.tsx";
import type { Channel } from "@vitals/ui";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { Empty, Segmented } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { HistoryChart } from "./Chart.tsx";

const RANGES: ReadonlyArray<{ readonly value: Range; readonly label: string }> = [
  { value: "1h", label: "1 hour" },
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
];

/** The logged history of one reading, for a range picked above it. */
export function History({ channel }: { readonly channel: Channel }) {
  const [range, setRange] = useState<Range>("1h");
  const status = useHistory(channel, range);
  return (
    <View style={{ gap: 12 }}>
      <Segmented options={RANGES} value={range} onChange={setRange} />
      <Body channel={channel} status={status} range={range} />
    </View>
  );
}

function Body({ channel, status, range }: { readonly channel: Channel; readonly status: Status; readonly range: Range }) {
  const theme = useTheme();
  const def = CHANNELS[channel];
  if (status._tag === "loading") {
    return (
      <View style={{ height: 190, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={theme.text3} />
      </View>
    );
  }
  if (status._tag === "offline") return <Empty icon="wifiSlash" title="No signal" detail="History comes back with the Mac." />;
  if (status._tag === "failed") return <Empty icon="warningCircle" title="History unavailable" detail={status.message} />;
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
