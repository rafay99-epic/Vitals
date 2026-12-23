import { haptics } from "@vitals/app/lib/haptics.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { Children, createContext, Fragment, isValidElement, type ReactNode, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { ActivityIndicator, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View, type ViewStyle } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { Icon, type IconName } from "./Icon.tsx";
import { BODY_SIZE, Txt, type Tone } from "./Text.tsx";
import { radius, type Theme, useTheme } from "./theme.ts";
import { pinnedHeight } from "./toast.tsx";

const ios = Platform.OS === "ios";

/** Pull to refresh: `refreshing` while the Mac is asked again; `enabled` false while there is nothing to ask. */
export type Refresh = { readonly refreshing: boolean; readonly onRefresh: () => void; readonly enabled?: boolean };

/** The size of the "more" mark (three dots) on every row that opens a menu, so values line up across lists. */
export const MORE_SIZE = 24;

export function Screen({ children, bottomInset = 120, padded = true, refresh }: { readonly children: ReactNode; readonly bottomInset?: number; readonly padded?: boolean; readonly refresh?: Refresh | undefined }) {
  const theme = useTheme();
  const pinned = useStore(pinnedHeight);
  const [top] = useState(claimOnce);
  const { onScroll, edge } = useScrollEdge();
  return (
    // No view around the two: iOS shrinks a large title only when the scroll view is the screen's first child.
    <>
    <ScrollView
      onScroll={onScroll}
      scrollEventThrottle={64}
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={refresh === undefined ? undefined : <RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} enabled={refresh.enabled ?? true} tintColor={theme.text3} colors={[theme.text2]} progressBackgroundColor={theme.surface2} />}
      contentContainerStyle={{ paddingHorizontal: padded ? 16 : 0, paddingTop: 8, paddingBottom: bottomInset + pinned }}
    >
      {Children.toArray(children).map((child, index) => (
        <First.Provider key={isValidElement(child) && child.key !== null ? child.key : index} value={index === 0 ? top : null}>
          <Block first={index === 0}>{child}</Block>
        </First.Provider>
      ))}
    </ScrollView>
    {edge}
    </>
  );
}

/**
 * The header's edge for any scrolling list: a hairline once content scrolls under the header, gone again at the top,
 * so a row cut off under the header never reads as a glitch (a native header shadow is invisible on true black). Pass
 * `onScroll` (and `scrollEventThrottle={64}`) to the list and render `edge` after it, inside a `flex: 1` view.
 */
export function useScrollEdge(): { readonly onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void; readonly edge: ReactNode } {
  const theme = useTheme();
  const [under, setUnder] = useState(false);
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = event.nativeEvent.contentOffset.y > 2;
    if (next !== under) setUnder(next);
  };
  return { onScroll, edge: <View pointerEvents="none" style={[styles.edge, { backgroundColor: theme.line, opacity: under ? 1 : 0 }]} /> };
}

/**
 * One block of a screen, 8 dp under the one above. A block whose content renders nothing (a reach notice while the Mac
 * answers) takes no space at all, so it never leaves a gap. Every block glides when one above it comes or goes.
 */
function Block({ first, children }: { readonly first: boolean; readonly children: ReactNode }) {
  const [empty, setEmpty] = useState(false);
  return (
    <Animated.View layout={LinearTransition.duration(220)} onLayout={(event) => setEmpty(event.nativeEvent.layout.height === 0)} style={{ marginTop: first || empty ? 0 : 8 }}>
      {children}
    </Animated.View>
  );
}

/**
 * The first thing on a screen sits 8 dp under the header: the first Section inside the screen's first child claims
 * that spot and drops its usual 16 dp top gap; every other Section keeps it, whenever it mounts. Outside a `Screen`
 * nothing claims.
 */
const First = createContext<(() => boolean) | null>(null);

/** Says yes once, to the first caller. */
const claimOnce = (): (() => boolean) => {
  let taken = false;
  return () => {
    if (taken) return false;
    taken = true;
    return true;
  };
};

export function Hairline({ inset = 36 }: { readonly inset?: number }) {
  const theme = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.line, marginLeft: inset }} />;
}

/** A titled group of rows. `action` is a tappable word on the right; `meta` is plain grey text there instead. */
export function Section({ title, action, onAction, meta, inset, first: leading = false, children }: { readonly title?: string | undefined; readonly action?: string | undefined; readonly onAction?: (() => void) | undefined; readonly meta?: string | undefined; /** Hairline inset for every row, when some rows are wrapped components the list can't read an icon from. */ readonly inset?: number | undefined; /** The first section of a list screen (outside a `Screen`): no top gap, as `Screen` gives its first section. */ readonly first?: boolean; readonly children: ReactNode }) {
  const claim = useContext(First);
  const [first] = useState(() => leading || (claim?.() ?? false));
  return (
    <Animated.View entering={FadeIn.duration(180)} style={{ marginTop: first ? 0 : 16 }}>
      {title === undefined ? null : (
        <View style={styles.sectionHead}>
          <Txt variant="title" accessibilityRole="header" lines={1} style={{ flexShrink: 1 }}>{title}</Txt>
          {action === undefined ? null : onAction === undefined ? (
            <Txt variant="footnote" tone="text3">{action}</Txt>
          ) : (
            <TextAction label={action} onPress={onAction} />
          )}
          {action === undefined && meta !== undefined ? <Txt variant="footnote" tone="text3" lines={1} style={{ flexShrink: 0, marginLeft: 12 }}>{meta}</Txt> : null}
        </View>
      )}
      <List inset={inset}>{children}</List>
    </Animated.View>
  );
}

