import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { type QueuedSend, dropLabel, isOutgoing } from "@vitals/app/state/drops.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { DeviceId, Drop } from "@vitals/contracts";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { FOOTNOTE_LINE, Txt, type Tone } from "../../kit/Text.tsx";
import { Progress, WIDE_LEAD } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { confirmCancel, confirmUnqueue, holdLine, isConfirmed, isOffer, isStopped, lineTone, liveParts, queuedLabel, queuedLine, useDropLive, useMyDrops, useOnline, usePause, useTimeLeft } from "../../lib/drops.ts";
import { dropSheet, queuedSheet } from "./TransferSheet.tsx";

const ios = Platform.OS === "ios";

/** Time left joining the docked line fades in once, this fast. */
const JOIN_FADE_MS = 160;

/** A line that starts a row leads with a capital: "Under a minute left". */
const leading = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** A round control on a transfer row: Try again, Pause or Resume, Cancel. */
export interface TransferControl {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
}

/** A 40 dp round control, 8 dp from the next; 4 dp of hit slop on every side takes it to 48 dp, meeting the one beside it but never overlapping. */
function Round({ control }: { readonly control: TransferControl }) {
  const theme = useTheme();
  return (
    <Pressable onPress={control.onPress} accessibilityRole="button" accessibilityLabel={control.label} hitSlop={4} android_ripple={{ color: theme.selected }} style={({ pressed }) => [styles.round, { backgroundColor: pressed && ios ? theme.selected : theme.surface2 }]}>
      <Icon name={control.icon} size={16} color={theme.text} />
    </Pressable>
  );
}

/**
 * One footnote line for the dock that adds `after` (time left) behind " · " only when the whole line fits on one
 * line at this width and text size; otherwise it leaves `after` out. A hidden copy of the whole line, laid out at
 * the same width, measures it, so the dock stays one line high whatever the text. When `after` joins, it fades in
 * once; a new time left after that just replaces the words.
 */
function FitLine({ line, after, tone }: { readonly line: string; readonly after: string | null; readonly tone: Tone }) {
  const { fontScale } = useWindowDimensions();
  const [fits, setFits] = useState(false);
  const whole = after === null ? line : `${line} · ${after}`;
  // One footnote line at the phone's text size is FOOTNOTE_LINE scaled up to 2x; anything past half a line more wrapped.
  const oneLine = 1.5 * FOOTNOTE_LINE * Math.min(fontScale, 2);
  const joined = fits && after !== null;
  return (
    <View>
      <View style={styles.fit} accessible accessibilityLabel={joined ? whole : line}>
        <View style={styles.shrink}>
          <Txt variant="footnote" tone={tone} lines={1} tabular>{line}</Txt>
        </View>
        {joined ? (
          <Animated.View entering={FadeIn.duration(JOIN_FADE_MS)}>
            <Txt variant="footnote" tone={tone} lines={1} tabular>{` · ${after}`}</Txt>
          </Animated.View>
        ) : null}
      </View>
      {after === null ? null : (
        <View style={styles.measure} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onLayout={(event) => setFits(event.nativeEvent.layout.height < oneLine)}>
          <Txt variant="footnote" tabular>{whole}</Txt>
        </View>
      )}
    </View>
  );
}

/**
 * The one transfer row, for drops, queued sends and clipboard transfers alike, in the lists and in the dock above
 * the tabs: the arrow says which way, then the name (body in a list, bold in the dock), how far, its controls and a
 * bar. In a list the progress takes up to two lines with `after` (time left) on the second, leading with a capital;
 * docked it is one line, with `after` only when it fits.
 * `progress` null leaves the bar off. `bar` colors it when it differs from the arrow's `tint`. `wide` lines the arrow
 * up with thumbnail rows; `docked` lets the Dock pad it. `reserve` keeps room for two lines of progress, so a line
 * that grows (time left arriving) never moves the rows below.
 */
export function TransferRow({
  outgoing,
  tint,
  bar,
  title,
  line,
  after = null,
  tone,
  progress,
  controls,
  onPress,
  wide = false,
  docked = false,
  reserve = false,
}: {
  readonly outgoing: boolean;
  readonly tint: string;
  readonly bar?: string | undefined;
  readonly title: string;
  readonly line: string;
  readonly after?: string | null;
  readonly tone: Tone;
  readonly progress: number | null;
  readonly controls: ReadonlyArray<TransferControl>;
  readonly onPress?: (() => void) | undefined;
  readonly wide?: boolean;
  readonly docked?: boolean;
  readonly reserve?: boolean;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  // Two footnote lines at the phone's text size, as far as the kit lets footnotes grow (2x).
  const room = reserve ? { minHeight: 2 * FOOTNOTE_LINE * Math.min(fontScale, 2) } : undefined;
  const body = (
    <>
      <View style={styles.top}>
        <View style={wide ? styles.lead : null}>
          <Icon name={outgoing ? "arrowUp" : "arrowDown"} size={22} color={tint} />
        </View>
        <View style={styles.grow}>
          <Txt variant={docked ? "bodyStrong" : "body"} lines={1} middle>{title}</Txt>
          {docked ? (
            <FitLine line={line} after={after} tone={tone} />
          ) : (
            // A third line only when a long amount wraps, so the time left is never cut.
            <Txt variant="footnote" tone={tone} lines={after === null ? 2 : 3} tabular {...(room === undefined ? {} : { style: room })}>{after === null ? line : `${line}\n${leading(after)}`}</Txt>
          )}
        </View>
        {controls.length === 0 ? null : <View style={styles.controls}>{controls.map((control) => <Round key={control.label} control={control} />)}</View>}
      </View>
      {progress === null ? null : <Progress value={progress} tone={bar ?? tint} />}
    </>
  );
  const pad = docked ? styles.docked : styles.listed;
  if (onPress === undefined) return <View style={[styles.item, pad]} accessibilityRole={docked ? "alert" : undefined}>{body}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityHint="Shows every file" android_ripple={{ color: theme.selected }} style={({ pressed }) => [styles.item, styles.press, pad, { backgroundColor: pressed && ios ? theme.surface : "transparent" }]}>
      {body}
    </Pressable>
  );
}

