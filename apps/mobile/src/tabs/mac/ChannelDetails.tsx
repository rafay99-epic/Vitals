import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useLastReading } from "@vitals/app/state/useVitals.ts";
import { bytes, fixed } from "@vitals/app/state/vitals.ts";
import type { BatterySample, CoreSample, LiveSample } from "@vitals/contracts";
import { formatCelsius, formatMinutes, formatPercent, formatRpm, groupDigits, type Precision } from "@vitals/shared";
import type { Channel } from "@vitals/ui";
import { createContext, type ReactNode, use, useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";

import { Txt, type Tone } from "../../kit/Text.tsx";
import { Empty, Grid, Row, Section, ValueUnit } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { HEAT, PRESSURE } from "../../lib/words.ts";
import { channelColor, type Part, SparkGrid, type Spot, StackBar, withLightness } from "./Chart.tsx";

/** How current the numbers under a reading are: `shown` false shows `--`, `live` false shows kept ones in grey. */
export type Kept = { readonly shown: boolean; readonly live: boolean };

export const KeptReading = createContext<Kept>({ shown: true, live: true });

/** The reading these numbers come from: live, or the kept one while it's recent enough to show. */
const useReading = <S,>(select: (sample: LiveSample | null) => S): S => {
  const kept = use(KeptReading);
  const value = useLastReading(select);
  return kept.shown ? value : select(null);
};

export type Stat = { readonly key: string; readonly value: string; readonly unit?: string | undefined; readonly tone?: Tone };

/** A number with `digits` decimals and its unit; from 1000 up its digits group ("7,139 mAh"). */
const reading = (key: string, value: number | null | undefined, digits = 0, unit = ""): Stat => ({ key, value: groupDigits(fixed(value, digits)), unit: value === null || value === undefined ? undefined : unit });

/** A size; a live one (memory in use, swap) passes `fixed` so its decimal holds as it changes. */
export const byteItem = (key: string, value: number | null | undefined, precision: Precision = "trim"): Stat => {
  const parts = bytes(value, 1, precision);
  return { key, value: parts.value, unit: parts.unit === "" ? undefined : parts.unit };
};

const bytesText = (value: number, precision: Precision = "trim"): string => {
  const parts = bytes(value, 1, precision);
  return `${parts.value} ${parts.unit}`;
};

/** Sizes listed together: when any one carries a decimal, they all do ("8.0 GB" beside "1.2 GB"), so the column reads as one. */
const sizesText = (values: ReadonlyArray<number>): ReadonlyArray<string> => {
  const trimmed = values.map((value) => bytesText(value));
  return trimmed.some((text) => text.includes(".")) ? values.map((value) => bytesText(value, "fixed")) : trimmed;
};

const rateText = (value: number): string => {
  const parts = bytes(value, 1, "fixed");
  return `${parts.value} ${parts.unit}/s`;
};

/** Label over value, two to a row: the extra numbers for a reading, grey under a kept `KeptReading`. */
export function Stats({ items }: { readonly items: ReadonlyArray<Stat> }) {
  const { live } = use(KeptReading);
  return (
    <Grid>
      {items.map((item) => (
        <View key={item.key} style={{ paddingVertical: 8, gap: 2 }} accessible accessibilityLabel={item.value === "--" ? `${item.key}, no signal` : `${item.key}, ${item.value} ${item.unit ?? ""}`}>
          <Txt variant="caption" tone="text3">{item.key}</Txt>
          <ValueUnit variant="title" unitVariant="footnote" value={item.value} unit={item.unit} tone={live ? (item.tone ?? "text") : "textStale"} />
        </View>
      ))}
    </Grid>
  );
}

const cpuOf = (sample: LiveSample | null) => sample?.cpu ?? null;
const gpuOf = (sample: LiveSample | null) => sample?.gpu ?? null;
const memoryOf = (sample: LiveSample | null) => sample?.memory ?? null;
const thermalOf = (sample: LiveSample | null) => sample?.thermal ?? null;
const fansOf = (sample: LiveSample | null) => sample?.fans ?? null;
const batteryOf = (sample: LiveSample | null) => sample?.battery;
const powerOf = (sample: LiveSample | null) => sample?.power ?? null;
const networkOf = (sample: LiveSample | null) => sample?.network ?? null;
const diskOf = (sample: LiveSample | null) => sample?.disk ?? null;

const SPARK = { width: 56, height: 20 } as const;

type Place = (event: LayoutChangeEvent) => void;

/**
 * One core's label and value, with an empty slot where `Cores` draws its line. The cell takes a column of the stats
 * grid (half the width, 16 dp after the left one), so the second column starts where "Efficiency" does and ends on
 * the screen's gutter.
 */
function CoreCell({ label, value, left, onLayout, onSpark }: { readonly label: string; readonly value: number; readonly left: boolean; readonly onLayout: Place; readonly onSpark: Place | undefined }) {
  const theme = useTheme();
  const { live } = use(KeptReading);
  return (
    <View style={[styles.coreColumn, left ? styles.coreLeft : null]} onLayout={onLayout}>
      <View style={[styles.core, { borderBottomColor: theme.line }]} accessible accessibilityLabel={`Core ${label}, ${formatPercent(value)}`}>
        <Txt variant="caption" tone="text3" style={{ width: 28 }}>{label}</Txt>
        <View style={SPARK} onLayout={onSpark} />
        <View style={styles.coreValue}>
          <ValueUnit variant="bodyStrong" unitVariant="footnote" value={fixed(value)} unit="%" tone={live ? "text" : "textStale"} />
        </View>
      </View>
    </View>
  );
}

const spotOf = (event: LayoutChangeEvent): Spot => ({ x: event.nativeEvent.layout.x, y: event.nativeEvent.layout.y });

/** "E3", "P1": a core numbered within its cluster. */
const coreLabel = (cores: ReadonlyArray<CoreSample>, index: number): string => {
  const kind = cores[index]?.isPerformance === true;
  const number = cores.slice(0, index + 1).filter((core) => core.isPerformance === kind).length;
  return `${kind ? "P" : "E"}${String(number)}`;
};

/**
 * Every core in the stats grid's two columns. All the lines share one canvas over the grid, placed from the cells'
 * layout. A kept reading draws no lines, values only, like the hero.
 */
function Cores({ cores }: { readonly cores: ReadonlyArray<CoreSample> }) {
  const remote = useRemote();
  const theme = useTheme();
  const { live } = use(KeptReading);
  const [cells, setCells] = useState<ReadonlyArray<Spot | undefined>>([]);
  const [offset, setOffset] = useState<Spot | null>(null);
  const place = (index: number) => (event: LayoutChangeEvent) => {
    const spot = spotOf(event);
    setCells((previous) => {
      const known = previous[index];
      if (known !== undefined && known.x === spot.x && known.y === spot.y) return previous;
      const next = [...previous];
      next[index] = spot;
      return next;
    });
  };
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      {cores.map((core, index) => (
        <CoreCell key={core.id} label={coreLabel(cores, index)} value={core.percent} left={index % 2 === 0} onLayout={place(index)} onSpark={index === 0 ? (event) => setOffset(spotOf(event)) : undefined} />
      ))}
      {live ? <SparkGrid source={remote.live.cores} count={cores.length} cells={cells} offset={offset} color={channelColor(theme, "pulse")} width={SPARK.width} height={SPARK.height} max={100} /> : null}
    </View>
  );
}

