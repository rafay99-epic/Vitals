import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { clipAge } from "@vitals/app/features/clips/format.ts";
import { type FsSource, hasPreview, thumbKey } from "@vitals/app/state/files.ts";
import { useSelect } from "@vitals/app/state/useStore.ts";
import type { DeviceId, FsEntry, FsRecentKind } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { Image } from "expo-image";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Hairline } from "../../kit/parts.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { fileKind } from "../../lib/drops.ts";

export type ShownKind = FsRecentKind | "images";

export const KIND_TITLE: Readonly<Record<ShownKind, string>> = { photos: "Photos", screenshots: "Screenshots", downloads: "Downloads", documents: "Documents", images: "Images" };

/** Photos and screenshots show as pictures; downloads and documents as rows. */
export const isGallery = (kind: ShownKind): boolean => kind !== "downloads" && kind !== "documents";

/** Pictures go in a grid inside folders; everything else is a row. */
export const isPicture = (entry: FsEntry): boolean => entry.kind === "file" && fileKind(entry.name, null) === "image";

export const isFolder = (entry: FsEntry): boolean => entry.kind === "folder" || entry.kind === "link";

/** "your Mac", or the phone's name. */
export const whereOf = (source: FsSource): string => (source.device === null ? "your Mac" : source.name);

/** "Report.pdf", or "3 files". */
export const whatOf = (entries: ReadonlyArray<FsEntry>): string => (entries.length === 1 ? (entries[0]?.name ?? "1 file") : `${String(entries.length)} files`);

const EXTENSIONS: ReadonlyArray<readonly [RegExp, IconName]> = [
  [/\.(jpe?g|png|gif|heic|heif|webp|tiff?|bmp|svg|psd)$/i, "image"],
  [/\.(mov|mp4|m4v|avi|mkv|webm)$/i, "monitorPlay"],
  [/\.(mp3|m4a|aac|wav|flac|aiff?)$/i, "speakerHigh"],
  [/\.apk$/i, "appWindow"],
  [/\.(zip|xip|dmg|tar|gz|7z|rar|pkg)$/i, "hardDrives"],
];

/** The kind icon for an entry without a thumbnail. */
export const iconOf = (entry: FsEntry): IconName => {
  if (entry.kind === "folder") return "folderSimple";
  if (entry.kind === "package") return "appWindow";
  if (entry.kind === "link") return "link";
  return EXTENSIONS.find(([pattern]) => pattern.test(entry.name))?.[1] ?? "fileText";
};

const metaOf = (entry: FsEntry, now: number): string =>
  entry.kind === "folder" ? clipAge(entry.modifiedAt, now) : [entry.kind === "package" ? "Package" : formatBytes(entry.size), clipAge(entry.modifiedAt, now)].join(" · ");

/** The thumbnail for an entry on the Mac or on `device`, once fetched. */
export const useThumb = (entry: FsEntry, device: DeviceId | null): string | null => {
  const thumbs = useRemote().files.thumbs;
  const key = thumbKey(entry, device ?? undefined);
  const select = useCallback((map: ReadonlyMap<string, string | null>) => map.get(key) ?? null, [key]);
  return useSelect(thumbs, select);
};

const THUMB = 36;
const ICON = 22;
const GAP = 14;

/**
 * Where a row's text starts: past a thumbnail for files that can have one, so the text doesn't jump when it lands,
 * else past a bare icon, like a kit `Row`.
 */
const leadOf = (entry: FsEntry): number => (hasPreview(entry) ? THUMB : ICON);

/**
 * The entry's thumbnail on a rounded tile, or its bare kind icon while there is none. Subscribes to its own
 * thumbnail only, so one arriving re-renders just this.
 */
function FsThumb({ entry, device, square = false, dim = false }: { readonly entry: FsEntry; readonly device: DeviceId | null; readonly square?: boolean; readonly dim?: boolean }) {
  const theme = useTheme();
  const uri = useThumb(entry, device);
  if (uri !== null) return <Image source={uri} recyclingKey={entry.path} cachePolicy="memory" transition={THUMB_FADE} style={[square ? styles.square : styles.thumb, { backgroundColor: theme.surface }, dim ? styles.dim : null]} accessibilityIgnoresInvertColors />;
  if (square) {
    return (
      <View style={[styles.square, styles.center, { backgroundColor: theme.surface }, dim ? styles.dim : null]}>
        <Icon name={iconOf(entry)} size={28} color={theme.text2} />
      </View>
    );
  }
  return (
    <View style={[styles.slot, { width: leadOf(entry) }]}>
      <Icon name={iconOf(entry)} size={ICON} color={theme.text2} />
    </View>
  );
}

