import type { NativeStackNavigationOptions, NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { FsSource } from "@vitals/app/state/files.ts";
import { type DeviceId, type FsEntry, FS_LIMITS } from "@vitals/contracts";
import { formatAmount } from "@vitals/app/features/clips/format.ts";
import { formatBytes } from "@vitals/shared";
import { useStore } from "@vitals/app/state/useStore.ts";
import { File } from "expo-file-system";
import { Image } from "expo-image";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlatList, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Button, Empty, Progress } from "../../kit/parts.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { cachedPreview, fetchPreview, openWith, previewKind, type PreviewKind, TOO_BIG } from "../../lib/preview.ts";
import type { FilesStackParams } from "../../navigation.ts";
import { ImageViewer } from "../../viewers/ImageViewer.tsx";
import { MarkdownViewer } from "../../viewers/MarkdownViewer.tsx";
import { MediaViewer } from "../../viewers/MediaViewer.tsx";
import { PdfViewer } from "../../viewers/PdfViewer.tsx";
import { SheetViewer } from "../../viewers/SheetViewer.tsx";
import { TextViewer } from "../../viewers/TextViewer.tsx";
import { ZipViewer } from "../../viewers/ZipViewer.tsx";
import { iconOf, useThumb, whereOf } from "./FsRows.tsx";
import { fileSheet, saveFiles } from "./FsSheets.tsx";
import { Reach } from "../../Reach.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { pinnedHeight, TAB_BAR } from "../../kit/toast.tsx";

type Props = NativeStackScreenProps<FilesStackParams, "Preview">;

const ios = Platform.OS === "ios";

/** Where the file is: not fetched (kinds only another app opens), coming over in chunks, here, or failed. */
type Copy =
  | { readonly _tag: "waiting" }
  | { readonly _tag: "fetching"; readonly done: number; readonly total: number }
  | { readonly _tag: "ready"; readonly file: File }
  | { readonly _tag: "failed"; readonly message: string };

/** Where a file starts out: already here, not needed yet, or to fetch. */
const copyOf = (entry: FsEntry, source: FsSource, local: string | undefined): Copy => {
  const here = local === undefined ? cachedPreview(entry, source) : new File(local);
  if (here !== null) return { _tag: "ready", file: here };
  return previewKind(entry.name) === "other" ? { _tag: "waiting" } : { _tag: "fetching", done: 0, total: entry.size };
};