function PulseDetail() {
  const cpu = useReading(cpuOf);
  const performance = cpu?.perCore.filter((core) => core.isPerformance).length ?? 0;
  const efficiency = (cpu?.perCore.length ?? 0) - performance;
  return (
    <>
      <Stats items={[reading("Performance", cpu?.performance, 0, "%"), reading("Efficiency", cpu?.efficiency, 0, "%")]} />
      {cpu === null || cpu.perCore.length === 0 ? null : (
        <Section title="Cores" meta={`${String(efficiency)} efficiency · ${String(performance)} performance`}>
          <Cores cores={cpu.perCore} />
        </Section>
      )}
    </>
  );
}

/** A vital's own hue while its reading is live, grey while it's kept. */
const useHue = (channel: Channel): string => {
  const theme = useTheme();
  const { live } = use(KeptReading);
  return live ? channelColor(theme, channel) : theme.text3;
};

type Swatch = { readonly color: string; readonly shade?: number };

/**
 * App, wired and compressed memory as three steps of one hue. On a light page they are solid steps of lightness
 * (0.55, 0.4, 0.28), each at least 3:1 on white; on a dark page, or greyed while kept, the hue at 1, 0.82 and 0.64
 * opacity, the faintest still 3:1 on black.
 */
const memorySteps = (hue: string, solid: boolean): Record<"app" | "wired" | "compressed", Swatch> =>
  solid
    ? { app: { color: withLightness(hue, 0.55) }, wired: { color: withLightness(hue, 0.4) }, compressed: { color: withLightness(hue, 0.28) } }
    : { app: { color: hue }, wired: { color: hue, shade: 0.82 }, compressed: { color: hue, shade: 0.64 } };