/** Controls that sit in a list without being rows: no hairline touches them. */
const isBare = (child: ReactNode): boolean => isValidElement(child) && (child.type === Segmented || child.type === SearchField || child.type === TextField);

const propsOf = (child: ReactNode): object | null => (isValidElement(child) && typeof child.props === "object" && child.props !== null ? child.props : null);

const hasIcon = (child: ReactNode): boolean => {
  const props = propsOf(child);
  return props !== null && "icon" in props && props.icon !== undefined;
};

/** Where a hairline above this row starts: past a wide (36 dp) leading slot, past a plain icon, or full width. */
const insetOf = (child: ReactNode): number => {
  const props = propsOf(child);
  if (props !== null && "wide" in props && props.wide === true) return WIDE_INSET;
  return hasIcon(child) ? 36 : 0;
};

/** A leading slot wide enough for a thumbnail; rows with one start their text here. */
export const WIDE_LEAD = 36;
export const WIDE_INSET = WIDE_LEAD + 14;

/** Hairlines between children: indented past the icon when the row below has one, full width when it doesn't. */
export function List({ children, inset }: { readonly children: ReactNode; readonly inset?: number | undefined }) {
  const items = Children.toArray(children).filter((child) => isValidElement(child));
  return (
    <View>
      {items.map((child, index) => (
        <Fragment key={isValidElement(child) && child.key !== null ? child.key : index}>
          {index > 0 && !isBare(child) && !isBare(items[index - 1]) ? <Hairline inset={inset ?? insetOf(child)} /> : null}
          {child}
        </Fragment>
      ))}
    </View>
  );
}

type Trailing = { readonly kind: "chevron" } | { readonly kind: "more" } | { readonly kind: "value"; readonly text: string; readonly tone?: Tone | undefined; /** The row opens a sheet, not a screen: dots instead of a chevron. */ readonly more?: boolean; /** Meta, not a reading (a date, a count): footnote size, so it never outshouts the title. */ readonly small?: boolean; /** A quieter value before the main one ("3.1 GB" before "1% CPU" when sorting by CPU): `text3`, then " · ". */ readonly lead?: string | undefined } | { readonly kind: "switch"; readonly on: boolean; /** May resolve whether the order landed: false puts the switch back at once (the failure was already shown). */ readonly onChange: (next: boolean) => void | Promise<boolean>; /** The order landed but the Mac never reported the change within 5 s and the switch went back: say so. */ readonly onRevert?: (() => void) | undefined } | { readonly kind: "none" } | { readonly kind: "custom"; readonly node: ReactNode };

/** iOS keeps its own pale off track, which people know as off, and fades a disabled switch itself; Android gets one that stands out from the page at 3:1. */
const switchColors = (theme: Theme, on: boolean) =>
  ios ? { trackColor: { true: theme.switchOn } } : { trackColor: { true: theme.switchOn, false: theme.switchOff }, thumbColor: on ? theme.knob : theme.knobOff };

const NO_TRAILING: Trailing = { kind: "none" };

