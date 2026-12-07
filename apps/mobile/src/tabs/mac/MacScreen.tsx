import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp, NativeStackScreenProps } from "@react-navigation/native-stack";
import { sessions } from "@vitals/app/connection/session.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { CHANNELS, LIVE_TOPICS } from "@vitals/app/features/chart/channels.ts";
import { useLiveTopics } from "@vitals/app/features/chart/hooks.ts";
import { isBroken, LinkState } from "./LinkState.tsx";
import { GRACE_SECONDS } from "@vitals/app/features/orders/labels.ts";
import { secondsLeft } from "@vitals/app/state/countdown.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useLatest, useLink, useNow, useSignal, useWord } from "@vitals/app/state/useVitals.ts";
import { bytes, fixed, type Reading } from "@vitals/app/state/vitals.ts";
import { type Command, type KeepAwakeState, type LiveSample, PROTOCOL_VERSION } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import type { Channel, Tone as WordTone } from "@vitals/ui";
import { useEffect, useState } from "react";
import { Alert } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Banner, Grid, Row, Screen, Section, Segmented, Status, type StatusTone, Tile } from "../../kit/parts.tsx";
import { type Theme, useTheme } from "../../kit/theme.ts";
import { useMacReset } from "../../lib/macReset.ts";
import { ALERT_TITLE, send, useAccess, useMac } from "../../lib/remote.ts";
import type { MacStackParams } from "../../navigation.ts";
import { UpdateNeeded } from "../settings/UpdatesScreen.tsx";
import { LinkSheet } from "../files/SendSheets.tsx";
import { sheet } from "../../kit/sheet.tsx";

type Props = NativeStackScreenProps<MacStackParams, "Mac">;

type Accent = keyof Theme["chart"] | "info";

type TileDef = { readonly channel: Channel; readonly label: string; readonly icon: IconName; readonly accent: Accent };

const TILES: ReadonlyArray<TileDef> = [
  { channel: "pulse", label: "CPU", icon: "cpu", accent: "cpu" },
  { channel: "eeg", label: "GPU", icon: "monitorPlay", accent: "gpu" },
  { channel: "press", label: "Memory", icon: "memory", accent: "memory" },
  { channel: "temp", label: "Temperature", icon: "thermometerSimple", accent: "temperature" },
  { channel: "tele", label: "Network", icon: "wifiHigh", accent: "network" },
  { channel: "disk", label: "Disk", icon: "hardDrives", accent: "info" },
  { channel: "resp", label: "Fans", icon: "fan", accent: "fans" },
  { channel: "oxy", label: "Battery", icon: "batteryHigh", accent: "battery" },
];

type MiniDef = { readonly label: string; readonly channel: Channel; readonly reading: (sample: LiveSample | null) => Reading };

const MINIS: ReadonlyArray<MiniDef> = [
  { label: "Power", channel: "drip", reading: CHANNELS.drip.reading },
  { label: "Swap", channel: "press", reading: (sample) => bytes(sample?.memory?.swapUsedBytes) },
  { label: "Wi-Fi", channel: "tele", reading: (sample) => ({ value: fixed(sample?.network?.wifiRssi), unit: typeof sample?.network?.wifiRssi === "number" ? "dBm" : "" }) },
  { label: "Free", channel: "disk", reading: (sample) => bytes(sample?.disk?.freeBytes, 0) },
];

const accentOf = (theme: Theme, accent: Accent): string => (accent === "info" ? theme.info : theme.chart[accent]);

const fansOf = (sample: LiveSample | null): boolean | null => (sample?.fans === undefined ? null : sample.fans.length > 0);
const batteryOf = (sample: LiveSample | null): boolean | null => (sample?.battery === undefined ? null : sample.battery !== null);

/** What a screen reader hears: the reading shown, or no signal when it shows `--`. */
const readingLabel = (name: string, text: string): string => (text === "--" ? `${name}, no signal` : `${name}, ${text}`);

const statusTone = (alerts: ReadonlyArray<{ readonly severity: string }>, tone: WordTone): StatusTone => {
  if (alerts.some((alert) => alert.severity === "critical")) return "error";
  if (alerts.length > 0 || tone === "alarmMedium") return "warning";
  if (tone === "alarmHigh") return "error";
  return "success";
};

