import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { clipAge } from "@vitals/app/features/clips/format.ts";
import { isOutgoing, type QueuedSend, type SavedFile, type SentDrop } from "@vitals/app/state/drops.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import type { Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { SectionList, View } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Empty, Hairline, Row, TextAction } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { type FileKind, fileKind, isOffer, KIND_NAME, transfersNote, useFilesBlock, useMyDrops } from "../../lib/drops.ts";
import { useAccess } from "../../lib/remote.ts";
import { Reach } from "../../Reach.tsx";
import { receivedSheet, sentSheet } from "./FileSheets.tsx";
import { SendFromPhoneSheet } from "./FsSheets.tsx";
import { Queued, Running } from "./TransferRows.tsx";

const KIND_ICON: Readonly<Record<FileKind, IconName>> = { apk: "appWindow", video: "monitorPlay", image: "image", doc: "fileText" };

/** A line in Received or Sent: under way (running or queued) on top, then what already landed. */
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

function DoneRow({ item, now }: { readonly item: Extract<Item, { readonly _tag: "in" | "out" }>; readonly now: number }) {
  const kind = item._tag === "in" ? fileKind(item.file.name, item.file.mime) : item.drop.files > 1 ? "doc" : fileKind(item.drop.label, item.drop.mime);
  const title = item._tag === "in" ? item.file.name : item.drop.label;
  const what = item._tag === "out" && item.drop.files > 1 ? `${String(item.drop.files)} files` : KIND_NAME[kind];
  const bytes = item._tag === "in" ? item.file.size : item.drop.bytes;
  const at = item._tag === "in" ? item.file.at : item.drop.at;
  return <Row icon={KIND_ICON[kind]} title={title} fileName detail={`${what} · ${formatBytes(bytes)} · ${clipAge(at, now)}`} onPress={() => sheet.open(item._tag === "in" ? receivedSheet(item.file) : sentSheet(item.drop))} />;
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

/**
 * Received and Sent, newest first, each with its transfers under way on top. A section counts what finished; the
 * rows under way sit above without counting. Offers wait in the TransferBar.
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
  const running = useMyDrops().filter((drop) => !isOffer(drop, me));
  const incoming = running.filter((drop) => !isOutgoing(drop, me));
  const outgoing = running.filter((drop) => isOutgoing(drop, me));
  const sections = [
    {
      key: "in",
      title: "Received",
      empty: "On the Mac, right-click a file and choose Send to Phone.",
      done: received.length,
      data: [...incoming.map((drop): Item => ({ _tag: "running", drop })), ...received.map((file): Item => ({ _tag: "in", file }))],
    },
    {
      key: "out",
      title: "Sent",
      empty: "Nothing sent yet.",
      done: sent.length,
      data: [...queued.map((item): Item => ({ _tag: "queued", queued: item })), ...outgoing.map((drop): Item => ({ _tag: "running", drop })), ...sent.map((drop): Item => ({ _tag: "out", drop }))],
    },
  ];
  const nothing = sections.every((section) => section.data.length === 0);
  const canSend = block === null && access.operate;
  const sendFiles = () => sheet.open(SendFromPhoneSheet);
  return (
    <SectionList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 160 }}
      sections={nothing ? [] : sections}
      keyExtractor={keyOf}
      renderItem={({ item }) => <ItemRow item={item} now={now} />}
      ItemSeparatorComponent={Hairline}
      renderSectionHeader={({ section }) => (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingTop: 24, paddingBottom: 4 }}>
          <Txt variant="title" accessibilityRole="header">{section.title}</Txt>
          <Txt variant="callout" tone="text3" tabular>{String(section.done)}</Txt>
        </View>
      )}
      renderSectionFooter={({ section }) =>
        section.data.length > 0 ? null : <Row title={section.empty} titleTone="text3" trailing={section.key === "out" && canSend ? { kind: "custom", node: <TextAction label="Send files" onPress={sendFiles} /> } : { kind: "none" }} />
      }
      ListHeaderComponent={<Reach />}
      ListEmptyComponent={
        <Empty
          icon="arrowsDownUp"
          title="No transfers yet"
          detail="Send files from here, or on the Mac right-click a file and choose Send to Phone."
          {...(canSend ? { action: "Send files", onAction: sendFiles } : {})}
        />
      }
      {...(running.length === 0 ? {} : { ListFooterComponent: <View style={{ paddingTop: 16 }}><Txt variant="footnote" tone="text3">{transfersNote}</Txt></View> })}
      stickySectionHeadersEnabled={false}
      initialNumToRender={14}
      maxToRenderPerBatch={12}
      windowSize={9}
    />
  );
}