export function Row({
  icon,
  iconTone,
  title,
  titleTone = "text",
  detail,
  detailTone = "text3",
  trailing = NO_TRAILING,
  onPress,
  disabled = false,
  accessibilityLabel,
  fileName = false,
  wide = false,
  busy = false,
  detailFileName = false,
}: {
  readonly icon?: IconName | undefined;
  readonly iconTone?: string | undefined;
  readonly title: string;
  readonly titleTone?: Tone | undefined;
  readonly detail?: string | undefined;
  readonly detailTone?: Tone | undefined;
  readonly trailing?: Trailing;
  readonly onPress?: (() => void) | undefined;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string | undefined;
  /** A file name keeps one line and loses its middle, so the extension stays; other titles wrap to two lines. */
  readonly fileName?: boolean;
  /** Centers the icon in a 36 dp slot, as file and clip rows centre their icons and thumbnails, so titles and icons line up. */
  readonly wide?: boolean;
  /** While the order it sent runs: a small spinner in place of the trailing mark, and no second tap. */
  readonly busy?: boolean;
  /** The detail is a file name: one line, cut in the middle so the extension stays. */
  readonly detailFileName?: boolean;
}) {
  const theme = useTheme();
  // A switch shows the value the user asked for at once and keeps it until the Mac reports (its `on` changes) or
  // 5 s pass, so a switch the Mac controls never snaps back and flips again on a slow link.
  const [asked, setAsked] = useState<{ readonly value: boolean; readonly from: boolean } | null>(null);
  const reported = trailing.kind === "switch" ? trailing.on : false;
  const pending = asked !== null && asked.from === reported;
  const on = pending ? asked.value : reported;
  const revert = useEffectEvent(() => {
    setAsked(null);
    // Flipped there and back: the Mac already reports what was asked last, so nothing went missing.
    if (trailing.kind === "switch" && asked?.value !== reported) trailing.onRevert?.();
  });
  useEffect(() => {
    // Each new ask starts the 5 s over.
    if (asked === null || asked.from !== reported) return;
    const timer = setTimeout(revert, 5000);
    return () => clearTimeout(timer);
  }, [asked, reported]);
  const ask = (next: boolean) => {
    if (trailing.kind !== "switch") return;
    haptics.light();
    const asking = { value: next, from: trailing.on };
    setAsked(asking);
    const sent = trailing.onChange(next);
    // A refused order snaps back now, with no second message; only a landed one waits for the Mac's report.
    const refused = () => setAsked((now) => (now === asking ? null : now));
    if (sent instanceof Promise) void sent.then((ok) => (ok ? undefined : refused()), refused);
  };
  // A disabled row greys its icon, title and controls but keeps its detail readable: the detail says why.
  const main = (
    <>
      {icon === undefined ? null : (
        <View style={wide ? styles.wideLead : null}>
          <Icon name={icon} size={22} color={disabled ? theme.textDisabled : (iconTone ?? theme.text2)} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt tone={disabled ? "text3" : titleTone} lines={fileName ? 1 : 2} middle={fileName}>{title}</Txt>
        {detail === undefined ? null : <Txt variant="footnote" tone={detailTone} lines={detailFileName ? 1 : 2} middle={detailFileName}>{detail}</Txt>}
      </View>
      {!busy && trailing.kind === "chevron" ? <Icon name="caretRight" size={16} color={disabled ? theme.textDisabled : theme.text3} /> : null}
      {!busy && trailing.kind === "more" ? <Icon name="dotsThree" size={MORE_SIZE} color={disabled ? theme.textDisabled : theme.text2} /> : null}
      {trailing.kind === "value" ? (
        trailing.lead === undefined ? (
          <Txt variant={trailing.small === true ? "footnote" : "body"} tone={trailing.tone ?? "text3"} tabular lines={1} style={styles.trailingValue}>{trailing.text}</Txt>
        ) : (
          <Txt variant={trailing.small === true ? "footnote" : "body"} tone="text3" tabular lines={1} style={styles.trailingValue}>
            {`${trailing.lead} · `}
            <Txt variant={trailing.small === true ? "footnote" : "body"} tone={trailing.tone ?? "text"} tabular>{trailing.text}</Txt>
          </Txt>
        )
      ) : null}
      {/* Kept while disabled, greyed, so a dimmed row's value stays in line with its neighbours. */}
      {!busy && trailing.kind === "value" && onPress !== undefined ? (trailing.more === true ? <Icon name="dotsThree" size={MORE_SIZE} color={disabled ? theme.textDisabled : theme.text2} /> : <Icon name="caretRight" size={16} color={disabled ? theme.textDisabled : theme.text3} />) : null}
      {trailing.kind === "custom" ? <View style={{ opacity: disabled ? 0.4 : 1 }}>{trailing.node}</View> : null}
      {/* As wide as the dots it stands in for, so a value beside it stays put. */}
      {busy ? <ActivityIndicator size="small" color={theme.text3} style={{ width: MORE_SIZE }} /> : null}
    </>
  );
  // The switch sits beside the press target, never inside it, so it stays its own control for touch and screen readers.
  const control =
    trailing.kind === "switch" ? (
      <Switch value={on} onValueChange={ask} disabled={disabled} accessibilityLabel={accessibilityLabel ?? title} {...switchColors(theme, on)} style={{ opacity: disabled && !ios ? 0.4 : 1 }} />
    ) : null;
  if (onPress === undefined && trailing.kind === "switch") {
    // The whole row flips the switch, as Android lists do; screen readers hear one switch, not a row and a switch.
    const flip = () => ask(!on);
    return (
      <Pressable
        onPress={flip}
        disabled={disabled}
        accessibilityRole="switch"
        accessibilityLabel={accessibilityLabel ?? title}
        accessibilityHint={detail}
        accessibilityState={{ checked: on, disabled }}
        android_ripple={{ color: theme.selected }}
        style={({ pressed }) => [styles.row, styles.switchRow, { backgroundColor: pressed && ios ? theme.surface : "transparent" }]}
      >
        {main}
        <View accessible={false} importantForAccessibility="no-hide-descendants">{control}</View>
      </Pressable>
    );
  }
  if (onPress === undefined) {
    return (
      <View style={styles.row}>
        {main}
        {control}
      </View>
    );
  }
  return (
    <View style={[styles.pressRow, control === null ? null : { paddingRight: 16 }]}>
      <Pressable
        onPress={onPress}
        disabled={disabled || busy}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={busy ? { disabled: true, busy: true } : { disabled }}
        android_ripple={{ color: theme.selected }}
        style={({ pressed }) => [styles.row, { flex: 1, paddingHorizontal: 16, backgroundColor: pressed && ios ? theme.surface : "transparent" }]}
      >
        {main}
      </Pressable>
      {control}
    </View>
  );
}

/** One reading in the Live grid. `dim` shows a kept reading in grey until a live one replaces it. */
/** The gap between a number and its unit: none for %, a hair for °C, a space for words (GB, W, rpm). */
const unitGap = (unit: string): number => (unit === "%" ? 1 : unit.startsWith("°") ? 2 : 4);

/**
 * A number with its unit, the one way every reading is set: the number in `variant`, the unit smaller and grey.
 * Tiles, reading heroes, stat grids and Alerts all use it, so "75%", "68 °C" and "2.1 GB" read the same everywhere.
 */
export function ValueUnit({ value, unit, variant = "value", tone = "text", unitVariant = "label", color }: { readonly value: string; readonly unit?: string | undefined; readonly variant?: "display" | "value" | "title" | "bodyStrong"; readonly tone?: Tone; readonly unitVariant?: "title" | "label" | "footnote"; readonly color?: string | undefined }) {
  const show = unit !== undefined && unit !== "" && value !== "--";
  return (
    <View style={[styles.valueRow, { gap: show ? unitGap(unit) : 0 }]}>
      {color === undefined ? <Txt variant={variant} tabular tone={tone}>{value}</Txt> : <Txt variant={variant} tabular style={{ color }}>{value}</Txt>}
      {show ? <Txt variant={unitVariant} tone={tone === "textStale" ? "textStale" : "text3"} capped>{unit}</Txt> : null}
    </View>
  );
}

export function Tile({ icon, label, value, unit, note, noteTone = "text3", accent, dim = false, reserveNote = false, onPress }: { readonly icon: IconName; readonly label: string; readonly value: string; readonly unit?: string | undefined; readonly note?: string | undefined; readonly noteTone?: Tone; readonly accent: string; readonly dim?: boolean; /** Keeps the note line even when empty, so tiles in a grid where some carry a note stay one height. */ readonly reserveNote?: boolean; readonly onPress?: (() => void) | undefined }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} disabled={onPress === undefined} accessibilityRole={onPress === undefined ? undefined : "button"} accessibilityLabel={[value === "--" ? `${label}, no signal` : `${label} ${value} ${unit ?? ""}`.trim(), note].filter((part) => part !== undefined).join(", ")} android_ripple={{ color: theme.selected }} style={({ pressed }) => [styles.tile, { opacity: pressed && ios ? 0.6 : 1 }]}>
      <View style={styles.tileHead}>
        <Icon name={icon} size={20} color={dim ? theme.text3 : accent} />
        <Txt variant="caption" tone={dim ? "textStale" : "text2"}>{label}</Txt>
      </View>
      {/* Going live again, or stale, fades the number in once instead of snapping its color. */}
      <Animated.View key={dim ? "kept" : "live"} entering={FadeIn.duration(180)}>
        <ValueUnit value={value} unit={unit} tone={dim ? "textStale" : "text"} />
      </Animated.View>
      {note === undefined ? (reserveNote ? <Txt variant="caption" tone="text3" lines={1}>{" "}</Txt> : null) : <Txt variant="caption" tone={dim ? "textStale" : noteTone} lines={1}>{note}</Txt>}
    </Pressable>
  );
}

