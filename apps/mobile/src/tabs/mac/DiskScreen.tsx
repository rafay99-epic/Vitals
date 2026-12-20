import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useLiveTopics } from "@vitals/app/features/chart/hooks.ts";
import { biggestOf, DISK_LABELS, diskDetail, diskRows, meterOf, needsSizing, opensBreakdown, PRIVACY_HELP, type SavedDisk, sizedAgo, sizeText } from "@vitals/app/state/disk.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useLatest, useNow, useSignal } from "@vitals/app/state/useVitals.ts";
import type { DiskCategoryId, DiskReport, LiveSample } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Empty, MeterRow, Note, Progress, Row, Screen, Section } from "../../kit/parts.tsx";
import { Txt } from "../../kit/Text.tsx";
import { useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { diskUnanswered, keepDisk, keptDisk, loadSavedDisk, savedDisk } from "../../lib/diskReport.ts";
import { useAccess } from "../../lib/remote.ts";
import type { MacStackParams } from "../../navigation.ts";

const DISK_TOPICS = ["disk"] as const;
const POLL_MS = 3_000;
const RETRY_MS = 10_000;

const NOTES: Partial<Record<DiskCategoryId, string>> = {
  developer: "Build output and old simulators can be cleaned in Vitals on your Mac, under Cleanup › Developer.",
  caches: "Caches and logs can be cleaned in Vitals on your Mac, under Cleanup.",
};

const liveFree = (sample: LiveSample | null): number | null => sample?.disk?.freeBytes ?? null;
const liveTotal = (sample: LiveSample | null): number | null => sample?.disk?.totalBytes ?? null;

/**
 * The report to show for this pairing: the newest one while the Mac answers, the last finished one when
 * it doesn't, so a sizing cut short never shows half-new sizes under the older time.
 */
const useSavedDisk = (reachable: boolean): SavedDisk | null => {
  const owner = useRemote().credentials.deviceId;
  useEffect(() => loadSavedDisk(owner), [owner]);
  const live = useStore(savedDisk);
  const kept = useStore(keptDisk);
  const saved = reachable ? live : kept;
  return saved?.owner === owner ? saved : null;
};

function NoBrowse() {
  return (
    <Screen>
      <Empty icon="hardDrives" title="This phone can't browse your Mac" detail="Disk names your folders, so it needs the same permission. Allow it in Vitals on the Mac, under Remote." />
    </Screen>
  );
}

/**
 * Asks the Mac for its disk report while a Disk screen (Disk or a category) is in front and `allowed`:
 * once on open, sizing at once when the last sizing is missing or over a day old, every few seconds
 * while a sizing runs, and again every few seconds after a failure. `sizeNow` starts a sizing, and says
 * so when the Mac sized moments ago and declines; `retry` wakes the connection and asks at once. While
 * the Mac doesn't answer, `diskUnanswered` names this pairing.
 */
const useDiskReport = (allowed: boolean): { readonly sizeNow: () => void; readonly retry: () => void } => {
  const remote = useRemote();
  const owner = remote.credentials.deviceId;
  const [request, setRequest] = useState({ round: 0, size: false });
  const handled = useRef(0);
  useEffect(() => diskUnanswered.set(null), [owner]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const later = (size: boolean, ms: number) => {
        timer = setTimeout(() => ask(size), ms);
      };
      const land = (report: DiskReport) => {
        const state = remote.connection.state.get();
        const mac = state._tag === "Ready" ? (state.hello.mac?.name ?? null) : null;
        keepDisk({ owner, mac: mac ?? savedDisk.get()?.mac ?? null, report });
      };
      const ask = (size: boolean, byUser = false): void => {
        void remote.connection.call((client) => (size ? client["disk.size"]({}) : client["disk.usage"]({}))).then((result) => {
          if (!live) return;
          diskUnanswered.set(result.ok ? null : owner);
          if (!result.ok) return later(false, RETRY_MS);
          land(result.value);
          if (byUser && result.value.sizing === null) toast.show("Your Mac just sized its folders. Try again in a few minutes.");
          if (!size && needsSizing(result.value, Date.now())) return ask(true);
          if (result.value.sizing !== null) later(false, POLL_MS);
        });
      };
      if (!allowed) return;
      const size = request.size && handled.current !== request.round;
      handled.current = request.round;
      ask(size, size);
      return () => {
        live = false;
        if (timer !== null) clearTimeout(timer);
      };
    }, [remote, owner, request, allowed]),
  );

  return {
    sizeNow: () => setRequest((last) => ({ round: last.round + 1, size: true })),
    retry: () => {
      remote.connection.wake("manual");
      setRequest((last) => ({ round: last.round + 1, size: false }));
    },
  };
};

