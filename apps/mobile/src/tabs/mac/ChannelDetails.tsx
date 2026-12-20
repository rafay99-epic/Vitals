import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useLastReading } from "@vitals/app/state/useVitals.ts";
import { bytes, fixed } from "@vitals/app/state/vitals.ts";
import type { CoreSample, LiveSample } from "@vitals/contracts";
import { formatCelsius, formatMinutes, formatPercent, formatRpm, type Precision } from "@vitals/shared";
import type { Channel } from "@vitals/ui";
import { createContext, type ReactNode, use, useState } from "react";
import { type LayoutChangeEvent, StyleSheet, View } from "react-native";

import { Txt, type Tone } from "../../kit/Text.tsx";
import { Empty, Grid, Row, Section } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { HEAT, PRESSURE } from "../../lib/words.ts";
import { channelColor, type Part, SparkGrid, type Spot, StackBar } from "./Chart.tsx";

/** How current the numbers under a reading are: `shown` false shows `--`, `live` false shows kept ones in grey. */
export type Kept = { readonly shown: boolean; readonly live: boolean };

export const KeptReading = createContext<Kept>({ shown: true, live: true });

/** The reading these numbers come from: live, or the kept one while it's recent enough to show. */
const useReading = <S,>(select: (sample: LiveSample | null) => S): S => {
  const kept = use(KeptReading);
  const value = useLastReading(select);
  return kept.shown ? value : select(null);
};

type Stat = { readonly key: string; readonly value: string; readonly unit?: string | undefined; readonly tone?: Tone };

const reading = (key: string, value: number | null | undefined, digits = 0, unit = ""): Stat => ({ key, value: fixed(value, digits), unit: value === null || value === undefined ? undefined : unit });

/** A size; a live one (memory in use, swap) passes `fixed` so its decimal holds as it changes. */
const byteItem = (key: string, value: number | null | undefined, precision: Precision = "trim"): Stat => {
  const parts = bytes(value, 1, precision);
  return { key, value: parts.value, unit: parts.unit === "" ? undefined : parts.unit };
};

/** A live rate, decimal held: "3.0 MB/s". */
const rateItem = (key: string, value: number | null | undefined): Stat => {
  const parts = bytes(value, 1, "fixed");
  return { key, value: parts.value, unit: parts.unit === "" ? undefined : `${parts.unit}/s` };
};

const bytesText = (value: number): string => {
  const parts = bytes(value);
  return `${parts.value} ${parts.unit}`;
};

const rateText = (value: number): string => {
  const parts = bytes(value, 1, "fixed");
  return `${parts.value} ${parts.unit}/s`;
};

