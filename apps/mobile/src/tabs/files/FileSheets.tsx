import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { clipAge } from "@vitals/app/features/clips/format.ts";
import type { SavedFile, SentDrop } from "@vitals/app/state/drops.ts";
import { formatBytes } from "@vitals/shared";
import { Image } from "expo-image";
import type { ComponentType } from "react";
import { StyleSheet, View } from "react-native";

import { Banner, List, Row } from "../../kit/parts.tsx";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { canInstallApps, fileKind, installSaved, KIND_NAME, openSaved, saveSavedToPhotos, savedTo, shareSaved } from "../../lib/drops.ts";
import { toast } from "../../kit/toast.tsx";

const after = (run: () => Promise<void>) => () => {
  sheet.close();
  void run();
};

/** A file this phone received: preview, install for apps, save, open, share, or drop it from the list. */
export const receivedSheet = (file: SavedFile): ComponentType =>
  function ReceivedSheet() {
    const remote = useRemote();
    const theme = useTheme();
    const kind = fileKind(file.name, file.mime);
    const media = kind === "image" || kind === "video";
    const remove = () => {
      sheet.close();
      toast.show("Removed from the list. The file stays saved.", { action: "Undo", onAction: remote.drops.forgetReceived(file.id) });
    };
    return (
      <>
        <SheetTitle title={file.name} detail={[KIND_NAME[kind], formatBytes(file.size), "from your Mac", clipAge(file.at, Date.now())].join(" · ")} />
        {kind === "image" && file.uri !== null ? <Image source={file.uri} contentFit="contain" style={[styles.preview, { backgroundColor: theme.bg }]} accessibilityIgnoresInvertColors accessibilityLabel={file.name} /> : null}
        {kind === "apk" ? (
          <View style={styles.warn}>
            <Banner icon="warningCircle" tone="warning" title="This is an app" detail={canInstallApps ? "Only install apps you trust. It came from your Mac." : "This phone can't install it from Vitals. It's saved as a file."} />
          </View>
        ) : null}
        <List>
          {kind === "apk" && canInstallApps ? <Row icon="appWindow" title="Install" detail="Opens Android's installer" onPress={after(() => installSaved(file))} /> : null}
          {media ? <Row icon="downloadSimple" title="Save to Photos" onPress={after(() => saveSavedToPhotos(file))} /> : null}
          <Row icon="folderSimple" title="Open" detail={savedTo} onPress={after(() => openSaved(file))} />
          <Row icon="export" title="Share" detail="To Drive, WhatsApp, any app" onPress={after(() => shareSaved(file))} />
          <Row icon="trash" iconTone={theme.error} title="Remove from this list" titleTone="error" detail="The file stays saved" onPress={remove} />
        </List>
        <SheetActions>
          <SheetCancel label="Close" />
        </SheetActions>
      </>
    );
  };

/** A send from this phone: where it landed, and dropping it from the list. */
export const sentSheet = (drop: SentDrop): ComponentType =>
  function SentSheet() {
    const remote = useRemote();
    const theme = useTheme();
    const remove = () => {
      sheet.close();
      toast.show("Removed from the list. It stays where it landed.", { action: "Undo", onAction: remote.drops.forgetSent(drop.id) });
    };
    const what = drop.files === 1 ? KIND_NAME[fileKind(drop.label, drop.mime)] : `${String(drop.files)} files`;
    // Sends can land in a Mac folder or on another phone, and the list doesn't keep which, so it only says it was sent.
    return (
      <>
        <SheetTitle title={drop.label} detail={[what, formatBytes(drop.bytes), "Sent", clipAge(drop.at, Date.now())].join(" · ")} />
        <List>
          <Row icon="trash" iconTone={theme.error} title="Remove from this list" titleTone="error" detail="It stays where it landed" onPress={remove} />
        </List>
        <SheetActions>
          <SheetCancel label="Close" />
        </SheetActions>
      </>
    );
  };

const styles = StyleSheet.create({
  preview: { height: 180, borderRadius: radius.m, marginBottom: 8 },
  warn: { paddingBottom: 8 },
});
