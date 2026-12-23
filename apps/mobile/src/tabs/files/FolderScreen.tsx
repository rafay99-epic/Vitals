import { LegendList } from "@legendapp/list/react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { FILES_PAGE } from "@vitals/app/state/files.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import type { FsEntry } from "@vitals/contracts";
import { Fragment, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated from "react-native-reanimated";

import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Away, Empty, Note, Row, useScrollEdge, Waiting } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { FRESH_MS, folderKey, folderSeen, seeFolder } from "../../lib/browseCache.ts";
import { pickFiles } from "../../lib/clips.ts";
import { sendDrop, sendNote, useOnline } from "../../lib/drops.ts";
import { useAccess } from "../../lib/remote.ts";
import type { FilesStackParams } from "../../navigation.ts";
import { pinnedHeight, toast } from "../../kit/toast.tsx";
import { EntryLine, EntryRow, isFolder, isPicture, PhotoTile, SeenLine, selectHeader, type Since, usePullRefresh, useSeenFade, useSelection } from "./FsRows.tsx";
import { fileSheet, saveFiles } from "./FsSheets.tsx";
import { Reach } from "../../Reach.tsx";

type Props = NativeStackScreenProps<FilesStackParams, "Folder">;

/** A list line: one folder or file, or a row of three pictures. */
type Line = { readonly _tag: "entry"; readonly entry: FsEntry } | { readonly _tag: "pictures"; readonly entries: ReadonlyArray<FsEntry> };

type Listing =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly message: string }
  | { readonly _tag: "loaded"; readonly count: number; readonly lines: ReadonlyArray<Line>; readonly total: number; readonly busy: boolean; readonly since: Since | null };

/** What to show while asking again, or once asking failed: the remembered page when there is one, current if just seen. */
const remembered = (key: string, failed: string | null = null): Listing => {
  const last = folderSeen.get(key);
  if (last !== undefined) return { _tag: "loaded", count: last.entries.length, lines: linesOf(last.entries), total: last.total, busy: false, since: failed === null && Date.now() - last.at < FRESH_MS ? null : { at: last.at, failed } };
  if (failed !== null) return { _tag: "failed", message: failed };
  return { _tag: "loading" };
};

const COLUMNS = 3;
/** Taller and wider targets for the small crumb links: 12 a side makes even "Mac" 48 dp wide, and the 10 dp gaps keep each clear of the next crumb. */
const CRUMB_SLOP = { top: 15, bottom: 15, left: 12, right: 12 } as const;
const GAP = 4;
const EDGE = 16;
/** Room under the last row for the tab bar; the pinned dock adds its own height. */
const FOOT = 160;

/**
 * One page as lines: folders first, then pictures three to a row, then every other file. Pages only ever
 * add lines below, so a page landing never moves what's already on screen.
 */
const linesOf = (entries: ReadonlyArray<FsEntry>): ReadonlyArray<Line> => {
  const pictures = entries.filter(isPicture);
  return [
    ...entries.filter(isFolder).map((entry): Line => ({ _tag: "entry", entry })),
    ...Array.from({ length: Math.ceil(pictures.length / COLUMNS) }, (_, index): Line => ({ _tag: "pictures", entries: pictures.slice(index * COLUMNS, (index + 1) * COLUMNS) })),
    ...entries.filter((entry) => !isFolder(entry) && !isPicture(entry)).map((entry): Line => ({ _tag: "entry", entry })),
  ];
};

/** The files in a page, in the order they show: pictures, then everything else. */
const filesOf = (lines: ReadonlyArray<Line>): ReadonlyArray<FsEntry> => lines.flatMap((line) => (line._tag === "pictures" ? line.entries : isFolder(line.entry) ? [] : [line.entry]));

const keyOf = (line: Line): string => (line._tag === "entry" ? line.entry.path : `pictures:${line.entries[0]?.path ?? ""}`);

const typeOf = (line: Line): Line["_tag"] => line._tag;

