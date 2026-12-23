import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { type FsSource, type KindPage, mergeNewest, type Outcome, type RecentPage } from "@vitals/app/state/files.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { helloOf, useConnection, useNow } from "@vitals/app/state/useVitals.ts";
import type { DeviceId, FsDevice, FsEntry, FsRecentKind, FsPlace, FsRoot } from "@vitals/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, View } from "react-native";

import { TransferRows } from "./TransferRows.tsx";
import { EntryRow, isFolder, KIND_TITLE, LEAD_INSET, PhotoTile, whereOf } from "./FsRows.tsx";
import type { IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Away, Button, List, Row, Screen, SearchField, Section, Segmented, Status, TextAction, Waiting } from "../../kit/parts.tsx";
import { RECENT_PAGE, recentKey, recentSeen, seeRecent } from "../../lib/browseCache.ts";
import { BLOCK_NOTE, type DropCounts, isOffer, useDropCounts, useFilesBlock, useMyDrops, useOnline } from "../../lib/drops.ts";
import { Reach } from "../../Reach.tsx";
import { useAccess } from "../../lib/remote.ts";
import { shareFiles, useLimitedStorage } from "../../lib/share.ts";
import type { FilesStackParams } from "../../navigation.ts";
import { fileSheet, SendFromPhoneSheet } from "./FsSheets.tsx";
import { sheet } from "../../kit/sheet.tsx";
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

function Quiet({ children }: { readonly children: string }) {
  return <Row title={children} titleTone="text3" />;
}

const pageOf = (recents: Loaded<RecentPage>): RecentPage => (recents._tag === "loaded" ? recents.value : { entries: [], more: false });

/** Where a search stands: asked and waiting, answered, or never reached the Mac (never "Nothing found" for that). */
type Found = { readonly _tag: "searching" } | { readonly _tag: "failed" } | { readonly _tag: "found"; readonly entries: ReadonlyArray<FsEntry> };

const SEARCHING: Found = { _tag: "searching" };

/**
 * "Search your Mac", with what it finds right under the field. `onSearching` tells Files to make room for the
 * results while a search runs. Greyed while the Mac can't be reached.
 */
function MacSearch({ disabled, onSearching }: { readonly disabled: boolean; readonly onSearching: (searching: boolean) => void }) {
  const remote = useRemote();
  const navigation = useNavigation<Nav>();
  const now = useNow(60_000);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>(SEARCHING);
  // The text typed last: an answer to anything older is dropped.
  const latest = useRef("");

  const ask = useCallback(
    (text: string) =>
      void remote.files.search(text).then((outcome) => {
        if (latest.current !== text) return;
        setFound(outcome.ok ? { _tag: "found", entries: outcome.value.entries } : { _tag: "failed" });
        if (outcome.ok) remote.files.want(outcome.value.entries);
      }),
    [remote],
  );

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) return;
    const timer = setTimeout(() => ask(text), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ask, query]);

  // Files makes room only while there is a search field to clear.
  useEffect(() => () => onSearching(false), [onSearching]);

  const type = (text: string) => {
    setQuery(text);
    latest.current = text.trim();
    const searching = text.trim().length >= 2;
    if (!searching) setFound(SEARCHING);
    onSearching(searching);
  };
  const retry = () => {
    setFound(SEARCHING);
    ask(query.trim());
  };
  const entries = found._tag === "found" ? found.entries : [];
  const open = (entry: FsEntry) => (isFolder(entry) ? navigation.push("Folder", { path: entry.path, source: MAC, trail: [entry.name] }) : navigation.push("Preview", { entry, source: MAC, parent: "Files", siblings: entries.filter((item) => !isFolder(item)) }));
  const showSheet = (entry: FsEntry) => sheet.open(fileSheet(entry, MAC));
  const searching = query.trim().length >= 2;

  return (
    <View>
      <View style={{ paddingVertical: 12 }}>
        <SearchField placeholder="Search your Mac" value={query} onChangeText={type} disabled={disabled} />
      </View>
      {!searching ? null : found._tag === "searching" ? (
        <Quiet>Searching</Quiet>
      ) : found._tag === "failed" ? (
        <Row title="Search didn't load" titleTone="text3" trailing={{ kind: "custom", node: <TextAction label="Try again" onPress={retry} /> }} />
      ) : entries.length === 0 ? (
        <Quiet>Nothing found</Quiet>
      ) : (
        <List inset={LEAD_INSET}>{entries.map((entry) => <EntryRow key={entry.path} entry={entry} device={null} now={now} onPress={open} onMore={showSheet} />)}</List>
      )}
    </View>
  );
}

