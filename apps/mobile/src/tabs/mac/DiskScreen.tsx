import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { useLiveTopics } from "@vitals/app/features/chart/hooks.ts";
import { inlineAge } from "@vitals/app/features/clips/format.ts";
import { biggestOf, DISK_LABELS, diskDetail, diskRows, meterOf, needsSizing, opensBreakdown, PRIVACY_HELP, type SavedDisk, sizeText } from "@vitals/app/state/disk.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useFreshness, useLastReading, useNow, useSignal } from "@vitals/app/state/useVitals.ts";
import { bytes, type Reading } from "@vitals/app/state/vitals.ts";
import type { DiskCategoryId, DiskReport, LiveSample } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { Away, Empty, MeterRow, Note, Notice, Progress, Screen, Section, TextAction, ValueUnit } from "../../kit/parts.tsx";
import { Txt } from "../../kit/Text.tsx";
import { useTheme } from "../../kit/theme.ts";
import { toast } from "../../kit/toast.tsx";
import { diskUnanswered, keepDisk, keptDisk, loadSavedDisk, savedDisk } from "../../lib/diskReport.ts";
import { useAccess } from "../../lib/remote.ts";
import type { MacStackParams } from "../../navigation.ts";
import { Reach } from "../../Reach.tsx";
import { KeptReading, type Stat, Stats } from "./ChannelDetails.tsx";
import { keptLine, shows } from "./freshness.ts";

const DISK_TOPICS = ["disk"] as const;
const POLL_MS = 3_000;
const RETRY_MS = 10_000;

const NOTES: Partial<Record<DiskCategoryId, string>> = {
  developer: "Build output and old simulators can be cleaned in Vitals on your Mac, under Cleanup › Developer",
  caches: "Caches and logs can be cleaned in Vitals on your Mac, under Cleanup",
};

const liveFree = (sample: LiveSample | null): number | null => sample?.disk?.freeBytes ?? null;
const liveTotal = (sample: LiveSample | null): number | null => sample?.disk?.totalBytes ?? null;
const readSpeed = CHANNELS.disk.reading;
const NO_SPEED = (): Reading => ({ value: "--", unit: "" });
const writeSpeed = CHANNELS.disk.pair?.reading ?? NO_SPEED;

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
      <Empty icon="hardDrives" title="This phone can't browse your Mac" detail="Disk names your folders, so it needs the same permission. Allow it in Vitals on your Mac, under Remote." />
    </Screen>
  );
}

/**
 * Asks the Mac for its disk report while a Disk screen (Disk or a category) is in front, `allowed`, and the
 * Mac is connected: once on open or on reconnect, sizing at once when the last sizing is missing or over a
 * day old, every few seconds while a sizing runs, and again every few seconds after a failure. `sizeNow`
 * starts a sizing, and says so when the Mac sized moments ago and declines; `retry` wakes the connection
 * and asks at once, `asking` while that call runs. While the connected Mac doesn't answer, `diskUnanswered`
 * names this pairing.
 */
const useDiskReport = (allowed: boolean): { readonly sizeNow: () => void; readonly retry: () => void; readonly asking: boolean } => {
  const remote = useRemote();
  const owner = remote.credentials.deviceId;
  const signal = useSignal();
  const [request, setRequest] = useState({ round: 0, size: false });
  const [asking, setAsking] = useState(false);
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
          setAsking(false);
          diskUnanswered.set(result.ok ? null : owner);
          if (!result.ok) return later(false, RETRY_MS);
          land(result.value);
          if (byUser && result.value.sizing === null) toast.show("Your Mac just sized its folders. Try again in a few minutes.");
          if (!size && needsSizing(result.value, Date.now())) return ask(true);
          if (result.value.sizing !== null) later(false, POLL_MS);
        });
      };
      if (!allowed || !signal) return;
      const size = request.size && handled.current !== request.round;
      handled.current = request.round;
      ask(size, size);
      return () => {
        live = false;
        if (timer !== null) clearTimeout(timer);
      };
    }, [remote, owner, request, allowed, signal]),
  );

  return {
    sizeNow: () => setRequest((last) => ({ round: last.round + 1, size: true })),
    retry: () => {
      remote.connection.wake("manual");
      setAsking(true);
      setRequest((last) => ({ round: last.round + 1, size: false }));
    },
    asking: asking && signal,
  };
};

/**
 * Two separate questions. `signal`: the Mac is connected, so its live free space is current. `reachable`: it also
 * answered the last report call, so the folder sizes are current. Both Disk screens grey sizes that aren't.
 */
const useReachable = (): { readonly signal: boolean; readonly reachable: boolean } => {
  const remote = useRemote();
  const signal = useSignal();
  const unanswered = useStore(diskUnanswered) === remote.credentials.deviceId;
  return { signal, reachable: signal && !unanswered };
};

/** Read and write speed under the bar, live or kept like the free space above them. */
const speedStats = (read: Reading, write: Reading, shown: boolean): ReadonlyArray<Stat> => [
  { key: "Read", value: shown ? read.value : "--", unit: shown && read.unit !== "" ? read.unit : undefined },
  { key: "Write", value: shown ? write.value : "--", unit: shown && write.unit !== "" ? write.unit : undefined },
];