export function Grid({ children, columns = 2 }: { readonly children: ReactNode; readonly columns?: number }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 4 }}>
      {Children.toArray(children).map((cell, index) => (
        <View key={isValidElement(cell) ? cell.key : null} style={{ width: `${100 / columns}%`, paddingRight: index % columns === columns - 1 ? 0 : 16 }}>{cell}</View>
      ))}
    </View>
  );
}

export type StatusTone = "success" | "warning" | "error" | "info" | "neutral";

const toneSurface = (theme: Theme, tone: StatusTone): { readonly bg: string; readonly fg: string } => {
  switch (tone) {
    case "success": return { bg: theme.successSubtle, fg: theme.success };
    case "warning": return { bg: theme.warningSubtle, fg: theme.warning };
    case "error": return { bg: theme.errorSubtle, fg: theme.error };
    case "info": return { bg: theme.infoSubtle, fg: theme.info };
    case "neutral": return { bg: theme.surface2, fg: theme.text2 };
  }
};

/** `dim` greys a status that is only last known (the Mac can't confirm it now), like a kept reading, at the same size so nothing below moves. */
export function Status({ icon, tone, title, detail, dim = false, size = "large" }: { readonly icon: IconName; readonly tone: StatusTone; readonly title: string; readonly detail?: string | undefined; readonly dim?: boolean; /** `title` for plain facts (this Mac, updates off); `large` for alerts and outcomes. */ readonly size?: "large" | "title" }) {
  const theme = useTheme();
  const colors = toneSurface(theme, dim ? "neutral" : tone);
  return (
    <View style={[styles.status]} accessibilityRole="summary">
      <View style={{ marginTop: size === "large" ? 4 : 1 }}>
        <Icon name={icon} size={22} color={colors.fg} />
      </View>
      {/* Going kept or live again fades the words once instead of snapping their color, like a kept tile. */}
      <Animated.View key={dim ? "kept" : "live"} entering={FadeIn.duration(180)} style={{ flex: 1, gap: 2 }}>
        <Txt variant={size} tone={dim ? "textStale" : "text"}>{title}</Txt>
        {detail === undefined ? null : <Txt variant="footnote" tone="text3">{detail}</Txt>}
      </Animated.View>
    </View>
  );
}

/** Something to know about this phone or pairing, with one action. The same flat row as `Notice`. */
export function Banner(props: { readonly icon: IconName; readonly tone: StatusTone; readonly title: string; readonly detail?: string | undefined; readonly action?: string | undefined; readonly onAction?: (() => void) | undefined }) {
  return <Notice {...props} />;
}

/**
 * A tappable word (Try now, See all, Undo): brand text, a 48 dp target, a ripple on Android and a fade on iOS.
 * `busy` greys it while its work runs.
 */
