import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { formatAmount } from "@vitals/app/features/clips/format.ts";
import type { Moving } from "@vitals/app/state/clips.ts";
import { fraction, type Progress as TransferProgress } from "@vitals/app/state/transfer.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { routeOf, useConnection } from "@vitals/app/state/useVitals.ts";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Progress, WIDE_LEAD } from "../../kit/parts.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { HELD } from "../../lib/drops.ts";

/** Text-only sends finish in one call, so they get no progress, unless they're waiting for the Mac. */
const visible = (moving: Moving, progress: TransferProgress): boolean => moving.direction === "down" || progress.total > 0 || progress.phase === "waiting";

const cancel = (moving: Moving) => {
  if (moving.transfer.stopped) return;
  moving.transfer.cancel();
  toast.show(moving.direction === "up" ? "Stopped. Nothing was left on the Mac." : "Stopped. Nothing was saved.");
};

/** Asks before stopping, like every other transfer. */
const confirmStop = (moving: Moving) =>
  Alert.alert(`Stop ${moving.transfer.label}?`, moving.direction === "up" ? "Nothing is left on the Mac." : "Nothing is saved.", [
    { text: "Keep Going", style: "cancel" },
    { text: "Stop", style: "destructive", onPress: () => cancel(moving) },
  ]);

/** The Mac may clone or zip a file before the first chunk, which can take a while for big folders. */
const preparing = (moving: Moving, progress: TransferProgress): boolean => moving.direction === "down" && progress.done === 0 && progress.phase === "running";

/** "3.1 of 7.9 MB · 39%", "Preparing on your Mac", "Placing on your Mac" once uploaded, or the amount and why it waits while the connection is down, like a held drop. */
const amountLine = (moving: Moving, progress: TransferProgress): string => {
  if (progress.phase === "waiting") return progress.total > 0 ? `${formatAmount(progress.done, progress.total, false)} · ${HELD}` : HELD;
  if (moving.direction === "up" && progress.phase === "done") return "Placing on your Mac";
  if (preparing(moving, progress)) return "Preparing on your Mac";
  return formatAmount(progress.done, progress.total);
};

/** Name, how far, the route while it moves, a bar and Stop while it can still stop. `floating` sits in the strip above the tabs. */
function Moved({ moving, floating }: { readonly moving: Moving; readonly floating: boolean }) {
  const theme = useTheme();
  const progress = useStore(moving.transfer.progress);
  const via = useConnection(routeOf);
  if (!visible(moving, progress)) return null;
  const canStop = progress.phase === "running" || progress.phase === "waiting";
  const route = via === null ? null : via === "lan" ? "Wi-Fi" : "Tailscale";
  const amount = amountLine(moving, progress);
  const live = route !== null && progress.phase === "running" && !preparing(moving, progress);
  // While the Mac can't be reached the amount is a kept number: grey, with no route word.
  const offline = via === null;
  const waiting = progress.phase === "waiting";
  const tint = offline ? theme.text3 : waiting ? theme.warning : theme.brand;
  return (
    <View style={floating ? [styles.bar, { backgroundColor: theme.surface, borderColor: theme.line }] : styles.item} accessibilityRole={floating ? "alert" : undefined}>
      <View style={[styles.top, floating ? null : styles.wideTop]}>
        <View style={floating ? null : styles.lead}>
          <Icon name={moving.direction === "up" ? "arrowUp" : "arrowDown"} size={floating ? 18 : 22} color={tint} />
        </View>
        <View style={styles.grow}>
          <Txt variant="label" lines={1} middle>{moving.transfer.label}</Txt>
          <Txt variant={floating ? "caption" : "footnote"} tone={waiting && !offline ? "warning" : "text3"} lines={1} tabular>{live ? `${amount} · ${route}` : amount}</Txt>
        </View>
        {canStop ? (
          <Pressable onPress={() => confirmStop(moving)} accessibilityRole="button" accessibilityLabel="Stop" hitSlop={{ top: 4, bottom: 4, left: 6, right: 6 }} style={[styles.round, { backgroundColor: theme.surface2 }]}>
            <Icon name="x" size={16} color={theme.text} />
          </Pressable>
        ) : null}
      </View>
      <Progress value={fraction(progress)} tone={tint} />
    </View>
  );
}

/** Live progress above the tabs for every clipboard download and upload, each with Stop. */
export function TransferStrip() {
  const moving = useStore(useRemote().clips.moving);
  return moving.map((item) => <Moved key={item.id} moving={item} floating />);
}

/** The same transfers as rows on the Clipboard screen. */
export function TransferCard() {
  const moving = useStore(useRemote().clips.moving);
  return moving.map((item) => <Moved key={item.id} moving={item} floating={false} />);
}

const styles = StyleSheet.create({
  bar: { marginHorizontal: 12, padding: 12, gap: 10, borderRadius: radius.l, borderWidth: StyleSheet.hairlineWidth },
  item: { paddingVertical: 12, gap: 10 },
  top: { flexDirection: "row", alignItems: "center", gap: 12 },
  grow: { flex: 1, gap: 1 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  wideTop: { gap: 14 },
  lead: { width: WIDE_LEAD, alignItems: "center" },
});