function PressDetail() {
  const theme = useTheme();
  const { live } = use(KeptReading);
  const hue = useHue("press");
  const memory = useReading(memoryOf);
  if (memory === null) return <Stats items={[{ key: "Memory pressure", value: "--" }, { key: "Memory on disk", value: "--" }]} />;
  const [app = "--", wired = "--", compressed = "--", cached = "--", free = "--"] = sizesText([memory.appBytes, memory.wiredBytes, memory.compressedBytes, memory.cachedBytes, memory.freeBytes]);
  const steps = memorySteps(hue, theme.scheme === "light" && live);
  const parts: ReadonlyArray<Part> = [
    { key: "app", label: "App memory", value: memory.appBytes, display: app, ...steps.app },
    { key: "wired", label: "Wired", value: memory.wiredBytes, display: wired, ...steps.wired },
    { key: "compressed", label: "Compressed", value: memory.compressedBytes, display: compressed, ...steps.compressed },
    { key: "cached", label: "Cached files", value: memory.cachedBytes, color: theme.text3, display: cached },
    { key: "free", label: "Free", value: memory.freeBytes, color: theme.line2, track: true, display: free },
  ];
  return (
    <>
      <Stats items={[{ key: "Memory pressure", value: PRESSURE[memory.pressure].word, tone: PRESSURE[memory.pressure].tone }, byteItem("Memory on disk", memory.swapUsedBytes, "fixed")]} />
      <Section title="Composition">
        <StackBar parts={parts} total={memory.totalBytes} live={live} />
      </Section>
    </>
  );
}

function TempDetail() {
  const { live } = use(KeptReading);
  const thermal = useReading(thermalOf);
  const sensors = thermal?.sensors ?? [];
  return (
    <>
      <Stats
        items={[
          reading("GPU", thermal?.gpuC, 0, "°C"),
          reading("SSD", thermal?.storageC, 0, "°C"),
          reading("Battery", thermal?.batteryC, 0, "°C"),
          { key: "Heat", value: thermal === null ? "--" : HEAT[thermal.state].word, tone: thermal === null ? "text" : HEAT[thermal.state].tone },
        ]}
      />
      {sensors.length === 0 ? null : (
        <Section title="Sensors">
          {sensors.map((sensor) => (
            <Row key={sensor.id} title={sensor.label} trailing={{ kind: "value", text: formatCelsius(sensor.celsius), tone: live ? "text" : "textStale" }} />
          ))}
        </Section>
      )}
    </>
  );
}

function RespDetail() {
  const { live } = use(KeptReading);
  const fans = useReading(fansOf);
  if (fans === null) return null;
  if (fans.length === 0) return <Empty icon="fan" title="Your Mac is fanless" detail="Temperature still reports thermal pressure" />;
  return (
    <Section>
      {fans.map((fan) => (
        <Row key={fan.id} icon="fan" title={`Fan ${String(fan.id + 1)}`} detail={`${groupDigits(String(Math.round(fan.minRpm)))} to ${formatRpm(fan.maxRpm)}`} trailing={{ kind: "value", text: formatRpm(fan.rpm), tone: live ? "text" : "textStale" }} />
      ))}
    </Section>
  );
}

const batteryState = (charging: boolean, externalPower: boolean, full: boolean): string => {
  if (charging) return "Charging";
  if (full && externalPower) return "Charged";
  return externalPower ? "On power" : "On battery";
};

/**
 * The battery's power, positive while it charges: the Mac's own watts, or voltage times current when it reports
 * 0 W or nothing (a "0.0 W" beside "1.25 A" can't both be true). `null` when that leaves nothing to go on.
 */
const flowWatts = (watts: number | null | undefined, voltage: number | undefined, amperage: number | undefined): number | null => {
  if (watts !== null && watts !== undefined && watts !== 0) return watts;
  if (voltage === undefined || amperage === undefined) return null;
  return voltage * amperage;
};

/** Battery power as its direction: "Charging" in, "Draw" out, `--` when unknown. `prefix` names it among other rails. */
const batteryFlow = (battery: BatterySample | undefined, prefix = ""): Stat => {
  const watts = battery === undefined ? null : flowWatts(battery.watts, battery.voltage, battery.amperage);
  const word = watts !== null && watts > 0 ? "Charging" : "Draw";
  const key = prefix === "" ? word : `${prefix} ${word.toLowerCase()}`;
  if (watts === null) return { key, value: "--" };
  return { key, value: fixed(Math.abs(watts), 1), unit: "W" };
};

