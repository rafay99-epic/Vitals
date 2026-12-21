import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { localNetwork, nearby, nearbyEndpoints } from "@vitals/app/connection/nearby.ts";
import { startTunnel, tailnetSupported, tunnel } from "@vitals/app/connection/tunnel.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { deviceInfo } from "@vitals/app/lib/device.ts";
import { hostOf } from "@vitals/app/lib/host.ts";
import { SITE_URL, TAILSCALE_STORE_URL } from "@vitals/app/lib/links.ts";
import { isStoreBuild } from "@vitals/app/lib/variant.ts";
import { notificationPermission, requestNotifications } from "@vitals/app/notifications/alerts.ts";
import { startAlertWatch } from "@vitals/app/notifications/background.ts";
import type { PermissionState } from "@vitals/app/notifications/permission.ts";
import { CLIENT_VERSION } from "@vitals/app/state/remote.ts";
import { useScopes } from "@vitals/app/state/useScopes.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { sessionOf, useConnection, useLink, useNow } from "@vitals/app/state/useVitals.ts";
import type { ConnectionState } from "@vitals/client-runtime";
import type { Scope } from "@vitals/contracts";
import { formatLatency, formatWhen, isAwayRoute, routeWord } from "@vitals/shared";
import Constants from "expo-constants";
import { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Linking, Platform, StyleSheet, View } from "react-native";

import { sessions } from "@vitals/app/connection/session.ts";
import type { LinkTone } from "@vitals/ui";
import { holdsInBackground } from "vitals-share";

import { openCheck } from "../../ConnectionCheck.tsx";
import { Icon, type IconName } from "../../kit/Icon.tsx";
import { Txt, type Tone } from "../../kit/Text.tsx";
import { List, Note, Row, Screen, Section, Status, TextAction } from "../../kit/parts.tsx";
import { appearance, useTheme } from "../../kit/theme.ts";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { toast } from "../../kit/toast.tsx";
import { isOffer, useMyDrops } from "../../lib/drops.ts";
import { macIcon, useMac } from "../../lib/remote.ts";
import { errorReports, setErrorReports } from "../../lib/reporting.ts";
import { askFullStorage, hasFullStorage, phoneRoots, pickSharedFolder, removeSharedFolder, setSharePhotos, shareThisPhone, sharedFolders, shareFiles, sharePhotos } from "../../lib/share.ts";
import type { SettingsStackParams } from "../../navigation.ts";
import { useUpdateStatus } from "../../UpdateSync.tsx";
import { useGuard } from "../alerts/guard.ts";
import { DiagnosticsScreen } from "./DiagnosticsScreen.tsx";

/** How the connection's word reads: either route in plain grey, only a slow or broken link stands out. */
const LINK_TONE: Record<LinkTone, Tone> = { live: "text2", away: "text2", quiet: "text3", warn: "warning", off: "textDisabled" };

const APPEARANCE_WORD = { system: "Match phone", light: "Light", dark: "Dark" } as const;

/** This build's version: Expo's config when it has one, else the version the app reports to the Mac. */
const APP_VERSION = Constants.expoConfig?.version ?? CLIENT_VERSION;

/**
 * Can't reach the Mac, by the test the reach notice uses: waiting between tries, retrying after a failed try (which
 * covers away), or removed on the Mac. A first connect isn't counted, so a phone that just woke isn't warned.
 */
const unreachable = (state: ConnectionState): boolean => state._tag === "Backoff" || state._tag === "Revoked" || (state._tag === "Connecting" && state.attempt > 1);

/**
 * `mac`: the Mac's name, or "your Mac". `busy`: a transfer is under way or sends wait in the outbox, which unpairing
 * ends. `offline`: the Mac can't be reached, so it won't hear about the unpairing and the phone stays listed there
 * until removed on the Mac. `onUnpair` runs once confirmed.
 */