export function TextAction({ label, onPress, busy = false, disabled = false, spoken }: { readonly label: string; readonly onPress?: (() => void) | undefined; readonly busy?: boolean; readonly disabled?: boolean; /** What screen readers hear when the word alone repeats down a list ("AI agents, calm these"). */ readonly spoken?: string | undefined }) {
  const theme = useTheme();
  const off = busy || disabled || onPress === undefined;
  return (
    <Pressable
      key={busy ? "busy" : "idle"}
      onPress={onPress}
      disabled={off}
      accessibilityLabel={spoken ?? label}
      hitSlop={{ left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityState={busy ? { busy: true, disabled: true } : { disabled: off }}
      android_ripple={{ color: theme.selected, borderless: true }}
      style={({ pressed }) => [styles.textActionTarget, { opacity: pressed && ios ? 0.5 : 1 }]}
    >
      <View style={styles.textAction}>
        {busy ? <ActivityIndicator size="small" color={theme.text3} /> : null}
        <Txt variant="label" tone={off ? "text3" : "brandText"}>{label}</Txt>
      </View>
    </Pressable>
  );
}

/** One quiet line under a screen title: how the Mac is doing and how it is reached. Plain text, no badge. */
export function StatusLine({ icon, tone, text, opens = false }: { readonly icon: IconName; readonly tone: StatusTone; readonly text: string; /** The line opens a screen when pressed: a small caret says so. */ readonly opens?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.statusLine} accessibilityRole="summary">
      <Icon name={icon} size={18} color={toneSurface(theme, tone).fg} />
      <Txt variant="footnote" tone="text2" lines={1}>{text}</Txt>
      {opens ? <Icon name="caretRight" size={12} color={theme.text3} /> : null}
    </View>
  );
}

/**
 * A flat full-width row for something that needs attention (an alert, a Mac that can't be reached), with at most
 * one action on the right. Hairlines above and below, no card. `busy` keeps the row while its action runs.
 * `onPress` makes the whole row open what it is about, with a chevron when there is no action word.
 */
export function Notice({ icon, tone, title, detail, action, onAction, busy = false, onPress, dim = false }: { readonly icon: IconName; readonly tone: StatusTone; readonly title: string; readonly detail?: string | undefined; readonly action?: string | undefined; readonly onAction?: (() => void) | undefined; readonly busy?: boolean; readonly onPress?: (() => void) | undefined; readonly dim?: boolean }) {
  const theme = useTheme();
  const colors = toneSurface(theme, dim ? "neutral" : tone);
  const body = (
    <>
      <Icon name={icon} size={22} color={colors.fg} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="bodyStrong" tone={dim ? "textStale" : "text"}>{title}</Txt>
        {detail === undefined ? null : <Txt variant="footnote" tone="text3">{detail}</Txt>}
      </View>
      {action === undefined ? null : <TextAction label={action} onPress={onAction} busy={busy} />}
      {action === undefined && onPress !== undefined ? <Icon name="caretRight" size={16} color={theme.text3} /> : null}
    </>
  );
  const grouped = useContext(InNotices);
  return (
    <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(160)} layout={LinearTransition.duration(220)} style={grouped ? null : [styles.notice, { borderColor: theme.line }]} accessibilityRole={tone === "error" || tone === "warning" ? "alert" : "summary"}>
      {onPress === undefined ? (
        <View style={styles.noticeBody}>{body}</View>
      ) : (
        <Pressable onPress={onPress} accessibilityRole="button" android_ripple={{ color: theme.selected }} style={({ pressed }) => [styles.noticeBody, styles.noticePress, { backgroundColor: pressed && ios ? theme.surface : "transparent" }]}>
          {body}
        </Pressable>
      )}
    </Animated.View>
  );
}

const InNotices = createContext(false);

/** Notices stacked together share one rule above, one below and a hairline between, never a double line. */
export function Notices({ children }: { readonly children: ReactNode }) {
  const theme = useTheme();
  const items = Children.toArray(children).filter((child) => isValidElement(child));
  if (items.length === 0) return null;
  return (
    <InNotices.Provider value>
      <Animated.View layout={LinearTransition.duration(220)} style={[styles.notice, { borderColor: theme.line }]}>
        <List inset={36}>{items}</List>
      </Animated.View>
    </InNotices.Provider>
  );
}

/**
 * Waiting for the Mac to answer: a quiet "Loading" line first, and after 6 s an honest "hasn't answered" with
 * Try again, so no screen waits forever without a way out.
 */
export function Waiting({ label = "Loading", onRetry }: { readonly label?: string; readonly onRetry: () => void }) {
  const [late, setLate] = useState(false);
  const [soon, setSoon] = useState(true);
  useEffect(() => {
    const word = setTimeout(() => setSoon(false), 400);
    const timer = setTimeout(() => setLate(true), 6000);
    return () => {
      clearTimeout(word);
      clearTimeout(timer);
    };
  }, []);
  if (late) {
    return (
      <Animated.View entering={FadeIn.duration(180)}>
        <Empty icon="hourglassMedium" title="Your Mac hasn't answered" detail="It may be busy." action="Try again" onAction={onRetry} />
      </Animated.View>
    );
  }
  return (
    <View style={styles.waiting} accessibilityRole="progressbar" accessibilityLabel={label}>
      {/* The box holds its place at once; the word only shows if the answer takes longer than a blink. */}
      {soon ? null : (
        <Animated.View entering={FadeIn.duration(180)}>
          <Txt variant="footnote" tone="text3">{label}</Txt>
        </Animated.View>
      )}
    </View>
  );
}

/** An icon button in a native header: 48 dp, a borderless ripple on Android, a fade on iOS, always labelled. */
export function HeaderIcon({ icon, label, onPress, dim = false }: { readonly icon: IconName; readonly label: string; readonly onPress: () => void; readonly dim?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} android_ripple={{ color: theme.selected, borderless: true, radius: 24 }} style={({ pressed }) => [styles.headerIcon, { opacity: pressed && ios ? 0.5 : 1 }]}>
      <Icon name={icon} size={22} color={dim ? theme.textDisabled : theme.text} />
    </Pressable>
  );
}

/** One quiet line where a list that needs the Mac would be: "Folders come back with your Mac", "History comes back…". */
export function Away({ what, one = false }: { readonly what: string; readonly one?: boolean }) {
  return (
    <View style={styles.away}>
      <Txt variant="footnote" tone="text3">{`${what} ${one ? "comes" : "come"} back with your Mac`}</Txt>
    </View>
  );
}

