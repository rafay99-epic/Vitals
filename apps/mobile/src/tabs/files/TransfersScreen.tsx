import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { metaLine } from "@vitals/app/features/clips/format.ts";
import type { QueuedSend, SavedFile, SentDrop } from "@vitals/app/state/drops.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import type { Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { useMemo, useState } from "react";
import { SectionList, View } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Empty, Hairline, Note, Row, Section, Segmented, TextAction, useScrollEdge, WIDE_INSET } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { pinnedHeight } from "../../kit/toast.tsx";
import { type FileKind, fileKind, isOffer, KIND_NAME, transfersNote, useDropCounts, useFilesBlock, useMyDrops } from "../../lib/drops.ts";
import { useAccess } from "../../lib/remote.ts";
import { useReach } from "../../Reach.tsx";
import { receivedSheet, sentSheet } from "./FileSheets.tsx";
import { SendFromPhoneSheet } from "./FsSheets.tsx";
import { Queued, Running } from "./TransferRows.tsx";

const KIND_ICON: Readonly<Record<FileKind, IconName>> = { apk: "appWindow", video: "filmStrip", image: "image", doc: "fileText" };

/** A line on Transfers: under way (running or queued) in the group on top, or what already landed in Received or Sent. */
type Item =
  | { readonly _tag: "running"; readonly drop: Drop }
  | { readonly _tag: "queued"; readonly queued: QueuedSend }
  | { readonly _tag: "in"; readonly file: SavedFile }
  | { readonly _tag: "out"; readonly drop: SentDrop };

const keyOf = (item: Item): string => {
  switch (item._tag) {
    case "running":
      return `drop-${item.drop.id}`;
    case "queued":
      return `queued-${item.queued.id}`;
    case "in":
      return item.file.id;
    case "out":
      return `sent-${item.drop.id}`;
  }
};

const MORE = { kind: "more" } as const;

function DoneRow({ item, now }: { readonly item: Extract<Item, { readonly _tag: "in" | "out" }>; readonly now: number }) {
  const kind = item._tag === "in" ? fileKind(item.file.name, item.file.mime) : item.drop.files > 1 ? "doc" : fileKind(item.drop.label, item.drop.mime);
  const title = item._tag === "in" ? item.file.name : item.drop.label;
  const what = item._tag === "out" && item.drop.files > 1 ? `${String(item.drop.files)} files` : KIND_NAME[kind];
  const bytes = item._tag === "in" ? item.file.size : item.drop.bytes;
  const at = item._tag === "in" ? item.file.at : item.drop.at;
  return <Row icon={KIND_ICON[kind]} title={title} fileName detail={metaLine([what, formatBytes(bytes)], at, now)} trailing={MORE} onPress={() => sheet.open(item._tag === "in" ? receivedSheet(item.file) : sentSheet(item.drop))} wide />;
}

function ItemRow({ item, now }: { readonly item: Item; readonly now: number }) {
  const remote = useRemote();
  switch (item._tag) {
    case "running":
      return <Running drop={item.drop} me={remote.credentials.deviceId} />;
    case "queued":
      return <Queued queued={item.queued} />;
    default:
      return <DoneRow item={item} now={now} />;
  }
}

/** A hairline between rows, starting where their text does. */
function Line() {
  return <Hairline inset={WIDE_INSET} />;
}

type Side = "in" | "out";

/** What's under way, then one history list at a time under the Received / Sent switch. */
interface Group {
  readonly key: "now" | "history";
  readonly data: ReadonlyArray<Item>;
}

/** A switch label with its count, the count left off at zero: "Received 3", "Sent". */
const sideLabel = (label: string, count: number): string => (count === 0 ? label : `${label} ${String(count)}`);

/**
 * Transfers under way (running, then queued) under "In progress", counted when there are several, then a Received / Sent switch showing
 * one history list, newest first, Received first. The note on leaving Vitals shows only while bytes actually move.
 * An empty side says how to fill it, or only "Nothing here yet" while something is under way. Offers wait in the
 * TransferBar. With nothing under way and no history at all, one empty state.
 */
