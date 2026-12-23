import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { TerminalSession, TerminalSink } from "@vitals/app/state/terminal.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { helloOf, useConnection, useSignal } from "@vitals/app/state/useVitals.ts";
import { type Line, PALETTE, XtermScreen } from "@vitals/app/state/xtermScreen.ts";
import { type TerminalId, type TerminalInfo, type TerminalSize, TERMINAL_LIMITS } from "@vitals/contracts";
import * as Clipboard from "expo-clipboard";
import * as SecureStore from "expo-secure-store";
import { type ComponentRef, memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Keyboard, type LayoutChangeEvent, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callback } from "react-native-nitro-modules";
import { type TerminalSurfaceHandle, TerminalSurface, type TerminalTheme } from "vitals-terminal";
import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Empty, HeaderIcon, Screen } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { useAccess } from "../../lib/remote.ts";
import type { MacStackParams } from "../../navigation.ts";
import { Reach } from "../../Reach.tsx";

type Props = NativeStackScreenProps<MacStackParams, "Terminal">;

const MONO = "GeistMono-Regular";
const MONO_BOLD = "GeistMono-Medium";
const FONT_SIZE = 12;
const LINE_HEIGHT = 16;
const CHAR_WIDTH = FONT_SIZE * 0.6;
const RESIZE_MS = 150;
const UNLOCK_MS = 5 * 60 * 1000;
const GATE_KEY = "vitals.remote.terminalGate";
const GATE = { requireAuthentication: true, authenticationPrompt: "Unlock Terminal" } as const;

const TERMINAL: TerminalTheme = { background: "#000000", foreground: "#C9C9C9", cursor: "#3DDC97", palette: [...PALETTE] };

const authenticate = async (): Promise<boolean> => {
  if (!SecureStore.canUseBiometricAuthentication()) return true;
  try {
    if ((await SecureStore.getItemAsync(GATE_KEY, GATE)) === null) await SecureStore.setItemAsync(GATE_KEY, "1", GATE);
    return true;
  } catch {
    return false;
  }
};
const SENTINEL = " ";

let unlockedAt = 0;

const KEYS: ReadonlyArray<{ readonly label: string; readonly data: string | null }> = [
  { label: "esc", data: "\u001b" },
  { label: "tab", data: "\t" },
  { label: "ctrl", data: null },
  { label: "↑", data: "\u001b[A" },
  { label: "↓", data: "\u001b[B" },
  { label: "←", data: "\u001b[D" },
  { label: "→", data: "\u001b[C" },
  { label: "^C", data: "\u0003" },
  { label: "|", data: "|" },
  { label: "~", data: "~" },
  { label: "/", data: "/" },
  { label: "-", data: "-" },
];

const control = (text: string): string => {
  const code = text.toUpperCase().charCodeAt(0);
  return code >= 64 && code <= 95 ? String.fromCharCode(code - 64) : text;
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function useTyping(session: TerminalSession | null, after: () => void) {
  const [ctrl, setCtrl] = useState(false);
  const send = (data: string) => {
    if (ctrl && data.length === 1) {
      session?.input(control(data));
      setCtrl(false);
    } else {
      session?.input(data);
    }
    after();
  };
  return { ctrl, send, toggleCtrl: () => setCtrl((on) => !on) };
}

function Keys({ onKey, ctrl, onCtrl, onKeyboard }: { readonly onKey: (data: string) => void; readonly ctrl: boolean; readonly onCtrl: () => void; readonly onKeyboard: () => void }) {
  const theme = useTheme();
  const paste = () =>
    void Clipboard.getStringAsync().then((text) => {
      if (text.length > 0) onKey(text.replace(/\r?\n/g, "\r").slice(0, TERMINAL_LIMITS.write));
    });
  const keyStyle = { backgroundColor: theme.surface2 };
  return (
    <View style={[styles.keys, { borderTopColor: theme.line, backgroundColor: theme.surface }]}>
      <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keysRow}>
        {KEYS.map((key) => {
          const on = key.data === null && ctrl;
          return (
            <Pressable key={key.label} onPress={() => (key.data === null ? onCtrl() : onKey(key.data))} accessibilityRole="button" accessibilityLabel={key.label} accessibilityState={key.data === null ? { selected: ctrl } : {}} hitSlop={2} style={[styles.key, on ? { backgroundColor: theme.brand } : keyStyle]}>
              <Text style={[styles.keyText, { color: on ? theme.onBrand : key.label === "^C" ? theme.error : theme.text }]}>{key.label}</Text>
            </Pressable>
          );
        })}
        <Pressable onPress={paste} accessibilityRole="button" accessibilityLabel="Paste" hitSlop={2} style={[styles.key, keyStyle]}>
          <Text style={[styles.keyText, { color: theme.text }]}>paste</Text>
        </Pressable>
      </ScrollView>
      <Pressable onPress={onKeyboard} accessibilityRole="button" accessibilityLabel="Show or hide the keyboard" hitSlop={2} style={[styles.key, styles.keyboardKey, keyStyle]}>
        <Icon name="keyboard" size={18} color={theme.text} />
      </Pressable>
    </View>
  );
}