export type ButtonType = "primary" | "secondary" | "tertiary" | "error" | "warning";

const buttonColors = (theme: Theme, type: ButtonType, pressed: boolean): { readonly bg: string; readonly fg: string } => {
  switch (type) {
    case "primary": return { bg: theme.brand, fg: theme.onBrand };
    case "secondary": return { bg: pressed ? theme.selected : theme.surface2, fg: theme.text };
    case "tertiary": return { bg: pressed ? theme.surface : "transparent", fg: theme.brandText };
    case "error": return { bg: theme.errorSubtle, fg: theme.error };
    case "warning": return { bg: theme.warningSubtle, fg: theme.warning };
  }
};

/** What a disabled button sits on: a text button stays bare, a filled one turns grey. */
const disabledFill = (theme: Theme, type: ButtonType): string => (type === "tertiary" ? "transparent" : theme.surface2);

export function Button({ label, onPress, type = "primary", size = "lg", icon, disabled = false, busy = false, grow = true, hint }: { readonly label: string; readonly onPress: () => void; readonly type?: ButtonType; readonly size?: "lg" | "md"; readonly icon?: IconName | undefined; readonly disabled?: boolean; readonly busy?: boolean; readonly grow?: boolean; /** What screen readers hear after the label, for example why the button is off. */ readonly hint?: string | undefined }) {
  const theme = useTheme();
  return (
    <Pressable
      // Android keeps a "busy" state description after busy turns false, so the button remounts when it changes.
      key={busy ? "busy" : "idle"}
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={busy ? { disabled: true, busy: true } : { disabled }}
      android_ripple={type === "tertiary" ? { color: theme.selected, borderless: false } : { color: theme.selected }}
      style={({ pressed }) => {
        const colors = buttonColors(theme, type, pressed);
        const base: ViewStyle = {
          backgroundColor: disabled ? disabledFill(theme, type) : colors.bg,
          // A disabled filled button keeps a visible edge, so it reads as "not ready", never as "not a button".
          borderWidth: disabled && type !== "tertiary" ? 1 : 0,
          borderColor: theme.ring,
          // Android answers a press with its ripple; iOS with a slight fade and press-in.
          opacity: pressed && ios && type !== "tertiary" ? 0.82 : 1,
          transform: [{ scale: pressed && ios ? 0.98 : 1 }],
          overflow: "hidden",
          minHeight: size === "lg" ? 50 : 48,
          paddingHorizontal: size === "lg" ? 24 : 16,
          borderRadius: radius.full,
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "row",
          gap: 8,
          alignSelf: grow ? "stretch" : "center",
        };
        return base;
      }}
    >
      {({ pressed }) => {
        const colors = buttonColors(theme, type, pressed);
        const fg = disabled ? theme.text3 : colors.fg;
        return (
          <>
            {busy ? <ActivityIndicator color={fg} /> : icon === undefined ? null : <Icon name={icon} size={18} color={fg} />}
            <Txt variant="label" style={{ color: fg }}>{label}</Txt>
          </>
        );
      }}
    </Pressable>
  );
}

/** A thin bar for real progress. It glides to each new value instead of stepping, and never loops. */
export function Progress({ value, tone, height = 4 }: { readonly value: number; readonly tone?: string | undefined; readonly height?: number }) {
  const theme = useTheme();
  const clamped = Math.max(0, Math.min(1, value));
  const fill = useSharedValue(clamped);
  useEffect(() => {
    fill.set(withTiming(clamped, { duration: 220, easing: Easing.out(Easing.quad) }));
  }, [fill, clamped]);
  const bar = useAnimatedStyle(() => ({ width: `${fill.get() * 100}%` }));
  return (
    <View style={{ height, borderRadius: radius.full, backgroundColor: theme.surface2, overflow: "hidden" }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}>
      <Animated.View style={[{ height, borderRadius: radius.full, backgroundColor: tone ?? theme.progress }, bar]} />
    </View>
  );
}

/**
 * A size in a list: name and size, a grey line under it, then a thin meter against the biggest row in
 * the list. A chevron shows when it opens something. `dim` greys a saved reading the Mac can't confirm.
 */
export function MeterRow({ title, value, detail, fraction, dim = false, onPress }: { readonly title: string; readonly value: string; readonly detail?: string | undefined; readonly fraction: number; readonly dim?: boolean; readonly onPress?: (() => void) | undefined }) {
  const theme = useTheme();
  const tone: Tone = dim ? "textStale" : "text";
  const label = [`${title}, ${value === "--" ? "no size" : value}`, detail].filter((part) => part !== undefined).join(". ");
  const body = (
    <View style={styles.meterRow}>
      <View style={styles.meterHead}>
        <Txt tone={tone} lines={1} style={{ flex: 1 }}>{title}</Txt>
        <Txt variant="body" tone={tone} tabular>{value}</Txt>
        {onPress === undefined ? null : <Icon name="caretRight" size={16} color={theme.text3} />}
      </View>
      {detail === undefined ? null : <Txt variant="footnote" tone="text3" lines={2}>{detail}</Txt>}
      <Progress value={fraction} tone={dim ? theme.text3 : theme.text} />
    </View>
  );
  if (onPress === undefined) {
    return (
      <View accessible accessibilityLabel={label}>
        {body}
      </View>
    );
  }
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} android_ripple={{ color: theme.selected }} style={({ pressed }) => [styles.meterPress, { backgroundColor: pressed && ios ? theme.surface : "transparent" }]}>
      {body}
    </Pressable>
  );
}