/** The path above a folder, from the first level down, hidden while selecting. Each part goes back to that folder; the first goes back to the device's page. */
function Crumbs({ parts, onPick }: { readonly parts: ReadonlyArray<string>; readonly onPick: (index: number) => void }) {
  const theme = useTheme();
  return (
    <View style={styles.crumbs}>
      {parts.map((part, index) => {
        const last = index === parts.length - 1;
        return (
          <Fragment key={parts.slice(0, index + 1).join("/")}>
            {index > 0 ? <Icon name="caretRight" size={12} color={theme.text3} /> : null}
            {last ? (
              <Txt variant="footnote" lines={1}>{part}</Txt>
            ) : (
              <Pressable onPress={() => onPick(index)} accessibilityRole="button" accessibilityLabel={`Go to ${part}`} hitSlop={CRUMB_SLOP}>
                <Txt variant="footnote" tone="brandText" lines={1}>{part}</Txt>
              </Pressable>
            )}
          </Fragment>
        );
      })}
    </View>
  );
}

/** Nothing to show yet: waiting for the device, why it failed, or one quiet line while the Mac can't be reached. */
function EmptyFolder({ listing, onRetry }: { readonly listing: Listing; readonly onRetry: () => void }) {
  const online = useOnline();
  if (!online && listing._tag !== "loaded") return <Away what="Files" />;
  if (listing._tag === "loading") return <Waiting onRetry={onRetry} />;
  if (listing._tag === "failed") return <Empty icon="warningCircle" title="This folder didn't load" detail={listing.message} action="Try again" onAction={onRetry} />;
  return <Empty icon="folderSimple" title="Empty" />;
}