function AboveKeyboard({ children }: { readonly children: ReactNode }) {
  const keyboard = useAnimatedKeyboard();
  const insets = useSafeAreaInsets();
  const lift = useAnimatedStyle(() => ({ paddingBottom: Math.max(keyboard.height.value, insets.bottom) }));
  return <Animated.View style={[styles.session, lift]}>{children}</Animated.View>;
}

function useSessionFor(info: TerminalInfo, size: TerminalSize | null): { readonly session: TerminalSession | null; readonly first: TerminalSize | null } {
  const remote = useRemote();
  const [first, setFirst] = useState<TerminalSize | null>(null);
  if (first === null && size !== null) setFirst(size);
  const session = useMemo(() => (first === null ? null : remote.terminals.session(info.id, first)), [remote, info.id, first]);
  useEffect(() => {
    if (session === null || size === null) return;
    const timer = setTimeout(() => session.resize(size), RESIZE_MS);
    return () => clearTimeout(timer);
  }, [session, size]);
  return { session, first };
}

const toggleKeyboard = (show: () => void, hide: () => void) => (Keyboard.isVisible() ? hide() : show());

function NativeSession({ info }: { readonly info: TerminalInfo }) {
  // The native view, once mounted. The session attaches only then, so no output goes to a missing view.
  const [surface, setSurface] = useState<TerminalSurfaceHandle | null>(null);
  const [size, setSize] = useState<TerminalSize | null>(null);
  const { session } = useSessionFor(info, size);
  const typing = useTyping(session, () => surface?.scrollToBottom());

  useEffect(() => {
    if (session === null || surface === null) return;
    const sink: TerminalSink = { reset: () => surface.reset(), write: (data) => surface.feed(data) };
    session.attach(sink);
    surface.focus();
    return () => session.detach();
  }, [session, surface]);

  if (TerminalSurface === null) return null;
  return (
    <AboveKeyboard>
      <TerminalSurface
        hybridRef={callback(setSurface)}
        style={styles.surface}
        fontSize={FONT_SIZE}
        theme={TERMINAL}
        onInput={callback((data: string) => typing.send(data))}
        onResize={callback((cols: number, rows: number) => setSize((current) => (current?.cols === cols && current.rows === rows ? current : { cols, rows })))}
      />
      <Ended session={session} />
      <Keys onKey={typing.send} ctrl={typing.ctrl} onCtrl={typing.toggleCtrl} onKeyboard={() => toggleKeyboard(() => surface?.focus(), () => surface?.blur())} />
    </AboveKeyboard>
  );
}

function Ended({ session }: { readonly session: TerminalSession | null }) {
  if (session === null) return null;
  return <EndedStatus session={session} />;
}

function EndedStatus({ session }: { readonly session: TerminalSession }) {
  const status = useStore(session.status);
  if (!status.exited) return null;
  return (
    <View style={styles.exited}>
      <Txt variant="footnote" tone="text3">{`Ended${status.exitCode === null ? "" : `, code ${String(status.exitCode)}`}`}</Txt>
    </View>
  );
}

const TermLine = memo(function TermLine({ line, ink }: { readonly line: Line; readonly ink: string }) {
  return (
    <Text style={[styles.line, { color: ink }]} numberOfLines={1}>
      {line.runs.map((run) => (
        <Text
          key={run.col}
          style={{
            color: run.fg ?? ink,
            backgroundColor: run.bg ?? undefined,
            fontFamily: run.bold ? MONO_BOLD : MONO,
            opacity: run.dim ? 0.6 : 1,
            fontStyle: run.italic ? "italic" : "normal",
            textDecorationLine: run.underline ? "underline" : "none",
          }}
        >
          {run.text}
        </Text>
      ))}
    </Text>
  );
});

function Lines({ screen }: { readonly screen: XtermScreen }) {
  const lines = useStore(screen.lines);
  return (
    <View style={styles.grid} accessibilityRole="text" accessibilityLabel={lines.map((line) => line.runs.map((run) => run.text).join("")).join("\n")}>
      {lines.map((line) => (
        <TermLine key={line.key} line={line} ink={TERMINAL.foreground} />
      ))}
    </View>
  );
}