function LiveTile({ def, onOpen }: { readonly def: TileDef; readonly onOpen: (channel: Channel) => void }) {
  const theme = useTheme();
  const reading = useLatest(CHANNELS[def.channel].reading);
  const signal = useSignal();
  const shown = signal && reading.value !== "--";
  return (
    <Tile
      icon={def.icon}
      label={def.label}
      value={shown ? reading.value : "--"}
      unit={shown && reading.unit !== "" ? reading.unit : undefined}
      accent={signal ? accentOf(theme, def.accent) : theme.textDisabled}
      onPress={() => onOpen(def.channel)}
    />
  );
}

function Mini({ def, onOpen }: { readonly def: MiniDef; readonly onOpen: (channel: Channel) => void }) {
  const reading = useLatest(def.reading);
  const signal = useSignal();
  const text = signal && reading.value !== "--" ? `${reading.value}${reading.unit === "" ? "" : ` ${reading.unit}`}` : "--";
  return <Row title={def.label} trailing={{ kind: "value", text }} accessibilityLabel={readingLabel(def.label, text)} onPress={() => onOpen(def.channel)} />;
}

const HOUR = 3_600_000;

type Awake = "off" | "1h" | "4h";

const AWAKE: ReadonlyArray<{ readonly value: Awake; readonly label: string }> = [
  { value: "off", label: "Off" },
  { value: "1h", label: "1 hour" },
  { value: "4h", label: "4 hours" },
];

/** Which option matches what the Mac reports. A pick the Mac accepted holds; otherwise the nearest choice. */
const awakeOf = (state: KeepAwakeState | null, chosen: Awake | null): Awake => {
  if (state?.active !== true) return "off";
  if (state.until === null) return "4h";
  if (chosen !== null && chosen !== "off") return chosen;
  return state.until - Date.now() <= 2.5 * HOUR ? "1h" : "4h";
};

function KeepAwake() {
  const remote = useRemote();
  const access = useAccess();
  const state = useStore(remote.events.keepAwake);
  const [chosen, setChosen] = useState<Awake | null>(null);
  const screen = state?.active === true && state.display;
  const choose = (next: Awake) => {
    if (!access.operate) return;
    if (next === "off") return void send(remote, { _tag: "AllowSleep" }, "Your Mac can sleep again").then((ok) => ok && setChosen(null));
    const until = Date.now() + (next === "1h" ? HOUR : 4 * HOUR);
    void send(remote, { _tag: "KeepAwake", until, display: screen, whileProcess: null }, `Keeping your Mac awake for ${next === "1h" ? "1 hour" : "4 hours"}`).then((ok) => ok && setChosen(next));
  };
  const keepScreen = (display: boolean) => {
    if (state?.active !== true) return;
    void send(remote, { _tag: "KeepAwake", until: state.until, display, whileProcess: state.whileProcess }, display ? "The Mac's screen stays on" : "The Mac's screen can turn off");
  };
  const detail = state?.active !== true ? "Sleeps on its own" : state.until === null ? "Until you stop it" : `Until ${formatClock(state.until)}`;
  return (
    <Section title="Keep awake">
      <Row icon="coffee" title="Keep awake" detail={detail} />
      <Segmented options={AWAKE} value={awakeOf(state, chosen)} onChange={choose} />
      <Row icon="monitorPlay" title="Keep the screen on" disabled={!access.operate || state?.active !== true} trailing={{ kind: "switch", on: screen, onChange: keepScreen }} />
    </Section>
  );
}

type Ending = "Restart" | "ShutDown" | "LogOut";

const ENDINGS: Record<Ending, { readonly title: string; readonly action: string; readonly command: Command }> = {
  Restart: { title: "Restart your Mac?", action: "Restart", command: { _tag: "Restart", graceSeconds: GRACE_SECONDS } },
  ShutDown: { title: "Shut down your Mac?", action: "Shut Down", command: { _tag: "ShutDown", graceSeconds: GRACE_SECONDS } },
  LogOut: { title: "Log out of your Mac?", action: "Log Out", command: { _tag: "LogOut", graceSeconds: GRACE_SECONDS } },
};

