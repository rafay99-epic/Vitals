import { LegendList } from "@legendapp/list/react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { type KindPage, mergeNewest } from "@vitals/app/state/files.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import type { FsEntry, FsRecentKind } from "@vitals/contracts";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated from "react-native-reanimated";

import { Away, Empty, useScrollEdge, Waiting } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { pinnedHeight, toast } from "../../kit/toast.tsx";
import { FRESH_MS, RECENT_PAGE, recentKey, recentSeen, seeRecent } from "../../lib/browseCache.ts";
import { useOnline } from "../../lib/drops.ts";
import type { FilesStackParams } from "../../navigation.ts";
import { EntryLine, EntryRow, isGallery, KIND_TITLE, PhotoTile, SeenLine, selectHeader, type Since, usePullRefresh, useSeenFade, useSelection, whereOf } from "./FsRows.tsx";
import { fileSheet, saveFiles } from "./FsSheets.tsx";
import { Reach } from "../../Reach.tsx";

type Props = NativeStackScreenProps<FilesStackParams, "Recent">;

type Paged =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly message: string }
  | { readonly _tag: "loaded"; readonly pages: ReadonlyArray<KindPage>; readonly busy: boolean; readonly since: Since | null };

/** What to show while asking again, or once asking failed: the remembered pages when there are some, current if just seen. */
const remembered = (key: string, failed: string | null = null): Paged => {
  const last = recentSeen.get(key);
  if (last !== undefined) return { _tag: "loaded", pages: last.pages, busy: false, since: failed === null && Date.now() - last.at < FRESH_MS ? null : { at: last.at, failed } };
  if (failed !== null) return { _tag: "failed", message: failed };
  return { _tag: "loading" };
};

const COLUMNS = 3;
const GAP = 4;
const EDGE = 16;
/** Room under the last row for the tab bar; the pinned dock adds its own height. */
const FOOT = 160;

const rowsOf = (entries: ReadonlyArray<FsEntry>, size: number): ReadonlyArray<ReadonlyArray<FsEntry>> =>
  Array.from({ length: Math.ceil(entries.length / size) }, (_, index) => entries.slice(index * size, (index + 1) * size));

