import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { clipAge } from "@vitals/app/features/clips/format.ts";
import type { QueuedSend, SavedFile, SentDrop } from "@vitals/app/state/drops.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import type { Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { useMemo } from "react";
import { SectionList, View } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Empty, Hairline, Row, TextAction } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { type FileKind, fileKind, isOffer, KIND_NAME, transfersNote, useDropCounts, useFilesBlock, useMyDrops } from "../../lib/drops.ts";
import { useAccess } from "../../lib/remote.ts";
import { Reach } from "../../Reach.tsx";
import { receivedSheet, sentSheet } from "./FileSheets.tsx";
import { SendFromPhoneSheet } from "./FsSheets.tsx";
import { Queued, Running } from "./TransferRows.tsx";

const KIND_ICON: Readonly<Record<FileKind, IconName>> = { apk: "appWindow", video: "monitorPlay", image: "image", doc: "fileText" };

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
  return <Row icon={KIND_ICON[kind]} title={title} fileName detail={`${what} · ${formatBytes(bytes)} · ${clipAge(at, now)}`} trailing={MORE} onPress={() => sheet.open(item._tag === "in" ? receivedSheet(item.file) : sentSheet(item.drop))} />;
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

/** A group of rows: the untitled one under way on top, then Received and Sent. */
interface Group {
  readonly key: "now" | "in" | "out";
  readonly title: string | null;
  readonly empty: string | null;
  readonly done: number;
  readonly data: ReadonlyArray<Item>;
}

/**
 * Transfers under way (running, then queued) in an untitled group on top, then Received and Sent, newest first.
 * Received and Sent count what finished, with no count while that is 0. The note on leaving Vitals shows only while
 * bytes actually move. Offers wait in the TransferBar.
 */
export function TransfersScreen() {
  const remote = useRemote();
  const theme = useTheme();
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
  const underWay: ReadonlyArray<Item> = [...running.map((drop): Item => ({ _tag: "running", drop })), ...queued.map((item): Item => ({ _tag: "queued", queued: item }))];
  const groups: ReadonlyArray<Group> = [
    { key: "now", title: null, empty: null, done: 0, data: underWay },
    { key: "in", title: "Received", empty: "On the Mac, right-click a file and choose Send to Phone.", done: received.length, data: received.map((file): Item => ({ _tag: "in", file })) },
    { key: "out", title: "Sent", empty: "Nothing sent yet.", done: sent.length, data: sent.map((drop): Item => ({ _tag: "out", drop })) },
  ];
  const nothing = groups.every((group) => group.data.length === 0);
  const sections = nothing ? [] : groups.filter((group) => group.key !== "now" || group.data.length > 0);
  const canSend = block === null && access.operate;
  const sendFiles = () => sheet.open(SendFromPhoneSheet);
  return (
    <SectionList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 160 }}
      sections={sections}
      keyExtractor={keyOf}
      renderItem={({ item }) => <ItemRow item={item} now={now} />}
      ItemSeparatorComponent={Hairline}
      renderSectionHeader={({ section }) =>
        section.title === null ? null : (
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingTop: 24, paddingBottom: 4 }}>
            <Txt variant="title" accessibilityRole="header">{section.title}</Txt>
            {section.done === 0 ? null : <Txt variant="callout" tone="text3" tabular>{String(section.done)}</Txt>}
          </View>
        )
      }
      renderSectionFooter={({ section }) => {
        if (section.key === "now") return counts.moving === 0 ? null : <View style={{ paddingTop: 4 }}><Txt variant="footnote" tone="text3">{transfersNote}</Txt></View>;
        if (section.data.length > 0 || section.empty === null) return null;
        return <Row title={section.empty} titleTone="text3" trailing={section.key === "out" && canSend ? { kind: "custom", node: <TextAction label="Send files" onPress={sendFiles} /> } : { kind: "none" }} />;
      }}
      ListHeaderComponent={<Reach />}
      ListEmptyComponent={
        <Empty
          icon="arrowsDownUp"
          title="No transfers yet"
          detail="Send files from here, or on the Mac right-click a file and choose Send to Phone."
          {...(canSend ? { action: "Send files", onAction: sendFiles } : {})}
        />
      }
      stickySectionHeadersEnabled={false}
      initialNumToRender={14}
      maxToRenderPerBatch={12}
      windowSize={9}
    />
  );
}