const timeLeft = (minutes: number | null): string => (minutes === null ? "--" : formatMinutes(minutes));

function OxyDetail() {
  const battery = useReading(batteryOf);
  if (battery === null) return <Empty icon="lightning" title="Your Mac runs on wall power only" />;
  const adapter = battery?.adapter;
  return (
    <>
      <Stats
        items={[
          { key: "State", value: battery === undefined ? "--" : batteryState(battery.charging, battery.externalPower, battery.fullyCharged === true) },
          batteryFlow(battery),
          { key: battery?.charging === true ? "Full in" : "Time left", value: battery === undefined ? "--" : timeLeft(battery.timeRemainingMinutes) },
          reading("Voltage", battery?.voltage, 2, "V"),
          reading("Current", battery?.amperage, 2, "A"),
          reading("Temperature", battery?.temperatureC, 0, "°C"),
        ]}
      />
      <Section title="Health">
        <Stats
          items={[
            reading("Capacity kept", battery?.healthPercent, 0, "%"),
            reading("Max capacity", battery?.maxCapacityMah, 0, "mAh"),
            reading("Design capacity", battery?.designCapacityMah, 0, "mAh"),
            { key: "Cycles", value: groupDigits(fixed(battery?.cycleCount)), unit: battery === undefined || battery.cycleCount === null || battery.designCycleCount === undefined ? undefined : `of ${groupDigits(String(battery.designCycleCount))}` },
            reading("Charge left", battery?.remainingCapacityMah, 0, "mAh"),
            { key: "Condition", value: battery?.condition ?? "--", tone: battery === undefined || battery.condition === "Normal" ? "text" : "warning" },
          ]}
        />
      </Section>
      {adapter === undefined ? null : (
        <Section title={adapter.wireless ? "Wireless adapter" : "Adapter"}>
          <Stats
            items={[
              { key: "Adapter", value: adapter.name ?? "--" },
              reading("Rated", adapter.watts, 0, "W"),
              reading("Delivering", adapter.deliveredWatts, 1, "W"),
              { key: "Negotiated", value: adapter.voltage === undefined || adapter.amperage === undefined ? "--" : `${fixed(adapter.voltage, 1)} V · ${fixed(adapter.amperage, 2)} A` },
            ]}
          />
        </Section>
      )}
    </>
  );
}

/** A size split into used and free, both sizes set alike. */
function UsedFree({ used, free, total, labels, hue }: { readonly used: number; readonly free: number; readonly total: number; readonly labels: readonly [string, string]; readonly hue: string }) {
  const theme = useTheme();
  const { live } = use(KeptReading);
  const [usedText = "--", freeText = "--"] = sizesText([used, free]);
  return (
    <StackBar
      parts={[
        { key: "used", label: labels[0], value: used, color: hue, display: usedText },
        { key: "free", label: labels[1], value: free, color: theme.line2, display: freeText },
      ]}
      total={total}
      live={live}
    />
  );
}

function EegDetail() {
  const { live } = use(KeptReading);
  const hue = useHue("eeg");
  const gpu = useReading(gpuOf);
  const power = useReading(powerOf);
  const thermal = useReading(thermalOf);
  const total = gpu?.memoryTotalBytes;
  return (
    <>
      <Stats
        items={[
          reading("Drawing", gpu?.rendererUtilization, 0, "%"),
          reading("Geometry", gpu?.tilerUtilization, 0, "%"),
          reading("GPU cores", gpu?.coreCount),
          reading("GPU power", power?.gpuWatts, 1, "W"),
          reading("GPU temperature", thermal?.gpuC, 0, "°C"),
        ]}
      />
      {gpu === null || gpu.memoryUsedBytes === null ? null : (
        <Section title="GPU memory">
          {total === undefined ? (
            <Row title="In use" trailing={{ kind: "value", text: bytesText(gpu.memoryUsedBytes), tone: live ? "text" : "textStale" }} />
          ) : (
            <UsedFree used={gpu.memoryUsedBytes} free={Math.max(0, total - gpu.memoryUsedBytes)} total={total} labels={["In use", "Available"]} hue={hue} />
          )}
        </Section>
      )}
    </>
  );
}

