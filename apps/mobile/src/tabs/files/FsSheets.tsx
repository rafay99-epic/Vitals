import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { deviceInfo } from "@vitals/app/lib/device.ts";
import { type Destination, destinationsFor, type FsSource } from "@vitals/app/state/files.ts";
import type { Remote } from "@vitals/app/state/remote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { FsEntry } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { Image } from "expo-image";
import { type ComponentType, useEffect, useRef } from "react";
import { StyleSheet } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Button, List, Note, Row, TextAction } from "../../kit/parts.tsx";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { type Batch, pickFiles, pickPhotos } from "../../lib/clips.ts";
import { BLOCK_NOTE, keepsGoing, macFolder, pickFolder, savedTo, sendDrop, sendNote, sendToPhone, transferFiles, useFilesBlock } from "../../lib/drops.ts";
import { useAccess } from "../../lib/remote.ts";
import { openPreview } from "../../navigation.ts";
import { toast } from "../../kit/toast.tsx";
import { useThumb, whatOf, whereOf } from "./FsRows.tsx";

const folderOf = (path: string): string => path.split("/").slice(-3, -1).join(" › ");

/**
 * The file sheet opened from the preview itself: `openWith` hands the file to another app (null when it can't),
 * `inside` is a file unpacked from a zip here, which can only go to another app.
 */
export interface Viewing {
  readonly openWith: (() => void) | null;
  readonly inside: boolean;
}

/**
 * One file: its thumbnail, Open (the preview here), Open on your Mac for Mac files, and Save to phone. From the
 * preview (`viewing`), Open gives way to Open with.
 */
export const fileSheet = (entry: FsEntry, source: FsSource, viewing?: Viewing): ComponentType =>
  function FileSheet() {
    const remote = useRemote();
    const theme = useTheme();
    const thumb = useThumb(entry, source.device);
    const size = entry.kind === "file" ? formatBytes(entry.size) : "Package";
    const inside = viewing?.inside === true;
    const openOnMac = () => {
      sheet.close();
      void remote.files.open(entry.path).then((outcome) => toast.show(outcome.ok ? "Opened on your Mac" : outcome.message, { tone: outcome.ok ? "ok" : "bad" }));
    };
    const openWith = viewing?.openWith ?? null;
    return (
      <>
        <SheetTitle title={entry.name} detail={inside ? size : [size, `On ${whereOf(source)}`, folderOf(entry.path)].filter((part) => part !== "").join(" · ")} />
        {thumb === null || viewing !== undefined ? null : <Image source={thumb} contentFit="contain" style={[styles.preview, { backgroundColor: theme.bg }]} accessibilityIgnoresInvertColors accessibilityLabel={entry.name} />}
        <List>
          {viewing === undefined ? (
            <Row
              icon="eye"
              title="Open"
              detail="See it here without saving it"
              onPress={() => {
                sheet.close();
                openPreview({ entry, source, parent: entry.path.split("/").at(-2) ?? whereOf(source) });
              }}
            />
          ) : null}
          {openWith === null ? null : (
            <Row
              icon="arrowSquareOut"
              title="Open with"
              detail="Another app on this phone"
              onPress={() => {
                sheet.close();
                openWith();
              }}
            />
          )}
          {source.device === null && !inside ? <Row icon="laptop" title="Open on your Mac" onPress={openOnMac} /> : null}
        </List>
        <SheetActions>
          {inside ? null : <Button label="Save to phone" icon="downloadSimple" onPress={() => saveFiles(remote, [entry], source)} />}
          <SheetCancel />
        </SheetActions>
      </>
    );
  };

const ICON: Readonly<Record<Destination["_tag"], IconName>> = { Here: "deviceMobile", Mac: "laptop", Phone: "deviceMobile" };

const nameOf = (to: Destination): string => (to._tag === "Here" ? "This phone" : to._tag === "Mac" ? "Mac" : to.device.name);

const detailOf = (to: Destination): string => {
  if (to._tag === "Here") return `${deviceInfo().name} · into ${savedTo}`;
  if (to._tag === "Mac") return `Into ${macFolder}`;
  const into = to.device.platform === "ios" ? "Files › On My iPhone › Vitals › Received" : "Downloads › Vitals";
  return (to.device.connected ?? to.device.online) ? `Into ${into}` : `Not connected now · into ${into}`;
};

/** One place files can go: its name, where they land there, and Save (this phone) or Send (anywhere else). */
function DestinationRow({ to, disabled = false, onPress }: { readonly to: Destination; readonly disabled?: boolean; readonly onPress: () => void }) {
  return (
    <Row
      icon={ICON[to._tag]}
      title={nameOf(to)}
      detail={detailOf(to)}
      disabled={disabled}
      onPress={onPress}
      trailing={{ kind: "custom", node: <TextAction label={to._tag === "Here" ? "Save" : "Send"} onPress={onPress} disabled={disabled} /> }}
    />
  );
}