/** Label over value, two to a row: the extra numbers for a reading. */
function Stats({ items }: { readonly items: ReadonlyArray<Stat> }) {
  const { live } = use(KeptReading);
  return (
    <Grid>
      {items.map((item) => (
        <View key={item.key} style={{ paddingVertical: 8, gap: 2 }} accessible accessibilityLabel={item.value === "--" ? `${item.key}, no signal` : `${item.key}, ${item.value} ${item.unit ?? ""}`}>
          <Txt variant="caption" tone="text3">{item.key}</Txt>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
            <Txt variant="headline" tone={live ? (item.tone ?? "text") : "text3"} tabular lines={1}>{item.value}</Txt>
            {item.unit === undefined ? null : <Txt variant="footnote" tone="text3">{item.unit}</Txt>}
          </View>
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
const systemWattsOf = (sample: LiveSample | null) => sample?.systemWatts ?? null;
const networkOf = (sample: LiveSample | null) => sample?.network ?? null;
const diskOf = (sample: LiveSample | null) => sample?.disk ?? null;

const SPARK = { width: 56, height: 20 } as const;

type Place = (event: LayoutChangeEvent) => void;

/** One core's label and value, with an empty slot where `Cores` draws its line. */
function CoreCell({ label, value, onLayout, onSpark }: { readonly label: string; readonly value: number; readonly onLayout: Place; readonly onSpark: Place | undefined }) {
  const theme = useTheme();
  const { live } = use(KeptReading);
  return (
    <View style={[styles.core, { borderBottomColor: theme.line }]} onLayout={onLayout} accessible accessibilityLabel={`Core ${label}, ${formatPercent(value)}`}>
      <Txt variant="caption" tone="text3" style={{ width: 28 }}>{label}</Txt>
      <View style={SPARK} onLayout={onSpark} />
      <Txt variant="callout" tone={live ? "text" : "text3"} tabular style={{ marginLeft: "auto" }}>{fixed(value)}</Txt>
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

/** Every core in a two-column grid. All the lines share one canvas over the grid, placed from the cells' layout. */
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
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16 }}>
      {cores.map((core, index) => (
        <CoreCell key={core.id} label={coreLabel(cores, index)} value={core.percent} onLayout={place(index)} onSpark={index === 0 ? (event) => setOffset(spotOf(event)) : undefined} />
      ))}
      <SparkGrid source={remote.live.cores} count={cores.length} cells={cells} offset={offset} color={live ? channelColor(theme, "pulse") : theme.text3} width={SPARK.width} height={SPARK.height} max={100} />
    </View>
  );
}

function PulseDetail() {
  const cpu = useReading(cpuOf);
  const performance = cpu?.perCore.filter((core) => core.isPerformance).length ?? 0;
  const efficiency = (cpu?.perCore.length ?? 0) - performance;
  return (
    <>
      <Stats
        items={[
          reading("Total", cpu?.overall, 0, "%"),
          reading("Performance", cpu?.performance, 0, "%"),
          reading("Efficiency", cpu?.efficiency, 0, "%"),
          { key: "Cores", value: cpu === null ? "--" : String(cpu.perCore.length), unit: cpu === null ? undefined : `· ${String(efficiency)} E · ${String(performance)} P` },
        ]}
      />
      {cpu === null || cpu.perCore.length === 0 ? null : (
        <Section title="Cores">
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

function PressDetail() {
  const theme = useTheme();
  const { live } = use(KeptReading);
  const hue = useHue("press");
  const memory = useReading(memoryOf);
  if (memory === null) return <Stats items={[{ key: "Used", value: "--" }]} />;
  const parts: ReadonlyArray<Part> = [
    { key: "app", label: "App memory", value: memory.appBytes, color: hue, display: bytesText(memory.appBytes) },
    { key: "wired", label: "Wired", value: memory.wiredBytes, color: hue, shade: 0.6, display: bytesText(memory.wiredBytes) },
    { key: "compressed", label: "Compressed", value: memory.compressedBytes, color: hue, shade: 0.32, display: bytesText(memory.compressedBytes) },
    { key: "cached", label: "Cached files", value: memory.cachedBytes, color: theme.text3, display: bytesText(memory.cachedBytes) },
    { key: "free", label: "Free", value: memory.freeBytes, color: theme.line2, display: bytesText(memory.freeBytes) },
  ];
  return (
    <>
      <Stats
        items={[
          byteItem("Used", memory.usedBytes, "fixed"),
          { key: "Memory", value: PRESSURE[memory.pressure].word, tone: PRESSURE[memory.pressure].tone },
          byteItem("Swap", memory.swapUsedBytes, "fixed"),
          byteItem("Total", memory.totalBytes),
        ]}
      />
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
          reading("CPU", thermal?.cpuC, 0, "°C"),
          reading("GPU", thermal?.gpuC, 0, "°C"),
          reading("SSD", thermal?.storageC, 0, "°C"),
          reading("Battery", thermal?.batteryC, 0, "°C"),
          { key: "Heat", value: thermal === null ? "--" : HEAT[thermal.state].word, tone: thermal === null ? "text" : HEAT[thermal.state].tone },
        ]}
      />
      {sensors.length === 0 ? null : (
        <Section title="Sensors">
          {sensors.map((sensor) => (
            <Row key={sensor.id} title={sensor.label} trailing={{ kind: "value", text: formatCelsius(sensor.celsius), tone: live ? "text" : "text3" }} />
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
  if (fans.length === 0) return <Empty icon="fan" title="This Mac is fanless" detail="Temperature still reports thermal pressure." />;
  return (
    <Section title="Fans">
      {fans.map((fan) => (
        <Row key={fan.id} icon="fan" title={`Fan ${String(fan.id + 1)}`} detail={`${String(Math.round(fan.minRpm))} to ${String(Math.round(fan.maxRpm))} rpm`} trailing={{ kind: "value", text: formatRpm(fan.rpm), tone: live ? "text" : "text3" }} />
      ))}
    </Section>
  );
}

const batteryState = (charging: boolean, externalPower: boolean, full: boolean): string => {
  if (charging) return "Charging";
  if (full && externalPower) return "Charged";
  return externalPower ? "On power" : "On battery";
};

/** Battery power as its direction: "Charging" in, "Draw" out, `--` when the Mac doesn't say. `prefix` names it among other rails. */
const batteryFlow = (watts: number | null | undefined, prefix = ""): Stat => {
  const word = watts !== null && watts !== undefined && watts > 0 ? "Charging" : "Draw";
  const key = prefix === "" ? word : `${prefix} ${word.toLowerCase()}`;
  if (watts === null || watts === undefined) return reading(key, watts);
  return { key, value: fixed(Math.abs(watts), 1), unit: "W" };
};

const timeLeft = (minutes: number | null): string => (minutes === null ? "--" : formatMinutes(minutes));

function OxyDetail() {
  const battery = useReading(batteryOf);
  if (battery === null) return <Empty icon="lightning" title="This Mac runs on wall power only" />;
  const adapter = battery?.adapter;
  return (
    <>
      <Stats
        items={[
          reading("Charge", battery?.percent, 0, "%"),
          { key: "State", value: battery === undefined ? "--" : batteryState(battery.charging, battery.externalPower, battery.fullyCharged === true) },
          batteryFlow(battery?.watts),
          { key: battery?.charging === true ? "Full in" : "Time left", value: battery === undefined ? "--" : timeLeft(battery.timeRemainingMinutes) },
          reading("Voltage", battery?.voltage, 2, "V"),
          reading("Current", battery?.amperage, 2, "A"),
          reading("Temperature", battery?.temperatureC, 0, "°C"),
        ]}
      />
      <Section title="Health">
        <Stats
          items={[
            reading("Health", battery?.healthPercent, 0, "%"),
            reading("Max capacity", battery?.maxCapacityMah, 0, "mAh"),
            reading("Design capacity", battery?.designCapacityMah, 0, "mAh"),
            { key: "Cycles", value: fixed(battery?.cycleCount), unit: battery === undefined || battery.cycleCount === null || battery.designCycleCount === undefined ? undefined : `of ${String(battery.designCycleCount)}` },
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

function EegDetail() {
  const theme = useTheme();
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
          reading("Busy", gpu?.utilization, 0, "%"),
          reading("Renderer", gpu?.rendererUtilization, 0, "%"),
          reading("Tiler", gpu?.tilerUtilization, 0, "%"),
          reading("GPU cores", gpu?.coreCount),
          reading("GPU power", power?.gpuWatts, 1, "W"),
          reading("Neural Engine", power?.aneWatts, 1, "W"),
          reading("GPU temperature", thermal?.gpuC, 0, "°C"),
        ]}
      />
      {gpu === null || gpu.memoryUsedBytes === null ? null : (
        <Section title="GPU memory">
          {total === undefined ? (
            <Row title="In use" trailing={{ kind: "value", text: bytesText(gpu.memoryUsedBytes), tone: live ? "text" : "text3" }} />
          ) : (
            <StackBar
              parts={[
                { key: "used", label: "In use", value: gpu.memoryUsedBytes, color: hue, display: bytesText(gpu.memoryUsedBytes) },
                { key: "free", label: "Available", value: Math.max(0, total - gpu.memoryUsedBytes), color: theme.line2, display: bytesText(Math.max(0, total - gpu.memoryUsedBytes)) },
              ]}
              total={total}
              live={live}
            />
          )}
        </Section>
      )}
    </>
  );
}

function DripDetail() {
  const power = useReading(powerOf);
  const system = useReading(systemWattsOf);
  const battery = useReading(batteryOf);
  return (
    <Stats
      items={[
        reading("Whole Mac", system, 1, "W"),
        reading("CPU", power?.cpuWatts, 1, "W"),
        reading("GPU", power?.gpuWatts, 1, "W"),
        reading("Neural Engine", power?.aneWatts, 1, "W"),
        batteryFlow(battery?.watts, "Battery"),
      ]}
    />
  );
}

function TeleDetail() {
  const { live } = use(KeptReading);
  const network = useReading(networkOf);
  const wifi = network?.wifi;
  const links = network?.links ?? [];
  const primary = network?.primaryInterface ?? null;
  // The connection the Mac uses by its plain name ("Wi-Fi"), not its interface ("en0").
  const using = primary === null ? "--" : (links.find((link) => link.name === primary)?.label ?? primary);
  return (
    <>
      <Stats items={[rateItem("Down", network?.inBytesPerSec), rateItem("Up", network?.outBytesPerSec), { key: "Using", value: using }]} />
      <Section title="Since the Mac started">
        <Stats items={[byteItem("Down", network?.totalInBytes), byteItem("Up", network?.totalOutBytes)]} />
      </Section>
      {wifi === undefined ? null : (
        <Section title={wifi.ssid === undefined ? "Wi-Fi" : `Wi-Fi: ${wifi.ssid}`}>
          <Stats
            items={[
              reading("Signal", wifi.rssi, 0, "dBm"),
              reading("Noise", wifi.noise, 0, "dBm"),
              reading("Link speed", wifi.txRateMbps, 0, "Mbps"),
              { key: "Band", value: wifi.band === undefined ? "--" : wifi.channel === undefined ? wifi.band : `${wifi.band} · ch ${String(wifi.channel)}` },
            ]}
          />
        </Section>
      )}
      {links.length === 0 ? null : (
        <Section title="Connections">
          {links.map((link) => (
            <Row
              key={link.name}
              title={link.label}
              detail={link.active ? `Up ${rateText(link.outBytesPerSec)}` : undefined}
              trailing={{ kind: "value", text: link.active ? `Down ${rateText(link.inBytesPerSec)}` : "Idle", tone: live && link.active ? "text" : "text3" }}
            />
          ))}
        </Section>
      )}
    </>
  );
}

function DiskDetail() {
  const theme = useTheme();
  const { live } = use(KeptReading);
  const hue = useHue("disk");
  const disk = useReading(diskOf);
  const health = disk?.health;
  const free = disk?.freeBytes;
  const total = disk?.totalBytes;
  return (
    <>
      <Stats items={[rateItem("Read", disk?.readBytesPerSec), rateItem("Write", disk?.writeBytesPerSec), byteItem("Free", free), byteItem("Size", total)]} />
      {free === undefined || total === undefined ? null : (
        <Section title={disk?.volume ?? "Startup disk"}>
          <StackBar
            parts={[
              { key: "used", label: "Used", value: total - free, color: hue, display: bytesText(total - free) },
              { key: "free", label: "Free", value: free, color: theme.line2, display: bytesText(free) },
            ]}
            total={total}
            live={live}
          />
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
  core: { width: "46%", flexGrow: 1, flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
});