/**
 * A few exclusive choices. The selected one is a solid capsule that slides to the new choice (180 ms, one shot),
 * so the change reads as one movement; the first placement, a value arriving after none, and reduced motion skip the slide.
 */
export function Segmented<T extends string>({ options, value, onChange, disabled = false, label }: { readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>; /** `null` while nothing is known yet: no option looks chosen. */ readonly value: T | null; readonly onChange: (next: T) => void; readonly disabled?: boolean; /** What the choice is, for screen readers ("Keep awake", "History range"). */ readonly label?: string | undefined }) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const found = options.findIndex((option) => option.value === value);
  const segment = width > 0 ? (width - 4) / Math.max(options.length, 1) : 0;
  const x = useSharedValue(0);
  const seen = useSharedValue(0);
  // Whether the thumb is on screen: it appears in place (a value arriving from the Mac is a report, not a change),
  // fades in and out with the choice (180 ms, as kept tiles do), and only slides between two shown choices.
  const shown = useRef(false);
  useEffect(() => {
    if (segment === 0) return;
    if (found === -1) {
      shown.current = false;
      seen.set(withTiming(0, { duration: 180 }));
      return;
    }
    if (!shown.current) {
      shown.current = true;
      x.set(found * segment);
      seen.set(withTiming(1, { duration: 180 }));
      return;
    }
    x.set(withTiming(found * segment, { duration: 180, easing: Easing.out(Easing.quad) }));
  }, [x, seen, found, segment]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }], opacity: seen.get() }));
  return (
    <View style={[styles.segmented, { backgroundColor: theme.surface2, padding: 2 }]} accessibilityRole="radiogroup" accessibilityLabel={label} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {segment === 0 ? null : <Animated.View pointerEvents="none" style={[styles.thumb, { width: segment, backgroundColor: theme.segment, borderColor: theme.ring }, thumb]} />}
      {options.map((option) => {
        const on = option.value === value;
        const pick = () => {
          if (on) return;
          haptics.select();
          onChange(option.value);
        };
        return (
          <Pressable key={option.value} onPress={pick} disabled={disabled} hitSlop={{ top: 4, bottom: 4 }} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} android_ripple={{ color: theme.selected, borderless: false }} style={styles.segment}>
            <Txt variant="label" style={{ color: disabled ? (on ? theme.text2 : theme.text3) : on ? theme.text : theme.text2, fontWeight: on ? "600" : "500" }}>{option.label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Choice({ label, detail, on, onPress }: { readonly label: string; readonly detail?: string | undefined; readonly on: boolean; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => {
        if (!on) haptics.select();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      android_ripple={{ color: theme.selected }}
      style={({ pressed }) => [styles.choice, { backgroundColor: pressed && ios ? theme.surface : "transparent" }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Txt>{label}</Txt>
        {detail === undefined ? null : <Txt variant="footnote" tone="text3">{detail}</Txt>}
      </View>
      <View style={[styles.radio, on ? { backgroundColor: theme.brand } : { borderWidth: 2, borderColor: theme.ring }]}>{on ? <Icon name="check" size={14} color={theme.onBrand} /> : null}</View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingTop: 8, paddingBottom: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 56, paddingVertical: 10 },
  pressRow: { flexDirection: "row", alignItems: "center", marginHorizontal: -16 },
  tile: { paddingVertical: 8, gap: 6 },
  tileHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  edge: { position: "absolute", top: 0, left: 0, right: 0, height: StyleSheet.hairlineWidth },
  valueRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 4 },
  status: { flexDirection: "row", alignItems: "flex-start", gap: 14, paddingVertical: 12 },
  statusLine: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 2, paddingBottom: 8 },
  notice: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  noticeBody: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 64, paddingVertical: 12 },
  noticePress: { marginHorizontal: -16, paddingHorizontal: 16 },
  switchRow: { marginHorizontal: -16, paddingHorizontal: 16 },
  wideLead: { width: WIDE_LEAD, alignItems: "center" },
  waiting: { minHeight: 56, justifyContent: "center" },
  away: { minHeight: 44, justifyContent: "center" },
  textAction: { flexDirection: "row", alignItems: "center", gap: 6 },
  // 48 dp tall to the touch, ripple included, while taking 20 dp of the layout it sits in.
  textActionTarget: { minHeight: 48, marginVertical: -14, justifyContent: "center" },
  // The glyph ends on the 16 dp gutter on Android, where the header already pads its actions, and the target stays 48 dp.
  headerIcon: { width: 48, height: 48, alignItems: "center", justifyContent: "center", marginRight: ios ? 0 : -13 },
  trailingValue: { flexShrink: 1, maxWidth: "60%", textAlign: "right" },
  segmented: { flexDirection: "row", borderRadius: radius.full, marginTop: 8, marginBottom: 12 },
  meterRow: { gap: 6, paddingVertical: 12 },
  meterHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  meterPress: { marginHorizontal: -16, paddingHorizontal: 16 },
  thumb: { position: "absolute", top: 2, bottom: 2, left: 2, borderRadius: radius.full, borderWidth: 1 },
  segment: { flex: 1, minHeight: 44, borderRadius: radius.full, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6, paddingHorizontal: 12 },
  choice: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 10, marginHorizontal: -16, paddingHorizontal: 16 },
  radio: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
});

export function SearchField({ value, onChangeText, placeholder, disabled = false }: { readonly value: string; readonly onChangeText: (text: string) => void; readonly placeholder: string; readonly disabled?: boolean }) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={[searchStyles.field, fieldEdge(theme, focused), { backgroundColor: theme.surface2, opacity: disabled ? 0.4 : 1 }]} pointerEvents={disabled ? "none" : "auto"}>
      <Icon name="magnifyingGlass" size={18} color={theme.text3} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.text3}
        accessibilityLabel={placeholder}
        accessibilityState={{ disabled }}
        editable={!disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        selectionColor={ios ? theme.brandText : theme.brandSubtle}
        keyboardAppearance={theme.scheme}
        cursorColor={theme.brandText}
        style={[searchStyles.input, { color: theme.text }]}
      />
      {ios || value === "" || disabled ? null : (
        <Pressable onPress={() => onChangeText("")} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear search" android_ripple={{ color: theme.selected, borderless: true }} style={searchStyles.clear}>
          <Icon name="x" size={18} color={theme.text3} />
        </Pressable>
      )}
    </View>
  );
}

/** Every field has a visible edge (3:1 against the page) and a thicker brand edge while it has focus. */
const fieldEdge = (theme: Theme, focused: boolean, invalid = false): ViewStyle => ({ borderWidth: focused || invalid ? 2 : 1, borderColor: invalid ? theme.errorBorder : focused ? theme.brandText : theme.ring });

const searchStyles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, borderRadius: radius.full, paddingHorizontal: 16 },
  input: { flex: 1, fontSize: BODY_SIZE, paddingVertical: 8 },
  clear: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
});