/** The chip's rails and the battery's flow. The whole Mac's draw, when reported, is the line under the big number. */
function DripDetail() {
  const power = useReading(powerOf);
  const battery = useReading(batteryOf);
  return (
    <Stats
      items={[
        reading("CPU", power?.cpuWatts, 1, "W"),
        reading("GPU", power?.gpuWatts, 1, "W"),
        reading("Neural Engine", power?.aneWatts, 1, "W"),
        batteryFlow(battery ?? undefined, "Battery"),
      ]}
    />
  );
}

/** The Wi-Fi band as the Mac names it ("5 GHz"), its number and unit split like every other stat. */
const bandStat = (band: string | undefined): Stat => {
  const ghz = band === undefined ? null : /^([\d.]+) GHz$/.exec(band);
  return { key: "Band", value: ghz?.[1] ?? band ?? "--", unit: ghz === null ? undefined : "GHz" };
};

function TeleDetail() {
  const { live } = use(KeptReading);
  const network = useReading(networkOf);
  const wifi = network?.wifi;
  const links = network?.links ?? [];
  const primary = network?.primaryInterface ?? null;
  // The route the Mac uses goes in the Wi-Fi meta when it is Wi-Fi; Connections lists every other link, and the active
  // one too when it isn't Wi-Fi (Ethernet), so the link in use always shows somewhere.
  const wifiInUse = wifi !== undefined && links.some((link) => link.name === primary && link.kind === "wifi");
  const others = links.filter((link) => !(wifiInUse && link.name === primary));
  return (
    <>
      <Section title="Since your Mac started">
        <Stats items={[byteItem("Down", network?.totalInBytes), byteItem("Up", network?.totalOutBytes)]} />
      </Section>
      {wifi === undefined ? null : (
        <Section title="Wi-Fi" meta={wifiInUse ? [wifi.ssid, "in use"].filter((part) => part !== undefined).join(" · ") : wifi.ssid}>
          <Stats
            items={[
              reading("Signal", wifi.rssi, 0, "dBm"),
              reading("Noise", wifi.noise, 0, "dBm"),
              reading("Link speed", wifi.txRateMbps, 0, "Mbps"),
              bandStat(wifi.band),
              reading("Channel", wifi.channel),
            ]}
          />
        </Section>
      )}
      {others.length === 0 ? null : (
        <Section title="Connections">
          {others.map((link) => (
            <Row key={link.name} title={link.label} trailing={{ kind: "value", text: link.active ? `${rateText(link.inBytesPerSec)} down · ${rateText(link.outBytesPerSec)} up` : "Idle", tone: !live ? "textStale" : link.active ? "text" : "text3" }} />
          ))}
        </Section>
      )}
    </>
  );
}

function DiskDetail() {
  const hue = useHue("disk");
  const disk = useReading(diskOf);
  const health = disk?.health;
  const free = disk?.freeBytes;
  const total = disk?.totalBytes;
  return (
    <>
      <Stats items={[byteItem("Free", free), byteItem("Size", total)]} />
      {free === undefined || total === undefined ? null : (
        <Section title={disk?.volume ?? "Startup disk"}>
          <UsedFree used={total - free} free={free} total={total} labels={["Used", "Free"]} hue={hue} />
        </Section>
      )}
      {health === undefined ? null : (
        <Section title="Drive health">
          <Stats
            items={[
              { key: "Model", value: health.model ?? "--" },
              { key: "Worn", value: String(health.wearPercent), unit: "%", tone: health.warning || health.wearPercent >= 80 ? "warning" : "text" },
              { key: "Spare", value: String(health.sparePercent), unit: "%" },
              byteItem("Written", health.writtenBytes),
              byteItem("Read", health.readBytes),
              reading("Powered on", health.powerOnHours, 0, "h"),
              reading("Unsafe shutdowns", health.unsafeShutdowns),
              reading("Temperature", health.celsius, 0, "°C"),
            ]}
          />
        </Section>
      )}
    </>
  );
}

/** The extra numbers under each reading's chart. */
export const CHANNEL_DETAILS: Record<Channel, () => ReactNode> = {
  pulse: PulseDetail,
  press: PressDetail,
  temp: TempDetail,
  resp: RespDetail,
  oxy: OxyDetail,
  eeg: EegDetail,
  drip: DripDetail,
  tele: TeleDetail,
  disk: DiskDetail,
};

const styles = StyleSheet.create({
  coreColumn: { width: "50%" },
  coreLeft: { paddingRight: 16 },
  core: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  coreValue: { marginLeft: "auto", minWidth: 48, alignItems: "flex-end" },
});
