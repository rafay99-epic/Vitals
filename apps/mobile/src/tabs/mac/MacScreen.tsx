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
import { type Freshness, useFreshness, useLastReading, useLink, useLive, useNow, useWord } from "@vitals/app/state/useVitals.ts";
import { bytes, fixed, type Reading } from "@vitals/app/state/vitals.ts";
import type { Alert as MacAlert, Command, KeepAwakeState, LiveSample } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import type { Channel, Tone as WordTone } from "@vitals/ui";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Alert } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Banner, Grid, Notice, Row, Screen, Section, Segmented, StatusLine, type StatusTone, Tile } from "../../kit/parts.tsx";
import { type Theme, useTheme } from "../../kit/theme.ts";
import { useMacReset } from "../../lib/macReset.ts";
import { ALERT_TITLE, send, useAccess, useMac } from "../../lib/remote.ts";
import type { MacStackParams } from "../../navigation.ts";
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

/** A small reading row. It opens its channel's screen, or `screen` when it has a page of its own. */
type MiniDef = { readonly label: string; readonly reading: (sample: LiveSample | null) => Reading } & ({ readonly channel: Channel } | { readonly screen: "Disk" });

const MINIS: ReadonlyArray<MiniDef> = [
  { label: "Power", channel: "drip", reading: CHANNELS.drip.reading },
  { label: "Swap", channel: "press", reading: (sample) => bytes(sample?.memory?.swapUsedBytes) },
  { label: "Wi-Fi", channel: "tele", reading: (sample) => ({ value: fixed(sample?.network?.wifiRssi), unit: typeof sample?.network?.wifiRssi === "number" ? "dBm" : "" }) },
  { label: "Free", screen: "Disk", reading: (sample) => bytes(sample?.disk?.freeBytes, 0) },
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

/** Whether a reading is shown at all, and whether in grey, for how current it is. */
const shows = (freshness: Freshness): boolean => freshness.kind === "live" || freshness.kind === "saved";

function LiveTile({ def, freshness, onOpen }: { readonly def: TileDef; readonly freshness: Freshness; readonly onOpen: (channel: Channel) => void }) {
  const theme = useTheme();
  const reading = useLastReading(CHANNELS[def.channel].reading);
  const shown = shows(freshness) && reading.value !== "--";
  const live = freshness.kind === "live";
  return (
    <Tile
      icon={def.icon}
      label={def.label}
      value={shown ? reading.value : "--"}
      unit={shown && reading.unit !== "" ? reading.unit : undefined}
      accent={live ? accentOf(theme, def.accent) : theme.textDisabled}
      dim={!live}
      onPress={() => onOpen(def.channel)}
    />
  );
}

function Mini({ def, freshness, onOpen }: { readonly def: MiniDef; readonly freshness: Freshness; readonly onOpen: (def: MiniDef) => void }) {
  const reading = useLastReading(def.reading);
  const text = shows(freshness) && reading.value !== "--" ? `${reading.value}${reading.unit === "" ? "" : ` ${reading.unit}`}` : "--";
  return <Row title={def.label} trailing={{ kind: "value", text, tone: freshness.kind === "live" ? "text2" : "text3" }} accessibilityLabel={readingLabel(def.label, text)} onPress={() => onOpen(def)} />;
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

function KeepAwake({ live }: { readonly live: boolean }) {
  const remote = useRemote();
  const access = useAccess();
  const state = useStore(remote.events.keepAwake);
  const [chosen, setChosen] = useState<Awake | null>(null);
  const screen = state?.active === true && state.display;
  const choose = (next: Awake) => {
    if (!access.operate || !live) return;
    if (next === "off") return void send(remote, { _tag: "AllowSleep" }, "Your Mac can sleep again").then((ok) => ok && setChosen(null));
    const until = Date.now() + (next === "1h" ? HOUR : 4 * HOUR);
    void send(remote, { _tag: "KeepAwake", until, display: screen, whileProcess: null }, `Keeping your Mac awake for ${next === "1h" ? "1 hour" : "4 hours"}`).then((ok) => ok && setChosen(next));
  };
  const keepScreen = (display: boolean) => {
    if (state?.active !== true) return;
    void send(remote, { _tag: "KeepAwake", until: state.until, display, whileProcess: state.whileProcess }, display ? "The Mac's screen stays on" : "The Mac's screen can turn off");
  };
  // Until the Mac answers there is nothing honest to show: no "Off", no selected option.
  const detail = !live || state === null ? "Needs your Mac" : !state.active ? "Sleeps on its own" : state.until === null ? "Until you stop it" : `Until ${formatClock(state.until)}`;
  return (
    <Section title="Keep awake">
      <Row icon="coffee" title="Keep awake" detail={detail} disabled={!live} />
      <Segmented options={AWAKE} value={awakeOf(state, chosen)} onChange={choose} disabled={!live} />
      <Row icon="monitorPlay" title="Keep the screen on" disabled={!live || !access.operate || state?.active !== true} trailing={{ kind: "switch", on: screen, onChange: keepScreen }} />
    </Section>
  );
}

type Ending = "Restart" | "ShutDown" | "LogOut";

const ENDINGS: Record<Ending, { readonly title: string; readonly action: string; readonly command: Command }> = {
  Restart: { title: "Restart your Mac?", action: "Restart", command: { _tag: "Restart", graceSeconds: GRACE_SECONDS } },
  ShutDown: { title: "Shut down your Mac?", action: "Shut Down", command: { _tag: "ShutDown", graceSeconds: GRACE_SECONDS } },
  LogOut: { title: "Log out of your Mac?", action: "Log Out", command: { _tag: "LogOut", graceSeconds: GRACE_SECONDS } },
};

function Control({ live }: { readonly live: boolean }) {
  const remote = useRemote();
  const access = useAccess();
  const audio = useStore(remote.events.audio);
  const navigation = useNavigation<NativeStackNavigationProp<MacStackParams>>();
  const theme = useTheme();
  const muted = audio?.muted === true;
  const offline = live ? undefined : "Needs your Mac";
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
        <Row icon={muted ? "speakerSlash" : "speakerHigh"} title="Mute" detail={offline} disabled={!live || !access.operate || (audio?.muted ?? null) === null} trailing={{ kind: "switch", on: muted && live, onChange: (next) => void send(remote, { _tag: "SetMuted", muted: next }, next ? "Mac muted" : "Mac unmuted") }} />
        <Row icon="mapPin" title="Find my Mac" detail={offline ?? "Plays a sound"} disabled={!live || !access.operate} onPress={() => void send(remote, { _tag: "Locate" }, "Playing a sound on your Mac")} />
        <Row icon="link" title="Open a link" detail={offline} disabled={!live || !access.operate} trailing={{ kind: "chevron" }} onPress={() => sheet.open(LinkSheet)} />
        <Row icon="appWindow" title="Apps" detail={offline} disabled={!live} trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Apps")} />
        <Row icon="terminalWindow" title="Terminal" detail={offline} disabled={!live} trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Terminal")} />
      </Section>
      <Section title="Power">
        <Row icon="arrowClockwise" title="Restart" detail={offline} disabled={!live || !access.destructive} onPress={() => confirm("Restart")} />
        <Row icon="power" iconTone={theme.error} title="Shut down" titleTone="error" detail={offline} disabled={!live || !access.destructive} onPress={() => confirm("ShutDown")} />
        <Row icon="lockSimple" title="Log out" detail={offline} disabled={!live || !access.destructive} onPress={() => confirm("LogOut")} />
      </Section>
    </>
  );
}

const ROUTE_WORD = { lan: "Wi-Fi", tailnet: "Tailscale" } as const;

/** "Trying Wi-Fi, then Tailscale. ": the routes the last try went through, in order. */
const triedRoutes = (failures: ReadonlyArray<{ readonly kind: keyof typeof ROUTE_WORD }>): string => {
  const kinds = [...new Set(failures.map((failure) => failure.kind))];
  return kinds.length === 0 ? "" : `Trying ${kinds.map((kind) => ROUTE_WORD[kind]).join(", then ")}. `;
};

/** After this many failed tries the row stops counting down and says the Mac is away. */
const AWAY_AFTER = 4;

const UNDO = { command: { _tag: "UndoCalm" }, done: "Back to normal priority" } as const;

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Why the Mac can't be reached right now, and a way to try again. */
function Unreachable({ who }: { readonly who: string }) {
  const remote = useRemote();
  const state = useStore(remote.connection.state);
  const asleep = useStore(remote.events.asleepSince);
  const at = useStore(remote.live.readingAt);
  const now = useNow(1000);
  if (state._tag !== "Backoff") return null;
  const tryNow = () => remote.connection.wake("manual");
  if (asleep !== null) return <Notice icon="moonStars" tone="neutral" title={`${who} is asleep`} detail={`Since ${formatClock(asleep)}. It reconnects when it wakes.`} action="Try now" onAction={tryNow} />;
  if (state.attempt >= AWAY_AFTER) return <Notice icon="wifiSlash" tone="neutral" title="Away" detail={`Reconnects on its own${at === null ? "" : ` · last seen ${formatClock(at)}`}`} action="Try now" onAction={tryNow} />;
  return <Notice icon="wifiSlash" tone="warning" title={`Can't reach ${who}`} detail={`It may be asleep or offline. ${triedRoutes(state.failures)}Next try in ${secondsLeft(state.retryAt, now)}.`} action="Try now" onAction={tryNow} />;
}

/** The Mac's open alert, calmed straight from here after a native confirm. */
function AlertRow({ alert, more }: { readonly alert: MacAlert; readonly more: number }) {
  const remote = useRemote();
  const access = useAccess();
  const calmedRecently = useStore(remote.events.calmed);
  const calmedAlert = useStore(remote.events.calmedAlert);
  const calmed = calmedRecently && calmedAlert === alert.id;
  const [busy, setBusy] = useState(false);
  const extra = more > 0 ? ` · ${String(more)} more` : "";
  const title = ALERT_TITLE[alert.rule];
  if (calmed) {
    return <Notice icon="checkCircle" tone="success" title={`Calmed · ${title}`} detail={`Nothing was closed${extra}`} {...(access.operate ? { action: "Undo", onAction: () => void send(remote, UNDO.command, UNDO.done) } : {})} />;
  }
  const calm = () =>
    Alert.alert("Calm it down?", `${sentence(alert.plan.summary)}. Nothing is closed, and Undo puts it all back.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Calm It Down",
        onPress: () => {
          setBusy(true);
          void send(remote, { _tag: "CalmDown", alertId: alert.id }, "Calmed. Nothing was closed.", UNDO).finally(() => setBusy(false));
        },
      },
    ]);
  const canCalm = access.operate && alert.plan.actions.length > 0;
  return (
    <Notice
      icon="warningCircle"
      tone={alert.severity === "critical" ? "error" : "warning"}
      title={title}
      detail={`${alert.summary}${extra}`}
      {...(canCalm ? { action: busy ? "Calming" : "Calm it down", onAction: calm, busy } : {})}
    />
  );
}

function Attention({ who }: { readonly who: string }) {
  const remote = useRemote();
  const alerts = useStore(remote.events.alerts);
  const ready = useStore(remote.connection.state)._tag === "Ready";
  const reset = useMacReset();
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
  const first = alerts.find((alert) => alert.severity === "critical") ?? alerts[0];
  if (ready && first !== undefined) return <AlertRow alert={first} more={alerts.length - 1} />;
  return <Unreachable who={who} />;
}

/** "Connecting", but only after half a second: a fast connect never flashes it. The line keeps its height either way. */
function Connecting() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ opacity: shown ? 1 : 0 }} accessibilityElementsHidden={!shown} importantForAccessibility={shown ? "auto" : "no-hide-descendants"}>
      <StatusLine icon="clock" tone="neutral" text="Connecting" />
    </View>
  );
}

/** One line under the title: how the Mac is doing and how it is reached, once it is. */
function Header({ freshness }: { readonly freshness: Freshness }) {
  const remote = useRemote();
  const state = useStore(remote.connection.state);
  const alerts = useStore(remote.events.alerts);
  const word = useWord();
  const link = useLink();
  if (state._tag === "Backoff") return null;
  if (state._tag !== "Ready") return <Connecting />;
  const icon = state.route === "lan" ? "wifiHigh" : "shareNetwork";
  if (freshness.kind !== "live") return <StatusLine icon={icon} tone="neutral" text={`Connected · ${link.label}`} />;
  return <StatusLine icon={icon} tone={statusTone(alerts, word.tone)} text={`${word.word.replace(/\.$/, "")} · ${link.label}`} />;
}

const ago = (at: number, now: number): string => {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "Just now";
  return minutes < 60 ? `${String(minutes)} min ago` : formatClock(at);
};

/** The readings section's title says how current the numbers under it are. */
const readingsTitle = (freshness: Freshness, now: number): { readonly title: string; readonly action?: string } => {
  switch (freshness.kind) {
    case "live":
      return { title: "Live" };
    case "saved":
      return { title: "Last reading", action: ago(freshness.at, now) };
    case "old":
      return { title: "Last reading", action: `Last seen ${formatClock(freshness.at)}` };
    case "none":
      return { title: "Waiting for the first reading" };
  }
};

export function MacScreen({ navigation }: Props) {
  useLiveTopics(LIVE_TOPICS);
  const remote = useRemote();
  const state = useStore(remote.connection.state);
  const mac = useMac();
  const access = useAccess();
  const live = useLive();
  const now = useNow(5000);
  const freshness = useFreshness(now);
  const fans = useLastReading(fansOf) ?? mac?.hasFans !== false;
  const battery = useLastReading(batteryOf) ?? mac?.hasBattery !== false;
  const title = mac?.name ?? "Mac";
  useEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (isBroken(state)) return <LinkState state={state} who={title} />;
  const open = (channel: Channel) => navigation.navigate("Channel", { channel });
  const openMini = (mini: MiniDef) => ("screen" in mini ? navigation.navigate(mini.screen) : open(mini.channel));
  const tiles = TILES.filter((tile) => (tile.channel !== "resp" || fans) && (tile.channel !== "oxy" || battery));
  const heading = readingsTitle(freshness, now);
  return (
    <Screen>
      <Header freshness={freshness} />
      <Attention who={title} />
      <Section title={heading.title} action={heading.action}>
        <Grid>
          {tiles.map((tile) => (
            <LiveTile key={tile.channel} def={tile} freshness={freshness} onOpen={open} />
          ))}
        </Grid>
      </Section>
      <Section>
        {MINIS.map((mini) => (
          <Mini key={mini.label} def={mini} freshness={freshness} onOpen={openMini} />
        ))}
      </Section>
      <KeepAwake live={live} />
      <Control live={live} />
      {access.operate ? null : <Banner icon="eye" tone="neutral" title="Watch only" detail="Turn on control for this phone in Vitals on the Mac." />}
    </Screen>
  );
}
