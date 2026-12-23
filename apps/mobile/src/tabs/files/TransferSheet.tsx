import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { formatAmount } from "@vitals/app/features/clips/format.ts";
import { type FileStatus, type QueuedSend, dropLabel, isEnded, isIncoming } from "@vitals/app/state/drops.ts";
import { useSelect, useStore } from "@vitals/app/state/useStore.ts";
import type { Drop, DropId } from "@vitals/contracts";
import { formatBytes, formatClock } from "@vitals/shared";
import { type ComponentType, useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";

import { Txt, type Tone } from "../../kit/Text.tsx";
import { Button, List, TextAction } from "../../kit/parts.tsx";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { confirmCancel, confirmUnqueue, holdLine, isStopped, lineTone, liveLine, queuedLabel, queuedLine, useDropLive, useOnline, usePause, useTimeLeft } from "../../lib/drops.ts";

interface FileRow {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  readonly status: FileStatus;
  readonly done: number;
}

type Sections = Readonly<Record<"sending" | "failed" | "waiting" | "landed", ReadonlyArray<FileRow>>>;

const SHOWN = 20;

const percentOf = (row: FileRow): string => `${String(row.size === 0 ? 0 : Math.floor((row.done / row.size) * 100))}%`;

const sectionsOf = (rows: ReadonlyArray<FileRow>): Sections => ({
  sending: rows.filter((row) => row.status === "moving" || (row.status === "waiting" && row.done > 0)),
  failed: rows.filter((row) => row.status === "failed"),
  waiting: rows.filter((row) => row.status === "waiting" && row.done === 0),
  landed: rows.filter((row) => row.status === "landed"),
});

/** Where a drop's files land, as a label ("On your Mac") and mid-sentence ("3 on your Mac"). */
const LANDED = { label: { in: "On this phone", out: "On your Mac" }, inline: { in: "on this phone", out: "on your Mac" } } as const;

const whereLanded = (incoming: boolean, form: keyof typeof LANDED = "inline"): string => LANDED[form][incoming ? "in" : "out"];

const countsLine = (sections: Sections, incoming: boolean): string =>
  [
    `${String(sections.landed.length)} ${whereLanded(incoming)}`,
    sections.sending.length > 0 ? `${String(sections.sending.length)} ${incoming ? "getting" : "sending"}` : null,
    sections.waiting.length > 0 ? `${String(sections.waiting.length)} waiting` : null,
    sections.failed.length > 0 ? `${String(sections.failed.length)} failed` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

/** One group of files: its title and count, then each file and how far it got. Long groups show 20 until Show all. */
function Group({ title, tone = "text3", rows, render }: { readonly title: string; readonly tone?: Tone; readonly rows: ReadonlyArray<FileRow>; readonly render: (row: FileRow) => string }) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <Txt variant="title">{title}</Txt>
        <Txt variant="footnote" tone="text3" tabular>{String(rows.length)}</Txt>
      </View>
      <List inset={0}>
        {shown.map((row) => (
          <View key={row.key} style={styles.file}>
            <View style={styles.grow}>
              <Txt variant="footnote" lines={1} middle>{row.name}</Txt>
            </View>
            <Txt variant="footnote" tone={tone} tabular>{render(row)}</Txt>
          </View>
        ))}
      </List>
      {rows.length > shown.length ? (
        <View style={styles.file}>
          <TextAction label={`Show all ${String(rows.length)}`} onPress={() => setAll(true)} />
        </View>
      ) : null}
    </View>
  );
}

/** How the files split: landed, under way, waiting and failed, as one bar. */
function Split({ sections }: { readonly sections: Sections }) {
  const theme = useTheme();
  const parts: ReadonlyArray<readonly [string, number, string]> = [
    ["landed", sections.landed.length, theme.success],
    ["sending", sections.sending.length, theme.text],
    ["waiting", sections.waiting.length, theme.line2],
    ["failed", sections.failed.length, theme.error],
  ];
  return (
    <View style={styles.split}>
      {parts.map(([key, count, tint]) => (count === 0 ? null : <View key={key} style={{ flex: count, backgroundColor: tint }} />))}
    </View>
  );
}

/** How far one file got: its share and size, "Paused" in front while paused, and no share while the Mac is away. */
const fileLine = (row: FileRow, paused: boolean, online: boolean): string => {
  if (!online) return formatAmount(row.done, row.size, false);
  return `${paused ? "Paused " : ""}${percentOf(row)} · ${formatBytes(row.size)}`;
};

