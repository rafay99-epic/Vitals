import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { type FsSource, type KindPage, mergeNewest, type Outcome, type RecentPage } from "@vitals/app/state/files.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import type { DeviceId, FsDevice, FsEntry, FsRecentKind, FsPlace, FsRoot } from "@vitals/contracts";
import { useCallback, useEffect, useState } from "react";
import { FlatList, View } from "react-native";

import { TransferRows } from "./TransferRows.tsx";
import { EntryRow, isFolder, KIND_TITLE, PhotoTile } from "../../FsRows.tsx";
import type { IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Button, Row, Screen, SearchField, Section, Segmented, Status } from "../../kit/parts.tsx";
import { RECENT_PAGE, recentKey, recentSeen, seeRecent } from "../../lib/browseCache.ts";
import { BLOCK_NOTE, useFilesBlock } from "../../lib/drops.ts";
import { useAccess } from "../../lib/remote.ts";
import { askFullStorage, shareFiles, shareThisPhone, useLimitedStorage } from "../../lib/share.ts";
import type { FilesStackParams } from "../../navigation.ts";
import { fileSheet, SendFromPhoneSheet } from "../../sheets/FsSheets.tsx";
import { sheet } from "../../ui/index.ts";
import { clipAge } from "@vitals/app/features/clips/format.ts";

type Nav = NativeStackNavigationProp<FilesStackParams>;

type Loaded<A> = { readonly _tag: "loading" } | { readonly _tag: "failed"; readonly message: string } | { readonly _tag: "loaded"; readonly value: A };

const LOADING = { _tag: "loading" } as const;

const KINDS: ReadonlyArray<FsRecentKind> = ["screenshots", "photos", "downloads", "documents"];
const STRIP = 12;
/** One at a time, cheapest first, so the device isn't asked five things at once. Downloads walks a folder tree, so it goes last. */
const LOAD_ORDER: ReadonlyArray<FsRecentKind> = ["screenshots", "photos", "documents", "downloads"];
const THUMB = 100;
const SEARCH_DELAY_MS = 250;

const MAC: FsSource = { device: null, name: "Mac" };

const KIND_ICON: Readonly<Record<FsRecentKind, IconName>> = { screenshots: "image", photos: "camera", downloads: "downloadSimple", documents: "fileText" };

function Quiet({ children }: { readonly children: string }) {
  return <Row title={children} titleTone="text3" />;
}

const pageOf = (recents: Loaded<RecentPage>): RecentPage => (recents._tag === "loaded" ? recents.value : { entries: [], more: false });

/** The Mac's shared folders, or what a search of the Mac finds. */
function MacFolders({ roots, onRoot }: { readonly roots: Loaded<ReadonlyArray<FsRoot>>; readonly onRoot: (root: FsRoot) => void }) {
  const remote = useRemote();
  const navigation = useNavigation<Nav>();
  const now = useNow(60_000);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<ReadonlyArray<FsEntry> | null>(null);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void remote.files.search(text).then((outcome) => {
        if (cancelled) return;
        setFound(outcome.ok ? outcome.value.entries : []);
        if (outcome.ok) remote.files.want(outcome.value.entries);
      });
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [remote, query]);

  const type = (text: string) => {
    setQuery(text);
    if (text.trim().length < 2) setFound(null);
  };
  const open = (entry: FsEntry) => (isFolder(entry) ? navigation.push("Folder", { path: entry.path, source: MAC, trail: [entry.name] }) : navigation.push("Preview", { entry, source: MAC, parent: "Files", siblings: found?.filter((item) => !isFolder(item)) }));
  const showSheet = (entry: FsEntry) => sheet.open(fileSheet(entry, MAC));
  const searching = query.trim().length >= 2;

  return (
    <>
      <SearchField placeholder="Search your Mac" value={query} onChangeText={type} />
      {searching ? (
        found === null ? (
          <Quiet>Searching</Quiet>
        ) : found.length === 0 ? (
          <Quiet>Nothing found</Quiet>
        ) : (
          found.map((entry) => <EntryRow key={entry.path} entry={entry} device={null} now={now} onPress={open} onLongPress={showSheet} />)
        )
      ) : (
        <Roots roots={roots} onRoot={onRoot} />
      )}
    </>
  );
}

const PLACE_ICON: Readonly<Record<FsPlace, IconName>> = { home: "folderSimple", desktop: "desktopTower", documents: "fileText", downloads: "downloadSimple", movies: "monitorPlay", music: "speakerHigh", pictures: "image", disk: "hardDrives", volume: "hardDrives", photos: "camera", storage: "deviceMobile", folder: "folderSimple" };

function Roots({ roots, onRoot }: { readonly roots: Loaded<ReadonlyArray<FsRoot>>; readonly onRoot: (root: FsRoot) => void }) {
  if (roots._tag === "loading") return <Quiet>Loading</Quiet>;
  if (roots._tag === "failed") return <Quiet>{roots.message}</Quiet>;
  if (roots.value.length === 0) return <Quiet>Nothing shared</Quiet>;
  return roots.value.map((root) => <Row key={root.path} icon={PLACE_ICON[root.place]} title={root.label} trailing={{ kind: "chevron" }} onPress={() => onRoot(root)} />);
}

