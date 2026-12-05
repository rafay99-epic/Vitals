import { Canvas, Path, Skia } from "@shopify/react-native-skia";
import { useFrameRate } from "@vitals/app/features/diagnostics/useFrameRate.ts";
import { updateInfo } from "@vitals/app/features/updates/updateInfo.ts";
import { diagnostics, type MethodStats, throwTestError } from "@vitals/app/state/diagnostics.ts";
import { useLink, useNow } from "@vitals/app/state/useVitals.ts";
import { bytes, fixed } from "@vitals/app/state/vitals.ts";
import { formatClock, formatDateTime } from "@vitals/shared";
import Constants from "expo-constants";
import { Share } from "react-native";

import { Button, Note, Row, Screen, Section } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";

const INFO = updateInfo();
const SPARK = { width: 96, height: 24 } as const;

const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

const ms = (value: number | null): string => (value === null || !Number.isFinite(value) ? "--" : `${value.toFixed(0)} ms`);

const ago = (value: number | null): string => (value !== null && value >= 10_000 ? `${(value / 1000).toFixed(0)} s ago` : value === null ? "--" : `${ms(value)} ago`);

const uptime = (now: number): string => {
  const minutes = Math.floor((now - diagnostics.startedAt) / 60_000);
  return minutes < 60 ? `${String(minutes)} min` : `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
};

const sized = (value: number | null | undefined): string => {
  const parts = bytes(value);
  return parts.unit === "" ? parts.value : `${parts.value} ${parts.unit}`;
};

/** A small line of recent values, in a theme color. */
function Spark({ values, color, max }: { readonly values: ReadonlyArray<number>; readonly color: string; readonly max?: number }) {
  const top = Math.max(max ?? 0, ...values, 1e-6);
  const step = SPARK.width / Math.max(values.length - 1, 1);
  const builder = Skia.PathBuilder.Make();
  values.forEach((value, index) => {
    const x = index * step;
    const y = SPARK.height - 2 - (Math.max(value, 0) / top) * (SPARK.height - 4);
    if (index === 0) builder.moveTo(x, y);
    else builder.lineTo(x, y);
  });
  return (
    <Canvas style={SPARK} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path path={builder.build()} style="stroke" strokeWidth={1.5} color={color} strokeJoin="round" />
    </Canvas>
  );
}

function CallRow({ stats }: { readonly stats: MethodStats }) {
  const theme = useTheme();
  return (
    <Row
      title={stats.method}
      detail={`${String(stats.calls)} calls · ${String(stats.failures)} failed · p50 ${ms(stats.p50Ms)} · p95 ${ms(stats.p95Ms)}`}
      detailTone={stats.failures > 0 ? "warning" : "text3"}
      trailing={{ kind: "custom", node: <Spark values={stats.recent} color={theme.chart.power} /> }}
    />
  );
}

/** Dev builds only: link timing, frames, memory, calls, state changes and faults, kept in memory. */
export function DiagnosticsScreen() {
  const theme = useTheme();
  const link = useLink();
  const now = useNow(1000);
  useFrameRate();

  const intervals = diagnostics.intervals.toArray();
  const frames = diagnostics.frames.toArray();
  const heap = diagnostics.heap();
  const calls = diagnostics.methodStats();
  const appVersion = Constants.expoConfig?.version ?? "unknown";

  const share = () => void Share.share({ title: "Vitals diagnostics", message: diagnostics.report({ appVersion, update: INFO }) });

  return (
    <Screen>
      <Note>{`Up ${uptime(now)}. Kept in memory only.`}</Note>
      <Section title="Link">
        <Row title="State" trailing={{ kind: "value", text: link.label }} />
        <Row title="Samples" trailing={{ kind: "value", text: String(diagnostics.samples) }} />
        <Row title="Reconnects" trailing={{ kind: "value", text: String(diagnostics.reconnects), tone: diagnostics.reconnects > 0 ? "warning" : "text3" }} />
        <Row title="Last sample" trailing={{ kind: "value", text: ago(diagnostics.lastSampleAge(now)) }} />
        <Row title="Interval p50" trailing={{ kind: "value", text: ms(median(intervals)) }} />
        <Row title="Interval max" trailing={{ kind: "value", text: ms(intervals.length === 0 ? null : Math.max(...intervals)) }} />
        <Row title="Drift" trailing={{ kind: "value", text: ms(intervals.length === 0 ? null : Math.max(...intervals) - Math.min(...intervals)) }} />
        <Row title="Sample intervals" trailing={{ kind: "custom", node: <Spark values={intervals} color={theme.chart.network} /> }} />
      </Section>

      <Section title="Frames and memory">
        <Row title="Frame rate" trailing={{ kind: "value", text: `${fixed(frames.at(-1))} fps` }} />
        <Row title="Lowest" trailing={{ kind: "value", text: frames.length === 0 ? "--" : `${String(Math.min(...frames))} fps` }} />
        <Row title="Last minute" trailing={{ kind: "custom", node: <Spark values={frames} color={theme.chart.cpu} max={120} /> }} />
        <Row title="JS heap" trailing={{ kind: "value", text: sized(heap?.heapBytes) }} />
        <Row title="Allocated" trailing={{ kind: "value", text: sized(heap?.allocatedBytes) }} />
      </Section>

      <Section title="Calls">
        {calls.length === 0 ? <Row title="No calls yet" titleTone="text3" /> : null}
        {calls.map((stats) => (
          <CallRow key={stats.method} stats={stats} />
        ))}
      </Section>

      <Section title="Timeline">
        {diagnostics.transitions.length === 0 ? <Row title="No changes yet" titleTone="text3" /> : null}
        {diagnostics.transitions.map((item) => (
          <Row key={`${String(item.at)}-${item.to}`} title={item.to} detail={item.detail === "" ? `from ${item.from}` : `from ${item.from} · ${item.detail}`} trailing={{ kind: "value", text: formatClock(item.at) }} />
        ))}
      </Section>

      <Section title="Faults">
        <Row title="Throw a test error" detail="Checks errors reach your Mac and Sentry" titleTone="error" onPress={throwTestError} />
        {diagnostics.faults.map((fault) => (
          <Row key={`${String(fault.at)}-${fault.message}`} title={fault.message} detail={fault.fatal ? "Fatal" : "Caught by the global handler"} detailTone={fault.fatal ? "error" : "text3"} trailing={{ kind: "value", text: formatClock(fault.at) }} />
        ))}
      </Section>

      <Section title="Build">
        <Row title="App" trailing={{ kind: "value", text: `${appVersion} · dev` }} />
        <Row title="Channel" trailing={{ kind: "value", text: INFO.channel }} />
        <Row title="Running" trailing={{ kind: "value", text: INFO.createdAt === null ? INFO.running : `${INFO.running} · ${formatDateTime(INFO.createdAt)}` }} />
        <Row title="Runtime" trailing={{ kind: "value", text: INFO.runtime.slice(0, 12) }} />
        <Row title="Launch" trailing={{ kind: "value", text: ms(INFO.launchMs) }} />
        <Row title="Started" trailing={{ kind: "value", text: formatDateTime(diagnostics.startedAt) }} />
      </Section>

      <Button type="secondary" label="Share report" onPress={share} />
    </Screen>
  );
}