function TextSession({ info }: { readonly info: TerminalInfo }) {
  const [size, setSize] = useState<TerminalSize | null>(null);
  const theme = useTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const { session, first } = useSessionFor(info, size);
  const screen = useMemo(() => (session === null || first === null ? null : new XtermScreen(first, (data) => session.input(data))), [session, first]);
  const typing = useTyping(session, () => undefined);

  useEffect(() => {
    if (session === null || screen === null) return;
    session.attach(screen);
    return () => session.detach();
  }, [session, screen]);

  useEffect(() => {
    if (size !== null) screen?.resize(size);
  }, [screen, size]);

  const measure = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    const cols = clamp(Math.floor((width - 16) / CHAR_WIDTH), TERMINAL_LIMITS.cols.min, TERMINAL_LIMITS.cols.max);
    const rows = clamp(Math.floor((height - 8) / LINE_HEIGHT), TERMINAL_LIMITS.rows.min, TERMINAL_LIMITS.rows.max);
    setSize((current) => (current?.cols === cols && current.rows === rows ? current : { cols, rows }));
  };

  const typed = (text: string) => {
    if (text.length < SENTINEL.length) typing.send("\u007f");
    else if (text.length > SENTINEL.length) typing.send(text.slice(SENTINEL.length));
  };

  return (
    <AboveKeyboard>
      <Pressable style={styles.textSurface} onLayout={measure} onPress={() => input.current?.focus()} accessibilityHint="Opens the keyboard">
        {screen === null ? null : <Lines screen={screen} />}
      </Pressable>
      <TextInput
        ref={input}
        value={SENTINEL}
        onChangeText={typed}
        onSubmitEditing={() => typing.send("\r")}
        submitBehavior="submit"
        autoFocus
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        keyboardType="visible-password"
        keyboardAppearance={theme.scheme}
        caretHidden
        style={styles.hiddenInput}
        accessibilityLabel="Type into the terminal"
      />
      <Ended session={session} />
      <Keys onKey={typing.send} ctrl={typing.ctrl} onCtrl={typing.toggleCtrl} onKeyboard={() => toggleKeyboard(() => input.current?.focus(), () => input.current?.blur())} />
    </AboveKeyboard>
  );
}

const Session = TerminalSurface === null ? TextSession : NativeSession;

function Locked({ onUnlock }: { readonly onUnlock: () => void }) {
  const unlock = () =>
    void authenticate().then((ok) => {
      if (!ok) return;
      unlockedAt = Date.now();
      onUnlock();
    });
  useEffect(unlock, []);
  return (
    <Screen>
      <Empty icon="lockSimple" title="Terminal is locked" detail="Unlock with your phone's screen lock. Asked again after 5 minutes away." action="Unlock" onAction={unlock} />
    </Screen>
  );
}

