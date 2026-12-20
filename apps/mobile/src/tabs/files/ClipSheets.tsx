import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { clipMeta, clipSize, KIND_NAME } from "@vitals/app/features/clips/format.ts";
import type { Remote } from "@vitals/app/state/remote.ts";
import { routeOf, useConnection } from "@vitals/app/state/useVitals.ts";
import { type Clip, type ClipDestination, DROP_LIMITS } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { Image } from "expo-image";
import { type ComponentType, useEffect, useRef, useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Button, List, Note, Row, Segmented } from "../../kit/parts.tsx";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { type Batch, copyToPhone, imageUri, isFile, saveToFolder, saveToPhotos, sendBatch, shareClip } from "../../lib/clips.ts";
import { keepsGoing, macFolder, sendDrop, useFilesBlock } from "../../lib/drops.ts";
import { macIcon, send, useAccess, useMac } from "../../lib/remote.ts";
import { toast } from "../../kit/toast.tsx";

/** Monospace for clipboard text, where spacing and code matter. */
export const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

const whoTitle = (clip: Clip, me: string): string => {
  if (clip.deviceId === null) return `${KIND_NAME[clip.kind]} from your Mac`;
  return clip.deviceId === me ? `${KIND_NAME[clip.kind]} sent from this phone` : `${KIND_NAME[clip.kind]} sent from ${clip.source ?? "another phone"}`;
};

/** Text, shown as it was copied, on a quiet fill. */
function TextBlock({ text, lines, selectable = false }: { readonly text: string; readonly lines: number; readonly selectable?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.text, { backgroundColor: theme.surface2 }]}>
      <Txt variant="footnote" lines={lines} selectable={selectable} style={{ fontFamily: MONO }}>{text}</Txt>
    </View>
  );
}

/** Text and links show as text; images show their preview. */
function ClipHead({ clip }: { readonly clip: Clip }) {
  const theme = useTheme();
  const uri = imageUri(clip);
  if (clip.kind === "image" && uri !== null) return <Image source={uri} contentFit="contain" style={[styles.preview, { backgroundColor: theme.bg }]} accessibilityIgnoresInvertColors accessibilityLabel="Copied image" />;
  if (clip.kind !== "text" && clip.kind !== "link") return null;
  return <TextBlock text={clip.truncated ? `${clip.text ?? ""}…` : (clip.text ?? "")} lines={12} selectable />;
}

/** Runs a clip action after the sheet closes, and confirms it when it worked. */
const after = (run: () => Promise<boolean | void>, done?: string) => () => {
  sheet.close();
  void run().then((ok) => {
    if (ok !== false && done !== undefined) toast.show(done);
  });
};

interface ClipAction {
  readonly icon: IconName;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly needsOperate?: boolean;
  readonly danger?: boolean;
  readonly run: () => void;
}

/** Copy and open: text, links and images land on this phone; links open here or on your Mac. */
const takeActions = (remote: Remote, clip: Clip, mac: IconName): ReadonlyArray<ClipAction> => {
  const image = clip.kind === "image";
  const copy: ReadonlyArray<ClipAction> =
    clip.kind === "text" || clip.kind === "link" || image
      ? [{ icon: "copy", label: image ? "Copy image" : "Copy to this phone", run: after(() => copyToPhone(remote, clip), image ? "Image copied to this phone" : "Copied to this phone") }]
      : [];
  const url = clip.kind === "link" ? clip.text : null;
  if (url === null) return copy;
  return [
    ...copy,
    { icon: "link", label: "Open on this phone", run: after(() => Linking.openURL(url)) },
    { icon: mac, label: "Open on your Mac", needsOperate: true, run: after(() => send(remote, { _tag: "OpenUrl", url }, "Opened on your Mac")) },
  ];
};

/** Save and share: images to Photos, files to a folder, folders as a zip. */
const keepActions = (remote: Remote, clip: Clip): ReadonlyArray<ClipAction> => {
  const size = clipSize(clip) ?? undefined;
  const share: ClipAction = { icon: "export", label: "Share", detail: "To Drive, WhatsApp, any app", run: after(() => shareClip(remote, clip)) };
  switch (clip.kind) {
    case "image":
      return [{ icon: "downloadSimple", label: "Save to Photos", detail: size, run: after(() => saveToPhotos(remote, clip)) }, share];
    case "file":
      return [{ icon: "downloadSimple", label: "Save to this phone", detail: size === undefined ? "Pick a folder" : `${size} · pick a folder`, run: after(() => saveToFolder(remote, clip)) }, share];
    case "folder":
      return [{ icon: "downloadSimple", label: "Save as zip", detail: size, run: after(() => saveToFolder(remote, clip)) }, share];
    default:
      return [];
  }
};

/** History: put a phone-sent clip back on the Mac clipboard, pin, remove (with Undo). */
const historyActions = (remote: Remote, clip: Clip, mac: IconName): ReadonlyArray<ClipAction> => [
  ...(clip.deviceId === null
    ? []
    : [{ icon: mac, label: "Put on your Mac's clipboard again", needsOperate: true, run: after(async () => (await remote.clips.put([clip.id], "clipboard")) !== null, "On your Mac's clipboard") } satisfies ClipAction]),
  {
    icon: "pushPin",
    label: clip.pinned ? "Unpin" : "Pin",
    detail: clip.pinned ? "History cleanup can remove it again" : "Kept until you unpin it",
    run: after(() => remote.clips.pin(clip, !clip.pinned), clip.pinned ? "Unpinned" : "Pinned. History cleanup won't remove it."),
  },
  {
    icon: "trash",
    label: "Remove from history",
    detail: "Deletes it from your Mac's history too",
    danger: true,
    run: () => {
      sheet.close();
      const removed = remote.clips.remove(clip);
      // The Mac deletes it when the toast leaves, so Undo works for as long as it is on screen.
      toast.show("Removed from history", { action: "Undo", onAction: removed.undo, onExpire: removed.commit });
    },
  },
];

