import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { formatAmount } from "@vitals/app/features/clips/format.ts";
import { type DropLive, type FileStatus, type QueuedSend, dropLabel, isIncoming } from "@vitals/app/state/drops.ts";
import { useSelect, useStore } from "@vitals/app/state/useStore.ts";
import type { Drop, DropId } from "@vitals/contracts";
import { formatBytes, formatClock } from "@vitals/shared";
import { type ComponentType, useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";

import { color, sheet, SheetHeader, T, Tap } from "../ui/index.ts";

/** One file as the sheet shows it, from a drop or from a send still waiting on this phone. */
interface Row {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  readonly status: FileStatus;
  readonly done: number;
}

const SHOWN = 20;

const percentOf = (row: Row): string => `${String(row.size === 0 ? 0 : Math.floor((row.done / row.size) * 100))}%`;

/**
 * Splits files into the sheet's sections. A file that stopped partway (paused, or no connection)
 * stays under Sending with its kept progress, so nothing looks like it started over.
 */
const sectionsOf = (rows: ReadonlyArray<Row>) => ({
  sending: rows.filter((row) => row.status === "moving" || (row.status === "waiting" && row.done > 0)),
  failed: rows.filter((row) => row.status === "failed"),
  waiting: rows.filter((row) => row.status === "waiting" && row.done === 0),
  landed: rows.filter((row) => row.status === "landed"),
});

function Section({ title, tint, rows, render }: { readonly title: string; readonly tint?: string; readonly rows: ReadonlyArray<Row>; readonly render: (row: Row) => string }) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <View style={styles.section}>
      <View style={styles.tag}>
        <T v="tag" color={tint}>
          {title.toUpperCase()}
        </T>
        <T v="tag">{String(rows.length)}</T>
      </View>
      {shown.map((row) => (
        <View key={row.key} style={styles.row}>
          <T v="mono" color={color.ink2} numberOfLines={1} style={styles.name}>
            {row.name}
          </T>
          <T v="mono">{render(row)}</T>
        </View>
      ))}
      {rows.length > shown.length ? (
        <Tap onPress={() => setAll(true)} accessibilityRole="button" style={styles.row}>
          <T v="mono" color={color.yellow}>{`Show all ${String(rows.length)}`}</T>
        </Tap>
      ) : null}
    </View>
  );
}

/** Proportions of landed, moving, waiting and failed files, in one hairline. */
function Split({ sections, total }: { readonly sections: ReturnType<typeof sectionsOf>; readonly total: number }) {
  if (total === 0) return null;
  const parts: ReadonlyArray<readonly [number, string]> = [
    [sections.landed.length, color.green],
    [sections.sending.length, color.ink],
    [sections.waiting.length, color.line2],
    [sections.failed.length, color.red],
  ];
  return (
    <View style={styles.split}>
      {parts.map(([count, tint]) => (count === 0 ? null : <View key={tint} style={{ flex: count, backgroundColor: tint }} />))}
    </View>
  );
}

function Files({ rows, incoming, stopped }: { readonly rows: ReadonlyArray<Row>; readonly incoming: boolean; readonly stopped: boolean }) {
  const sections = sectionsOf(rows);
  const landedTitle = incoming ? "On this phone" : "On your Mac";
  return (
    <>
      <Split sections={sections} total={rows.length} />
      <Section title={incoming ? "Getting" : "Sending"} rows={sections.sending} render={(row) => `${stopped || row.status !== "moving" ? "paused " : ""}${percentOf(row)} · ${formatBytes(row.size)}`} />
      <Section title="Failed" tint={color.red} rows={sections.failed} render={() => "failed"} />
      <Section title="Waiting" rows={sections.waiting} render={(row) => formatBytes(row.size)} />
      <Section title={landedTitle} tint={color.green} rows={sections.landed} render={(row) => `✓ ${formatBytes(row.size)}`} />
    </>
  );
}