/** `file:///a%20b` to `/a b`, for native code that wants a path. */
const pathOf = (uri: string): string => decodeURIComponent(uri.replace(/^file:\/\//, ""));

/** An icon button in the native header. */
function HeaderIcon({ icon, label, onPress }: { readonly icon: IconName; readonly label: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={10} android_ripple={{ color: theme.selected, borderless: true }} style={({ pressed }) => ({ opacity: pressed && ios ? 0.5 : 1, padding: 4 })}>
      <Icon name={icon} size={22} color={theme.text} />
    </Pressable>
  );
}

/** The header: the file's name, then one more button for the file sheet, or nothing when the sheet would be empty. */
const previewHeader = (title: string, onMore: (() => void) | null): NativeStackNavigationOptions => ({
  title,
  headerRight: () => (onMore === null ? null : <HeaderIcon icon="dotsThree" label="More" onPress={onMore} />),
});

/** What a viewer-less file shows: its icon, name and size, and the ways to open it elsewhere. */
function FileCard({ entry, onOpenWith, onSave }: { readonly entry: FsEntry; readonly onOpenWith: () => void; readonly onSave: (() => void) | null }) {
  const theme = useTheme();
  return (
    <View style={styles.center}>
      <Icon name={iconOf(entry)} size={48} color={theme.text2} />
      <Txt variant="title" align="center" lines={2}>{entry.name}</Txt>
      <Txt variant="footnote" tone="text3" tabular>{formatBytes(entry.size)}</Txt>
      <View style={styles.buttons}>
        {onSave === null ? null : <Button label="Save to phone" icon="downloadSimple" onPress={onSave} />}
        <Button type="secondary" label="Open with" icon="arrowSquareOut" onPress={onOpenWith} />
      </View>
    </View>
  );
}

/** Determinate progress while the file comes over: the thumbnail when there is one, a bar, and how much. */
function Fetching({ entry, device, done, total }: { readonly entry: FsEntry; readonly device: DeviceId | null; readonly done: number; readonly total: number }) {
  return (
    <View style={styles.center}>
      <FetchingThumb entry={entry} device={device} />
      <View style={styles.bar}>
        <Progress value={total === 0 ? 0 : done / total} />
      </View>
      <Txt variant="footnote" tone="text3" tabular>{formatAmount(done, total)}</Txt>
    </View>
  );
}

function FetchingThumb({ entry, device }: { readonly entry: FsEntry; readonly device: DeviceId | null }) {
  const theme = useTheme();
  const thumb = useThumb(entry, device);
  if (thumb !== null) return <Image source={thumb} contentFit="contain" transition={null} style={styles.thumb} accessibilityIgnoresInvertColors />;
  return <Icon name={iconOf(entry)} size={48} color={theme.text2} />;
}

/** A file beside the one showing, while it's swiped in: the picture when it's here, else its thumbnail or icon. */
function Peek({ entry, source }: { readonly entry: FsEntry; readonly source: FsSource }) {
  const cached = previewKind(entry.name) === "image" ? cachedPreview(entry, source) : null;
  if (cached !== null) return <Image source={cached.uri} contentFit="contain" transition={null} style={styles.body} accessibilityIgnoresInvertColors />;
  return (
    <View style={styles.center}>
      <FetchingThumb entry={entry} device={source.device} />
    </View>
  );
}

const pathKey = (entry: FsEntry): string => entry.path;

/** Viewers that scroll carry their own bottom space, so their last line can scroll clear of the tab bar. */
const SCROLLS: ReadonlySet<PreviewKind> = new Set(["pdf", "markdown", "sheet", "text", "zip"]);

/**
 * One file from the Mac or another phone, viewed right here: pictures, PDFs, Markdown, spreadsheets, text,
 * video and sound, and what's inside a zip. Swipe sideways for the files next to it. Only the file showing
 * comes over into this phone's cache; swiping away or leaving stops it. The header carries its name and one more
 * button for the file sheet (Open with, Open on your Mac, Save to phone); Mac files keep Save to phone pinned below.
 */
export function PreviewScreen({ navigation, route }: Props) {
  const remote = useRemote();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const pinned = useStore(pinnedHeight);
  const { entry: opened, source, parent, local, siblings } = route.params;
  const files = useMemo(() => (siblings?.some((item) => item.path === opened.path) === true ? siblings : [opened]), [siblings, opened]);
  const [start] = useState(() => Math.max(0, files.findIndex((item) => item.path === opened.path)));
  const [at, setAt] = useState(start);
  const entry = files[at] ?? opened;
  const kind = previewKind(entry.name);
  const [copy, setCopy] = useState<Copy>(() => copyOf(entry, source, local));
  /** A zoomed picture pans instead of swiping. */
  const [zoomed, setZoomed] = useState(false);
  const [page, setPage] = useState({ width: 0, height: 0 });
  /** Open with was tapped before the file was here: hand it over once it is. */
  const openAfter = useRef(false);
  const fetching = copy._tag === "fetching";

  const measure = (event: LayoutChangeEvent) => setPage({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height });
  const settle = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(1, page.width));
    const nextEntry = files[next];
    if (next === at || nextEntry === undefined) return;
    openAfter.current = false;
    setAt(next);
    setZoomed(false);
    setCopy(copyOf(nextEntry, source, undefined));
  };

  useEffect(() => {
    if (!fetching) return;
    let stopped = false;
    fetchPreview(remote, entry, source, (progress) => !stopped && setCopy({ _tag: "fetching", ...progress }), () => stopped)
      .then((file) => {
        if (stopped || file === null) return;
        setCopy({ _tag: "ready", file });
        if (openAfter.current) void openWith(file);
        openAfter.current = false;
      })
      .catch((cause: unknown) => !stopped && setCopy({ _tag: "failed", message: cause instanceof Error ? cause.message : "It didn't come over" }));
    return () => {
      stopped = true;
    };
  }, [fetching, remote, entry, source]);

  const save = local === undefined ? () => saveFiles(remote, [entry], source) : null;
  // A Mac file keeps Save to phone pinned under it; anywhere else it sits in the file card and the sheet.
  const pinnedSave = save !== null && source.device === null ? save : null;
  const cardSave = pinnedSave === null ? save : null;
  // Reads only the ready file and whether it's fetching, so progress ticks don't rebuild the header.
  const readyFile = copy._tag === "ready" ? copy.file : null;
  const openElsewhere = () => {
    if (readyFile !== null) return void openWith(readyFile);
    openAfter.current = true;
    if (!fetching) setCopy({ _tag: "fetching", done: 0, total: entry.size });
  };
  const openUnpacked = (inner: FsEntry, unpacked: File) => navigation.push("Preview", { entry: inner, source, parent: entry.name, local: unpacked.uri });

  const canOpenWith = kind !== "other" && entry.size <= FS_LIMITS.previewBytes;
  const inside = local !== undefined;
  const more = inside && !canOpenWith ? null : () => sheet.open(fileSheet(entry, source, { openWith: canOpenWith ? openElsewhere : null, inside }));
  useLayoutEffect(() => {
    navigation.setOptions(previewHeader(entry.name, more));
  }, [navigation, entry.name, more]);

  // The tab bar and any pinned strip sit over the bottom of the page on both platforms: everything ends above them.
  const clear = insets.bottom + TAB_BAR + pinned;
  const below = pinnedSave === null ? clear : 0;
  const bottom = below + 16;
  const scrolls = copy._tag === "ready" && SCROLLS.has(kind);
  const body = (() => {
    if (copy._tag === "failed") {
      const canRetry = copy.message !== TOO_BIG && save !== null;
      return (
        <View style={styles.center}>
          <Empty icon="warningCircle" title="Can't preview this" detail={copy.message} {...(canRetry ? { action: "Try again", onAction: () => setCopy({ _tag: "fetching", done: 0, total: entry.size }) } : {})} />
          {copy.message === TOO_BIG && cardSave !== null ? <View style={styles.buttons}><Button label="Save to phone" icon="downloadSimple" onPress={cardSave} /></View> : null}
        </View>
      );
    }
    if (copy._tag === "fetching") return <Fetching entry={entry} device={source.device} done={copy.done} total={copy.total} />;
    if (copy._tag === "waiting" || kind === "other") return <FileCard entry={entry} onOpenWith={openElsewhere} onSave={cardSave} />;
    switch (kind) {
      case "image":
        return <ImageViewer uri={copy.file.uri} onZoom={setZoomed} />;
      case "pdf":
        return <PdfViewer path={pathOf(copy.file.uri)} bottom={bottom} />;
      case "markdown":
        return <MarkdownViewer file={copy.file} bottom={bottom} />;
      case "sheet":
        return <SheetViewer file={copy.file} bottom={bottom} />;
      case "text":
        return <TextViewer file={copy.file} bottom={bottom} />;
      case "video":
      case "audio":
        return <MediaViewer uri={copy.file.uri} sound={kind === "audio"} />;
      case "zip":
        return <ZipViewer file={copy.file} bottom={bottom} onOpen={openUnpacked} />;
    }
  })();

  const from = local === undefined ? `On ${whereOf(source)}` : `In ${parent}`;
  return (
    <View style={[styles.body, { backgroundColor: theme.bg }]}>
      {local === undefined && copy._tag !== "ready" ? (
        <View style={styles.reach}>
          <Reach />
        </View>
      ) : null}
      <View style={styles.body} onLayout={measure}>
        {page.width === 0 ? null : (
          <FlatList
            data={files}
            keyExtractor={pathKey}
            horizontal
            pagingEnabled
            scrollEnabled={files.length > 1 && !zoomed}
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={start}
            getItemLayout={(_, index) => ({ length: page.width, offset: page.width * index, index })}
            initialNumToRender={1}
            maxToRenderPerBatch={2}
            windowSize={3}
            extraData={body}
            onMomentumScrollEnd={settle}
            renderItem={({ item, index }) => (
              // The size line rides with its page, so it always swipes, even over a sheet that scrolls sideways.
              <View style={page}>
                <View style={styles.meta}>
                  <Txt variant="footnote" tone="text3" lines={1} tabular>{`${formatBytes(item.size)} · ${from}`}</Txt>
                </View>
                <View style={[styles.body, { paddingBottom: index === at && scrolls ? 0 : below }]}>{index === at ? body : <Peek entry={item} source={source} />}</View>
              </View>
            )}
          />
        )}
      </View>
      {pinnedSave === null ? null : (
        <View style={[styles.saveBar, { paddingBottom: 12 + clear }]}>
          <Button label="Save to phone" icon="downloadSimple" onPress={pinnedSave} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  meta: { paddingHorizontal: 16, paddingBottom: 8 },
  reach: { paddingHorizontal: 16 },
  body: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16 },
  buttons: { alignSelf: "stretch", gap: 8, marginTop: 16 },
  thumb: { width: 160, height: 160, borderRadius: radius.m },
  bar: { alignSelf: "stretch", marginTop: 8 },
  saveBar: { paddingHorizontal: 16, paddingTop: 8 },
});