/**
 * One device's page: four kinds, the newest images, then its folders. Shows at once, then fills in one
 * section at a time. Reloads each time Files comes back into view. `limited` is a phone without All files
 * access, which can't show its recent files.
 */
function DeviceTab({ source, limited }: { readonly source: FsSource; readonly limited: boolean }) {
  const remote = useRemote();
  const navigation = useNavigation<Nav>();
  const device = source.device ?? undefined;
  const [recents, setRecents] = useState<Readonly<Record<FsRecentKind, Loaded<RecentPage>>>>(() => rememberedRecents(device));
  const [roots, setRoots] = useState<Loaded<ReadonlyArray<FsRoot>>>(LOADING);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void remote.files.roots(device).then((listed) => {
        if (!cancelled) setRoots(listed.ok ? { _tag: "loaded", value: listed.value.roots } : { _tag: "failed", message: listed.message });
      });
      void (async () => {
        if (limited) return;
        const pages: Array<KindPage> = [];
        for (const kind of LOAD_ORDER) {
          const outcome = await remote.files.recent(kind, 0, RECENT_PAGE, device);
          if (cancelled) return;
          setRecents((current) => ({ ...current, [kind]: refreshed(current[kind], outcome) }));
          if (!outcome.ok) continue;
          remote.files.want(outcome.value.entries.slice(0, kind === "screenshots" || kind === "photos" ? STRIP : 1), device);
          const page = { kind, entries: outcome.value.entries, more: outcome.value.more };
          seeRecent(recentKey(kind, device), [page]);
          if (kind === "screenshots" || kind === "photos") pages.push(page);
          if (pages.length === 2) seeRecent(recentKey("images", device), pages);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [remote, device, limited]),
  );

  const openRoot = (root: FsRoot) => navigation.push("Folder", { path: root.path, source, trail: [root.label] });

  return (
    <>
      {limited ? <Status icon="lockSimple" tone="neutral" title={`${source.name} needs All files access`} detail="Until then it shares only Downloads › Vitals. Open Vitals on it and tap Turn it on." /> : <Recents source={source} recents={recents} />}
      <Section title="Folders">
        {source.device === null ? <MacFolders roots={roots} onRoot={openRoot} /> : <Roots roots={roots} onRoot={openRoot} />}
      </Section>
    </>
  );
}

/** A kind after asking again: the new page, or the one already shown when asking failed, or the failure. */
const refreshed = (current: Loaded<RecentPage>, outcome: Outcome<RecentPage>): Loaded<RecentPage> => {
  if (outcome.ok) return { _tag: "loaded", value: outcome.value };
  return current._tag === "loaded" ? current : { _tag: "failed", message: outcome.message };
};

/** Each kind's last page from the browse cache, so the tiles show at once while the device is asked again. */
const rememberedRecents = (device: DeviceId | undefined): Readonly<Record<FsRecentKind, Loaded<RecentPage>>> => {
  const one = (kind: FsRecentKind): Loaded<RecentPage> => {
    const page = recentSeen.get(recentKey(kind, device))?.pages[0];
    return page === undefined ? LOADING : { _tag: "loaded", value: { entries: page.entries, more: page.more } };
  };
  return { screenshots: one("screenshots"), photos: one("photos"), downloads: one("downloads"), documents: one("documents") };
};

const lineOf = (recent: Loaded<RecentPage>): string | null => (recent._tag === "loading" ? "Loading" : recent._tag === "failed" ? "Can't see them" : null);

/** The four kind tiles and the newest images, or why the device's recent files can't be seen. */
function Recents({ source, recents }: { readonly source: FsSource; readonly recents: Readonly<Record<FsRecentKind, Loaded<RecentPage>>> }) {
  const navigation = useNavigation<Nav>();
  const now = useNow(60_000);
  const failures = KINDS.map((kind) => recents[kind]).filter((item) => item._tag === "failed");
  const shared = failures.length === KINDS.length && failures.every((item) => item.message === failures[0]?.message) ? failures[0] : undefined;
  if (shared !== undefined) return <Status icon="eye" tone="neutral" title={`Can't see ${source.device === null ? "your Mac" : source.name}'s recent files`} detail={shared.message} />;
  const pictures = recents.screenshots._tag === "loading" && recents.photos._tag === "loading" ? null : mergeNewest([pageOf(recents.screenshots), pageOf(recents.photos)]).entries.slice(0, STRIP);
  const openFile = (entry: FsEntry) => navigation.push("Preview", { entry, source, parent: "Files", siblings: pictures ?? undefined });
  const showSheet = (entry: FsEntry) => sheet.open(fileSheet(entry, source));
  const seeAll = pictures === null || pictures.length === 0 ? undefined : () => navigation.push("Recent", { kind: "images", source });
  return (
    <>
      <Section title="Recent">
        {KINDS.map((kind) => {
          const newest = pageOf(recents[kind]).entries[0];
          return <Row key={kind} icon={KIND_ICON[kind]} title={KIND_TITLE[kind]} trailing={{ kind: "value", text: lineOf(recents[kind]) ?? (newest === undefined ? "Nothing yet" : clipAge(newest.modifiedAt, now)) }} onPress={() => navigation.push("Recent", { kind, source })} />;
        })}
      </Section>
      <Section title="Newest images" {...(seeAll === undefined ? {} : { action: "See all", onAction: seeAll })}>
        {pictures === null ? <Quiet>Loading</Quiet> : pictures.length === 0 ? <Quiet>Nothing yet</Quiet> : (
          <FlatList
            horizontal
            data={pictures}
            keyExtractor={(entry) => entry.path}
            renderItem={({ item }) => <PhotoTile entry={item} device={source.device} size={THUMB} onPress={openFile} onLongPress={showSheet} />}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingVertical: 8 }}
          />
        )}
      </Section>
    </>
  );
}