const countsLine = (rows: ReadonlyArray<Row>, incoming: boolean): string => {
  const sections = sectionsOf(rows);
  return [
    `${String(sections.landed.length)} ${incoming ? "on this phone" : "on your Mac"}`,
    sections.sending.length > 0 ? `${String(sections.sending.length)} ${incoming ? "getting" : "sending"}` : null,
    sections.waiting.length > 0 ? `${String(sections.waiting.length)} waiting` : null,
    sections.failed.length > 0 ? `${String(sections.failed.length)} failed` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
};

const useDrop = (id: DropId): Drop | null => {
  const remote = useRemote();
  const pick = useCallback((drops: ReadonlyArray<Drop>) => drops.find((drop) => drop.id === id) ?? null, [id]);
  return useSelect(remote.drops.drops, pick);
};

const useLive = (id: DropId): DropLive | null => {
  const remote = useRemote();
  const pick = useCallback((live: ReadonlyMap<DropId, DropLive>) => live.get(id) ?? null, [id]);
  return useSelect(remote.drops.live, pick);
};

const statusLine = (drop: Drop, live: DropLive | null, online: boolean, checkedAt: number | null): { readonly text: string; readonly warn: boolean } => {
  if (!online) return { text: `Paused · no connection${checkedAt === null ? "" : ` · Mac last checked ${formatClock(checkedAt)}`}`, warn: true };
  if (drop.state === "paused") return { text: "Paused", warn: true };
  if (drop.state === "asking") return { text: "Waiting for your Mac to accept", warn: false };
  if (drop.state === "waiting") return { text: "Waiting for your Mac", warn: false };
  const amount = formatAmount(live?.done ?? 0, live?.total ?? drop.bytes);
  const route = live?.route ?? drop.route;
  return { text: route === null ? amount : `${amount} · ${route === "lan" ? "Wi-Fi" : "Tailscale"}`, warn: false };
};

/** Every file of one drop, grouped by where it is, with Pause, Resume, Retry and Cancel. */
export const transferSheet = (id: DropId): ComponentType =>
  function TransferSheet() {
    const remote = useRemote();
    const drop = useDrop(id);
    const live = useLive(id);
    const online = useStore(remote.connection.state)._tag === "Ready";
    const checkedAt = useStore(remote.drops.checkedAt);
    if (drop === null) {
      return <SheetHeader title="This transfer has ended" />;
    }
    const incoming = isIncoming(drop, remote.credentials.deviceId);
    const rows: ReadonlyArray<Row> = (live?.files ?? []).map(({ file, status, done }) => ({ key: file.id, name: file.path ?? file.name, size: file.size, status, done }));
    const status = statusLine(drop, live, online, checkedAt);
    const landed = rows.filter((row) => row.status === "landed").length;
    const canPause = online && (drop.state === "running" || drop.state === "paused");
    return (
      <>
        <SheetHeader title={`${incoming ? "Getting" : "Sending"} ${dropLabel(drop)}`} detail={countsLine(rows, incoming)} />
        <View style={styles.head}>
          <T v="mono" color={status.warn ? color.orange : color.dim}>
            {status.text}
          </T>
          <View style={styles.actions}>
            {canPause ? (
              <Tap onPress={() => void remote.drops.pause(drop.id, drop.state !== "paused")} accessibilityRole="button" hitSlop={10}>
                <T v="strong" color={color.yellow}>
                  {drop.state === "paused" ? "Resume" : "Pause"}
                </T>
              </Tap>
            ) : null}
            {live?.failed === true ? (
              <Tap onPress={() => remote.drops.retry(drop.id)} accessibilityRole="button" hitSlop={10}>
                <T v="strong" color={color.yellow}>
                  Try again
                </T>
              </Tap>
            ) : null}
            <Tap
              onPress={() => {
                sheet.close();
                void remote.drops.cancel(drop.id);
              }}
              accessibilityRole="button"
              hitSlop={10}
            >
              <T v="strong" color={color.dim}>
                Cancel
              </T>
            </Tap>
          </View>
          {!online && landed > 0 ? (
            <T v="small" color={color.ink2}>
              {`${String(landed)} ${landed === 1 ? "file is" : "files are"} safely ${incoming ? "on this phone" : "on your Mac"}. The rest carry on by themselves when you're back online.`}
            </T>
          ) : null}
        </View>
        <Files rows={rows} incoming={incoming} stopped={!online || drop.state === "paused"} />
      </>
    );
  };

/** The files of a send that is still waiting on this phone for the Mac. */
export const queuedSheet = (queued: QueuedSend): ComponentType =>
  function QueuedSheet() {
    const remote = useRemote();
    const rows: ReadonlyArray<Row> = queued.files.map((file, index) => ({ key: String(index), name: file.path ?? file.name, size: file.size, status: "waiting", done: 0 }));
    const label = queued.files.length === 1 ? (queued.files[0]?.name ?? "1 file") : `${String(queued.files.length)} files`;
    return (
      <>
        <SheetHeader title={`Sending ${label}`} detail={`${formatBytes(queued.files.reduce((sum, file) => sum + file.size, 0))} · saved ${formatClock(queued.at)}`} />
        <View style={styles.head}>
          <T v="mono" color={color.orange}>
            Waiting for your Mac · goes when it's back
          </T>
          <View style={styles.actions}>
            <Tap
              onPress={() => {
                sheet.close();
                remote.drops.unqueue(queued.id);
              }}
              accessibilityRole="button"
              hitSlop={10}
            >
              <T v="strong" color={color.dim}>
                Cancel
              </T>
            </Tap>
          </View>
        </View>
        <Files rows={rows} incoming={false} stopped />
      </>
    );
  };

const styles = StyleSheet.create({
  head: { paddingHorizontal: 20, gap: 8, paddingBottom: 6 },
  actions: { flexDirection: "row", gap: 20, paddingTop: 2 },
  split: { flexDirection: "row", height: 3, gap: 2, marginHorizontal: 20, marginTop: 8, marginBottom: 2 },
  section: { paddingTop: 12 },
  tag: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 6 },
  row: { flexDirection: "row", alignItems: "baseline", gap: 10, paddingHorizontal: 20, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
  name: { flex: 1 },
});
