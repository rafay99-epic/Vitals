import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { type QueuedSend, dropLabel, isEnded, isIncoming, isOutgoing } from "@vitals/app/state/drops.ts";
import { useSelect, useStore } from "@vitals/app/state/useStore.ts";
import type { DeviceId, Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { useCallback } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Button, Progress } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { holdLine, isStopped, liveLine, queuedLabel, queuedLine, useDropLive, useOnline } from "../../lib/drops.ts";
import { dropSheet, queuedSheet } from "../../sheets/TransferSheet.tsx";
import { sheet } from "../../ui/index.ts";
import { confirmCancel } from "./TransferBar.tsx";

function Round({ icon, label, onPress }: { readonly icon: IconName; readonly label: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={[styles.round, { backgroundColor: theme.surface2 }]}>
      <Icon name={icon} size={16} color={theme.text} />
    </Pressable>
  );
}

function Ask({ drop }: { readonly drop: Drop }) {
  const remote = useRemote();
  return (
    <View style={styles.item}>
      <Txt variant="label">{`Your Mac wants to send ${dropLabel(drop)}`}</Txt>
      <Txt variant="footnote" tone="text3">{formatBytes(drop.bytes)}</Txt>
      <View style={styles.choices}>
        <View style={styles.grow}><Button size="md" type="secondary" label="Decline" onPress={() => void remote.drops.decline(drop.id)} /></View>
        <View style={styles.grow}><Button size="md" label="Accept" onPress={() => void remote.drops.accept(drop.id)} /></View>
      </View>
    </View>
  );
}

function Running({ drop, me }: { readonly drop: Drop; readonly me: DeviceId }) {
  const remote = useRemote();
  const theme = useTheme();
  const live = useDropLive(drop.id);
  const online = useOnline();
  const outgoing = isOutgoing(drop, me);
  const paused = drop.state === "paused";
  const stopped = isStopped(drop, live, online);
  const failed = live?.failed === true;
  return (
    <Pressable onPress={() => sheet.open(dropSheet(drop.id))} accessibilityRole="button" accessibilityHint="Shows every file" style={styles.item}>
      <View style={styles.top}>
        <Icon name={outgoing ? "arrowUp" : "arrowDown"} size={20} color={failed ? theme.error : stopped ? theme.warning : theme.brand} />
        <View style={styles.grow}>
          <Txt variant="label" lines={1} middle>{`${outgoing ? "Sending" : "Getting"} ${dropLabel(drop)}`}</Txt>
          <Txt variant="footnote" tone={failed ? "error" : stopped ? "warning" : "text3"} lines={1} tabular>{liveLine(live, holdLine(drop, live, outgoing, online))}</Txt>
        </View>
        {failed ? <Round icon="arrowClockwise" label="Try again" onPress={() => remote.drops.retry(drop.id)} /> : <Round icon={paused ? "play" : "pause"} label={paused ? "Resume" : "Pause"} onPress={() => void remote.drops.pause(drop.id, !paused)} />}
        <Round icon="x" label="Stop" onPress={() => confirmCancel(drop, () => void remote.drops.cancel(drop.id))} />
      </View>
      <Progress value={live === null || live.total === 0 ? 0 : live.done / live.total} tone={failed ? theme.error : stopped ? theme.warning : theme.brand} />
    </Pressable>
  );
}

function Queued({ queued }: { readonly queued: QueuedSend }) {
  const remote = useRemote();
  const theme = useTheme();
  return (
    <Pressable onPress={() => sheet.open(queuedSheet(queued))} accessibilityRole="button" accessibilityHint="Shows every file" style={styles.item}>
      <View style={styles.top}>
        <Icon name="hourglassMedium" size={20} color={theme.warning} />
        <View style={styles.grow}>
          <Txt variant="label" lines={1} middle>{`Sending ${queuedLabel(queued)}`}</Txt>
          <Txt variant="footnote" tone="warning" lines={2}>{queuedLine(queued)}</Txt>
        </View>
        <Round icon="x" label="Remove from queue" onPress={() => remote.drops.unqueue(queued.id)} />
      </View>
    </Pressable>
  );
}

/** Everything under way: offers from the Mac, sends waiting for it, then running transfers. Nothing when idle. */
export function TransferRows() {
  const remote = useRemote();
  const me = remote.credentials.deviceId;
  const queued = useStore(remote.drops.outbox);
  const mine = useCallback((drops: ReadonlyArray<Drop>) => drops.filter((drop) => !isEnded(drop) && (isIncoming(drop, me) || isOutgoing(drop, me))), [me]);
  const drops = useSelect(remote.drops.drops, mine);
  return (
    <>
      {drops.filter((drop) => drop.state === "asking" && isIncoming(drop, me)).map((drop) => <Ask key={drop.id} drop={drop} />)}
      {queued.map((item) => <Queued key={item.id} queued={item} />)}
      {drops.filter((drop) => !(drop.state === "asking" && isIncoming(drop, me))).map((drop) => <Running key={drop.id} drop={drop} me={me} />)}
    </>
  );
}

const styles = StyleSheet.create({
  item: { paddingVertical: 12, gap: 10 },
  top: { flexDirection: "row", alignItems: "center", gap: 12 },
  grow: { flex: 1 },
  choices: { flexDirection: "row", gap: 8 },
  round: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
