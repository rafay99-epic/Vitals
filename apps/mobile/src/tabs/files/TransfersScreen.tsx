import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { clipAge } from "@vitals/app/features/clips/format.ts";
import type { SavedFile, SentDrop } from "@vitals/app/state/drops.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import { formatBytes } from "@vitals/shared";
import { SectionList, View } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Hairline, Row } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { type FileKind, fileKind, KIND_NAME, transfersNote } from "../../lib/drops.ts";
import { receivedSheet, sentSheet } from "../../sheets/FileSheets.tsx";
import { sheet } from "../../ui/index.ts";
import { TransferRows } from "./TransferRows.tsx";

const KIND_ICON: Readonly<Record<FileKind, IconName>> = { apk: "appWindow", video: "monitorPlay", image: "image", doc: "fileText" };

type Item = { readonly _tag: "in"; readonly file: SavedFile } | { readonly _tag: "out"; readonly drop: SentDrop };

function FileRow({ item, now }: { readonly item: Item; readonly now: number }) {
  const kind = item._tag === "in" ? fileKind(item.file.name, item.file.mime) : item.drop.files > 1 ? "doc" : fileKind(item.drop.label, item.drop.mime);
  const title = item._tag === "in" ? item.file.name : item.drop.label;
  const what = item._tag === "out" && item.drop.files > 1 ? `${String(item.drop.files)} files` : KIND_NAME[kind];
  const bytes = item._tag === "in" ? item.file.size : item.drop.bytes;
  const at = item._tag === "in" ? item.file.at : item.drop.at;
  return <Row icon={KIND_ICON[kind]} title={title} detail={`${what} · ${formatBytes(bytes)} · ${clipAge(at, now)}`} onPress={() => sheet.open(item._tag === "in" ? receivedSheet(item.file) : sentSheet(item.drop))} />;
}

/** Files under way, then files received on this phone and files sent from it, newest first. */
export function TransfersScreen() {
  const remote = useRemote();
  const theme = useTheme();
  const now = useNow(30_000);
  const received = useStore(remote.drops.received);
  const sent = useStore(remote.drops.sent);
  const sections = [
    { key: "in", title: "Received", empty: "On the Mac, right-click a file, then Send to Phone.", data: received.map((file): Item => ({ _tag: "in", file })) },
    { key: "out", title: "Sent", empty: "Nothing sent yet.", data: sent.map((drop): Item => ({ _tag: "out", drop })) },
  ];
  return (
    <SectionList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 160 }}
      sections={sections}
      keyExtractor={(item) => (item._tag === "in" ? item.file.id : `sent-${item.drop.id}`)}
      renderItem={({ item }) => <FileRow item={item} now={now} />}
      ItemSeparatorComponent={Hairline}
      renderSectionHeader={({ section }) => (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingTop: 24, paddingBottom: 4 }}>
          <Txt variant="title">{section.title}</Txt>
          <Txt variant="callout" tone="text3" tabular>{String(section.data.length)}</Txt>
        </View>
      )}
      renderSectionFooter={({ section }) => (section.data.length > 0 ? null : <Row title={section.empty} titleTone="text3" />)}
      ListHeaderComponent={<TransferRows />}
      ListFooterComponent={<View style={{ paddingTop: 16 }}><Txt variant="footnote" tone="text3">{transfersNote}</Txt></View>}
      stickySectionHeadersEnabled={false}
      initialNumToRender={14}
      maxToRenderPerBatch={12}
      windowSize={9}
    />
  );
}
