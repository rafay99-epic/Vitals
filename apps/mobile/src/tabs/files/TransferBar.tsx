import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { dropLabel, isEnded, isIncoming, isOutgoing, senderOf } from "@vitals/app/state/drops.ts";
import { useSelect } from "@vitals/app/state/useStore.ts";
import type { DeviceId, Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { useCallback } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Progress } from "../../kit/parts.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { holdLine, isStopped, liveLine, useDropLive, useOnline } from "../../lib/drops.ts";
import { openTransfers } from "../../navigation.ts";


/** Asks before stopping, since a stopped send can't be picked up again. */
export const confirmCancel = (drop: Drop, cancel: () => void) =>
  Alert.alert(`Stop ${dropLabel(drop)}?`, "Files already sent stay where they landed.", [
    { text: "Keep Going", style: "cancel" },
    { text: "Stop", style: "destructive", onPress: cancel },
  ]);

/** The newest transfer above the tabs, on every screen: what, how far, pause or resume, stop. Tapping opens Transfers. */
export function TransferBar() {
  const remote = useRemote();
  const me = remote.credentials.deviceId;
  const mine = useCallback((all: ReadonlyArray<Drop>) => all.filter((drop) => !isEnded(drop) && (isIncoming(drop, me) || isOutgoing(drop, me))), [me]);
  const drops = useSelect(remote.drops.drops, mine);
  const offer = drops.find((drop) => drop.state === "asking" && isIncoming(drop, me));
  if (offer !== undefined) return <Offer drop={offer} />;
  const running = drops.filter((drop) => !(drop.state === "asking" && isIncoming(drop, me)));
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
        <Pressable onPress={() => void remote.drops.decline(drop.id)} accessibilityRole="button" hitSlop={8} style={[styles.pill, { backgroundColor: theme.surface2 }]}>
          <Txt variant="label">Decline</Txt>
        </Pressable>
        <Pressable onPress={() => void remote.drops.accept(drop.id)} accessibilityRole="button" hitSlop={8} style={[styles.pill, { backgroundColor: theme.brand }]}>
          <Txt variant="label" style={{ color: "#000000" }}>Accept</Txt>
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
  const title = `${outgoing ? "Sending" : "Getting"} ${dropLabel(drop)}${more > 0 ? ` and ${String(more)} more` : ""}`;
  const value = live === null || live.total === 0 ? 0 : live.done / live.total;
  return (
    <Pressable onPress={openTransfers} accessibilityRole="button" accessibilityHint="Opens Transfers" style={[styles.bar, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      <View style={styles.top}>
        <Icon name={outgoing ? "arrowUp" : "arrowDown"} size={18} color={stopped ? theme.warning : theme.brand} />
        <View style={styles.text}>
          <Txt variant="label" lines={1} middle>{title}</Txt>
          <Txt variant="caption" tone={stopped ? "warning" : "text3"} lines={1} tabular>{liveLine(live, holdLine(drop, live, outgoing, online))}</Txt>
        </View>
        {canPause ? (
          <Pressable onPress={() => void remote.drops.pause(drop.id, !paused)} accessibilityRole="button" accessibilityLabel={paused ? "Resume" : "Pause"} hitSlop={8} style={[styles.button, { backgroundColor: theme.surface2 }]}>
            <Icon name={paused ? "play" : "pause"} size={16} color={theme.text} />
          </Pressable>
        ) : null}
        <Pressable onPress={() => confirmCancel(drop, () => void remote.drops.cancel(drop.id))} accessibilityRole="button" accessibilityLabel="Stop" hitSlop={8} style={[styles.button, { backgroundColor: theme.surface2 }]}>
          <Icon name="x" size={16} color={theme.text} />
        </Pressable>
      </View>
      <Progress value={value} tone={stopped ? theme.warning : theme.brand} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { marginHorizontal: 12, padding: 12, gap: 10, borderRadius: radius.l, borderWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: "row", alignItems: "center", gap: 10 },
  text: { flex: 1, gap: 1 },
  pill: { minHeight: 32, paddingHorizontal: 12, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  button: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
});