function Control() {
  const remote = useRemote();
  const access = useAccess();
  const audio = useStore(remote.events.audio);
  const navigation = useNavigation<NativeStackNavigationProp<MacStackParams>>();
  const theme = useTheme();
  const muted = audio?.muted === true;
  const confirm = (ending: Ending) => {
    const spec = ENDINGS[ending];
    Alert.alert(spec.title, `Open apps may ask to save first. You have ${String(GRACE_SECONDS)} seconds to cancel.`, [
      { text: "Cancel", style: "cancel" },
      { text: spec.action, style: "destructive", onPress: () => void send(remote, spec.command, null) },
    ]);
  };
  return (
    <>
      <Section title="Control">
        <Row icon={muted ? "speakerSlash" : "speakerHigh"} title="Mute" disabled={!access.operate || (audio?.muted ?? null) === null} trailing={{ kind: "switch", on: muted, onChange: (next) => void send(remote, { _tag: "SetMuted", muted: next }, next ? "Mac muted" : "Mac unmuted") }} />
        <Row icon="mapPin" title="Find my Mac" detail="Plays a sound" disabled={!access.operate} onPress={() => void send(remote, { _tag: "Locate" }, "Playing a sound on your Mac")} />
        <Row icon="link" title="Open a link" disabled={!access.operate} trailing={{ kind: "chevron" }} onPress={() => sheet.open(LinkSheet)} />
        <Row icon="appWindow" title="Apps" trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Apps")} />
        <Row icon="terminalWindow" title="Terminal" trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Terminal")} />
      </Section>
      <Section title="Power">
        <Row icon="arrowClockwise" title="Restart" disabled={!access.destructive} onPress={() => confirm("Restart")} />
        <Row icon="power" iconTone={theme.error} title="Shut down" titleTone="error" disabled={!access.destructive} onPress={() => confirm("ShutDown")} />
        <Row icon="lockSimple" title="Log out" disabled={!access.destructive} onPress={() => confirm("LogOut")} />
      </Section>
    </>
  );
}

function Attention() {
  const remote = useRemote();
  const state = useStore(remote.connection.state);
  const alerts = useStore(remote.events.alerts);
  const reset = useMacReset();
  const now = useNow(1000);
  if (reset !== null) {
    return (
      <Banner
        icon="warningCircle"
        tone="warning"
        title={`${reset} has a new key`}
        detail="Vitals on it was reset or reinstalled."
        action="Pair again"
        onAction={() =>
          Alert.alert(`Pair again with ${reset}?`, "This phone forgets the old pairing, then you pick the Mac on the next screen.", [
            { text: "Cancel", style: "cancel" },
            { text: "Pair Again", onPress: () => void sessions.forget() },
          ])
        }
      />
    );
  }
  if (state._tag === "Backoff") return <Banner icon="wifiSlash" tone="warning" title="Reconnecting" detail={`Next try in ${secondsLeft(state.retryAt, now)}`} action="Retry" onAction={() => remote.connection.wake("manual")} />;
  const first = alerts.find((alert) => alert.severity === "critical") ?? alerts[0];
  if (first === undefined) return null;
  const more = alerts.length > 1 ? ` and ${String(alerts.length - 1)} more` : "";
  return <Banner icon="warningCircle" tone={first.severity === "critical" ? "error" : "warning"} title={ALERT_TITLE[first.rule]} detail={`${first.summary}${more}`} />;
}

export function MacScreen({ navigation }: Props) {
  useLiveTopics(LIVE_TOPICS);
  const remote = useRemote();
  const state = useStore(remote.connection.state);
  const mac = useMac();
  const word = useWord();
  const link = useLink();
  const signal = useSignal();
  const access = useAccess();
  const alerts = useStore(remote.events.alerts);
  const fans = useLatest(fansOf) ?? mac?.hasFans !== false;
  const battery = useLatest(batteryOf) ?? mac?.hasBattery !== false;
  const title = mac?.name ?? "Mac";
  useEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (state._tag === "Incompatible" && (state.serverProtocol ?? 0) > PROTOCOL_VERSION) return <UpdateNeeded who={title} />;
  if (isBroken(state)) return <LinkState state={state} who={title} />;
  const open = (channel: Channel) => navigation.navigate("Channel", { channel });
  const tiles = TILES.filter((tile) => (tile.channel !== "resp" || fans) && (tile.channel !== "oxy" || battery));
  const detail = mac === null ? link.label : `${mac.chip} · ${link.label}`;
  return (
    <Screen>
      <Status icon="desktopTower" tone={signal ? statusTone(alerts, word.tone) : "neutral"} title={signal ? word.word.replace(/\.$/, "") : "No signal yet"} detail={detail} />
      <Attention />
      <Section title="Live">
        <Grid>
          {tiles.map((tile) => (
            <LiveTile key={tile.channel} def={tile} onOpen={open} />
          ))}
        </Grid>
      </Section>
      <Section>
        {MINIS.map((mini) => (
          <Mini key={mini.label} def={mini} onOpen={open} />
        ))}
      </Section>
      <KeepAwake />
      <Control />
      {access.operate ? null : <Banner icon="eye" tone="neutral" title="Watch only" detail="Turn on control for this phone in Vitals on the Mac." />}
    </Screen>
  );
}