/** Everything of one kind on a device, newest first and paged: a grid for pictures, a list for files. Select in the header, then Save. */
export function RecentScreen({ navigation, route }: Props) {
  const remote = useRemote();
  const theme = useTheme();
  const now = useNow(60_000);
  const pinned = useStore(pinnedHeight);
  const { width } = useWindowDimensions();
  const { kind, source } = route.params;
  const online = useOnline();
  const device = source.device ?? undefined;
  const gallery = isGallery(kind);
  const key = recentKey(kind, device);
  const [paged, setPaged] = useState<Paged>(() => remembered(key));
  const selection = useSelection();
  const [settled, setSettled] = useState(false);
  const [round, setRound] = useState(0);

  const loadFirst = useCallback((live: () => boolean) => {
    const kinds: ReadonlyArray<FsRecentKind> = kind === "images" ? ["screenshots", "photos"] : [kind];
    return Promise.all(kinds.map(async (item): Promise<KindPage | string> => {
      const outcome = await remote.files.recent(item, 0, RECENT_PAGE, device);
      return outcome.ok ? { kind: item, entries: outcome.value.entries, more: outcome.value.more } : outcome.message;
    })).then((results) => {
      if (!live()) return;
      setSettled(true);
      const pages = results.filter((result) => typeof result !== "string");
      const failure = results.find((result) => typeof result === "string");
      if (pages.length === 0) return setPaged(remembered(key, failure ?? "Nothing to show"));
      if (failure === undefined) seeRecent(key, pages);
      // A kind that didn't answer keeps what it showed, and says so, instead of vanishing from the grid.
      if (failure !== undefined) toast.show(`Some of these didn't load. ${failure}`, { tone: "bad" });
      setPaged((current) => {
        const kept = failure === undefined || current._tag !== "loaded" ? [] : current.pages.filter((page) => !pages.some((fresh) => fresh.kind === page.kind));
        return { _tag: "loaded", pages: [...pages, ...kept], busy: false, since: null };
      });
      remote.files.want(mergeNewest(pages).entries.slice(0, 30), device);
    });
  }, [remote, kind, device, key]);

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
    setPaged(remembered(key));
    void loadFirst(() => true);
  };
  // Pull to refresh asks for the newest page again over what shows; the list stays until the answer lands.
  const refreshControl = usePullRefresh(() => loadFirst(() => true));
  const { onScroll, edge } = useScrollEdge();

  const loadMore = () => {
    if (!settled || paged._tag !== "loaded" || paged.busy || paged.since !== null) return;
    const { behind } = mergeNewest(paged.pages);
    if (behind.size === 0) return;
    setPaged({ ...paged, busy: true });
    void Promise.all(
      paged.pages.map(async (page, index): Promise<KindPage> => {
        if (!behind.has(index)) return page;
        const outcome = await remote.files.recent(page.kind, page.entries.length, RECENT_PAGE, device);
        return outcome.ok ? { ...page, entries: [...page.entries, ...outcome.value.entries], more: outcome.value.more } : { ...page, more: false };
      }),
    ).then((pages) => setPaged((current) => (current._tag === "loaded" ? { _tag: "loaded", pages, busy: false, since: null } : current)));
  };

  const entries = paged._tag === "loaded" ? mergeNewest(paged.pages).entries : [];
  const since = paged._tag === "loaded" ? paged.since : null;
  const fade = useSeenFade(since !== null);
  const title = KIND_TITLE[kind];
  const canSelect = entries.length > 0;

  useLayoutEffect(() => {
    navigation.setOptions(selectHeader({ title, canSelect, selection, onSave: () => saveFiles(remote, [...selection.picked.values()], source, selection.stop) }));
  }, [navigation, remote, title, canSelect, selection, source]);

  const open = (entry: FsEntry) => (selection.selecting ? selection.toggle(entry) : navigation.push("Preview", { entry, source, parent: title, siblings: entries }));
  const showSheet = (entry: FsEntry) => sheet.open(fileSheet(entry, source));

  const onViewable = useCallback(
    ({ viewableItems }: { readonly viewableItems: ReadonlyArray<{ readonly item: ReadonlyArray<FsEntry> }> }) => remote.files.want(viewableItems.flatMap((token) => token.item), device),
    [remote, device],
  );

  const rows = rowsOf(entries, gallery ? COLUMNS : 1);
  const size = Math.floor((width - EDGE * 2 - GAP * (COLUMNS - 1)) / COLUMNS);
  // While the Mac can't be reached, a list with nothing remembered is one quiet line, not a wait or an error.
  const empty = !online && paged._tag !== "loaded" ? <Away what={title} /> : {
    loading: <Waiting key={round} onRetry={retry} />,
    failed: <Empty icon="warningCircle" title={`${title} didn't load`} detail={paged._tag === "failed" ? paged.message : undefined} action="Try again" onAction={retry} />,
    loaded: <Empty icon={gallery ? "image" : "fileText"} title={`No ${title.toLowerCase()} yet`} detail={`New ones on ${whereOf(source)} show here`} />,
  }[paged._tag];

  return (
    <View style={[styles.page, { backgroundColor: theme.bg }]}>
    <LegendList
      key={gallery ? "grid" : "list"}
      data={rows}
      keyExtractor={(row) => row[0]?.path ?? ""}
      renderItem={({ item, index }) =>
        gallery ? (
          <Animated.View style={[styles.gridRow, { height: size }, fade]}>
            {item.map((entry) => (
              <PhotoTile key={entry.path} entry={entry} device={source.device} size={size} selecting={selection.selecting} selected={selection.picked.has(entry.path)} onPress={open} onMore={showSheet} />
            ))}
          </Animated.View>
        ) : (
          <Animated.View style={fade}>
            {index > 0 ? <EntryLine /> : null}
            {item.map((entry) => (
              <EntryRow key={entry.path} entry={entry} device={source.device} now={now} selecting={selection.selecting} selected={selection.picked.has(entry.path)} onPress={open} onMore={showSheet} />
            ))}
          </Animated.View>
        )
      }
      extraData={selection}
      getFixedItemSize={() => (gallery ? size + GAP : undefined)}
      estimatedItemSize={gallery ? size + GAP : 56}
      recycleItems
      drawDistance={800}
      onEndReached={loadMore}
      onEndReachedThreshold={0.6}
      onViewableItemsChanged={onViewable}
      ListHeaderComponent={
        <View>
          <Reach />
          <SeenLine since={since} now={now} onRetry={retry} />
        </View>
      }
      ListEmptyComponent={empty}
      ListFooterComponent={<View style={{ height: FOOT + pinned }} />}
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
  content: { paddingHorizontal: EDGE, paddingTop: 8 },
  gridRow: { flexDirection: "row", gap: GAP, marginBottom: GAP },
});