/**
 * One sheet for every clip. Actions depend on the kind: copy what can be copied, open links,
 * save images to Photos, save files and folders (as a zip), share, pin and remove.
 */
export const clipSheet = (clip: Clip): ComponentType =>
  function ClipSheet() {
    const remote = useRemote();
    const access = useAccess();
    const theme = useTheme();
    const mac = macIcon(useMac());
    const me = remote.credentials.deviceId;
    const actions = [...takeActions(remote, clip, mac), ...keepActions(remote, clip), ...historyActions(remote, clip, mac)];
    return (
      <>
        <SheetTitle title={whoTitle(clip, me)} detail={clipMeta(clip, me, Date.now())} />
        <ClipHead clip={clip} />
        <List>
          {actions.map((action) => (
            <Row
              key={action.label}
              icon={action.icon}
              iconTone={action.danger === true ? theme.error : undefined}
              title={action.label}
              titleTone={action.danger === true ? "error" : "text"}
              detail={action.detail}
              disabled={action.needsOperate === true && !access.operate}
              onPress={action.run}
            />
          ))}
        </List>
        <SheetActions>
          <SheetCancel />
        </SheetActions>
      </>
    );
  };

const DESTINATIONS: ReadonlyArray<{ readonly value: ClipDestination; readonly label: string }> = [
  { value: "clipboard", label: "Mac clipboard" },
  { value: "downloads", label: "Downloads" },
];

/** What is about to go: up to two image previews, a file line, or the text itself. */
function BatchPreview({ batch }: { readonly batch: Batch }) {
  const theme = useTheme();
  const files = batch.items.filter(isFile);
  const images = files.filter((item) => item.kind === "image").slice(0, 2);
  if (images.length > 0 && images.length === Math.min(2, batch.items.length)) {
    return (
      <View style={styles.previews}>
        {images.map((item) => (
          <Image key={item.uri} source={item.uri} contentFit="cover" style={[styles.previewHalf, { backgroundColor: theme.bg }]} accessibilityIgnoresInvertColors accessibilityLabel={item.name} />
        ))}
      </View>
    );
  }
  const first = batch.items[0];
  if (first !== undefined && !isFile(first)) return <TextBlock text={first.text} lines={8} />;
  return (
    <View style={styles.fileLine}>
      <Icon name="fileText" size={22} color={theme.text2} />
      <View style={styles.grow}>
        <Txt lines={1} middle>{batch.label}</Txt>
        {batch.bytes > 0 ? <Txt variant="footnote" tone="text3" tabular>{formatBytes(batch.bytes)}</Txt> : null}
      </View>
    </View>
  );
}

/**
 * "Send to your Mac": a preview, where it goes, and one button. Opened by the Photos, Files and
 * Folder rows and by sharing into Vitals. Files for Downloads go through Drop when the Mac and
 * this app support it; the Mac clipboard takes up to 50 MB. `onDone` runs once, after the send
 * ends or the sheet closes.
 */
export const sendSheet = (batch: Batch, onDone?: () => void): ComponentType =>
  function SendSheet() {
    const remote = useRemote();
    const access = useAccess();
    const via = useConnection(routeOf);
    const block = useFilesBlock();
    const fits = batch.bytes <= DROP_LIMITS.clipboardBytes;
    const [to, setTo] = useState<ClipDestination>(fits ? batch.to : "downloads");
    const sending = useRef(false);
    useEffect(
      () => () => {
        if (!sending.current) onDone?.();
      },
      [],
    );
    const drop = to === "downloads" && block === null && batch.items.length > 0 && batch.items.every(isFile);
    const go = () => {
      sending.current = true;
      sheet.close();
      void (drop ? sendDrop(remote, batch) : sendBatch(remote, batch, to)).finally(() => onDone?.());
    };
    const route = via === null ? "Goes when your Mac is back." : via === "lan" ? "Over Wi-Fi now." : "Over Tailscale now.";
    const foot = drop ? keepsGoing : `${route} If the connection drops, it picks up where it stopped.`;
    return (
      <>
        <SheetTitle title="Send to your Mac" detail={[batch.label, batch.bytes > 0 ? formatBytes(batch.bytes) : null, batch.from].filter((part) => part !== null).join(" · ")} />
        <BatchPreview batch={batch} />
        {access.operate && fits ? (
          <View style={styles.choose}>
            <Txt variant="label" tone="text2">Put it on</Txt>
            <Segmented options={DESTINATIONS} value={to} onChange={setTo} />
          </View>
        ) : null}
        {fits ? null : <Note>{`Too big for the clipboard. It goes to ${macFolder} on your Mac.`}</Note>}
        <Note>{access.operate ? foot : "This phone can only watch. Turn on control for it in Vitals on your Mac."}</Note>
        <SheetActions>
          <Button label="Send to Mac" icon="paperPlaneTilt" disabled={!access.operate} onPress={go} />
          <SheetCancel />
        </SheetActions>
      </>
    );
  };

const styles = StyleSheet.create({
  text: { borderRadius: radius.m, padding: 12, marginBottom: 8 },
  preview: { height: 180, borderRadius: radius.m, marginBottom: 8 },
  previews: { flexDirection: "row", gap: 8, marginBottom: 8 },
  previewHalf: { flex: 1, height: 140, borderRadius: radius.m },
  fileLine: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 8 },
  grow: { flex: 1, gap: 2 },
  choose: { gap: 8, paddingTop: 8 },
});
