import type { HistoryBucket, HistorySeries } from "@vitals/contracts";
import { Button, type Channel, EmptyState, HistoryChart, Mono, type Option, Segmented } from "@vitals/ui";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { useRemote } from "../../connection/useRemote.ts";
import { useConnection } from "../../state/useVitals.ts";
import { hasSignal } from "../../state/vitals.ts";
import { CHANNELS } from "./channels.ts";

export type Range = "1h" | "24h" | "7d";

const RANGE_OPTIONS: ReadonlyArray<Option<Range>> = [
  { value: "1h", label: "1 h" },
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
];

const SPAN: Record<Range, number> = { "1h": 3_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000 };

const QUARTERS = [0, 1, 2, 3];

/** The words under a history chart's time axis, oldest first, ending at "Now". */
export const LABELS: Record<Range, (from: number) => ReadonlyArray<string>> = {
  "1h": () => ["60 min", "45 min", "30 min", "15 min", "Now"],
  "24h": (from) => [...QUARTERS.map((quarter) => new Date(from + (quarter * SPAN["24h"]) / 4).toLocaleTimeString([], { hour: "numeric" })), "Now"],
  "7d": (from) => [...QUARTERS.map((quarter) => new Date(from + (quarter * SPAN["7d"]) / 4).toLocaleDateString([], { weekday: "short" })), "Now"],
};

const LOADING: Status = { _tag: "loading" };
const OFFLINE: Status = { _tag: "offline" };

interface Loaded {
  readonly buckets: ReadonlyArray<HistoryBucket>;
  readonly pair: ReadonlyArray<HistoryBucket>;
  readonly from: number;
  readonly to: number;
}

export type Status = { readonly _tag: "loading" } | { readonly _tag: "offline" } | { readonly _tag: "failed"; readonly message: string } | { readonly _tag: "loaded"; readonly data: Loaded };

/** Loads one channel's logged history for a range, refetching when the range or the link changes, or on `retry`. */
export const useHistory = (channel: Channel, range: Range): { readonly status: Status; readonly retry: () => void } => {
  const remote = useRemote();
  const { history, pair } = CHANNELS[channel];
  const pairHistory = pair?.history;
  const ready = useConnection(hasSignal);
  const [result, setResult] = useState<{ readonly range: Range; readonly round: number; readonly status: Status } | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const to = Date.now();
    const from = to - SPAN[range];
    const series = pairHistory === undefined ? [history] : [history, pairHistory];
    void remote.connection.call((client) => client["history.range"]({ series, from, to, points: 120 })).then((outcome) => {
      if (cancelled) return;
      if (!outcome.ok) {
        setResult({ range, round, status: { _tag: "failed", message: outcome.error.message } });
        return;
      }
      const of = (key: HistorySeries | undefined) => outcome.value.series.find((entry) => entry.name === key)?.buckets ?? [];
      setResult({ range, round, status: { _tag: "loaded", data: { buckets: of(history), pair: of(pairHistory), from, to } } });
    });
    return () => {
      cancelled = true;
    };
  }, [remote, ready, range, round, history, pairHistory]);

  const current = result !== null && result.range === range && result.round === round ? result.status : LOADING;
  return { status: ready ? current : OFFLINE, retry: () => setRound((last) => last + 1) };
};

export function History({ channel }: { readonly channel: Channel }) {
  const [range, setRange] = useState<Range>("1h");
  const { status, retry } = useHistory(channel, range);

  return (
    <View className="pt-4">
      <Segmented options={RANGE_OPTIONS} value={range} onChange={setRange} />
      <HistoryBody channel={channel} status={status} range={range} onRetry={retry} />
    </View>
  );
}

function HistoryBody({ channel, status, range, onRetry }: { readonly channel: Channel; readonly status: Status; readonly range: Range; readonly onRetry: () => void }) {
  const def = CHANNELS[channel];
  if (status._tag === "loading") return <Mono className="px-[22px] py-10">Loading history</Mono>;
  if (status._tag === "offline") return <EmptyState title="No signal." detail="History comes back with the Mac." />;
  if (status._tag === "failed") return <EmptyState title="History unavailable." detail={status.message}><Button label="Try again" variant="line" small onPress={onRetry} /></EmptyState>;
  if (status.data.buckets.length === 0) return <EmptyState title="Nothing logged yet." detail="Vitals on the Mac records history while it runs." />;
  return (
    <View className="px-[22px] pt-4">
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
    </View>
  );
}
