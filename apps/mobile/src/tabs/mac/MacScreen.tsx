import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { sessions } from "@vitals/app/connection/session.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { CHANNELS, hasRails, LIVE_TOPICS } from "@vitals/app/features/chart/channels.ts";
import { useLiveTopics } from "@vitals/app/features/chart/hooks.ts";
import { isBroken, LinkState } from "./LinkState.tsx";
import { GRACE_SECONDS } from "@vitals/app/features/orders/labels.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { type Freshness, routeOf, useConnection, useFreshness, useLastReading, useLink, useLive, useNow, useSignal, useWord } from "@vitals/app/state/useVitals.ts";
import { bytes, type Reading } from "@vitals/app/state/vitals.ts";
import { type RouteKind, Store } from "@vitals/client-runtime";
import type { Alert as MacAlert, Command, KeepAwakeState, LiveSample, ProcessRef } from "@vitals/contracts";
import { formatClock, routeWord } from "@vitals/shared";
import type { Channel, Tone as WordTone } from "@vitals/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import type { IconName } from "../../kit/Icon.tsx";
import { Banner, Grid, HeaderIcon, List, Notice, Notices, Row, Screen, Section, Segmented, StatusLine, type StatusTone, Tile } from "../../kit/parts.tsx";
import { type Theme, useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { useMacReset } from "../../lib/macReset.ts";
import { alertTitle, send, TURN_ON, useAccess, useMac } from "../../lib/remote.ts";
import { type MacStackParams, openAlerts } from "../../navigation.ts";
import { useReach } from "../../Reach.tsx";
import { LinkSheet } from "../files/SendSheets.tsx";
import { sheet, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { ago, shows } from "./freshness.ts";
import { awakeFor } from "./ProcessSheets.tsx";

type Props = NativeStackScreenProps<MacStackParams, "Mac">;

/** A tile's icon color: its vital's hue, or plain text color for Disk, which has no vital hue of its own (grey means stale). */
type Accent = keyof Theme["chart"] | "text";

/**
 * One tile in the Live grid: a reading's channel, which opens its screen, or free space, which opens Disk. A tile's
 * `note` is a second fact under its number ("2.1 GB memory on disk"), `null` when the Mac doesn't report it.
 */
type TileDef = { readonly id: string; readonly icon: IconName; readonly accent: Accent; readonly note?: (sample: LiveSample | null) => string | null } & ({ readonly channel: Channel } | { readonly screen: "Disk"; readonly label: string; readonly reading: (sample: LiveSample | null) => Reading });

/** Memory written out to disk (swap), by the app's one name for it. */
const swapNote = (sample: LiveSample | null): string | null => {
  const swap = bytes(sample?.memory?.swapUsedBytes, 1, "fixed");
  return swap.value === "--" ? null : `${swap.value} ${swap.unit} memory on disk`;
};

/** Wi-Fi strength in words; the dBm stays on the Network screen. */
const signalNote = (sample: LiveSample | null): string | null => {
  const rssi = sample?.network?.wifiRssi;
  if (rssi === null || rssi === undefined) return null;
  return `Wi-Fi ${rssi >= -60 ? "strong" : rssi >= -70 ? "fair" : "weak"}`;
};

const NO_NOTE = (): string | null => null;

/** The startup disk's free space, as Disk's headline reads it. */
const freeSpace = (sample: LiveSample | null): Reading => {
  const free = bytes(sample?.disk?.freeBytes, 0);
  return free.value === "--" ? free : { value: free.value, unit: `${free.unit} free` };
};

/** Two to a row; Fans and Battery come last, so a Mac without one never shifts the pairs above them. */
const TILES: ReadonlyArray<TileDef> = [
  { id: "pulse", channel: "pulse", icon: "cpu", accent: "cpu" },
  { id: "eeg", channel: "eeg", icon: "monitorPlay", accent: "gpu" },
  { id: "press", channel: "press", icon: "memory", accent: "memory", note: swapNote },
  { id: "temp", channel: "temp", icon: "thermometerSimple", accent: "temperature" },
  { id: "tele", channel: "tele", icon: "globe", accent: "network", note: signalNote },
  { id: "free", screen: "Disk", label: "Disk", reading: freeSpace, icon: "hardDrives", accent: "text" },
  { id: "resp", channel: "resp", icon: "fan", accent: "fans" },
  { id: "oxy", channel: "oxy", icon: "batteryHigh", accent: "battery" },
];

/**
 * A small reading row under the Live grid, named for people rather than for the sensor, its icon in its vital's hue
 * like the tiles above. Its name can follow the sample (the power row says what it measures). It opens its channel's
 * screen.
 */
type MiniDef = { readonly id: string; readonly icon: IconName; readonly accent: keyof Theme["chart"]; readonly channel: Channel; readonly label: (sample: LiveSample | null) => string; readonly reading: (sample: LiveSample | null) => Reading };

/**
 * They close the Live section, after the grid. The power row is the Power reading itself, so the row and the Power
 * screen's number always agree; its name says which draw it is.
 */
const MINIS: ReadonlyArray<MiniDef> = [{ id: "power", icon: "lightning", accent: "power", label: (sample) => (hasRails(sample) ? "Chip power" : "Power draw"), channel: "drip", reading: CHANNELS.drip.reading }];

const accentOf = (theme: Theme, accent: Accent): string => (accent === "text" ? theme.text : theme.chart[accent]);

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

/**
 * `reserveNote` holds an empty note line when the tile or its row partner has a note, so the two stay one height;
 * rows where neither does stay tight.
 */
function LiveTile({ def, freshness, reserveNote, onOpen }: { readonly def: TileDef; readonly freshness: Freshness; readonly reserveNote: boolean; readonly onOpen: (def: TileDef) => void }) {
  const theme = useTheme();
  const { label, read, pair } = "channel" in def ? { label: CHANNELS[def.channel].label, read: CHANNELS[def.channel].reading, pair: CHANNELS[def.channel].pair } : { label: def.label, read: def.reading, pair: undefined };
  const reading = useLastReading(read);
  const note = useLastReading(def.note ?? NO_NOTE);
  const shown = shows(freshness) && reading.value !== "--";
  const live = freshness.kind === "live";
  // A paired reading says which half it is ("MB/s down"), as on its own screen.
  const unit = pair === undefined ? reading.unit : `${reading.unit} ${pair.main}`;
  return (
    <Tile
      icon={def.icon}
      label={label}
      value={shown ? reading.value : "--"}
      unit={shown && reading.unit !== "" ? unit : undefined}
      note={shown && note !== null ? note : undefined}
      noteTone={live ? "text3" : "textStale"}
      accent={accentOf(theme, def.accent)}
      dim={!live}
      reserveNote={reserveNote}
      onPress={() => onOpen(def)}
    />
  );
}

function Mini({ def, freshness, onOpen }: { readonly def: MiniDef; readonly freshness: Freshness; readonly onOpen: (def: MiniDef) => void }) {
  const theme = useTheme();
  const reading = useLastReading(def.reading);
  const label = useLastReading(def.label);
  const text = shows(freshness) && reading.value !== "--" ? `${reading.value}${reading.unit === "" ? "" : ` ${reading.unit}`}` : "--";
  const live = freshness.kind === "live";
  // Going live again, or stale, fades the row in once, as the tiles above do.
  return (
    <Animated.View key={live ? "live" : "kept"} entering={FadeIn.duration(180)}>
      <Row icon={def.icon} iconTone={live ? theme.chart[def.accent] : theme.text3} title={label} titleTone={live ? "text" : "textStale"} trailing={{ kind: "value", text, tone: live ? "text" : "textStale" }} accessibilityLabel={readingLabel(label, text)} onPress={() => onOpen(def)} />
    </Animated.View>
  );
}

const HOUR = 3_600_000;

type Awake = "off" | "1h" | "4h";

const AWAKE: ReadonlyArray<{ readonly value: Awake; readonly label: string }> = [
  { value: "off", label: "Off" },
  { value: "1h", label: "1 hour" },
  { value: "4h", label: "4 hours" },
];

/**
 * Which option matches what the Mac reports, `null` until it reports or while it stays awake with no end (until
 * stopped, or while a process runs), which no option names. A pick the Mac accepted holds; otherwise the nearest choice.
 */
const awakeOf = (state: KeepAwakeState | null, chosen: Awake | null): Awake | null => {
  if (state === null) return null;
  if (!state.active) return "off";
  if (state.until === null) return null;
  if (chosen !== null && chosen !== "off") return chosen;
  return state.until - Date.now() <= 2.5 * HOUR ? "1h" : "4h";
};

/** How long a picked option holds before the Mac's own report takes over, if no report arrives. */
const ASKED_MS = 5000;

/**
 * The Mac's state names a process only by pid and start time: it reads by name when it is the one this phone last
 * kept the Mac awake for, from a process sheet.
 */
const untilQuits = (target: ProcessRef, known: (ProcessRef & { readonly name: string }) | null): string =>
  known !== null && known.pid === target.pid && known.startTimeMs === target.startTimeMs ? `Until ${known.name} quits` : "Until an app quits";

/** A switch's place while the Mac has never reported its state: a plain value, never a made-up "off". */
const NOT_REPORTED = { kind: "value", text: "Not reported", tone: "text3" } as const;

/** A switch's order landed, but the Mac never reported the change and the switch went back. */
const unreported = () => toast.show("Your Mac didn't report the change", { tone: "bad" });

function KeepAwake({ live }: { readonly live: boolean }) {
  const remote = useRemote();
  const access = useAccess();
  const state = useStore(remote.events.keepAwake);
  const process = useStore(awakeFor);
  const [chosen, setChosen] = useState<Awake | null>(null);
  // The option just picked shows at once and holds until the Mac reports (its state changes), the order fails, or 5 s pass.
  const [asked, setAsked] = useState<{ readonly value: Awake; readonly from: KeepAwakeState | null } | null>(null);
  const pending = asked !== null && asked.from === state;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setAsked(null), ASKED_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  const screen = state?.active === true && state.display;
  const choose = (next: Awake) => {
    if (!access.operate || !live) return;
    setAsked({ value: next, from: state });
    const done = (ok: boolean) => {
      if (!ok) return setAsked(null);
      setChosen(next === "off" ? null : next);
    };
    if (next === "off") return void send(remote, { _tag: "AllowSleep" }, "Your Mac can sleep again").then(done);
    const until = Date.now() + (next === "1h" ? HOUR : 4 * HOUR);
    void send(remote, { _tag: "KeepAwake", until, display: screen, whileProcess: null }, `Keeping your Mac awake for ${next === "1h" ? "1 hour" : "4 hours"}`).then(done);
  };
  // Free to sleep, turning the screen on keeps the Mac awake too, for an hour, and "1 hour" shows chosen at once;
  // otherwise it changes only the screen. Resolves whether the order landed, so a refused one snaps the switch back.
  const keepScreen = (display: boolean): Promise<boolean> => {
    if (state?.active !== true) {
      if (!display) return Promise.resolve(false);
      setAsked({ value: "1h", from: state });
      return send(remote, { _tag: "KeepAwake", until: Date.now() + HOUR, display: true, whileProcess: null }, "Keeping your Mac and its screen awake for 1 hour").then((ok) => {
        if (ok) setChosen("1h");
        else setAsked(null);
        return ok;
      });
    }
    return send(remote, { _tag: "KeepAwake", until: state.until, display, whileProcess: state.whileProcess }, display ? "Your Mac's screen stays on" : "Your Mac's screen can turn off");
  };
  // Until the Mac first reports there is nothing honest to show: no "Off", no selected option, no screen switch.
  // Offline, the last report stays, dimmed and disabled.
  const meta = !live ? OFFLINE : state === null ? undefined : !state.active ? "Sleeps on its own" : state.until !== null ? `Until ${formatClock(state.until)}` : state.whileProcess !== null ? untilQuits(state.whileProcess, process) : "Until you stop it";
  return (
    <Section title="Keep awake" meta={meta}>
      <Segmented label="Keep awake" options={AWAKE} value={pending ? asked.value : awakeOf(state, chosen)} onChange={choose} disabled={!live || !access.operate} />
      <Row
        icon="sun"
        title="Keep the screen on"
        detail={state === null || state.active ? undefined : "Also keeps your Mac awake for 1 hour"}
        disabled={!live || !access.operate || state === null}
        trailing={state === null ? NOT_REPORTED : { kind: "switch", on: screen, onChange: keepScreen, onRevert: unreported }}
      />
    </Section>
  );
}

type Ending = "Restart" | "ShutDown" | "LogOut";

/** Every power confirm ends with it: the order waits out the grace window, and the countdown bar can stop it. */
const COUNTDOWN = `It starts in ${String(GRACE_SECONDS)} seconds. You can cancel from the bar at the bottom.`;

const ENDINGS: Record<Ending, { readonly title: (who: string) => string; readonly message: string; readonly action: string; readonly command: Command }> = {
  Restart: { title: (who) => `Restart ${who}?`, message: "Open apps may ask to save first. Vitals reconnects when it's back.", action: "Restart", command: { _tag: "Restart", graceSeconds: GRACE_SECONDS } },
  ShutDown: { title: (who) => `Shut down ${who}?`, message: "Open apps may ask to save first.", action: "Shut down", command: { _tag: "ShutDown", graceSeconds: GRACE_SECONDS } },
  LogOut: { title: (who) => `Log out of ${who}?`, message: "Open apps may ask to save first. Vitals reconnects when you log back in.", action: "Log out", command: { _tag: "LogOut", graceSeconds: GRACE_SECONDS } },
};

/** What each section that needs the Mac (Power, Control, Keep awake) says beside its title while the Mac doesn't answer. */
const OFFLINE = "Needs your Mac";

/**
 * The order on its way, shared by the Power section and the header's Power sheet: its row is busy in both from the
 * confirm until the countdown strip shows or the order fails.
 */
const sending = new Store<Ending | null>(null);

/** Shut down, Restart and Log out in one list, each asking first. `onSent` runs once the Mac took the order. */
function PowerRows({ onSent }: { readonly onSent?: () => void }) {
  const remote = useRemote();
  const access = useAccess();
  const theme = useTheme();
  const live = useLive();
  const who = useMac()?.name ?? "your Mac";
  const busy = useStore(sending);
  const confirm = (ending: Ending) => {
    const spec = ENDINGS[ending];
    Alert.alert(spec.title(who), `${spec.message} ${COUNTDOWN}`, [
      { text: "Cancel", style: "cancel" },
      {
        text: spec.action,
        style: "destructive",
        onPress: () => {
          sending.set(ending);
          void send(remote, spec.command, null)
            .then((ok) => {
              if (ok) onSent?.();
            })
            .finally(() => sending.set(null));
        },
      },
    ]);
  };
  const off = !live || !access.destructive;
  return (
    <List>
      <Row icon="power" iconTone={theme.error} title="Shut down" titleTone="error" disabled={off} busy={busy === "ShutDown"} onPress={() => confirm("ShutDown")} />
      <Row icon="arrowClockwise" title="Restart" disabled={off} busy={busy === "Restart"} onPress={() => confirm("Restart")} />
      <Row icon="signOut" title="Log out" disabled={off} busy={busy === "LogOut"} onPress={() => confirm("LogOut")} />
    </List>
  );
}

function Power({ live }: { readonly live: boolean }) {
  const access = useAccess();
  return (
    <Section title="Power" meta={!live ? OFFLINE : access.destructive ? undefined : "Off for this phone"}>
      <PowerRows />
    </Section>
  );
}

/** The header's Power sheet: the same rows as the Power section, closing once the Mac took the order. */
function PowerSheet() {
  const live = useLive();
  const access = useAccess();
  const detail = !live ? OFFLINE : access.destructive ? undefined : `Shutting down is off for this phone. ${TURN_ON}`;
  return (
    <>
      <SheetTitle title="Power" detail={detail} />
      <PowerRows onSent={sheet.close} />
      <SheetCancel />
    </>
  );
}

/** The header's Power button. Greyed while the Mac doesn't answer, it still opens the sheet, which says why. */
function PowerButton() {
  const live = useLive();
  return <HeaderIcon icon="power" label="Power" dim={!live} onPress={() => sheet.open(PowerSheet)} />;
}

const withPower = () => <PowerButton />;
const bare = () => null;

function Control({ live }: { readonly live: boolean }) {
  const remote = useRemote();
  const access = useAccess();
  const audio = useStore(remote.events.audio);
  const [locating, setLocating] = useState(false);
  const muted = audio?.muted ?? null;
  const locate = () => {
    setLocating(true);
    void send(remote, { _tag: "Locate" }, "Playing a sound on your Mac").finally(() => setLocating(false));
  };
  return (
    <Section title="Control" meta={live ? undefined : OFFLINE}>
      <Row
        icon="speakerSlash"
        title="Mute"
        disabled={!live || !access.operate || muted === null}
        trailing={muted === null ? NOT_REPORTED : { kind: "switch", on: muted, onChange: (next) => send(remote, { _tag: "SetMuted", muted: next }, next ? "Your Mac is muted" : "Your Mac is unmuted"), onRevert: unreported }}
      />
      <Row icon="speakerHigh" title="Play a sound on your Mac" detail="To find it" disabled={!live || !access.operate} busy={locating} onPress={locate} />
      <Row icon="link" title="Open a link" disabled={!live || !access.operate} onPress={() => sheet.open(LinkSheet)} />
    </Section>
  );
}

const UNDO = { command: { _tag: "UndoCalm" }, done: "Back to normal priority" } as const;

/** The Mac's open alert, calmed straight from here: nothing is closed and Undo puts it back, so it doesn't ask first. The row itself opens Alerts. */
function AlertRow({ alert, more }: { readonly alert: MacAlert; readonly more: number }) {
  const remote = useRemote();
  const access = useAccess();
  const calmedRecently = useStore(remote.events.calmed);
  const calmedAlert = useStore(remote.events.calmedAlert);
  const calmed = calmedRecently && calmedAlert === alert.id;
  const [busy, setBusy] = useState(false);
  const extra = more > 0 ? ` · ${String(more)} more` : "";
  const title = alertTitle(alert);
  if (calmed) {
    return <Notice icon="checkCircle" tone="success" title={`Calmed · ${title}`} detail={`Nothing was closed${extra}`} onPress={openAlerts} {...(access.operate ? { action: "Undo", onAction: () => void send(remote, UNDO.command, UNDO.done) } : {})} />;
  }
  const calm = () => {
    setBusy(true);
    void send(remote, { _tag: "CalmDown", alertId: alert.id }, "Calmed. Nothing was closed.", UNDO).finally(() => setBusy(false));
  };
  const canCalm = access.operate && alert.plan.actions.length > 0;
  return (
    <Notice
      icon="warningCircle"
      tone={alert.severity === "critical" ? "error" : "warning"}
      title={title}
      detail={`${alert.summary}${extra}`}
      onPress={openAlerts}
      {...(canCalm ? { action: busy ? "Calming" : "Calm it down", onAction: calm, busy } : {})}
    />
  );
}

/**
 * While the Mac can't be reached, its last open alert stays, greyed as what it last said. Under a Reach notice,
 * which already says when the Mac was last seen, it gives no time; alone it says "last seen 3 min ago" itself.
 */
function KeptAlert({ alert, more, underReach }: { readonly alert: MacAlert; readonly more: number; readonly underReach: boolean }) {
  const remote = useRemote();
  const heard = useStore(remote.live.readingAt);
  const now = useNow(5000);
  const extra = more > 0 ? ` · ${String(more)} more` : "";
  const seen = underReach ? "" : ` · last seen ${ago(heard ?? alert.raisedAt, now)}`;
  return <Notice dim icon="warningCircle" tone={alert.severity === "critical" ? "error" : "warning"} title={alertTitle(alert)} detail={`${alert.summary}${seen}${extra}`} onPress={openAlerts} />;
}

/**
 * What needs attention first: a Mac with a new key, why the Mac can't be reached, then its open alert (or the last
 * one it sent). While the Mac answers, Reach shows nothing and the live alert stands alone; otherwise the two stack
 * as one group of notices. `null` when nothing needs attention, so the screen gives it no slot.
 */
function useAttention(): ReactNode {
  const remote = useRemote();
  const alerts = useStore(remote.events.alerts);
  const signal = useSignal();
  const reset = useMacReset();
  const reach = useReach();
  if (reset !== null) {
    return (
      <Banner
        icon="warningCircle"
        tone="warning"
        title={`${reset} has a new key`}
        detail="Vitals on it was reset or reinstalled"
        action="Pair again"
        onAction={() =>
          Alert.alert(`Pair again with ${reset}?`, "This phone forgets the old pairing, then you pick your Mac on the next screen.", [
            { text: "Cancel", style: "cancel" },
            { text: "Pair again", onPress: () => void sessions.forget() },
          ])
        }
      />
    );
  }
  const first = alerts.find((alert) => alert.severity === "critical") ?? alerts[0];
  if (signal) return first === undefined ? null : <AlertRow alert={first} more={alerts.length - 1} />;
  if (first === undefined) return reach;
  return (
    <Notices>
      {reach}
      <KeptAlert alert={first} more={alerts.length - 1} underReach={reach !== null} />
    </Notices>
  );
}

/**
 * One line under the title while the Mac answers: how it's doing and how it's reached. An open alert speaks
 * for itself in the notice under this line, so then the line names only the route. It opens Connection, which
 * the Mac stack carries too, so back returns to the Mac tab.
 */
function Header({ route, freshness, onOpen }: { readonly route: RouteKind; readonly freshness: Freshness; readonly onOpen: () => void }) {
  const remote = useRemote();
  const alerts = useStore(remote.events.alerts);
  const word = useWord();
  const link = useLink();
  const baseUrl = useStore(remote.link).baseUrl;
  const theme = useTheme();
  // The icon names the route as the line does: a saved Wi-Fi address is Wi-Fi even when it isn't the Noise listener.
  const icon = routeWord(route, baseUrl) === "Wi-Fi" ? "wifiHigh" : "shareNetwork";
  const quiet = alerts.length > 0 || freshness.kind !== "live";
  const text = quiet ? link.label : `${word.word.replace(/\.$/, "")} · ${link.label}`;
  return (
    <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel="Connection" accessibilityValue={{ text }} android_ripple={{ color: theme.selected }} style={({ pressed }) => [styles.connection, { opacity: pressed && Platform.OS === "ios" ? 0.5 : 1 }]}>
      <StatusLine icon={icon} tone={quiet ? "neutral" : statusTone(alerts, word.tone)} text={text} opens />
    </Pressable>
  );
}


/** The readings section's title says how current the numbers under it are. */
const readingsTitle = (freshness: Freshness, now: number): { readonly title: string; readonly meta?: string } => {
  switch (freshness.kind) {
    case "live":
      return { title: "Live" };
    case "saved":
      return { title: "Last reading", meta: ago(freshness.at, now) };
    case "old":
      return { title: "Last reading", meta: `Last seen ${formatClock(freshness.at)}` };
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
  const route = useConnection(routeOf);
  const signal = useSignal();
  const attention = useAttention();
  const broken = isBroken(state);
  useEffect(() => navigation.setOptions({ title, headerRight: broken ? bare : withPower }), [navigation, title, broken]);
  if (isBroken(state)) return <LinkState state={state} who={title} />;
  const open = (channel: Channel) => navigation.navigate("Channel", { channel });
  const openTile = (tile: TileDef) => ("channel" in tile ? open(tile.channel) : navigation.navigate(tile.screen));
  const tiles = TILES.filter((tile) => (tile.id !== "resp" || fans) && (tile.id !== "oxy" || battery));
  const heading = readingsTitle(freshness, now);
  return (
    <Screen>
      {/* Each block only when it has something to say: an empty one would still take a slot and push the rest down. */}
      {route !== null && signal ? <Header route={route} freshness={freshness} onOpen={() => navigation.navigate("Connection")} /> : null}
      {attention}
      <Section title={heading.title} meta={heading.meta} inset={36}>
        <Grid>
          {tiles.map((tile, index) => (
            <LiveTile key={tile.id} def={tile} freshness={freshness} reserveNote={tile.note !== undefined || tiles[index ^ 1]?.note !== undefined} onOpen={openTile} />
          ))}
        </Grid>
        {MINIS.map((mini) => (
          <Mini key={mini.id} def={mini} freshness={freshness} onOpen={(def) => open(def.channel)} />
        ))}
      </Section>
      <Section inset={36}>
        <Row icon="appWindow" title="Apps" trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Apps")} />
        <Row icon="terminalWindow" title="Terminal" trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Terminal")} />
      </Section>
      <Power live={live} />
      <Control live={live} />
      <KeepAwake live={live} />
      {access.operate ? null : <Banner icon="eye" tone="neutral" title="Watch only" detail="Turn on control for this phone in Vitals on your Mac" />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // A 48 dp target over the 28 dp line, without moving what sits under it.
  connection: { justifyContent: "center", minHeight: 48, marginVertical: -10, marginHorizontal: -16, paddingHorizontal: 16 },
});