function Files({ sections, incoming, paused, online }: { readonly sections: Sections; readonly incoming: boolean; readonly paused: boolean; readonly online: boolean }) {
  return (
    <>
      <Split sections={sections} />
      <Group title={incoming ? "Getting" : "Sending"} rows={sections.sending} render={(row) => fileLine(row, paused, online)} />
      <Group title="Failed" tone="error" rows={sections.failed} render={() => "Failed"} />
      <Group title="Waiting" rows={sections.waiting} render={(row) => formatBytes(row.size)} />
      <Group title={whereLanded(incoming, "label")} tone="success" rows={sections.landed} render={(row) => formatBytes(row.size)} />
    </>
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

/** Pause or Resume, flipping as soon as it's tapped. */
function PauseButton({ drop }: { readonly drop: Drop }) {
  const { paused, toggle } = usePause(drop);
  return <Button type="secondary" label={paused ? "Resume" : "Pause"} icon={paused ? "playFill" : "pauseFill"} onPress={toggle} />;
}

/** Under a failed drop's status when the drop names no reason of its own. */
const RETRY_NOTE = "The connection dropped. Try again picks up where it stopped.";

/**
 * Every file in one transfer, grouped by how far it got, with Pause or Resume, Try again and Cancel transfer. A failed
 * one says why under its status: its own error, or that Try again carries on.
 */
export const dropSheet = (id: DropId): ComponentType =>
  function DropSheet() {
    const remote = useRemote();
    const drop = useDrop(id);
    const live = useDropLive(id);
    const left = useTimeLeft(id, live);
    const online = useOnline();
    const checkedAt = useStore(remote.drops.checkedAt);
    if (drop === null) return <><SheetTitle title="This transfer has ended" /><SheetActions><SheetCancel label="Done" /></SheetActions></>;
    const incoming = isIncoming(drop, remote.credentials.deviceId);
    const title = dropLabel(drop);
    if (isEnded(drop)) return <><SheetTitle title={title} detail={endedLine(drop, incoming)} /><SheetActions><SheetCancel label="Done" /></SheetActions></>;
    const rows = (live?.files ?? []).map(({ file, status, done }): FileRow => ({ key: file.id, name: file.path ?? file.name, size: file.size, status, done }));
    const sections = sectionsOf(rows);
    const stopped = isStopped(drop, live, online);
    const hold = holdLine(drop, live, !incoming, online);
    const lastChecked = !online && hold !== null && checkedAt !== null ? ` · Last heard from your Mac at ${formatClock(checkedAt)}` : "";
    const canPause = online && (drop.state === "running" || drop.state === "paused");
    return (
      <>
        <SheetTitle title={title} detail={countsLine(sections, incoming)} />
        <Txt variant="footnote" tone={lineTone(live?.failed === true, stopped, online)} tabular>{`${liveLine(live, hold, online, left)}${lastChecked}`}</Txt>
        {live?.failed === true ? <Txt variant="footnote" tone="text2">{drop.error ?? RETRY_NOTE}</Txt> : null}
        {!online && sections.landed.length > 0 ? <View style={styles.note}><Txt variant="footnote" tone="text2">{offlineNote(sections.landed.length, sections.failed.length, incoming)}</Txt></View> : null}
        <Files sections={sections} incoming={incoming} paused={drop.state === "paused"} online={online} />
        <SheetActions>
          {sections.failed.length > 0 ? <Button label="Try again" icon="arrowClockwise" onPress={() => remote.drops.retry(drop.id)} /> : null}
          {canPause ? <PauseButton drop={drop} /> : null}
          <Button
            type="error"
            label="Cancel transfer"
            onPress={() =>
              confirmCancel(drop, live, !incoming, () => {
                sheet.close();
                void remote.drops.cancel(drop.id);
              })
            }
          />
          <SheetCancel label="Done" />
        </SheetActions>
      </>
    );
  };

const endedLine = (drop: Drop, incoming: boolean): string => {
  switch (drop.state) {
    case "done":
      return drop.files.length === 1 ? whereLanded(incoming, "label") : `All ${String(drop.files.length)} ${whereLanded(incoming)}`;
    case "declined":
      return "Declined";
    case "cancelled":
      return "Cancelled";
    default:
      return drop.error ?? "Stopped";
  }
};

/** A send waiting for the Mac: every file in it, and taking it off the queue. */
export const queuedSheet = (sent: QueuedSend): ComponentType =>
  function QueuedSheet() {
    const remote = useRemote();
    const pick = useCallback((outbox: ReadonlyArray<QueuedSend>) => outbox.find((item) => item.id === sent.id) ?? null, []);
    const current = useSelect(remote.drops.outbox, pick);
    if (current === null) return <><SheetTitle title={queuedLabel(sent)} detail="It started. Follow it on the Transfers screen." /><SheetActions><SheetCancel label="Done" /></SheetActions></>;
    const queued = current;
    const rows = queued.files.map((file, index): FileRow => ({ key: String(index), name: file.path ?? file.name, size: file.size, status: "waiting", done: 0 }));
    return (
      <>
        <SheetTitle title={queuedLabel(queued)} detail={`${formatBytes(queued.files.reduce((sum, file) => sum + file.size, 0))} · saved ${formatClock(queued.at)}`} />
        <Txt variant="footnote" tone="warning">{queuedLine(queued)}</Txt>
        <Files sections={sectionsOf(rows)} incoming={false} paused={false} online />
        <SheetActions>
          <Button
            type="error"
            label="Remove from queue"
            onPress={() =>
              confirmUnqueue(queued, () => {
                sheet.close();
                remote.drops.unqueue(queued.id);
              })
            }
          />
          <SheetCancel label="Done" />
        </SheetActions>
      </>
    );
  };

const styles = StyleSheet.create({
  note: { paddingTop: 8 },
  split: { flexDirection: "row", height: 4, gap: 2, marginTop: 12, borderRadius: radius.full, overflow: "hidden" },
  group: { paddingTop: 16 },
  groupHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingBottom: 4 },
  file: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44, paddingVertical: 8 },
  grow: { flex: 1 },
});