const confirmUnpair = (mac: string, busy: boolean, offline: boolean, onUnpair: () => void) =>
  Alert.alert("Unpair this phone?", `You'll need a new code from ${mac} to connect again.${busy ? " The transfer under way stops and queued sends are dropped." : ""}${offline ? ` ${mac === "your Mac" ? "Your Mac" : mac} can't be reached right now, so remove this phone in Vitals on your Mac too.` : ""}`, [
    { text: "Cancel", style: "cancel" },
    { text: "Unpair", style: "destructive", onPress: onUnpair },
  ]);

/** "today 6:08 AM", "yesterday 9:14 PM" or "Dec 19, 6:08 AM": when this phone paired, set to follow "Paired". */
const pairedWhen = (pairedAt: number, now: number): string => formatWhen(pairedAt, now).replace(/^(Today|Yesterday)/, (word) => word.toLowerCase());

type Props<K extends keyof SettingsStackParams> = NativeStackScreenProps<SettingsStackParams, K>;

const GB = 1024 ** 3;

/** How a permission reads in a row. Allowed stays quiet; only one that is off stands out. */
const PERMISSION: Record<PermissionState, { readonly text: string; readonly tone: Tone }> = {
  granted: { text: "Allowed", tone: "text2" },
  prompt: { text: "Off", tone: "text" },
  denied: { text: "Blocked", tone: "warning" },
  unsupported: { text: "Not here", tone: "text3" },
};

const allowed = (on: boolean): { readonly kind: "value"; readonly text: string; readonly tone: Tone } => ({ kind: "value", ...(on ? PERMISSION.granted : PERMISSION.prompt) });

const usePermission = (): [PermissionState | null, () => void] => {
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const refresh = useCallback(() => void notificationPermission().then(setPermission), []);
  useFocusEffect(refresh);
  return [permission, refresh];
};

/** A row's value, if any, with the mark for leaving the app: the row opens the phone's settings or the site, not a screen here. */
function OutsideValue({ text, tone = "text3" }: { readonly text?: string | undefined; readonly tone?: Tone }) {
  const theme = useTheme();
  return (
    <View style={styles.outside}>
      {text === undefined ? null : <Txt variant="body" tone={tone} tabular lines={1}>{text}</Txt>}
      <Icon name="arrowSquareOut" size={16} color={theme.text3} />
    </View>
  );
}

const ALERTS_FROM_MAC = "When memory is tight, your Mac runs hot, or too many agents run";

/**
 * Notifications in one row: off asks right here; allowed and blocked open the phone's settings for this app, so
 * they end in the leaving-the-app mark instead of a chevron.
 * Coming back from those settings reads the permission again, and the background watch starts once it's allowed.
 */
function NotificationsRow() {
  const [permission, refresh] = usePermission();
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [refresh]);
  useEffect(() => {
    if (permission === "granted") void startAlertWatch();
  }, [permission]);
  const allow = () =>
    void requestNotifications()
      .then(async (granted) => {
        if (granted) await startAlertWatch();
      })
      .catch(() => undefined)
      .finally(refresh);
  const trailing = permission === null ? { kind: "none" as const } : { kind: "value" as const, ...PERMISSION[permission] };
  const outside = permission === null ? trailing : { kind: "custom" as const, node: <OutsideValue {...PERMISSION[permission]} /> };
  switch (permission) {
    case "prompt":
      return <Row icon="bell" title="Notifications" detail={ALERTS_FROM_MAC} trailing={trailing} onPress={allow} />;
    case "denied":
      return <Row icon="bell" title="Notifications" detail="Turn them on in the phone's settings" trailing={outside} onPress={() => void Linking.openSettings()} />;
    case "granted":
      return <Row icon="bell" title="Notifications" trailing={outside} onPress={() => void Linking.openSettings()} />;
    default:
      return <Row icon="bell" title="Notifications" trailing={trailing} />;
  }
}