/**
 * One drop under way: its name, how far, Try again or Pause/Resume, and Cancel. Tapping opens its sheet. `more`
 * names how many others run beside it, for the dock that shows only the newest. In a list it lines up with the
 * other rows and keeps two lines for its progress, time left on the second; docked it stays on one, with time left
 * only when it fits.
 */
export function Running({ drop, me, more = 0, docked = false }: { readonly drop: Drop; readonly me: DeviceId; readonly more?: number; readonly docked?: boolean }) {
  const remote = useRemote();
  const theme = useTheme();
  const live = useDropLive(drop.id);
  const left = useTimeLeft(drop.id, live);
  const online = useOnline();
  const outgoing = isOutgoing(drop, me);
  const { paused, toggle } = usePause(drop);
  const canPause = online && (drop.state === "running" || drop.state === "paused");
  const stopped = isStopped(drop, live, online);
  const failed = live?.failed === true;
  const parts = liveParts(live, holdLine(drop, live, outgoing, online), online, left);
  const tint = failed ? theme.error : !isConfirmed(drop, live, online) ? theme.text3 : stopped ? theme.warning : null;
  const first: ReadonlyArray<TransferControl> = failed
    ? [{ icon: "arrowClockwise", label: "Try again", onPress: () => remote.drops.retry(drop.id) }]
    : canPause
      ? [{ icon: paused ? "playFill" : "pauseFill", label: paused ? "Resume" : "Pause", onPress: toggle }]
      : [];
  return (
    <TransferRow
      outgoing={outgoing}
      tint={tint ?? theme.brandText}
      bar={tint ?? theme.progress}
      title={`${dropLabel(drop)}${more > 0 ? ` and ${String(more)} more` : ""}`}
      line={parts.head}
      after={parts.left}
      tone={lineTone(failed, stopped, online)}
      progress={live === null || live.total === 0 ? 0 : live.done / live.total}
      controls={[...first, { icon: "x", label: "Cancel transfer", onPress: () => confirmCancel(drop, live, outgoing, () => void remote.drops.cancel(drop.id)) }]}
      onPress={() => sheet.open(dropSheet(drop.id))}
      wide={!docked}
      reserve={!docked}
      docked={docked}
    />
  );
}

/** A send kept on this phone until the Mac is back. Tapping opens its sheet; removing it asks first. */
export function Queued({ queued }: { readonly queued: QueuedSend }) {
  const remote = useRemote();
  const theme = useTheme();
  return (
    <TransferRow
      outgoing
      tint={theme.warning}
      title={queuedLabel(queued)}
      line={queuedLine(queued)}
      tone="warning"
      progress={null}
      controls={[{ icon: "x", label: "Remove from queue", onPress: () => confirmUnqueue(queued, () => remote.drops.unqueue(queued.id)) }]}
      onPress={() => sheet.open(queuedSheet(queued))}
      wide
    />
  );
}

/** Everything under way: running transfers, then sends waiting for the Mac. Offers wait in the TransferBar. */
export function TransferRows() {
  const remote = useRemote();
  const me = remote.credentials.deviceId;
  const queued = useStore(remote.drops.outbox);
  const drops = useMyDrops();
  return (
    <>
      {drops.filter((drop) => !isOffer(drop, me)).map((drop) => <Running key={drop.id} drop={drop} me={me} />)}
      {queued.map((item) => <Queued key={item.id} queued={item} />)}
    </>
  );
}

const styles = StyleSheet.create({
  item: { gap: 10 },
  listed: { paddingVertical: 12 },
  docked: { paddingVertical: 2 },
  press: { marginHorizontal: -16, paddingHorizontal: 16 },
  top: { flexDirection: "row", alignItems: "center", gap: 14 },
  lead: { width: WIDE_LEAD, alignItems: "center" },
  grow: { flex: 1, gap: 2 },
  controls: { flexDirection: "row", alignItems: "center", gap: 8 },
  measure: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0 },
  fit: { flexDirection: "row" },
  shrink: { flexShrink: 1 },
  round: { width: 40, height: 40, borderRadius: 20, overflow: "hidden", alignItems: "center", justifyContent: "center" },
});