/** A shared root: a drive shows as one, everything else as a folder. */
const rootIcon = (place: FsPlace): IconName => (place === "disk" || place === "volume" ? "hardDrives" : "folderSimple");

/** A device's shared folders, in their own list so each gets its hairline. A failed list says so with Try again, like search. */
function Roots({ roots, onRoot, onRetry }: { readonly roots: Loaded<ReadonlyArray<FsRoot>>; readonly onRoot: (root: FsRoot) => void; readonly onRetry: () => void }) {
  if (roots._tag === "loading") return <Waiting label="Loading folders" onRetry={onRetry} />;
  if (roots._tag === "failed") return <Row title="Folders didn't load" titleTone="text3" trailing={{ kind: "custom", node: <TextAction label="Try again" onPress={onRetry} /> }} />;
  if (roots.value.length === 0) return <Quiet>Nothing shared</Quiet>;
  return <List>{roots.value.map((root) => <Row key={root.path} icon={rootIcon(root.place)} title={root.label} trailing={{ kind: "chevron" }} onPress={() => onRoot(root)} wide />)}</List>;
}

/**
 * One device's page: its folders, then four kinds and the latest images. Shows at once, then fills in one
 * section at a time. Reloads each time Files comes back into view, and in place when `reload` changes (pull to
 * refresh), calling `onLoaded` once its folders answer. `limited` is a phone without All files access, which can't
 * show its recent files. `onRetry` starts the page over when the device hasn't answered.
 */