export function SettingsScreen({ navigation }: Props<"Settings">) {
  const remote = useRemote();
  const theme = useTheme();
  const mac = useMac();
  const link = useLink();
  const update = useUpdateStatus();
  const look = useStore(appearance);
  // The same watch the Alerts tab reads, so both Alert rules rows say the same On or Off.
  const guard = useGuard().state;
  const me = remote.credentials.deviceId;
  const underway = useMyDrops().some((drop) => !isOffer(drop, me));
  const queued = useStore(remote.drops.outbox).length > 0;
  const offline = useConnection(unreachable);
  const [unpairing, setUnpairing] = useState(false);
  const now = useNow(60_000);
  const shared = useStore(shareFiles);
  const unpair = () => {
    setUnpairing(true);
    void sessions.forget().finally(() => setUnpairing(false));
  };
  return (
    <Screen>
      <Status icon={macIcon(mac)} tone="neutral" size="title" title={mac?.name ?? "Your Mac"} detail={mac === null ? "Connecting" : `${mac.chip} · ${String(Math.round(mac.memoryBytes / GB))} GB · ${mac.os} · Vitals ${mac.vitalsVersion}`} />
      <Section>
        <Row icon={offline ? "wifiSlash" : "wifiHigh"} title="Connection" trailing={{ kind: "value", text: link.label, tone: LINK_TONE[link.tone] }} onPress={() => navigation.navigate("Connection")} />
        <NotificationsRow />
        <Row icon="slidersHorizontal" title="Alert rules" trailing={guard === null ? { kind: "chevron" } : { kind: "value", text: guard.settings.enabled ? "On" : "Off" }} onPress={() => navigation.navigate("AlertRules")} />
        <Row icon="circleHalf" title="Appearance" trailing={{ kind: "value", text: APPEARANCE_WORD[look] }} onPress={() => navigation.navigate("Appearance")} />
        <Row icon="downloadSimple" title="Updates" trailing={{ kind: "value", text: update.word, tone: update.waiting ? "warning" : "text3" }} onPress={() => navigation.navigate("Updates")} />
      </Section>
      <Section>
        <Row icon="deviceMobile" title="This phone" trailing={{ kind: "value", text: shared ? "Shared" : "Not shared" }} onPress={() => navigation.navigate("Phone")} />
        <Row icon="info" title="About and privacy" trailing={{ kind: "value", text: `Vitals Remote ${APP_VERSION}` }} onPress={() => navigation.navigate("Help")} />
      </Section>
      <Section>
        <Row icon="xCircle" iconTone={theme.error} title="Unpair this phone" titleTone="error" detail={`Paired ${pairedWhen(remote.credentials.pairedAt, now)}`} busy={unpairing} onPress={() => confirmUnpair(mac?.name ?? "your Mac", underway || queued, offline, unpair)} />
      </Section>
    </Screen>
  );
}

/** The innermost cause of a native error chain, without the Java wrapper text. */
const causeOf = (reason: string): string => (reason.split(/Caused by:\s*/).at(-1) ?? reason).replace(/^[\w.$]+:\s*/, "").trim();

/** The phone's own Tailscale engine. `tailscaleUp`: the Tailscale route is ready or in use, so this is only the fallback. */
function BuiltInTailscale({ tailscaleUp }: { readonly tailscaleUp: boolean }) {
  const remote = useRemote();
  const state = useStore(tunnel);
  const link = useStore(remote.link);
  const press = () => {
    if (state._tag === "NeedsLogin") return void Linking.openURL(state.url);
    remote.setBuiltInTailscale(true);
    void startTunnel({ ...link, builtInTailscale: true });
  };
  const detail = state._tag === "Failed" ? `Couldn't start: ${causeOf(state.reason)}` : tailscaleUp ? "Only if this phone has no Tailscale app" : "No Tailscale app needed";
  // What can be done next is a tappable word; a state that only reads (Starting, On) stays a plain value.
  const action = { Off: "Turn on", Starting: null, NeedsLogin: "Sign in", Ready: null, Failed: "Try again" }[state._tag];
  return <Row icon="deviceMobile" title="Built-in Tailscale" detail={detail} trailing={action === null ? { kind: "value", text: state._tag === "Ready" ? "On" : "Starting", tone: state._tag === "Ready" ? "text2" : "text3" } : { kind: "custom", node: <TextAction label={action} onPress={press} /> }} />;
}

interface RouteRow {
  readonly detail: string;
  readonly value: string;
  readonly tone: Tone;
}