/**
 * The line beside Size now: how current the folder sizes are, or that they're on their way until the Mac first
 * answers (Size now shows only once it has). Nothing offline, where one quiet line under the bar says the sizes come
 * back with the Mac, or when the connected Mac didn't send them, since the notice above says so.
 */
const sizedLine = (report: DiskReport | null, signal: boolean, reachable: boolean, now: number): string | null => {
  if (!signal || !reachable) return null;
  if (report === null) return "Loading folder sizes";
  if (report.sizing !== null) return "Sizing your folders";
  if (report.sizedAt === null) return "Folder sizes show here after the first sizing";
  return `Sized ${inlineAge(report.sizedAt, now)}`;
};

type Props = NativeStackScreenProps<MacStackParams, "Disk">;

export function DiskScreen({ navigation }: Props) {
  useLiveTopics(DISK_TOPICS);
  const allowed = useAccess().browse;
  const { sizeNow, retry, asking } = useDiskReport(allowed);
  const { signal, reachable } = useReachable();
  const saved = useSavedDisk(reachable);
  const now = useNow(5_000);
  const theme = useTheme();
  const freshness = useFreshness(now);
  const free = useLastReading(liveFree);
  const total = useLastReading(liveTotal);
  const read = useLastReading(readSpeed);
  const write = useLastReading(writeSpeed);
  const report = saved?.report ?? null;
  const space = shows(freshness) && free !== null && total !== null ? { free, total, used: Math.max(0, total - free) } : null;
  const live = freshness.kind === "live";
  const kept = live ? null : keptLine(freshness, now);
  const sizing = report?.sizing ?? null;
  const rows = report === null ? [] : diskRows(report);
  const biggest = biggestOf(rows.map((row) => row.bytes));
  const sizedAt = report?.sizedAt ?? null;
  const listMeta = !reachable && sizedAt !== null ? `From ${formatClock(sizedAt)}` : undefined;
  const line = sizedLine(report, signal, reachable, now);
  const freeParts = bytes(space?.free, 0);

  if (!allowed) return <NoBrowse />;

  return (
    <Screen refresh={{ refreshing: asking, onRefresh: retry, enabled: signal }}>
      <Reach />
      {space === null && !signal ? (
        report === null ? <Empty icon="hardDrives" title="Disk comes back with your Mac" /> : null
      ) : (
        <>
          <ValueUnit variant="display" unitVariant="title" value={freeParts.value} unit={freeParts.unit === "" ? undefined : `${freeParts.unit} free`} tone={live ? "text" : "textStale"} />
          {kept === null ? null : <Txt variant="footnote" tone="text3">{kept}</Txt>}
          <View style={styles.bar}>
            <Progress value={space === null || space.total <= 0 ? 0 : space.used / space.total} tone={live ? theme.text : theme.text3} />
            <View style={styles.between}>
              <Txt variant="footnote" tone={live ? "text2" : "textStale"} tabular>{`${sizeText(space?.used ?? null)} used`}</Txt>
              <Txt variant="footnote" tone={live ? "text2" : "textStale"} tabular>{`of ${sizeText(space?.total ?? null)}`}</Txt>
            </View>
          </View>
          <KeptReading value={{ shown: shows(freshness), live }}>
            <Stats items={speedStats(read, write, shows(freshness))} />
          </KeptReading>
        </>
      )}
      {signal && !reachable ? <Notice icon="warningCircle" tone="warning" title="Folder sizes didn't load" detail="Your Mac didn't answer. Trying again soon." action="Try now" onAction={retry} busy={asking} /> : null}
      {line === null ? null : (
        <View style={styles.between}>
          <Txt variant="footnote" tone="text3" style={{ flexShrink: 1 }}>{line}</Txt>
          {reachable && report !== null ? <TextAction label="Size now" onPress={sizeNow} disabled={sizing !== null} /> : null}
        </View>
      )}
      {!signal && (space !== null || report !== null) ? <Away what="Folder sizes" /> : null}
      {report === null ? null : (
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
      {report === null ? null : <Note>{sizing === null ? "Everything else is listed last: Vitals can't say what it is yet. Your Mac sizes folders about once a day when it's idle and plugged in." : "Rows stay in this order while sizing, then sort once, biggest first"}</Note>}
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
        <Empty icon="hardDrives" title="Not sized yet" detail="Open Disk to size your Mac's folders" />
      </Screen>
    );
  }
  const sizedAt = saved?.report.sizedAt ?? null;
  const tone = reachable ? "text" : "textStale";
  const biggest = biggestOf(category.items.map((item) => item.bytes));
  const when = sizedAt === null ? "" : reachable ? ` · sized ${inlineAge(sizedAt, now)}` : ` · from ${formatClock(sizedAt)}`;
  const note = NOTES[category.id];
  const categoryParts = bytes(category.bytes, 0);
  return (
    <Screen>
      <Reach />
      <ValueUnit variant="display" unitVariant="title" value={categoryParts.value} unit={categoryParts.unit} tone={tone} />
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
