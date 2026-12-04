import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { type FileStatus, type QueuedSend, dropLabel, isEnded, isIncoming } from "@vitals/app/state/drops.ts";
import { useSelect, useStore } from "@vitals/app/state/useStore.ts";
import type { Drop, DropId } from "@vitals/contracts";
import { formatBytes, formatClock } from "@vitals/shared";
import { type ComponentType, useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";

import { holdLine, isStopped, liveLine, queuedLabel, queuedLine, useDropLive, useOnline } from "../lib/drops.ts";
import { color, sheet, SheetHeader, T, Tap } from "../ui/index.ts";

interface Row {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  readonly status: FileStatus;
  readonly done: number;
}

type Sections = Readonly<Record<"sending" | "failed" | "waiting" | "landed", ReadonlyArray<Row>>>;

const SHOWN = 20;

const percentOf = (row: Row): string => `${String(row.size === 0 ? 0 : Math.floor((row.done / row.size) * 100))}%`;

const sectionsOf = (rows: ReadonlyArray<Row>): Sections => ({
  sending: rows.filter((row) => row.status === "moving" || (row.status === "waiting" && row.done > 0)),
  failed: rows.filter((row) => row.status === "failed"),
  waiting: rows.filter((row) => row.status === "waiting" && row.done === 0),
  landed: rows.filter((row) => row.status === "landed"),
});

const whereLanded = (incoming: boolean): string => (incoming ? "on this phone" : "on your Mac");

const countsLine = (sections: Sections, incoming: boolean): string =>
  [
    `${String(sections.landed.length)} ${whereLanded(incoming)}`,
    sections.sending.length > 0 ? `${String(sections.sending.length)} ${incoming ? "getting" : "sending"}` : null,
    sections.waiting.length > 0 ? `${String(sections.waiting.length)} waiting` : null,
    sections.failed.length > 0 ? `${String(sections.failed.length)} failed` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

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

function Split({ sections }: { readonly sections: Sections }) {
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

function Files({ sections, incoming, stopped }: { readonly sections: Sections; readonly incoming: boolean; readonly stopped: boolean }) {
  return (
    <>
      <Split sections={sections} />
      <Section title={incoming ? "Getting" : "Sending"} rows={sections.sending} render={(row) => `${stopped ? "paused " : ""}${percentOf(row)} · ${formatBytes(row.size)}`} />
      <Section title="Failed" tint={color.red} rows={sections.failed} render={() => "failed"} />
      <Section title="Waiting" rows={sections.waiting} render={(row) => formatBytes(row.size)} />
      <Section title={incoming ? "On this phone" : "On your Mac"} tint={color.green} rows={sections.landed} render={(row) => `✓ ${formatBytes(row.size)}`} />
    </>
  );
}

function Action({ label, tint = color.yellow, onPress }: { readonly label: string; readonly tint?: string; readonly onPress: () => void }) {
  return (
    <Tap onPress={onPress} accessibilityRole="button" hitSlop={10}>
      <T v="strong" color={tint}>
        {label}
      </T>
    </Tap>
  );
}

const offlineNote = (landed: number, failed: number, incoming: boolean): string =>
  [`${String(landed)} ${landed === 1 ? "file is" : "files are"} safely ${whereLanded(incoming)}.`, "The rest carry on by themselves when you're back online.", failed > 0 ? "Failed ones need Try again." : null]
    .filter((part) => part !== null)
    .join(" ");

const useDrop = (id: DropId): Drop | null => {
  const remote = useRemote();
  const pick = useCallback((drops: ReadonlyArray<Drop>) => drops.find((drop) => drop.id === id) ?? null, [id]);
  return useSelect(remote.drops.drops, pick);
};

export const dropSheet = (id: DropId): ComponentType =>
  function DropSheet() {
    const remote = useRemote();
    const drop = useDrop(id);
    const live = useDropLive(id);
    const online = useOnline();
    const checkedAt = useStore(remote.drops.checkedAt);
    if (drop === null) return <SheetHeader title="This transfer has ended" />;
    const incoming = isIncoming(drop, remote.credentials.deviceId);
    if (isEnded(drop)) return <SheetHeader title={`${incoming ? "Getting" : "Sending"} ${dropLabel(drop)}`} detail={endedLine(drop, incoming)} />;
    const rows = (live?.files ?? []).map(({ file, status, done }): Row => ({ key: file.id, name: file.path ?? file.name, size: file.size, status, done }));
    const sections = sectionsOf(rows);
    const stopped = isStopped(drop, live, online);
    const hold = holdLine(drop, live, !incoming, online);
    const lastChecked = !online && hold !== null && checkedAt !== null ? ` · Mac last checked ${formatClock(checkedAt)}` : "";
    return (
      <>
        <SheetHeader title={`${incoming ? "Getting" : "Sending"} ${dropLabel(drop)}`} detail={countsLine(sections, incoming)} />
        <View style={styles.head}>
          <T v="mono" color={stopped ? color.orange : color.dim}>{`${liveLine(live, hold)}${lastChecked}`}</T>
          <View style={styles.actions}>
            {online && (drop.state === "running" || drop.state === "paused") ? (
              <Action label={drop.state === "paused" ? "Resume" : "Pause"} onPress={() => void remote.drops.pause(drop.id, drop.state !== "paused")} />
            ) : null}
            {sections.failed.length > 0 ? <Action label="Try again" onPress={() => remote.drops.retry(drop.id)} /> : null}
            <Action
              label="Cancel"
              tint={color.dim}
              onPress={() => {
                sheet.close();
                void remote.drops.cancel(drop.id);
              }}
            />
          </View>
          {!online && sections.landed.length > 0 ? (
            <T v="small" color={color.ink2}>
              {offlineNote(sections.landed.length, sections.failed.length, incoming)}
            </T>
          ) : null}
        </View>
        <Files sections={sections} incoming={incoming} stopped={stopped} />
      </>
    );
  };

const endedLine = (drop: Drop, incoming: boolean): string => {
  switch (drop.state) {
    case "done":
      return drop.files.length === 1 ? `${whereLanded(incoming).replace(/^o/, "O")}` : `All ${String(drop.files.length)} ${whereLanded(incoming)}`;
    case "declined":
      return "Declined";
    case "cancelled":
      return "Cancelled";
    default:
      return drop.error ?? "Stopped";
  }
};

export const queuedSheet = (sent: QueuedSend): ComponentType =>
  function QueuedSheet() {
    const remote = useRemote();
    const pick = useCallback((outbox: ReadonlyArray<QueuedSend>) => outbox.find((item) => item.id === sent.id) ?? null, []);
    const current = useSelect(remote.drops.outbox, pick);
    if (current === null) return <SheetHeader title={`Sending ${queuedLabel(sent)}`} detail="It started. Follow it on the Transfers screen." />;
    const queued = current;
    const rows = queued.files.map((file, index): Row => ({ key: String(index), name: file.path ?? file.name, size: file.size, status: "waiting", done: 0 }));
    return (
      <>
        <SheetHeader title={`Sending ${queuedLabel(queued)}`} detail={`${formatBytes(queued.files.reduce((sum, file) => sum + file.size, 0))} · saved ${formatClock(queued.at)}`} />
        <View style={styles.head}>
          <T v="mono" color={color.orange}>
            {queuedLine(queued)}
          </T>
          <View style={styles.actions}>
            <Action
              label="Cancel"
              tint={color.dim}
              onPress={() => {
                sheet.close();
                remote.drops.unqueue(queued.id);
              }}
            />
          </View>
        </View>
        <Files sections={sectionsOf(rows)} incoming={false} stopped />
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