/**
 * Plain-language status for each route, from the live connection and the saved pairing. A saved Wi-Fi address isn't
 * an away route: a session over it is Wi-Fi in use, and its address shows on the Wi-Fi row (`routeWord`).
 */
const useRoutes = (): { readonly wifi: RouteRow; readonly away: RouteRow; readonly latency: { readonly value: string; readonly tone: Tone } | null; readonly hasAway: boolean } => {
  const remote = useRemote();
  const link = useStore(remote.link);
  const session = useConnection(sessionOf);
  // A live session's link reads as a warning only when its round trip is slow, so it says "slow" here too.
  const slow = useLink().tone === "warn";
  useStore(nearby);
  // Off a local network the connection skips Wi-Fi, so the saved address alone doesn't make it ready.
  const onLocal = useStore(localNetwork);
  const using = session === null ? null : routeWord(session.route, link.baseUrl);
  const lan = nearbyEndpoints(link.macKey)[0] ?? (onLocal ? link.lan?.[0] : undefined);
  const typed = link.baseUrl !== null && !isAwayRoute(link.baseUrl) ? hostOf(link.baseUrl) : null;
  const wifiDetail = lan !== undefined ? `${lan.host} · encrypted` : using === "Wi-Fi" && typed !== null ? typed : "Not on your Mac's Wi-Fi";
  const wifiValue = using === "Wi-Fi" ? "In use" : lan === undefined ? "Not on this Wi-Fi" : "Ready";
  const away = link.baseUrl !== null && isAwayRoute(link.baseUrl) ? link.baseUrl : null;
  const awayValue = using === "Tailscale" ? "In use" : away === null ? "Not set up" : "Ready as backup";
  return {
    wifi: { detail: wifiDetail, value: wifiValue, tone: using === "Wi-Fi" ? "text2" : "text3" },
    away: { detail: away === null ? "Reach your Mac away from home" : hostOf(away), value: awayValue, tone: using === "Tailscale" ? "text2" : "text3" },
    latency: session === null || session.latencyMs === null ? null : { value: `${formatLatency(session.latencyMs)}${slow ? " · slow" : ""}`, tone: slow ? "warning" : "text3" },
    hasAway: away !== null,
  };
};

/**
 * How to reach the Mac away from home, from the Tailscale row while it isn't set up: the steps on the Mac. The phone
 * learns the Mac's Tailscale address the next time it connects, so nothing needs pairing again.
 */
function AwaySteps() {
  const mac = useMac();
  return (
    <>
      <SheetTitle title="Reach your Mac away from home" detail="Vitals uses Tailscale when this phone isn't on your Mac's Wi-Fi." />
      <List inset={36}>
        <Row icon={macIcon(mac)} title="Open Vitals on your Mac" />
        <Row icon="broadcast" title="Choose Remote" />
        <Row icon="shareNetwork" title="Turn on Tailscale" detail="This phone picks it up the next time it connects" />
      </List>
      <SheetActions>
        <SheetCancel label="Done" />
      </SheetActions>
    </>
  );
}

export function ConnectionScreen() {
  const { wifi, away, latency, hasAway } = useRoutes();
  return (
    <Screen>
      <Section>
        <List inset={36}>
          <Row icon="wifiHigh" title="Wi-Fi" detail={wifi.detail} trailing={{ kind: "value", text: wifi.value, tone: wifi.tone }} />
          <Row icon="shareNetwork" title="Tailscale" detail={away.detail} trailing={{ kind: "value", text: away.value, tone: away.tone, more: !hasAway }} onPress={hasAway ? undefined : () => sheet.open(AwaySteps)} />
          {tailnetSupported && hasAway ? <BuiltInTailscale tailscaleUp={away.value !== "Not set up"} /> : null}
          {latency === null ? null : <Row icon="clock" title="Response time" trailing={{ kind: "value", text: latency.value, tone: latency.tone }} />}
        </List>
      </Section>
      <Note>{hasAway ? "At home, Vitals uses Wi-Fi. Away, it uses Tailscale." : "At home, Vitals uses Wi-Fi."}</Note>
      <Section>
        <Row icon="heartbeat" title="Check connection" detail="Checks each step to your Mac" trailing={{ kind: "chevron" }} onPress={openCheck} />
        {hasAway && !tailnetSupported ? <Row icon="arrowSquareOut" title="Get Tailscale for this phone" onPress={() => void Linking.openURL(TAILSCALE_STORE_URL)} /> : null}
      </Section>
    </Screen>
  );
}