function DeviceTab({ source, limited, reload, onLoaded, onRetry }: { readonly source: FsSource; readonly limited: boolean; readonly reload: number; readonly onLoaded: () => void; readonly onRetry: () => void }) {
  const remote = useRemote();
  const navigation = useNavigation<Nav>();
  const device = source.device ?? undefined;
  const [recents, setRecents] = useState<Readonly<Record<FsRecentKind, Loaded<RecentPage>>>>(() => rememberedRecents(device));
  const [roots, setRoots] = useState<Loaded<ReadonlyArray<FsRoot>>>(LOADING);

  /** Asks the device for its folders and recent files; the returned cleanup drops answers that arrive after it. */
  const load = useCallback(() => {
    let cancelled = false;
    void remote.files.roots(device).then((listed) => {
      if (cancelled) return;
      setRoots(listed.ok ? { _tag: "loaded", value: listed.value.roots } : { _tag: "failed", message: listed.message });
      onLoaded();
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
  }, [remote, device, limited, onLoaded]);

  useFocusEffect(load);
  // A pull to refresh asks again in place. The focus effect already asked for the `reload` this tab mounted with.
  const asked = useRef(reload);
  useEffect(() => {
    if (asked.current === reload) return;
    asked.current = reload;
    return load();
  }, [reload, load]);

  const openRoot = (root: FsRoot) => navigation.push("Folder", { path: root.path, source, trail: [root.label] });

  return (
    <>
      <Section title={`On ${whereOf(source)}`}>
        <Roots roots={roots} onRoot={openRoot} onRetry={onRetry} />
      </Section>
      {limited ? <Status icon="lockSimple" tone="neutral" title={`${source.name} needs All files access`} detail="Until then it shares only Downloads › Vitals. Open Vitals on it and tap Turn it on." /> : <Recents source={source} recents={recents} onRetry={onRetry} />}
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

/** Each kind's own icon, whatever its newest file is. */
const KIND_ICON: Readonly<Record<FsRecentKind, IconName>> = { screenshots: "camera", photos: "image", downloads: "downloadSimple", documents: "fileText" };

const lineOf = (recent: Loaded<RecentPage>): string | null => (recent._tag === "loading" ? "Loading" : recent._tag === "failed" ? "Didn't load" : null);

/**
 * The four kind rows, each with its kind's icon and newest file, and the latest images, or, when every kind failed the
 * same way, why the recent files didn't load and Try again (`onRetry`).
 */
function Recents({ source, recents, onRetry }: { readonly source: FsSource; readonly recents: Readonly<Record<FsRecentKind, Loaded<RecentPage>>>; readonly onRetry: () => void }) {
  const navigation = useNavigation<Nav>();
  const now = useNow(60_000);
  const failures = KINDS.map((kind) => recents[kind]).filter((item) => item._tag === "failed");
  const shared = failures.length === KINDS.length && failures.every((item) => item.message === failures[0]?.message) ? failures[0] : undefined;
  if (shared !== undefined) {
    return (
      <Section title="Recent">
        <Row title="Recent files didn't load" titleTone="text3" detail={shared.message} trailing={{ kind: "custom", node: <TextAction label="Try again" onPress={onRetry} /> }} />
      </Section>
    );
  }
  const pictures = recents.screenshots._tag === "loading" && recents.photos._tag === "loading" ? null : mergeNewest([pageOf(recents.screenshots), pageOf(recents.photos)]).entries.slice(0, STRIP);
  const openFile = (entry: FsEntry) => navigation.push("Preview", { entry, source, parent: "Files", siblings: pictures ?? undefined });
  const showSheet = (entry: FsEntry) => sheet.open(fileSheet(entry, source));
  const seeAll = pictures === null || pictures.length === 0 ? undefined : () => navigation.push("Recent", { kind: "images", source });
  return (
    <>
      <Section title="Recent">
        {KINDS.map((kind) => {
          const newest = pageOf(recents[kind]).entries[0];
          const value = lineOf(recents[kind]) ?? (newest === undefined ? "Nothing yet" : clipAge(newest.modifiedAt, now));
          return <Row key={kind} icon={KIND_ICON[kind]} title={KIND_TITLE[kind]} detail={newest?.name} detailFileName trailing={{ kind: "value", text: value, small: true }} onPress={() => navigation.push("Recent", { kind, source })} wide />;
        })}
      </Section>
      <Section title="Latest images"{...(seeAll === undefined ? {} : { action: "See all", onAction: seeAll })}>
        {pictures === null ? <Quiet>Loading</Quiet> : pictures.length === 0 ? <Quiet>Nothing yet</Quiet> : (
          <FlatList
            horizontal
            data={pictures}
            keyExtractor={(entry) => entry.path}
            renderItem={({ item }) => <PhotoTile entry={item} device={source.device} size={THUMB} onPress={openFile} onMore={showSheet} />}
            showsHorizontalScrollIndicator={false}
            style={{ marginHorizontal: -16 }}
            contentContainerStyle={{ gap: 8, paddingVertical: 8, paddingHorizontal: 16 }}
          />
        )}
      </Section>
    </>
  );
}

/** What a device tab shows: its files, one grey line while the Mac can't be reached (the Reach notice says why), or why not. */
type TabView = { readonly _tag: "Open" } | { readonly _tag: "Unreached" } | { readonly _tag: "Blocked"; readonly title: string; readonly detail?: string };

const OPEN: TabView = { _tag: "Open" };

/** `macFs` is null until the Mac connects. */
const tabView = (phone: FsDevice | null, browse: boolean, macFs: boolean | null): TabView => {
  if (phone === null) {
    if (!browse) return { _tag: "Blocked", title: "This phone can't browse your Mac", detail: "Allow it in Vitals on your Mac, under Remote" };
    if (macFs === null) return { _tag: "Unreached" };
    return macFs ? OPEN : { _tag: "Blocked", title: "Update Vitals on your Mac to browse its files" };
  }
  if (phone.online) return OPEN;
  if (phone.connected === true) return { _tag: "Blocked", title: `${phone.name} isn't sharing its files`, detail: "On it, open Settings, This phone and turn on Share this phone" };
  return { _tag: "Blocked", title: `Open Vitals on ${phone.name}`, detail: phone.platform === "ios" ? "An iPhone shares only while Vitals is open on it" : "Then turn on Share this phone, in Settings, This phone" };
};

/** Parts of a count line that aren't zero, joined: "1 coming in · 2 paused", or null when every part is zero. */
const countLine = (parts: ReadonlyArray<readonly [number, (count: string) => string]>): string | null => {
  const shown = parts.filter(([count]) => count > 0).map(([count, say]) => say(String(count)));
  return shown.length === 0 ? null : shown.join(" · ");
};

/**
 * The Transfers row's value, number first: what's under way ("1 coming in · 1 paused · 2 queued"), else the history
 * ("3 received · 2 sent"), else nothing. Drops held while the Mac can't be reached count as waiting, apart from the
 * ones the user paused, and never as coming in.
 */
const transfersValue = (counts: DropCounts, queued: number, received: number, sent: number): string | null =>
  countLine([
    [counts.incoming, (count) => `${count} coming in`],
    [counts.outgoing, (count) => `${count} going out`],
    [counts.held, (count) => `${count} waiting`],
    [counts.paused, (count) => `${count} paused`],
    [queued, (count) => `${count} queued`],
  ]) ??
  countLine([
    [received, (count) => `${count} received`],
    [sent, (count) => `${count} sent`],
  ]);

/** Sending from this phone, the one action Files leads with. Offline it still sends: the send waits here for the Mac. */
function SendButton() {
  const access = useAccess();
  const block = useFilesBlock();
  const online = useOnline();
  const blocked = block !== null ? BLOCK_NOTE[block] : access.operate ? null : "This phone can only watch. Turn on control for it in Vitals on your Mac.";
  const note = blocked ?? (online ? null : "Sends when your Mac is back");
  return (
    <View style={{ gap: 8, paddingTop: 8 }}>
      <Button icon="paperPlaneTilt" label="Send files" disabled={blocked !== null} onPress={() => sheet.open(SendFromPhoneSheet)} />
      {note === null ? null : <Txt variant="footnote" tone="text3">{note}</Txt>}
    </View>
  );
}

/** Whether this phone shares its files ("Downloads › Vitals" when Android allows only that folder), opening This phone inside Files. */
function ThisPhone() {
  const navigation = useNavigation<Nav>();
  const sharing = useStore(shareFiles);
  const limited = useLimitedStorage();
  const value = !sharing ? "Not shared" : limited ? "Downloads › Vitals" : "Shared";
  return (
    <Section>
      <Row icon="deviceMobile" title="This phone" detail="What your Mac can see here" trailing={{ kind: "value", text: value, small: true }} onPress={() => navigation.navigate("Phone")} wide />
    </Section>
  );
}

/**
 * Files: send and search the Mac on top, transfers under way, Transfers and Clipboard, then a tab per other device
 * (the Mac, then each phone) and a row for whether this phone shares, which opens This phone. A search makes room for its results by hiding the tabs.
 */
export function FilesScreen() {
  const remote = useRemote();
  const access = useAccess();
  const navigation = useNavigation<Nav>();
  const hello = useConnection(helloOf);
  const phones = useStore(remote.files.phones);
  const received = useStore(remote.drops.received);
  const sent = useStore(remote.drops.sent);
  const queued = useStore(remote.drops.outbox);
  const me = remote.credentials.deviceId;
  const mine = useMyDrops();
  const running = useMemo(() => mine.filter((drop) => !isOffer(drop, me)), [mine, me]);
  const counts = useDropCounts(running, me);
  const [picked, setPicked] = useState<DeviceId | "mac">("mac");
  const [searching, setSearching] = useState(false);
  const [round, setRound] = useState(0);
  const ready = hello !== null;

  useFocusEffect(
    useCallback(() => {
      if (ready && access.browse) void remote.files.devices();
    }, [remote, ready, access.browse]),
  );

  const others = phones.filter((device) => device.deviceId !== me);
  const phone = others.find((device) => device.deviceId === picked) ?? null;
  const tabs: ReadonlyArray<{ readonly value: DeviceId | "mac"; readonly label: string }> = [{ value: "mac", label: "Mac" }, ...others.map((device) => ({ value: device.deviceId, label: device.name }))];
  const view = tabView(phone, access.browse, hello === null ? null : hello.fs === true);
  const canSearch = access.browse && (hello === null || hello.fs === true);
  const transfers = transfersValue(counts, queued.length, received.length, sent.length);
  const source: FsSource = phone === null ? MAC : { device: phone.deviceId, name: phone.name };
  const open = !searching && view._tag === "Open";

  // Pull to refresh asks for the device list again, and the open tab for its files in place; it ends once the tab's
  // folders answer (or the list does, when no tab is open).
  const [reload, setReload] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const settle = useCallback(() => setRefreshing(false), []);
  const refresh = () => {
    setRefreshing(true);
    const listed = access.browse ? remote.files.devices() : Promise.resolve(null);
    if (open) setReload((current) => current + 1);
    else void listed.finally(settle);
  };

  return (
    <Screen refresh={{ refreshing, onRefresh: refresh, enabled: ready }}>
      <Reach />
      <SendButton />
      {canSearch ? <MacSearch disabled={!ready} onSearching={setSearching} /> : null}
      <TransferRows />
      <Section>
        <Row icon="arrowsDownUp" title="Transfers" trailing={transfers === null ? { kind: "chevron" } : { kind: "value", text: transfers, small: true }} onPress={() => navigation.navigate("Transfers")} wide />
        <Row icon="clipboardText" title="Clipboard" trailing={{ kind: "chevron" }} onPress={() => navigation.navigate("Clipboard")} wide />
      </Section>
      {searching ? null : (
        <>
          {tabs.length > 1 ? <Segmented options={tabs} value={phone?.deviceId ?? "mac"} onChange={setPicked} /> : null}
          {view._tag === "Open" ? <DeviceTab key={`${source.device ?? "mac"}:${String(round)}`} source={source} limited={phone?.limited === true} reload={reload} onLoaded={settle} onRetry={() => setRound((current) => current + 1)} /> : null}
          {view._tag === "Unreached" ? <Away what="Folders" /> : null}
          {view._tag === "Blocked" ? <Status icon="lockSimple" tone="neutral" title={view.title} {...(view.detail === undefined ? {} : { detail: view.detail })} /> : null}
        </>
      )}
      <ThisPhone />
    </Screen>
  );
}