/** Whether the Mac answers: both Disk screens grey everything when it doesn't, and Disk offers Try now. */
const useReachable = (): { readonly reachable: boolean; readonly trouble: boolean } => {
  const remote = useRemote();
  const signal = useSignal();
  const unanswered = useStore(diskUnanswered) === remote.credentials.deviceId;
  const connecting = useStore(remote.connection.state)._tag === "Connecting";
  const reachable = signal && !unanswered;
  return { reachable, trouble: !reachable && !connecting };
};

function CantReach({ who, sizedAt, onRetry }: { readonly who: string; readonly sizedAt: number | null; readonly onRetry: () => void }) {
  const theme = useTheme();
  const from = sizedAt === null ? "" : `Sizes are from ${formatClock(sizedAt)}. `;
  return (
    <Row
      icon="wifiSlash"
      iconTone={theme.warning}
      title={`Can't reach ${who}`}
      detail={`${from}It may be asleep or offline.`}
      trailing={{
        kind: "custom",
        node: (
          <Pressable onPress={onRetry} hitSlop={12} accessibilityRole="button">
            <Txt variant="label" tone="brandText">Try now</Txt>
          </Pressable>
        ),
      }}
    />
  );
}

const sizedLine = (report: DiskReport | null, reachable: boolean, now: number): string => {
  if (report !== null && report.sizing !== null) return "Sizing your folders";
  if (report === null || report.sizedAt === null) return "Not sized yet";
  return reachable ? `Sized ${sizedAgo(report.sizedAt, now)}` : `Sized at ${formatClock(report.sizedAt)}`;
};

type Props = NativeStackScreenProps<MacStackParams, "Disk">;