/** A round check while selecting: filled in the brand when picked, an empty ring otherwise. `overlay` sits on a picture. */
function Check({ on, overlay = false }: { readonly on: boolean; readonly overlay?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.check, on ? { backgroundColor: theme.brand } : { borderWidth: 2, borderColor: overlay ? theme.knob : theme.ring, backgroundColor: overlay ? theme.scrim : "transparent" }]}>
      {on ? <Icon name="check" size={14} color={theme.textInverted} /> : null}
    </View>
  );
}

/** One file or folder: thumbnail, name, size and age. Files show a check while selecting. Long press opens the file's sheet. */
export const EntryRow = memo(function EntryRow({
  entry,
  device,
  now,
  selecting = false,
  selected = false,
  onPress,
  onLongPress,
}: {
  readonly entry: FsEntry;
  readonly device: DeviceId | null;
  readonly now: number;
  readonly selecting?: boolean;
  readonly selected?: boolean;
  readonly onPress: (entry: FsEntry) => void;
  readonly onLongPress?: ((entry: FsEntry) => void) | undefined;
}) {
  const theme = useTheme();
  const meta = metaOf(entry, now);
  const folder = isFolder(entry);
  return (
    <Pressable
      onPress={() => onPress(entry)}
      onLongPress={onLongPress === undefined || folder ? undefined : () => onLongPress(entry)}
      accessibilityRole="button"
      accessibilityLabel={`${entry.name}, ${meta}`}
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed || selected ? theme.surface : "transparent" }]}
    >
      <FsThumb entry={entry} device={device} />
      <View style={styles.text}>
        <Txt lines={1} middle>{entry.name}</Txt>
        <Txt variant="footnote" tone="text3" lines={1} tabular>{meta}</Txt>
      </View>
      {folder ? <Icon name="caretRight" size={16} color={theme.text3} /> : selecting ? <Check on={selected} /> : null}
    </Pressable>
  );
});

/** A square photo or screenshot, for strips and grids. Long press opens the file's sheet. */
export const PhotoTile = memo(function PhotoTile({
  entry,
  device,
  size,
  selecting = false,
  selected = false,
  onPress,
  onLongPress,
}: {
  readonly entry: FsEntry;
  readonly device: DeviceId | null;
  readonly size: number;
  readonly selecting?: boolean;
  readonly selected?: boolean;
  readonly onPress: (entry: FsEntry) => void;
  readonly onLongPress?: ((entry: FsEntry) => void) | undefined;
}) {
  return (
    <Pressable
      onPress={() => onPress(entry)}
      onLongPress={onLongPress === undefined ? undefined : () => onLongPress(entry)}
      accessibilityRole="button"
      accessibilityLabel={entry.name}
      accessibilityState={{ selected }}
      style={({ pressed }) => ({ width: size, height: size, opacity: pressed ? 0.7 : 1 })}
    >
      <FsThumb entry={entry} device={device} square dim={selected} />
      {selecting ? (
        <View style={styles.squareCheck}>
          <Check on={selected} overlay />
        </View>
      ) : null}
    </Pressable>
  );
});

/** A hairline above an entry row, starting where that row's text does. */
export function EntryLine({ below }: { readonly below: FsEntry }) {
  return <Hairline inset={leadOf(below) + GAP} />;
}

/** Picking files in a list. The result only changes when the selection does, so it can feed the native header. */
export const useSelection = () => {
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlyMap<string, FsEntry>>(new Map());
  const toggle = useCallback(
    (entry: FsEntry) =>
      setPicked((current) => {
        const next = new Map(current);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.set(entry.path, entry);
        return next;
      }),
    [],
  );
  const stop = useCallback(() => {
    setSelecting(false);
    setPicked(new Map());
  }, []);
  const start = useCallback(() => setSelecting(true), []);
  return useMemo(() => ({ selecting, picked, toggle, stop, start }), [selecting, picked, toggle, stop, start]);
};

type Selection = ReturnType<typeof useSelection>;

/** A text button in the native header, in the brand. */
function HeaderButton({ label, onPress, disabled = false }: { readonly label: string; readonly onPress: () => void; readonly disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }} hitSlop={12} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1, paddingHorizontal: 4 })}>
      <Txt variant="label" tone={disabled ? "textDisabled" : "brandText"}>{label}</Txt>
    </Pressable>
  );
}