/** A folder on the Mac or a phone, as deep as it goes. Select in the header, then Save. */
export function FolderScreen({ navigation, route }: Props) {
  const remote = useRemote();
  const access = useAccess();
  const theme = useTheme();
  const now = useNow(60_000);
  const pinned = useStore(pinnedHeight);
  const { width } = useWindowDimensions();
  const { path, source, trail } = route.params;
  const device = source.device ?? undefined;
  const title = trail.at(-1) ?? source.name;
  const key = folderKey(path, device);
  const [listing, setListing] = useState<Listing>(() => remembered(key));
  const selection = useSelection();
  const [settled, setSettled] = useState(false);
  const [round, setRound] = useState(0);

  const loadFirst = useCallback((live: () => boolean) =>
    remote.files.list(path, "name", 0, device).then((outcome) => {
      if (!live()) return;
      setSettled(true);
      if (!outcome.ok) return setListing(remembered(key, outcome.message));
      seeFolder(key, outcome.value.entries, outcome.value.total);
      setListing({ _tag: "loaded", count: outcome.value.entries.length, lines: linesOf(outcome.value.entries), total: outcome.value.total, busy: false, since: null });
      remote.files.want([...outcome.value.entries.filter(isPicture).slice(0, 24), ...outcome.value.entries.filter((entry) => !isPicture(entry)).slice(0, 24)], device);
    }), [remote, path, device, key]);

  useEffect(() => {
    let live = true;
    void loadFirst(() => live);
    return () => {
      live = false;
    };
  }, [loadFirst]);

  const retry = () => {
    setRound((current) => current + 1);
    setSettled(false);
    setListing(remembered(key));
    void loadFirst(() => true);
  };
  // Pull to refresh asks for the first page again over what shows; the list stays until the answer lands.
  const refreshControl = usePullRefresh(() => loadFirst(() => true));
  const { onScroll, edge } = useScrollEdge();

  const loadMore = () => {
    if (!settled || listing._tag !== "loaded" || listing.busy || listing.since !== null || listing.count >= listing.total) return;
    const offset = listing.count;
    setListing({ ...listing, busy: true });
    void remote.files.list(path, "name", offset, device).then((outcome) => {
      setListing((current) => {
        if (current._tag !== "loaded" || current.count !== offset) return current;
        if (!outcome.ok || outcome.value.entries.length === 0) return { ...current, busy: false, total: offset };
        return { _tag: "loaded", count: offset + outcome.value.entries.length, lines: [...current.lines, ...linesOf(outcome.value.entries)], total: outcome.value.total, busy: false, since: null };
      });
    });
  };

  const lines = listing._tag === "loaded" ? listing.lines : [];
  const since = listing._tag === "loaded" ? listing.since : null;
  const fade = useSeenFade(since !== null);
  const hasFiles = lines.some((line) => line._tag === "pictures" || !isFolder(line.entry));

  useLayoutEffect(() => {
    navigation.setOptions(selectHeader({ title, canSelect: hasFiles, selection, onSave: () => saveFiles(remote, [...selection.picked.values()], source, selection.stop) }));
  }, [navigation, remote, title, hasFiles, selection, source]);

  const open = (entry: FsEntry) => {
    if (isFolder(entry)) navigation.push("Folder", { path: entry.path, source, trail: [...trail, entry.name] });
    else if (selection.selecting) selection.toggle(entry);
    else navigation.push("Preview", { entry, source, parent: title, siblings: filesOf(lines) });
  };

  const showSheet = (entry: FsEntry) => sheet.open(fileSheet(entry, source));

  const putHere = async () => {
    const batch = await pickFiles();
    if (batch === null) return;
    const sent = await sendDrop(remote, batch, { dest: path });
    if (sent !== null) toast.show(sendNote(sent, batch.label, `${title} on your Mac`));
  };

  const onViewable = useCallback(
    ({ viewableItems }: { readonly viewableItems: ReadonlyArray<{ readonly item: Line }> }) =>
      remote.files.want(
        viewableItems.flatMap((token) => (token.item._tag === "entry" ? [token.item.entry] : token.item.entries)),
        device,
      ),
    [remote, device],
  );

  const size = Math.floor((width - EDGE * 2 - GAP * (COLUMNS - 1)) / COLUMNS);
  const crumbs = [source.name, ...trail];

  const header = (
    <View>
      <Reach />
      {trail.length > 0 && !selection.selecting ? <Crumbs parts={crumbs} onPick={(index) => navigation.pop(crumbs.length - 1 - index)} /> : null}
      <SeenLine since={since} now={now} onRetry={retry} />
    </View>
  );

  const footer = (
    <View style={[styles.footer, { paddingBottom: FOOT + pinned }]}>
      {listing._tag === "loaded" && listing.total > FILES_PAGE ? <Note>{`${listing.total.toLocaleString()} items`}</Note> : null}
      {access.change && source.device === null && listing._tag === "loaded" && !selection.selecting ? (
        <Row icon="plus" title="Send files here" detail={`From this phone into ${title}`} onPress={() => void putHere()} wide />
      ) : null}
    </View>
  );

  return (
    <View style={[styles.page, { backgroundColor: theme.bg }]}>
    <LegendList
      data={lines}
      keyExtractor={keyOf}
      getItemType={typeOf}
      getFixedItemSize={(line) => (line._tag === "pictures" ? size + GAP : undefined)}
      renderItem={({ item, index }) =>
        item._tag === "entry" ? (
          <Animated.View style={fade}>
            {lines[index - 1]?._tag === "entry" ? <EntryLine /> : null}
            <EntryRow entry={item.entry} device={source.device} now={now} selecting={selection.selecting} selected={selection.picked.has(item.entry.path)} onPress={open} onMore={showSheet} />
          </Animated.View>
        ) : (
          <Animated.View style={[styles.gridRow, { height: size }, fade]}>
            {item.entries.map((entry) => (
              <PhotoTile key={entry.path} entry={entry} device={source.device} size={size} selecting={selection.selecting} selected={selection.picked.has(entry.path)} onPress={open} onMore={showSheet} />
            ))}
          </Animated.View>
        )
      }
      extraData={selection}
      estimatedItemSize={56}
      recycleItems
      drawDistance={600}
      onEndReached={loadMore}
      onEndReachedThreshold={0.6}
      onViewableItemsChanged={onViewable}
      ListHeaderComponent={header}
      ListEmptyComponent={<EmptyFolder key={round} listing={listing} onRetry={retry} />}
      ListFooterComponent={footer}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      style={{ flex: 1, backgroundColor: theme.bg }}
      refreshControl={refreshControl}
      onScroll={onScroll}
      scrollEventThrottle={64}
    />
    {edge}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: EDGE },
  crumbs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, paddingTop: 4, paddingBottom: 8 },
  footer: { paddingTop: 8 },
  gridRow: { flexDirection: "row", gap: GAP, marginVertical: GAP / 2 },
});