const SCOPES: ReadonlyArray<{ readonly scope: Scope; readonly label: string; readonly icon: IconName }> = [
  { scope: "read", label: "See readings", icon: "eye" },
  { scope: "operate", label: "Control your Mac", icon: "handPointing" },
  { scope: "destructive", label: "Shut down, restart, quit apps", icon: "power" },
  { scope: "clipboard", label: "Read your Mac's clipboard", icon: "clipboardText" },
  { scope: "files", label: "Send and get files", icon: "paperPlaneTilt" },
  { scope: "fsRead", label: "Browse your Mac's folders", icon: "folderSimple" },
  { scope: "fsWrite", label: "Change your Mac's files", icon: "pencilSimple" },
  { scope: "terminal", label: "Terminal", icon: "terminalWindow" },
];

/** This phone: when it paired and its name, what it shares, how files from the Mac start, then what the Mac lets it do (only what's off, or one line when nothing is). */
export function PhoneScreen() {
  const remote = useRemote();
  const scopes = useScopes();
  const autoAccept = useStore(remote.drops.autoAccept);
  const now = useNow(60_000);
  const off = SCOPES.filter((item) => !scopes.includes(item.scope));
  const startWithoutAsking = (on: boolean) => {
    remote.drops.setAutoAccept(on);
    toast.show(on ? "Files from your Mac start right away" : "Vitals asks before each transfer");
  };
  return (
    <Screen>
      <Section>
        <Row icon="deviceMobile" title={`Paired ${pairedWhen(remote.credentials.pairedAt, now)}`} trailing={{ kind: "value", text: deviceInfo().name }} />
      </Section>
      <ShareSettings />
      <Section title="Files from your Mac">
        <Row icon="downloadSimple" title="Start without asking" detail={autoAccept ? "Files from your Mac start right away" : "You accept each file from your Mac"} trailing={{ kind: "switch", on: autoAccept, onChange: startWithoutAsking }} />
      </Section>
      <Section title="What it can do">
        {off.length === 0 ? <Row icon="shieldCheck" title="Everything is allowed" /> : off.map((item) => <Row key={item.scope} icon={item.icon} title={item.label} trailing={allowed(false)} />)}
      </Section>
      <Note>Change this in Vitals on your Mac, under Remote.</Note>
    </Screen>
  );
}

function ShareSettings() {
  const sharing = useStore(shareFiles);
  const [full, setFull] = useState(hasFullStorage);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => state === "active" && setFull(hasFullStorage()));
    return () => subscription.remove();
  }, []);
  if (Platform.OS === "ios") return <ShareIphone sharing={sharing} />;
  const roots = phoneRoots();
  return (
    <>
      <Section title="What your Mac can see here">
        <Row icon="broadcast" title="Share this phone" trailing={{ kind: "switch", on: sharing, onChange: shareThisPhone }} />
        {sharing ? <Row icon="folderSimple" title="All files on this phone" detail="Lets your Mac see every folder" trailing={{ kind: "custom", node: <OutsideValue {...(full ? PERMISSION.granted : PERMISSION.prompt)} /> }} onPress={() => void askFullStorage()} /> : null}
      </Section>
      <Note>{sharing ? `Shared ${holdsInBackground ? "until you turn this off, even with Vitals closed" : "while Vitals is open"}: ${roots.map((root) => root.label).join(", ")}.` : "Nothing on this phone is shared."}</Note>
    </>
  );
}

const showPhotos = (on: boolean) =>
  void setSharePhotos(on).then((access) => {
    if (access === "denied") toast.show("iOS keeps Photos from Vitals. Allow it in Settings.", { tone: "bad", action: "Open", onAction: () => void Linking.openSettings() });
  });

