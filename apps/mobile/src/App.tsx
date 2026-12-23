import { createNativeBottomTabNavigator, type NativeBottomTabIcon, type NativeBottomTabNavigationOptions } from "@react-navigation/bottom-tabs/unstable";
import { DarkTheme, DefaultTheme, getActionFromState, type LinkingOptions, NavigationContainer, type Theme } from "@react-navigation/native";
import { createNativeStackNavigator, type NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { sessions } from "@vitals/app/connection/session.ts";
import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { useRemote, useSession } from "@vitals/app/connection/useRemote.ts";
import { hideSplash } from "@vitals/app/lib/splash.ts";
import { isStoreBuild } from "@vitals/app/lib/variant.ts";
import { finishOnboarding, onboarded } from "@vitals/app/persistence/onboarding.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { Alert } from "@vitals/contracts";
import Constants from "expo-constants";
import { StatusBar } from "expo-status-bar";
import { useConnection } from "@vitals/app/state/useVitals.ts";
import type { ConnectionState } from "@vitals/client-runtime";
import { onAlertOpen } from "@vitals/app/notifications/alerts.ts";
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Linking, Platform, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { ClipboardSync } from "./ClipboardSync.tsx";
import { LinkSync } from "./LinkSync.tsx";
import { ShareSync } from "./ShareSync.tsx";
import { CopyStrip } from "./tabs/files/CopyStrip.tsx";
import { useBrowseCache } from "./lib/browseCache.ts";
import { useLiveSnapshot } from "./lib/liveSnapshot.ts";
import { clearSavedDisk, loadSavedDisk } from "./lib/diskReport.ts";
import { checkPlay } from "./lib/play.ts";
import { checkForUpdate } from "./lib/updates.ts";
import { type AlertsStackParams, type FilesStackParams, type MacStackParams, navigationRef, openAlerts, type SettingsStackParams, type TabParams } from "./navigation.ts";
import { type Theme as KitTheme, useTheme } from "./kit/theme.ts";
import { AlertRulesScreen } from "./tabs/settings/AlertRulesScreen.tsx";
import { AppearanceScreen } from "./tabs/settings/AppearanceScreen.tsx";
import { MacScreen } from "./tabs/mac/MacScreen.tsx";
import { ConnectionCheck } from "./ConnectionCheck.tsx";
import { FOOTER_HEIGHT } from "./onboarding/Page.tsx";
import { PairedFlow } from "./onboarding/PairedFlow.tsx";
import { PairFlow } from "./onboarding/PairFlow.tsx";
import { WelcomeScreen } from "./onboarding/WelcomeScreen.tsx";
import { PairOffer } from "./PairOffer.tsx";
import { PendingStrip } from "./PendingStrip.tsx";
import { ClipboardScreen } from "./tabs/files/ClipboardScreen.tsx";
import { AlertsScreen } from "./tabs/alerts/AlertsScreen.tsx";
import { CalmedScreen } from "./tabs/alerts/CalmedScreen.tsx";
import { GroupScreen } from "./tabs/alerts/GroupScreen.tsx";
import { GROUP, isGroup } from "./tabs/alerts/groups.ts";
import { KIND_TITLE } from "./tabs/files/FsRows.tsx";
import { AppsScreen } from "./tabs/mac/AppsScreen.tsx";
import { ChannelScreen } from "./tabs/mac/ChannelScreen.tsx";
import { DiskCategoryScreen, DiskScreen } from "./tabs/mac/DiskScreen.tsx";
import { FilesScreen } from "./tabs/files/FilesScreen.tsx";
import { TransferBar } from "./tabs/files/TransferBar.tsx";
import { FolderScreen } from "./tabs/files/FolderScreen.tsx";
import { RecentScreen } from "./tabs/files/RecentScreen.tsx";
import { TerminalScreen } from "./tabs/mac/TerminalScreen.tsx";
import { TransfersScreen } from "./tabs/files/TransfersScreen.tsx";
import { PreviewScreen } from "./tabs/files/PreviewScreen.tsx";
import { ConnectionScreen, DiagnosticsRoute, HelpScreen, PhoneScreen, SettingsScreen } from "./tabs/settings/SettingsScreens.tsx";
import { UpdatesScreen } from "./tabs/settings/UpdatesScreen.tsx";
import { TransferStrip } from "./tabs/files/Transfers.tsx";
import { UpdateSync, useUpdateStatus } from "./UpdateSync.tsx";
import { sheet, SheetHost } from "./kit/sheet.tsx";
import { TAB_BAR, toast, ToastHost } from "./kit/toast.tsx";

const navTheme = (kit: KitTheme): Theme => {
  const base = kit.scheme === "dark" ? DarkTheme : DefaultTheme;
  return { ...base, colors: { ...base.colors, background: kit.bg, card: kit.bg, border: kit.line, text: kit.text, primary: kit.brand, notification: kit.badge } };
};

const scheme = Constants.expoConfig?.scheme;
const prefix = typeof scheme === "string" ? `${scheme}://` : null;

const shareLanding = (url: string | null): string | null => (url !== null && prefix !== null && url.startsWith(`${prefix}expo-sharing`) ? `${prefix}files` : url);

/**
 * A link that opens a tab pops back to the screen it names when that screen is already in the tab's stack, so a
 * share or a link never stacks a second Files or Alerts with a Back arrow on a tab root.
 */
const popToNamed: NonNullable<LinkingOptions<TabParams>["getActionFromState"]> = (state, options) => {
  const action = getActionFromState(state, options);
  if (action === undefined || action.type !== "NAVIGATE" || action.payload === undefined) return action;
  const nested = action.payload.params;
  if (typeof nested !== "object" || nested === null || !("screen" in nested)) return action;
  return { ...action, payload: { ...action.payload, params: { ...nested, pop: true } } };
};

const linking: LinkingOptions<TabParams> = {
  getActionFromState: popToNamed,
  enabled: prefix !== null,
  prefixes: prefix === null ? [] : [prefix],
  filter: (url) => !/:\/\/(pair\b|clipboard\/send\b)/.test(url),
  getInitialURL: async () => shareLanding((await Linking.getInitialURL()) ?? null),
  subscribe: (listener) => {
    // Screens exist only while paired: before that no navigator is mounted, so a link that arrives then (a
    // notification left from before an unpair) is dropped instead of reaching a navigator that isn't there.
    const subscription = Linking.addEventListener("url", ({ url }) => {
      if (sessions.session.get().status === "paired") listener(shareLanding(url) ?? url);
    });
    return () => subscription.remove();
  },
  config: {
    screens: {
      MacTab: { path: "mac", screens: { Mac: "", Channel: "reading/:channel", Apps: "apps", Terminal: "terminal", Disk: "disk", DiskCategory: "disk/:category" } },
      FilesTab: { path: "files", screens: { Files: "", Clipboard: "clipboard", Transfers: "transfers" } },
      AlertsTab: { path: "alerts", screens: { Alerts: "", Calmed: "calmed", Group: "group/:group" } },
      SettingsTab: { path: "settings", screens: { Settings: "", Connection: "connection", Appearance: "appearance", AlertRules: "alert-rules", Updates: "updates", Phone: "phone", Help: "help", ...(isStoreBuild ? {} : { Diagnostics: "diagnostics" }) } },
    },
  },
};

/**
 * Titles for screens named by their params, set in `options` so the header is right on the first frame. A deep link
 * can carry any string for a channel or a group, so those fall back to the same words the screens show for one.
 */
const channelTitle = (channel: string): string => {
  const def = Object.entries(CHANNELS).find(([key]) => key === channel)?.[1];
  return def === undefined ? "Nothing here" : (def.screen ?? def.label);
};
const groupTitle = (group: string): string => (isGroup(group) ? GROUP[group].name : "Unknown group");

const MacStack = createNativeStackNavigator<MacStackParams>();
const FilesStack = createNativeStackNavigator<FilesStackParams>();
const AlertsStack = createNativeStackNavigator<AlertsStackParams>();
const SettingsStack = createNativeStackNavigator<SettingsStackParams>();
const Tabs = createNativeBottomTabNavigator<TabParams>();

const useStackOptions = (): { readonly native: NativeStackNavigationOptions } => {
  const theme = useTheme();
  const native: NativeStackNavigationOptions = {
    headerShown: true,
    headerLargeTitle: true,
    headerLargeTitleShadowVisible: false,
    headerShadowVisible: false,
    headerTransparent: false,
    headerStyle: { backgroundColor: theme.bg },
    headerLargeStyle: { backgroundColor: theme.bg },
    headerTintColor: theme.text,
    // Bigger and bolder than a section title (18/600), so the screen's own title always ranks first.
    headerTitleStyle: { color: theme.text, fontSize: 22, fontWeight: "700" },
    headerLargeTitleStyle: { color: theme.text, fontWeight: "700" },
    headerBackButtonDisplayMode: "minimal",
    contentStyle: { backgroundColor: theme.bg },
    gestureEnabled: true,
  };
  return { native };
};

function MacNavigator() {
  const { native } = useStackOptions();
  return (
    <MacStack.Navigator screenOptions={native}>
      <MacStack.Screen name="Mac" component={MacScreen} options={{ title: "Mac" }} />
      {/* Each reading is its own screen, so opening another never reuses this one's scroll or range. */}
      <MacStack.Screen name="Channel" component={ChannelScreen} getId={({ params }) => params.channel} options={({ route }) => ({ headerLargeTitle: false, title: channelTitle(route.params.channel) })} />
      <MacStack.Screen name="Apps" component={AppsScreen} options={{ headerLargeTitle: false, title: "Apps" }} />
      <MacStack.Screen name="Terminal" component={TerminalScreen} options={{ headerLargeTitle: false, title: "Terminal" }} />
      <MacStack.Screen name="Disk" component={DiskScreen} options={{ headerLargeTitle: false, title: "Disk" }} />
      <MacStack.Screen name="DiskCategory" component={DiskCategoryScreen} options={{ headerLargeTitle: false, title: "Disk" }} />
      <MacStack.Screen name="Connection" component={ConnectionScreen} options={{ headerLargeTitle: false, title: "Connection" }} />
    </MacStack.Navigator>
  );
}

function FilesNavigator() {
  const { native } = useStackOptions();
  const page = { ...native, headerLargeTitle: false };
  return (
    <FilesStack.Navigator screenOptions={page}>
      <FilesStack.Screen name="Files" component={FilesScreen} options={{ ...native, title: "Files" }} />
      <FilesStack.Screen name="Clipboard" component={ClipboardScreen} options={{ title: "Clipboard" }} />
      <FilesStack.Screen name="Folder" component={FolderScreen} options={({ route }) => ({ title: route.params.trail.at(-1) ?? route.params.source.name })} />
      <FilesStack.Screen name="Recent" component={RecentScreen} options={({ route }) => ({ title: KIND_TITLE[route.params.kind] })} />
      <FilesStack.Screen name="Preview" component={PreviewScreen} options={({ route }) => ({ title: route.params.entry.name })} />
      <FilesStack.Screen name="Transfers" component={TransfersScreen} options={{ title: "Transfers" }} />
      <FilesStack.Screen name="Phone" component={PhoneScreen} options={{ title: "This phone" }} />
    </FilesStack.Navigator>
  );
}

function AlertsNavigator() {
  const { native } = useStackOptions();
  return (
    <AlertsStack.Navigator screenOptions={native}>
      <AlertsStack.Screen name="Alerts" component={AlertsScreen} options={{ title: "Alerts" }} />
      <AlertsStack.Screen name="Calmed" component={CalmedScreen} options={{ title: "Paused and slowed", headerLargeTitle: false }} />
      <AlertsStack.Screen name="Group" component={GroupScreen} options={({ route }) => ({ title: groupTitle(route.params.group), headerLargeTitle: false })} />
      <AlertsStack.Screen name="AlertRules" component={AlertRulesScreen} options={{ title: "Alert rules", headerLargeTitle: false }} />
      <AlertsStack.Screen name="Apps" component={AppsScreen} options={{ title: "Apps", headerLargeTitle: false }} />
    </AlertsStack.Navigator>
  );
}

function SettingsNavigator() {
  const { native } = useStackOptions();
  const page = { ...native, headerLargeTitle: false };
  return (
    <SettingsStack.Navigator screenOptions={native}>
      <SettingsStack.Screen name="Settings" component={SettingsScreen} options={{ title: "Settings" }} />
      <SettingsStack.Screen name="Connection" component={ConnectionScreen} options={{ ...page, title: "Connection" }} />
      <SettingsStack.Screen name="Appearance" component={AppearanceScreen} options={{ ...page, title: "Appearance" }} />
      <SettingsStack.Screen name="AlertRules" component={AlertRulesScreen} options={{ ...page, title: "Alert rules" }} />
      <SettingsStack.Screen name="Updates" component={UpdatesScreen} options={{ ...page, title: "Updates" }} />
      <SettingsStack.Screen name="Phone" component={PhoneScreen} options={{ ...page, title: "This phone" }} />
      <SettingsStack.Screen name="Help" component={HelpScreen} options={{ ...page, title: "About and privacy" }} />
      {isStoreBuild ? null : <SettingsStack.Screen name="Diagnostics" component={DiagnosticsRoute} options={{ ...page, title: "Diagnostics" }} />}
    </SettingsStack.Navigator>
  );
}

const ios = Platform.OS === "ios";

const TAB_ICONS = {
  MacTab: ios ? { type: "sfSymbol", name: "desktopcomputer" } : { type: "image", source: require("../assets/tabs/mac.png") },
  FilesTab: ios ? { type: "sfSymbol", name: "folder" } : { type: "image", source: require("../assets/tabs/files.png") },
  AlertsTab: ios ? { type: "sfSymbol", name: "bell" } : { type: "image", source: require("../assets/tabs/alerts.png") },
  SettingsTab: ios ? { type: "sfSymbol", name: "gearshape" } : { type: "image", source: require("../assets/tabs/settings.png") },
} satisfies Record<keyof TabParams, NativeBottomTabIcon>;

/** Sends errors the shared Remote reports (failed commands) into the mobile toast. */
function useRemoteToasts() {
  const remote = useRemote();
  useEffect(
    () =>
      remote.toast.subscribe(() => {
        const next = remote.toast.get();
        if (next !== null) toast.show(next.message, { tone: next.tone });
      }),
    [remote],
  );
}

/**
 * The Alerts badge: one colour on every tab (the nav theme's `notification`, white text at AA), with the count.
 * The open alert row says how severe it is; the badge only says something is waiting.
 */
const alertBadge = (alerts: ReadonlyArray<Alert>): Pick<NativeBottomTabNavigationOptions, "tabBarBadge"> => (alerts.length === 0 ? {} : { tabBarBadge: alerts.length });

/** The reach notice's away rule (`Reach.tsx`): this many failed tries, and this long without a reading. */
const AWAY_AFTER = 4;
const AWAY_MS = 60_000;

/** Failed tries in a row while reconnecting; 0 while connected or on a first try. Removed or out of step never comes back by itself: no try will do. */
const failedTries = (state: ConnectionState): number => {
  switch (state._tag) {
    case "Backoff": return state.attempt;
    case "Connecting": return state.attempt - 1;
    case "Revoked":
    case "Incompatible": return Number.POSITIVE_INFINITY;
    default: return 0;
  }
};

/**
 * True once the Mac reads as away by the reach notice's rule, so a short drop never hides what's open. No clock
 * ticks: a timer marks the last reading as a minute old, and only while tries are failing.
 */
const useAway = (): boolean => {
  const failed = useConnection(failedTries);
  const at = useStore(useRemote().live.readingAt);
  const trying = failed >= AWAY_AFTER;
  const [stale, setStale] = useState<number | null>(null);
  useEffect(() => {
    if (!trying || at === null) return;
    const timer = setTimeout(() => setStale(at), Math.max(0, at + AWAY_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [trying, at]);
  // A link that is gone for good doesn't wait out the minute.
  return trying && (failed === Number.POSITIVE_INFINITY || at === null || stale === at);
};

function ShellTabs() {
  const theme = useTheme();
  const alerts = useStore(useRemote().events.alerts);
  // Once the Mac is away its alerts are only last known, so the badge doesn't claim one is open.
  const away = useAway();
  const update = useUpdateStatus();
  return (
    <Tabs.Navigator screenOptions={{ tabBarActiveTintColor: theme.brandText, tabBarInactiveTintColor: theme.text2, tabBarStyle: { backgroundColor: theme.bg }, tabBarLabelVisibilityMode: "labeled" }}>
      <Tabs.Screen name="MacTab" component={MacNavigator} options={{ title: "Mac", tabBarIcon: TAB_ICONS.MacTab }} />
      <Tabs.Screen name="FilesTab" component={FilesNavigator} options={{ title: "Files", tabBarIcon: TAB_ICONS.FilesTab }} />
      <Tabs.Screen name="AlertsTab" component={AlertsNavigator} options={{ title: "Alerts", tabBarIcon: TAB_ICONS.AlertsTab, ...alertBadge(away ? [] : alerts) }} />
      <Tabs.Screen name="SettingsTab" component={SettingsNavigator} options={{ title: "Settings", tabBarIcon: TAB_ICONS.SettingsTab, ...(update.waiting ? { tabBarBadge: " " } : {}) }} />
    </Tabs.Navigator>
  );
}

/** Hides what sits behind an open sheet from TalkBack and VoiceOver, so swiping never leaves the sheet for the page under it. */
function BehindSheet({ children, fill = false }: { readonly children: ReactNode; readonly fill?: boolean }) {
  const open = useSyncExternalStore(sheet.onChange, sheet.showing);
  return (
    <View style={fill ? styles.fill : null} pointerEvents="box-none" importantForAccessibility={open ? "no-hide-descendants" : "auto"} accessibilityElementsHidden={open}>
      {children}
    </View>
  );
}

/** Runs `go` once the tabs are up, at once when they already are. The returned function stops a wait that hasn't ended. */
const whenTabsReady = (go: () => void): (() => void) => {
  if (navigationRef.isReady()) {
    go();
    return () => {};
  }
  const stop = navigationRef.addListener("state", () => {
    stop();
    go();
  });
  return stop;
};

/** Settings, Connection over Settings: where the paired page's Set up away from home lands. `done` runs once it opened. */
const openConnection = (done: () => void): (() => void) =>
  whenTabsReady(() => {
    navigationRef.navigate("SettingsTab", { screen: "Connection", initial: false });
    done();
  });

/** Alert taps open Alerts, including the tap that launched the app, which arrives before the tabs are up. */
const followAlertTaps = (): (() => void) => {
  let stopWait = () => {};
  const stopTaps = onAlertOpen(() => {
    stopWait = whenTabsReady(openAlerts);
  });
  return () => {
    stopTaps();
    stopWait();
  };
};

/** The tabs and everything that lives over them. `opening` names a screen to show first, once; `onOpened` clears it. */
function Shell({ opening, onOpened }: { readonly opening: "connection" | null; readonly onOpened: () => void }) {
  useRemoteToasts();
  useLiveSnapshot();
  useBrowseCache();
  useEffect(followAlertTaps, []);
  useEffect(() => {
    if (opening === null) return;
    return openConnection(onOpened);
  }, [opening, onOpened]);
  return (
    <View style={styles.fill}>
      <BehindSheet fill>
        <ShellTabs />
      </BehindSheet>
      <ToastHost
        pinned={
          <BehindSheet>
            <PendingStrip />
            <TransferStrip />
            <TransferBar />
            <CopyStrip />
          </BehindSheet>
        }
      />
      <SheetHost />
      <ClipboardSync />
      <ShareSync />
      <LinkSync />
      <UpdateSync />
    </View>
  );
}

/**
 * Onboarding has no tabs, so toasts would sit over the page's footer buttons. Pinned in the tab bar's place, this
 * lifts them to just above the footer instead. It takes no touches, so the buttons under it still work.
 */
function FooterClearance() {
  const insets = useSafeAreaInsets();
  return <View pointerEvents="none" style={{ height: Math.max(insets.bottom, 16) - insets.bottom + FOOTER_HEIGHT - TAB_BAR }} />;
}

function Unpaired() {
  const ready = useStore(onboarded);
  if (ready === null) return <View style={styles.fill} />;
  if (!ready) return <WelcomeScreen />;
  return (
    <View style={styles.fill}>
      <PairFlow />
      <ToastHost pinned={<FooterClearance />} />
    </View>
  );
}

function Root() {
  const session = useSession();
  const welcome = useStore(sessions.welcome);
  // Set up away from home on the paired page: the tabs open on Settings, Connection.
  const [opening, setOpening] = useState<"connection" | null>(null);
  const opened = useCallback(() => setOpening(null), []);
  const away = useCallback(() => setOpening("connection"), []);
  useEffect(() => sessions.start(), []);
  useEffect(() => {
    if (session.status === "paired") finishOnboarding();
    if (session.status === "unpaired") clearSavedDisk();
  }, [session.status]);
  const owner = session.status === "paired" ? session.remote.credentials.deviceId : null;
  useEffect(() => {
    if (owner !== null) loadSavedDisk(owner);
  }, [owner]);
  if (session.status === "loading") return <View style={styles.fill} />;
  if (session.status === "unpaired") return <Unpaired />;
  return welcome ? <PairedFlow onAway={away} /> : <Shell opening={opening} onOpened={opened} />;
}

/** Background update checks on launch and on coming back. Nothing here blocks the app; UpdateSync asks. */
function useQuietUpdates() {
  useEffect(() => {
    void checkForUpdate();
    void checkPlay();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void checkForUpdate();
      void checkPlay();
    });
    return () => subscription.remove();
  }, []);
}

export function App() {
  useQuietUpdates();
  useEffect(() => hideSplash(), []);
  const kit = useTheme();
  return (
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaProvider>
        <StatusBar style={kit.scheme === "dark" ? "light" : "dark"} />
        <NavigationContainer ref={navigationRef} theme={navTheme(kit)} linking={linking}>
          <Root />
        </NavigationContainer>
        <PairOffer />
        <ConnectionCheck />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