/** The other phones, refreshed when a sheet that lists them opens. */
const usePhones = () => {
  const remote = useRemote();
  useEffect(() => {
    void remote.files.devices();
  }, [remote]);
  return useStore(remote.files.phones);
};

const keyOf = (to: Destination): string => (to._tag === "Phone" ? to.device.deviceId : to._tag);

/** Where picked files on the Mac or a phone can go. Never the device they're on; copy only. `onDone` runs once a copy starts. */
const transferSheet = (entries: ReadonlyArray<FsEntry>, source: FsSource, onDone?: () => void): ComponentType =>
  function TransferSheet() {
    const remote = useRemote();
    const phones = usePhones();
    const what = whatOf(entries);
    const go = (to: Destination) => {
      sheet.close();
      onDone?.();
      void transferFiles(
        remote,
        source,
        entries.map((entry) => entry.path),
        what,
        to,
      );
    };
    return (
      <>
        <SheetTitle title={what} detail={`From ${whereOf(source)}. It keeps its copy.`} />
        <List>
          {destinationsFor(source.device, remote.credentials.deviceId, phones).map((to) => (
            <DestinationRow key={keyOf(to)} to={to} onPress={() => go(to)} />
          ))}
        </List>
        <SheetActions>
          <SheetCancel />
        </SheetActions>
      </>
    );
  };

/**
 * Save to phone: copies straight here when this phone is the only place the files can go, otherwise opens the
 * sheet of places. `onDone` runs once a copy starts.
 */
export const saveFiles = (remote: Remote, entries: ReadonlyArray<FsEntry>, source: FsSource, onDone?: () => void): void => {
  const places = destinationsFor(source.device, remote.credentials.deviceId, remote.files.phones.get());
  const only = places.length === 1 ? places[0] : undefined;
  if (only === undefined || only._tag !== "Here") return sheet.open(transferSheet(entries, source, onDone));
  sheet.close();
  onDone?.();
  void transferFiles(
    remote,
    source,
    entries.map((entry) => entry.path),
    whatOf(entries),
    only,
  );
};

/**
 * Sends files picked on this phone to the Mac (Downloads › Vitals) or, through the Mac, to another phone.
 * Also opened by sharing files into Vitals. `onDone` runs once, after the send starts or the sheet closes.
 */
export const sendToSheet = (batch: Batch, onDone?: () => void): ComponentType =>
  function SendToSheet() {
    const remote = useRemote();
    const access = useAccess();
    const block = useFilesBlock();
    const phones = usePhones();
    const me = remote.credentials.deviceId;
    const done = useRef(false);
    useEffect(
      () => () => {
        if (!done.current) onDone?.();
      },
      [],
    );
    const go = (to: Destination) => {
      done.current = true;
      sheet.close();
      void (to._tag === "Phone" ? sendToPhone(remote, batch, to.device) : sendDrop(remote, batch))
        .then((sent) => sent !== null && toast.show(sendNote(sent, batch.label, to._tag === "Phone" ? to.device.name : "your Mac")))
        .finally(() => onDone?.());
    };
    const blocked = block !== null || !access.operate;
    return (
      <>
        <SheetTitle title={`Send ${batch.label}`} detail={[batch.bytes > 0 ? formatBytes(batch.bytes) : null, "From this phone"].filter((part) => part !== null).join(" · ")} />
        <List>
          {destinationsFor(me, me, phones).map((to) => (
            <DestinationRow key={keyOf(to)} to={to} disabled={blocked} onPress={() => go(to)} />
          ))}
        </List>
        <Note>{block !== null ? BLOCK_NOTE[block] : access.operate ? keepsGoing : "This phone can only watch. Turn on control for it in Vitals on the Mac."}</Note>
        <SheetActions>
          <SheetCancel />
        </SheetActions>
      </>
    );
  };

const pickThen = (picker: () => Promise<Batch | null>) => () => {
  sheet.close();
  void picker().then((batch) => batch !== null && sheet.open(sendToSheet(batch)));
};

/** "Send from this phone": pick photos, files or a folder, then where they go. */
export function SendFromPhoneSheet() {
  return (
    <>
      <SheetTitle title="Send from this phone" />
      <List>
        <Row icon="image" title="Photos" trailing={{ kind: "chevron" }} onPress={pickThen(pickPhotos)} />
        <Row icon="fileText" title="Files" trailing={{ kind: "chevron" }} onPress={pickThen(pickFiles)} />
        <Row icon="folderSimple" title="A folder" detail="With everything inside it" trailing={{ kind: "chevron" }} onPress={pickThen(pickFolder)} />
      </List>
      <SheetActions>
        <SheetCancel />
      </SheetActions>
    </>
  );
}

const styles = StyleSheet.create({
  preview: { height: 220, borderRadius: radius.m, marginBottom: 8 },
});
