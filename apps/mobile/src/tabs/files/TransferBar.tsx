import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { dropLabel, isOutgoing, senderOf } from "@vitals/app/state/drops.ts";
import type { DeviceId, Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { useSyncExternalStore } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Progress } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { confirmCancel, holdLine, isOffer, isStopped, lineTone, liveLine, useDropLive, useMyDrops, useOnline } from "../../lib/drops.ts";
import { navigationRef } from "../../navigation.ts";
import { dropSheet } from "./TransferSheet.tsx";

/** Screens that already list running transfers as rows, so the bar would show them twice. */
const LISTS_TRANSFERS: ReadonlySet<string> = new Set(["Files", "Transfers"]);

const onRouteChange = (listener: () => void): (() => void) => navigationRef.addListener("state", listener);
const focusedRoute = (): string | null => (navigationRef.isReady() ? (navigationRef.getCurrentRoute()?.name ?? null) : null);

/** The newest transfer above the tabs: what, how far, Try again or pause/resume, stop. Tapping opens its sheet, like its row does. */
export function TransferBar() {
  const remote = useRemote();
  const me = remote.credentials.deviceId;
  const drops = useMyDrops();
  const route = useSyncExternalStore(onRouteChange, focusedRoute);
  const offer = drops.find((drop) => isOffer(drop, me));
  if (offer !== undefined) return <Offer drop={offer} />;
  if (route !== null && LISTS_TRANSFERS.has(route)) return null;
  const running = drops.filter((drop) => !isOffer(drop, me));
  const drop = running[0];
  if (drop === undefined) return null;
  return <Bar drop={drop} more={running.length - 1} me={me} />;
}

/** An offer from the Mac or another phone waits here on every tab, so it never needs a trip to Files. */
function Offer({ drop }: { readonly drop: Drop }) {
  const remote = useRemote();
  const theme = useTheme();
  return (
    <View style={[styles.bar, { backgroundColor: theme.surface, borderColor: theme.line }]} accessibilityRole="alert" accessibilityLabel={`${senderOf(drop)} wants to send ${dropLabel(drop)}`}>
      <View style={styles.top}>
        <Icon name="arrowDown" size={18} color={theme.brand} />
        <View style={styles.text}>
          <Txt variant="label" lines={1} middle>{dropLabel(drop)}</Txt>
          <Txt variant="caption" tone="text3" lines={1} tabular>{`${senderOf(drop)} · ${formatBytes(drop.bytes)}`}</Txt>
        </View>
        <Pressable onPress={() => void remote.drops.decline(drop.id)} accessibilityRole="button" hitSlop={SLOP} style={[styles.pill, { backgroundColor: theme.surface2 }]}>
          <Txt variant="label">Decline</Txt>
        </Pressable>
        <Pressable onPress={() => void remote.drops.accept(drop.id)} accessibilityRole="button" hitSlop={SLOP} style={[styles.pill, { backgroundColor: theme.brand }]}>
          <Txt variant="label" style={{ color: theme.onBrand }}>Accept</Txt>
        </Pressable>
      </View>
    </View>
  );
}

function Bar({ drop, more, me }: { readonly drop: Drop; readonly more: number; readonly me: DeviceId }) {
  const remote = useRemote();
  const theme = useTheme();
  const live = useDropLive(drop.id);
  const online = useOnline();
  const outgoing = isOutgoing(drop, me);
  const paused = drop.state === "paused";
  const canPause = online && (drop.state === "running" || paused);
  const stopped = isStopped(drop, live, online);
  const title = `${dropLabel(drop)}${more > 0 ? ` and ${String(more)} more` : ""}`;
  const value = live === null || live.total === 0 ? 0 : live.done / live.total;
  const failed = live?.failed === true;
  const tint = failed ? theme.error : !online ? theme.text3 : stopped ? theme.warning : theme.brand;
  return (
    <Pressable onPress={() => sheet.open(dropSheet(drop.id))} accessibilityRole="button" accessibilityHint="Shows every file" style={[styles.bar, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      <View style={styles.top}>
        <Icon name={outgoing ? "arrowUp" : "arrowDown"} size={18} color={tint} />
        <View style={styles.text}>
          <Txt variant="label" lines={1} middle>{title}</Txt>
          <Txt variant="caption" tone={lineTone(failed, stopped, online)} lines={1} tabular>{liveLine(live, holdLine(drop, live, outgoing, online), online)}</Txt>
        </View>
        {failed ? (
          <Pressable onPress={() => remote.drops.retry(drop.id)} accessibilityRole="button" accessibilityLabel="Try again" hitSlop={SLOP} style={[styles.button, { backgroundColor: theme.surface2 }]}>
            <Icon name="arrowClockwise" size={16} color={theme.text} />
          </Pressable>
        ) : canPause ? (
          <Pressable onPress={() => void remote.drops.pause(drop.id, !paused)} accessibilityRole="button" accessibilityLabel={paused ? "Resume" : "Pause"} hitSlop={SLOP} style={[styles.button, { backgroundColor: theme.surface2 }]}>
            <Icon name={paused ? "play" : "pause"} size={16} color={theme.text} />
          </Pressable>
        ) : null}
        <Pressable onPress={() => confirmCancel(drop, () => void remote.drops.cancel(drop.id))} accessibilityRole="button" accessibilityLabel="Stop" hitSlop={SLOP} style={[styles.button, { backgroundColor: theme.surface2 }]}>
          <Icon name="x" size={16} color={theme.text} />
        </Pressable>
      </View>
      <Progress value={value} tone={tint} />
    </Pressable>
  );
}

/** Takes a 40 dp control to a 48 dp target; half the 12 dp gap on each side, so neighbours never overlap. */
const SLOP = { top: 4, bottom: 4, left: 6, right: 6 } as const;

const styles = StyleSheet.create({
  bar: { marginHorizontal: 12, padding: 12, gap: 10, borderRadius: radius.l, borderWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: "row", alignItems: "center", gap: 12 },
  text: { flex: 1, gap: 1 },
  pill: { minHeight: 40, paddingHorizontal: 14, borderRadius: radius.full, alignItems: "center", justifyContent: "center" },
  button: { width: 40, height: 40, borderRadius: radius.full, alignItems: "center", justifyContent: "center" },
});