/**
 * The native header while a list can select: its title and Select, or while selecting, how many are picked,
 * Save and Done. Folder and Recent share it, so selecting looks the same in both.
 */
export const selectHeader = ({ title, canSelect, selection, onSave }: { readonly title: string; readonly canSelect: boolean; readonly selection: Selection; readonly onSave: () => void }): NativeStackNavigationOptions => {
  const count = selection.picked.size;
  if (!selection.selecting) return { title, headerRight: () => (canSelect ? <HeaderButton label="Select" onPress={selection.start} /> : null) };
  return {
    title: count === 0 ? "Select files" : `${String(count)} selected`,
    headerRight: () => (
      <View style={styles.headerButtons}>
        <HeaderButton label="Save" disabled={count === 0} onPress={onSave} />
        <HeaderButton label="Done" onPress={selection.stop} />
      </View>
    ),
  };
};

/** A page shown from the last visit while the device is asked again: when it was seen, and why asking failed, if it did. */
export interface Since {
  readonly at: number;
  readonly failed: string | null;
}

const STALE_OPACITY = 0.45;
const SEEN_FADE_MS = 320;
const THUMB_FADE = { duration: 200 } as const;
const fadeCurve = Easing.out(Easing.cubic);

/** Dims a remembered page and brings it to full strength once, when the fresh one lands. */
export const useSeenFade = (stale: boolean) => {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(stale ? STALE_OPACITY : 1);
  useEffect(() => {
    opacity.set(withTiming(stale ? STALE_OPACITY : 1, { duration: reduced ? 0 : SEEN_FADE_MS, easing: fadeCurve }));
  }, [opacity, stale, reduced]);
  return useAnimatedStyle(() => ({ opacity: opacity.get() }));
};

/** The age mid-sentence: "From just now", "From 5 min ago", "From yesterday", "From Dec 3". */
const agoOf = (at: number, now: number): string => {
  const age = clipAge(at, now);
  return age === "Just now" || age === "Yesterday" ? age.toLowerCase() : age;
};

/** Above a remembered page: its age and that it's updating, or why the device didn't answer and Try again. */
export function SeenLine({ since, now, onRetry }: { readonly since: Since | null; readonly now: number; readonly onRetry: () => void }) {
  if (since === null) return null;
  return (
    <View style={styles.seen}>
      <View style={styles.text}>
        <Txt variant="footnote" tone={since.failed === null ? "text3" : "warning"} lines={2}>
          {since.failed === null ? `From ${agoOf(since.at, now)} · updating` : `From ${agoOf(since.at, now)} · ${since.failed}`}
        </Txt>
      </View>
      {since.failed === null ? null : <HeaderButton label="Try again" onPress={onRetry} />}
    </View>
  );
}

const GHOST_TILES = 12;
const GHOST_ROWS = 8;

/** Where the first page will land, before it has: grey squares for pictures, grey rows for files. Never animates. */
export function Ghost({ gallery, size, gap }: { readonly gallery: boolean; readonly size: number; readonly gap: number }) {
  const theme = useTheme();
  if (!gallery) {
    return (
      <View accessible accessibilityLabel="Loading">
        {Array.from({ length: GHOST_ROWS }, (_, index) => (
          <View key={index} style={styles.row}>
            <View style={[styles.thumb, { backgroundColor: theme.surface }]} />
            <View style={[styles.ghostLine, { backgroundColor: theme.surface }]} />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View accessible accessibilityLabel="Loading" style={[styles.ghostGrid, { gap }]}>
      {Array.from({ length: GHOST_TILES }, (_, index) => (
        <View key={index} style={{ width: size, height: size, borderRadius: radius.s, backgroundColor: theme.surface }} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: GAP, minHeight: 56, paddingVertical: 10, marginHorizontal: -16, paddingHorizontal: 16 },
  text: { flex: 1, gap: 2 },
  thumb: { width: THUMB, height: THUMB, borderRadius: radius.s },
  square: { width: "100%", height: "100%", borderRadius: radius.s },
  center: { alignItems: "center", justifyContent: "center" },
  slot: { alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.6 },
  squareCheck: { position: "absolute", top: 6, right: 6 },
  check: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  headerButtons: { flexDirection: "row", alignItems: "center", gap: 16 },
  seen: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  ghostLine: { flex: 1, height: 12, borderRadius: 6, maxWidth: "60%" },
  ghostGrid: { flexDirection: "row", flexWrap: "wrap" },
});