export function TransfersScreen() {
  const remote = useRemote();
  const theme = useTheme();
  const pinned = useStore(pinnedHeight);
  const access = useAccess();
  const block = useFilesBlock();
  const now = useNow(30_000);
  const me = remote.credentials.deviceId;
  const received = useStore(remote.drops.received);
  const sent = useStore(remote.drops.sent);
  const queued = useStore(remote.drops.outbox);
  const mine = useMyDrops();
  const running = useMemo(() => mine.filter((drop) => !isOffer(drop, me)), [mine, me]);
  const counts = useDropCounts(running, me);
  const [side, setSide] = useState<Side>("in");
  const underWay: ReadonlyArray<Item> = [...running.map((drop): Item => ({ _tag: "running", drop })), ...queued.map((item): Item => ({ _tag: "queued", queued: item }))];
  const history: ReadonlyArray<Item> = side === "in" ? received.map((file): Item => ({ _tag: "in", file })) : sent.map((drop): Item => ({ _tag: "out", drop }));
  const nothing = underWay.length === 0 && received.length === 0 && sent.length === 0;
  const moving: ReadonlyArray<Group> = underWay.length === 0 ? [] : [{ key: "now", data: underWay }];
  const sections: ReadonlyArray<Group> = nothing ? [] : [...moving, { key: "history", data: history }];
  const sides: ReadonlyArray<{ readonly value: Side; readonly label: string }> = [
    { value: "in", label: sideLabel("Received", received.length) },
    { value: "out", label: sideLabel("Sent", sent.length) },
  ];
  const canSend = block === null && access.operate;
  const sendFiles = () => sheet.open(SendFromPhoneSheet);
  const { onScroll, edge } = useScrollEdge();
  const reach = useReach();
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <SectionList
      style={{ flex: 1, backgroundColor: theme.bg }}
      onScroll={onScroll}
      scrollEventThrottle={64}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 160 + pinned }}
      sections={sections}
      keyExtractor={keyOf}
      renderItem={({ item }) => <ItemRow item={item} now={now} />}
      ItemSeparatorComponent={Line}
      renderSectionHeader={({ section }) =>
        section.key === "now" ? (
          <Section first title="In progress" meta={section.data.length > 1 ? `${String(section.data.length)} transfers` : undefined}>{null}</Section>
        ) : (
          <View style={moving.length === 0 ? null : { marginTop: 16 }}>
            <Segmented options={sides} value={side} onChange={setSide} />
          </View>
        )
      }
      renderSectionFooter={({ section }) => {
        if (section.key === "now") return counts.moving === 0 ? null : <Note>{transfersNote}</Note>;
        if (section.data.length > 0) return null;
        if (moving.length > 0) return <Row title="Nothing here yet" titleTone="text3" />;
        if (side === "in") return <Row title="Nothing received yet" titleTone="text3" detail="On your Mac, right-click a file and choose Send to Phone" />;
        return <Row title="Nothing sent yet" titleTone="text3" trailing={canSend ? { kind: "custom", node: <TextAction label="Send files" onPress={sendFiles} /> } : { kind: "none" }} />;
      }}
      ListHeaderComponent={reach === null ? undefined : <View style={{ paddingBottom: 16 }}>{reach}</View>}
      ListEmptyComponent={
        <Empty
          icon="arrowsDownUp"
          title="No transfers yet"
          detail={canSend ? "Send files from here, or on your Mac right-click a file and choose Send to Phone" : "On your Mac, right-click a file and choose Send to Phone"}
          {...(canSend ? { action: "Send files", onAction: sendFiles } : {})}
        />
      }
      stickySectionHeadersEnabled={false}
      initialNumToRender={14}
      maxToRenderPerBatch={12}
      windowSize={9}
    />
    {edge}
    </View>
  );
}
