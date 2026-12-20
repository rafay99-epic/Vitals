import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { type QueuedSend, dropLabel, isOutgoing } from "@vitals/app/state/drops.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { DeviceId, Drop } from "@vitals/contracts";
import { Pressable, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Progress } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { confirmCancel, holdLine, isOffer, isStopped, liveLine, queuedLabel, queuedLine, useDropLive, useMyDrops, useOnline } from "../../lib/drops.ts";
import { dropSheet, queuedSheet } from "./TransferSheet.tsx";
import { sheet } from "../../kit/sheet.tsx";

/** A 40 dp round control; hit slop takes it to 48 dp without reaching the one beside it. */
function Round({ icon, label, onPress }: { readonly icon: IconName; readonly label: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={{ top: 4, bottom: 4, left: 6, right: 6 }} style={[styles.round, { backgroundColor: theme.surface2 }]}>
      <Icon name={icon} size={16} color={theme.text} />
    </Pressable>
  );
}

/** One drop under way: what, how far, Try again or Pause/Resume, and Stop. Tapping opens its sheet. */
export function Running({ drop, me }: { readonly drop: Drop; readonly me: DeviceId }) {
  const remote = useRemote();
  const theme = useTheme();
  const live = useDropLive(drop.id);
  const online = useOnline();
  const outgoing = isOutgoing(drop, me);
  const paused = drop.state === "paused";
  const canPause = online && (drop.state === "running" || paused);
  const stopped = isStopped(drop, live, online);
  const failed = live?.failed === true;
  return (
    <Pressable onPress={() => sheet.open(dropSheet(drop.id))} accessibilityRole="button" accessibilityHint="Shows every file" style={styles.item}>
      <View style={styles.top}>
        <Icon name={outgoing ? "arrowUp" : "arrowDown"} size={22} color={failed ? theme.error : stopped ? theme.warning : theme.brand} />
        <View style={styles.grow}>
          <Txt variant="label" lines={1} middle>{`${outgoing ? "Sending" : "Getting"} ${dropLabel(drop)}`}</Txt>
          <Txt variant="footnote" tone={failed ? "error" : stopped ? "warning" : "text3"} lines={1} tabular>{liveLine(live, holdLine(drop, live, outgoing, online))}</Txt>
        </View>
        <View style={styles.controls}>
          {failed ? <Round icon="arrowClockwise" label="Try again" onPress={() => remote.drops.retry(drop.id)} /> : canPause ? <Round icon={paused ? "play" : "pause"} label={paused ? "Resume" : "Pause"} onPress={() => void remote.drops.pause(drop.id, !paused)} /> : null}
          <Round icon="x" label="Stop" onPress={() => confirmCancel(drop, () => void remote.drops.cancel(drop.id))} />
        </View>
      </View>
      <Progress value={live === null || live.total === 0 ? 0 : live.done / live.total} tone={failed ? theme.error : stopped ? theme.warning : theme.brand} />
    </Pressable>
  );
}

/** A send kept on this phone until the Mac is back. Tapping opens its sheet. */
export function Queued({ queued }: { readonly queued: QueuedSend }) {
  const remote = useRemote();
  const theme = useTheme();
  return (
    <Pressable onPress={() => sheet.open(queuedSheet(queued))} accessibilityRole="button" accessibilityHint="Shows every file" style={styles.item}>
      <View style={styles.top}>
        <Icon name="hourglassMedium" size={22} color={theme.warning} />
        <View style={styles.grow}>
          <Txt variant="label" lines={1} middle>{`Sending ${queuedLabel(queued)}`}</Txt>
          <Txt variant="footnote" tone="warning" lines={2}>{queuedLine(queued)}</Txt>
        </View>
        <Round icon="x" label="Remove from queue" onPress={() => remote.drops.unqueue(queued.id)} />
      </View>
    </Pressable>
  );
}

/** Everything under way: sends waiting for the Mac, then running transfers. Offers live in the TransferBar. */
export function TransferRows() {
  const remote = useRemote();
  const me = remote.credentials.deviceId;
  const queued = useStore(remote.drops.outbox);
  const drops = useMyDrops();
  return (
    <>
      {queued.map((item) => <Queued key={item.id} queued={item} />)}
      {drops.filter((drop) => !isOffer(drop, me)).map((drop) => <Running key={drop.id} drop={drop} me={me} />)}
    </>
  );
}

const styles = StyleSheet.create({
  item: { paddingVertical: 12, gap: 10 },
  top: { flexDirection: "row", alignItems: "center", gap: 14 },
  grow: { flex: 1 },
  controls: { flexDirection: "row", alignItems: "center", gap: 12 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