/** One quiet line of explanation under a list. Use sparingly. */
export function Note({ children }: { readonly children: string }) {
  return (
    <View style={{ paddingVertical: 8 }}>
      <Txt variant="footnote" tone="text3">{children}</Txt>
    </View>
  );
}

/** What a list says when it has nothing: an icon, a short title, at most one line more. */
export function Empty({ icon, title, detail, action, onAction, primary = false, busy = false }: { readonly icon: IconName; readonly title: string; readonly detail?: string | undefined; readonly action?: string | undefined; readonly onAction?: (() => void) | undefined; /** The action is the one thing to do here ("New terminal"), not a retry. */ readonly primary?: boolean; /** The action is on its way: a spinner in the button, no second tap. */ readonly busy?: boolean }) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 40, paddingHorizontal: 24 }}>
      <Icon name={icon} size={32} color={theme.text3} />
      <Txt variant="title" align="center" style={{ alignSelf: "stretch" }}>{title}</Txt>
      {detail === undefined ? null : <Txt variant="footnote" tone="text3" align="center" style={{ alignSelf: "stretch" }}>{detail}</Txt>}
      {action === undefined || onAction === undefined ? null : <View style={{ paddingTop: 8, alignSelf: primary ? "stretch" : "center", marginHorizontal: primary ? -24 : 0 }}><Button type={primary ? "primary" : "secondary"} size="md" grow={primary} label={action} busy={busy} onPress={onAction} /></View>}
    </View>
  );
}

/** Text input on the theme. Multiline grows to a few lines. `label` is what screen readers call it when a visible label sits above; the placeholder otherwise. */
export function TextField({ value, onChangeText, placeholder, label, multiline = false, autoFocus = false, keyboardType, onSubmit, oneTimeCode = false, error, editable = true, selectOnFocus = false }: { readonly value: string; readonly onChangeText: (text: string) => void; readonly placeholder: string; readonly label?: string | undefined; readonly multiline?: boolean; readonly autoFocus?: boolean; readonly keyboardType?: "default" | "url" | "number-pad"; readonly onSubmit?: (() => void) | undefined; readonly oneTimeCode?: boolean; /** What is wrong with the value: a red edge, and screen readers hear it with the field. */ readonly error?: string | null | undefined; /** False while what was typed is being used (pairing): the text stays, typing is ignored. */ readonly editable?: boolean; /** Selects the text when focused, so typing replaces a value that was turned down. */ readonly selectOnFocus?: boolean }) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const invalid = error !== null && error !== undefined;
  return (
    <TextInput
      value={value}
      editable={editable}
      selectTextOnFocus={selectOnFocus}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={theme.text3}
      accessibilityLabel={label ?? placeholder}
      multiline={multiline}
      autoFocus={autoFocus}
      keyboardType={keyboardType}
      textContentType={oneTimeCode ? "oneTimeCode" : undefined}
      autoComplete={oneTimeCode ? "one-time-code" : undefined}
      autoCapitalize={oneTimeCode ? "characters" : "none"}
      autoCorrect={false}
      // Android fills a selection with this color, so it is a subtle wash the text stays readable on; iOS draws the
      // cursor in it and thins it for the selection itself. A turned-down value selects in red.
      selectionColor={ios ? (invalid ? theme.error : theme.brandText) : invalid ? theme.errorSubtle : theme.brandSubtle}
      keyboardAppearance={theme.scheme}
      cursorColor={theme.brandText}
      maxFontSizeMultiplier={2}
      onSubmitEditing={onSubmit}
      accessibilityHint={error ?? undefined}
      style={{ ...fieldEdge(theme, focused, invalid), color: theme.text, backgroundColor: theme.surface2, borderRadius: multiline ? radius.m : radius.full, paddingHorizontal: multiline ? 12 : 16, paddingVertical: 10, fontSize: BODY_SIZE, minHeight: multiline ? 96 : 48, maxHeight: 180, textAlignVertical: multiline ? "top" : "center" }}
    />
  );
}