/** One text tab per open terminal. Tap to switch, long press to end it. */
function Tabs({ sessions, current, onPick, onEnd }: { readonly sessions: ReadonlyArray<TerminalInfo>; readonly current: TerminalId | null; readonly onPick: (id: TerminalId) => void; readonly onEnd: (info: TerminalInfo, index: number) => void }) {
  const theme = useTheme();
  if (sessions.length === 0) return null;
  return (
    <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.line }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {sessions.map((session, index) => {
          const on = session.id === current;
          return (
            <Pressable
              key={session.id}
              onPress={() => onPick(session.id)}
              onLongPress={() => onEnd(session, index)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Terminal ${String(index + 1)}`}
              accessibilityHint="Long press to end it"
              style={[styles.tab, { borderBottomColor: on ? theme.brand : "transparent" }]}
            >
              <Txt variant="label" tone={on ? "text" : "text3"}>{`${session.title} ${String(index + 1)}`}</Txt>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/**
 * Header options with a + that opens another terminal, shown only while one is open: with none, the empty state's
 * button does it. It greys while a terminal is opening.
 */
const newTerminalButton = (shown: boolean, starting: boolean, onPress: () => void) => ({
  headerRight: () => (shown ? <HeaderIcon icon="plus" label="New terminal" dim={starting} onPress={onPress} /> : null),
});

/**
 * Whether the Mac last said it has Terminal, kept for this app session like the scopes fall back to the pairing's:
 * off the link the screen still knows, so it never asks to update the Mac only because the Mac is out of reach.
 */
let lastTerminal: boolean | null = null;

/** Off the link with no terminal to keep on screen: why, and that Terminal returns with the Mac. */
function Offline() {
  return (
    <Screen>
      <Reach />
      <Empty icon="terminalWindow" title="Terminal comes back with your Mac" />
    </Screen>
  );
}

export function TerminalScreen({ navigation }: Props) {
  const remote = useRemote();
  const access = useAccess();
  const theme = useTheme();
  const sessions = useStore(remote.terminals.sessions);
  const [unlocked, setUnlocked] = useState(() => Date.now() - unlockedAt < UNLOCK_MS);
  const [active, setActive] = useState<TerminalId | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const hello = useConnection(helloOf);
  const live = useSignal();
  // A Ready hello decides; between them the last one this session heard does.
  const supported = hello === null ? lastTerminal : hello.terminal === true;
  const open = live && supported === true && unlocked && access.terminal;

  useEffect(() => {
    if (hello !== null) lastTerminal = hello.terminal === true;
  }, [hello]);

  useEffect(() => {
    if (open) void remote.terminals.refresh();
  }, [remote, open]);

  // Typing into a greyed terminal goes nowhere, so the keyboard leaves with the link.
  useEffect(() => {
    if (!live) Keyboard.dismiss();
  }, [live]);

  useEffect(() => () => {
    unlockedAt = Date.now();
  }, []);

  const current = sessions.find((session) => session.id === active) ?? sessions[0] ?? null;

  // One terminal at a time: a second tap while the Mac opens the first does nothing.
  const start = () => {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    void remote.terminals
      .start({ cols: 80, rows: 24 })
      .then((result) => {
        if (typeof result === "string") toast.show(result, { tone: "bad" });
        else setActive(result.id);
      })
      .finally(() => {
        startingRef.current = false;
        setStarting(false);
      });
  };

  const end = (info: TerminalInfo, index: number) =>
    Alert.alert(`End ${info.title} ${String(index + 1)}?`, "Anything running in it stops.", [
      { text: "Cancel", style: "cancel" },
      { text: "End", style: "destructive", onPress: () => void remote.terminals.end(info.id) },
    ]);

  // The header's + calls the latest `start` without setting the header again on every render.
  const latestStart = useRef(start);
  useEffect(() => {
    latestStart.current = start;
  });
  useEffect(() => {
    navigation.setOptions(newTerminalButton(open && sessions.length > 0, starting, () => latestStart.current()));
  }, [navigation, open, sessions.length, starting]);

  if (hello !== null && !supported) {
    return (
      <Screen>
        <Empty icon="downloadSimple" title="Update Vitals on your Mac" detail="Your Mac doesn't have Terminal yet" />
      </Screen>
    );
  }
  if (!access.terminal) {
    return (
      <Screen>
        <Empty icon="terminalWindow" title="Terminal is off for this phone" detail="It runs commands on your Mac as you. Turn it on in Vitals on your Mac, under Remote, this phone, Terminal." />
      </Screen>
    );
  }
  if (!live && (supported !== true || current === null)) return <Offline />;
  if (!unlocked) return <Locked onUnlock={() => setUnlocked(true)} />;
  if (current === null) {
    return (
      <Screen>
        <Empty icon="terminalWindow" title="No terminals open" action="New terminal" onAction={start} busy={starting} primary />
      </Screen>
    );
  }
  // Off the link an open terminal stays mounted, greyed and out of reach of touch, and picks up when the Mac is back.
  return (
    <View style={[styles.screen, { backgroundColor: theme.bg }]}>
      {live ? null : (
        <View style={styles.reach}>
          <Reach />
        </View>
      )}
      <View style={[styles.screen, live ? null : styles.greyed]} pointerEvents={live ? "auto" : "none"} accessibilityElementsHidden={!live} importantForAccessibility={live ? "auto" : "no-hide-descendants"}>
        <Tabs sessions={sessions} current={current.id} onPick={setActive} onEnd={end} />
        <Session key={current.id} info={current} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  reach: { paddingHorizontal: 16 },
  greyed: { opacity: 0.45 },
  tabs: { gap: 20, paddingHorizontal: 16 },
  tab: { paddingVertical: 10, borderBottomWidth: 2 },
  session: { flex: 1 },
  surface: { flex: 1 },
  textSurface: { flex: 1, paddingHorizontal: 8, paddingTop: 6, overflow: "hidden" },
  grid: { flex: 1, backgroundColor: TERMINAL.background },
  line: { fontFamily: MONO, fontSize: FONT_SIZE, lineHeight: LINE_HEIGHT, includeFontPadding: false },
  exited: { paddingHorizontal: 8, paddingVertical: 6 },
  hiddenInput: { position: "absolute", width: 1, height: 1, opacity: 0 },
  keys: { flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth },
  keysRow: { gap: 6, paddingHorizontal: 8, paddingVertical: 6 },
  key: { minWidth: 48, height: 48, borderRadius: 8, paddingHorizontal: 10, alignItems: "center", justifyContent: "center" },
  keyboardKey: { marginHorizontal: 8 },
  keyText: { fontFamily: MONO, fontSize: 13 },
});