const pick = (role: "downloads" | "documents" | "other") =>
  void pickSharedFolder(role).then((folder) => folder !== null && toast.show(`${folder.name} is shared`));

/** iPhone: Photos through PhotoKit, plus folders picked once in Files. Only while Vitals is open. */
function ShareIphone({ sharing }: { readonly sharing: boolean }) {
  const photos = useStore(sharePhotos);
  const folders = useStore(sharedFolders);
  const downloads = folders.find((folder) => folder.role === "downloads");
  const documents = folders.find((folder) => folder.role === "documents");
  const others = folders.filter((folder) => folder.role === "other");
  return (
    <>
      <Section title="What your Mac can see here">
        <Row icon="broadcast" title="Share this phone" trailing={{ kind: "switch", on: sharing, onChange: shareThisPhone }} />
        <Row icon="image" title="Photos and screenshots" trailing={{ kind: "switch", on: photos, onChange: showPhotos }} />
        <Row icon="downloadSimple" title="Downloads folder" trailing={{ kind: "value", text: downloads?.name ?? "Pick" }} onPress={() => pick("downloads")} />
        <Row icon="fileText" title="Documents folder" trailing={{ kind: "value", text: documents?.name ?? "Pick" }} onPress={() => pick("documents")} />
        {others.map((folder) => (
          <Row key={folder.id} icon="folderSimple" title={folder.name} trailing={{ kind: "value", text: "Remove", tone: "error" }} onPress={() => void removeSharedFolder(folder.id)} />
        ))}
        <Row icon="plus" title="Add folder" detail="iCloud Drive or On My iPhone" onPress={() => pick("other")} />
      </Section>
      <Note>{sharing ? "Your Mac and other phones can see these only while Vitals is open here." : "Nothing on this iPhone is shared."}</Note>
    </>
  );
}

/** The privacy policy on the website, the same page the site links. */
const PRIVACY_URL = `${SITE_URL}/privacy`;

/** About and privacy: Diagnostics outside store builds, what Vitals Remote needs, then privacy: the policy and error reports. */
export function HelpScreen({ navigation }: Props<"Help">) {
  return (
    <Screen>
      {isStoreBuild ? null : (
        <Section title="About">
          <Row icon="chartLine" title="Diagnostics" detail="Frame rate, calls, memory" trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Diagnostics")} />
        </Section>
      )}
      <Note>Vitals Remote shows what Vitals on your Mac reads. Keep Vitals running on your Mac, with Remote turned on.</Note>
      <ErrorReports />
    </Screen>
  );
}

function ErrorReports() {
  const remote = useRemote();
  const reports = useStore(errorReports);
  const clear = () =>
    Alert.alert("Clear error logs?", "Removes this phone's crash and error lines here and in your Mac's Activity log.", [
      { text: "Cancel", style: "cancel" },
      { text: "Clear", style: "destructive", onPress: () => void remote.clearLogs().then((removed) => toast.show(removed === null ? "Cleared on this phone. Connect to clear your Mac's copy." : "Cleared here and on your Mac")) },
    ]);
  return (
    <>
      <Section title="Privacy">
        <Row icon="fileText" title="Privacy policy" trailing={{ kind: "custom", node: <OutsideValue /> }} onPress={() => void Linking.openURL(PRIVACY_URL)} />
        <Row icon="shieldCheck" title="Send error reports" trailing={{ kind: "switch", on: reports, onChange: setErrorReports }} />
        <Row icon="trash" title="Clear error logs" detail="On this phone and your Mac" onPress={clear} />
      </Section>
      <Note>Crashes and errors go to your Mac's Activity log for 30 days. With reports on, they also reach us so we can fix them. File names, folders and addresses are removed first.</Note>
    </>
  );
}

export function DiagnosticsRoute() {
  return <DiagnosticsScreen />;
}

const styles = StyleSheet.create({
  // The gap a value keeps from its chevron in a kit Row.
  outside: { flexDirection: "row", alignItems: "center", gap: 14 },
});