export function DiskScreen({ navigation }: Props) {
  useLiveTopics(DISK_TOPICS);
  const allowed = useAccess().browse;
  const { sizeNow, retry } = useDiskReport(allowed);
  const { reachable, trouble } = useReachable();
  const saved = useSavedDisk(reachable);
  const now = useNow(60_000);
  const theme = useTheme();
  const free = useLatest(liveFree);
  const total = useLatest(liveTotal);
  const report = saved?.report ?? null;
  const shownFree = reachable && free !== null ? free : (report?.freeBytes ?? null);
  const shownTotal = reachable && total !== null ? total : (report?.totalBytes ?? null);
  const used = shownFree === null || shownTotal === null ? null : Math.max(0, shownTotal - shownFree);
  const tone = reachable ? "text" : "text3";
  const sizing = report?.sizing ?? null;
  const rows = report === null ? [] : diskRows(report);
  const biggest = biggestOf(rows.map((row) => row.bytes));
  const who = saved?.mac ?? "your Mac";
  const canSize = reachable && sizing === null;
  const sizedAt = report?.sizedAt ?? null;
  const listMeta = !reachable && sizedAt !== null ? `From ${formatClock(sizedAt)}` : undefined;

  if (!allowed) return <NoBrowse />;

  return (
    <Screen>
      {trouble ? <CantReach who={who} sizedAt={sizedAt} onRetry={retry} /> : null}
      <Txt variant="hero" tone={tone} tabular>{shownFree === null ? "--" : `${sizeText(shownFree)} free`}</Txt>
      <View style={styles.between}>
        <Txt variant="footnote" tone="text3">{sizedLine(report, reachable, now)}</Txt>
        <Pressable onPress={sizeNow} disabled={!canSize} hitSlop={12} accessibilityRole="button" accessibilityState={{ disabled: !canSize }}>
          <Txt variant="label" tone={canSize ? "brandText" : "textDisabled"}>Size now</Txt>
        </Pressable>
      </View>
      <View style={styles.bar}>
        <Progress value={used === null || shownTotal === null || shownTotal <= 0 ? 0 : used / shownTotal} tone={reachable ? theme.text : theme.text3} />
        <View style={styles.between}>
          <Txt variant="footnote" tone="text2" tabular>{`${sizeText(used)} used`}</Txt>
          <Txt variant="footnote" tone="text2" tabular>{`${sizeText(shownFree)} free`}</Txt>
        </View>
      </View>
      {report === null ? (
        trouble ? <Empty icon="hardDrives" title="Not sized yet" detail={`Open Disk again when ${who} is reachable.`} /> : null
      ) : (
        <Section title={sizing === null ? "Biggest first" : `Sizing ${String(sizing.done)} of ${String(sizing.total)}`} meta={listMeta}>
          {rows.map((row) => (
            <MeterRow
              key={row.id}
              title={DISK_LABELS[row.id]}
              value={sizeText(row.bytes)}
              detail={diskDetail(row, sizing !== null)}
              fraction={meterOf(row.bytes, biggest)}
              dim={!reachable}
              onPress={opensBreakdown(row) ? () => navigation.navigate("DiskCategory", { category: row.id }) : undefined}
            />
          ))}
        </Section>
      )}
      {report === null ? null : <Note>{sizing === null ? "Everything else is listed last: Vitals can't say what it is yet. Your Mac sizes folders about once a day when it's idle and plugged in." : "Rows stay in this order while sizing, then sort once, biggest first."}</Note>}
    </Screen>
  );
}

type CategoryProps = NativeStackScreenProps<MacStackParams, "DiskCategory">;

export function DiskCategoryScreen({ navigation, route }: CategoryProps) {
  const allowed = useAccess().browse;
  useDiskReport(allowed);
  const { reachable } = useReachable();
  const saved = useSavedDisk(reachable);
  const now = useNow(60_000);
  const category = saved?.report.categories.find((row) => row.id === route.params.category) ?? null;
  const title = category === null ? "Disk" : DISK_LABELS[category.id];
  useEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (!allowed) return <NoBrowse />;
  if (category === null) {
    return (
      <Screen>
        <Empty icon="hardDrives" title="Not sized yet" detail="Open Disk to size your Mac's folders." />
      </Screen>
    );
  }
  const sizedAt = saved?.report.sizedAt ?? null;
  const tone = reachable ? "text" : "text3";
  const biggest = biggestOf(category.items.map((item) => item.bytes));
  const when = sizedAt === null ? "" : reachable ? ` · sized ${sizedAgo(sizedAt, now)}` : ` · from ${formatClock(sizedAt)}`;
  const note = NOTES[category.id];
  return (
    <Screen>
      <Txt variant="hero" tone={tone} tabular>{sizeText(category.bytes)}</Txt>
      <Txt variant="footnote" tone="text3">{`Biggest folders${when}`}</Txt>
      <Section>
        {category.items.map((item) => (
          <MeterRow key={item.name} title={item.name} value={sizeText(item.bytes)} detail={item.note ?? undefined} fraction={meterOf(item.bytes, biggest)} dim={!reachable} />
        ))}
        {category.unreadable.map((name) => (
          <MeterRow key={`unreadable-${name}`} title={name} value="--" detail={`Vitals can't read this folder. ${PRIVACY_HELP}`} fraction={0} dim={!reachable} />
        ))}
      </Section>
      {note === undefined ? null : <Note>{note}</Note>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  bar: { gap: 8, paddingTop: 8 },
});