/** Why a tab has nothing to show, or null when it can show its files. `macFs` is null until the Mac connects. */
const blockedTab = (phone: FsDevice | null, browse: boolean, macFs: boolean | null): { readonly title: string; readonly detail?: string } | null => {
  if (phone === null) {
    if (!browse) return { title: "This phone can't browse your Mac", detail: "Allow it in Vitals on the Mac, under Remote." };
    if (macFs === null) return { title: "Waiting for your Mac" };
    return macFs ? null : { title: "Update Vitals on your Mac to browse its files" };
  }
  if (phone.online) return null;
  if (phone.connected === true) return { title: `${phone.name} isn't sharing its files`, detail: "On it, open Files and turn on This phone is shared." };
  return { title: `Open Vitals on ${phone.name}`, detail: phone.platform === "ios" ? "An iPhone shares only while Vitals is open on it." : "Then turn on This phone is shared, in Files." };
};

/** Sending from this phone, the one action Files leads with. */
function SendButton() {
  const access = useAccess();
  const block = useFilesBlock();
  const note = block !== null ? BLOCK_NOTE[block] : access.operate ? null : "This phone can only watch. Turn on control for it in Vitals on the Mac.";
  return (
    <View style={{ gap: 8, paddingTop: 8 }}>
      <Button icon="paperPlaneTilt" label="Send to Mac" disabled={note !== null} onPress={() => sheet.open(SendFromPhoneSheet)} />
      {note === null ? null : <Txt variant="footnote" tone="text3" align="center">{note}</Txt>}
    </View>
  );
}

/** This phone's own sharing switch. */
function ThisPhone() {
  const sharing = useStore(shareFiles);
  const limited = useLimitedStorage();
  return (
    <Section title="This phone">
      <Row icon="deviceMobile" title="Share this phone" detail={sharing ? "Your Mac and other phones can see its files" : "Off: nothing here is shared"} trailing={{ kind: "switch", on: sharing, onChange: shareThisPhone }} />
      {sharing && limited ? <Row title="All files on this phone" detail="Only Downloads › Vitals is shared now" trailing={{ kind: "value", text: "Off" }} onPress={() => void askFullStorage()} /> : null}
    </Section>
  );
}

/** Files: send on top, offers waiting, then a tab per other device (the Mac, then each phone), Transfers and this phone's sharing. */
export function FilesScreen() {
  const remote = useRemote();
  const access = useAccess();
  const navigation = useNavigation<Nav>();
  const state = useStore(remote.connection.state);
  const phones = useStore(remote.files.phones);
  const received = useStore(remote.drops.received);
  const sent = useStore(remote.drops.sent);
  const [picked, setPicked] = useState<DeviceId | "mac">("mac");
  const ready = state._tag === "Ready";
  const me = remote.credentials.deviceId;

  useFocusEffect(
    useCallback(() => {
      if (ready && access.browse) void remote.files.devices();
    }, [remote, ready, access.browse]),
  );

  const others = phones.filter((device) => device.deviceId !== me);
  const phone = others.find((device) => device.deviceId === picked) ?? null;
  const tabs: ReadonlyArray<{ readonly value: DeviceId | "mac"; readonly label: string }> = [{ value: "mac", label: "Mac" }, ...others.map((device) => ({ value: device.deviceId, label: device.name }))];
  const blocked = blockedTab(phone, access.browse, ready ? state.hello.fs === true : null);
  const source: FsSource = phone === null ? MAC : { device: phone.deviceId, name: phone.name };

  return (
    <Screen>
      <SendButton />
      <TransferRows />
      <Section>
        <Row icon="arrowUp" title="Transfers" trailing={{ kind: "value", text: `${String(received.length)} in · ${String(sent.length)} out` }} onPress={() => navigation.navigate("Transfers")} />
        <Row icon="clipboardText" title="Clipboard" trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Clipboard")} />
      </Section>
      {tabs.length > 1 ? <Segmented options={tabs} value={phone?.deviceId ?? "mac"} onChange={setPicked} /> : null}
      {blocked === null ? <DeviceTab key={source.device ?? "mac"} source={source} limited={phone?.limited === true} /> : <Status icon="lockSimple" tone="neutral" title={blocked.title} {...(blocked.detail === undefined ? {} : { detail: blocked.detail })} />}
      <ThisPhone />
    </Screen>
  );
}
