import { type RouteProp, useFocusEffect, useRoute } from "@react-navigation/native";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { sizedAgo } from "@vitals/app/state/disk.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow, useSignal } from "@vitals/app/state/useVitals.ts";
import { freshnessOf } from "@vitals/app/state/vitals.ts";
import type { AppsSnapshot, Emulator, ProcessGroupId, ProcessRow, ProcessesSnapshot, RunningApp } from "@vitals/contracts";
import { formatClock } from "@vitals/shared";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";

import { Empty, Notice, Row, Screen, SearchField, Section, Segmented, Waiting } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useCores } from "../../lib/remote.ts";
import type { AppsParams } from "../../navigation.ts";
import { Reach } from "../../Reach.tsx";
import { GROUP, stateTags } from "../alerts/groups.ts";
import { keptLine } from "./freshness.ts";
import { appSheet, EMULATOR_KIND, emulatorSheet, inFlight, orderKey, processList, processSheet, usage } from "./ProcessSheets.tsx";

type GroupKey = "apps" | ProcessGroupId;
type SortBy = "cpu" | "memory";

const GROUP_ORDER: ReadonlyArray<ProcessGroupId> = ["agents", "emulators", "devServers", "browsers", "other", "protected"];

/** Open apps first, then each process group under the one name every screen uses for it. */
const GROUPS: ReadonlyArray<{ readonly key: GroupKey; readonly label: string }> = [
  { key: "apps", label: "Open apps" },
  ...GROUP_ORDER.map((key) => ({ key, label: GROUP[key].name })),
];

const SORTS: ReadonlyArray<{ readonly value: SortBy; readonly label: string }> = [
  { value: "cpu", label: "By CPU" },
  { value: "memory", label: "By memory" },
];

const COLLAPSED = 5;
const APPS_EVERY_MS = 10_000;

type Item =
  | { readonly kind: "app"; readonly key: string; readonly name: string; readonly app: RunningApp; readonly row: ProcessRow | null }
  | { readonly kind: "process"; readonly key: string; readonly name: string; readonly row: ProcessRow; readonly emulator: Emulator | null }
  | { readonly kind: "emulator"; readonly key: string; readonly name: string; readonly emulator: Emulator; readonly row: null };

const weight = (row: ProcessRow | null, sortBy: SortBy): number => (row === null ? -1 : sortBy === "cpu" ? row.cpuPercent : row.memoryBytes);

/**
 * The Emulators group. A listed emulator stands in for its engine processes (qemu, launchd_sim), which would
 * otherwise show a second time; those processes are listed only when the Mac lists no emulators.
 */
const emulatorItems = (loose: ReadonlyArray<Item>, processes: ReadonlyArray<Item>, listed: number): ReadonlyArray<Item> =>
  listed === 0 ? processes : [...loose, ...processes.filter((item) => item.kind === "process" && item.emulator !== null)];

/**
 * Groups every open app and process. Open apps are listed once, as apps, not again as processes.
 * Emulators the Mac can't tie to a process are listed under Emulators on their own, so they can still be stopped.
 */
const itemsOf = (snapshot: ProcessesSnapshot | null, apps: AppsSnapshot | null, sortBy: SortBy): ReadonlyMap<GroupKey, ReadonlyArray<Item>> => {
  const rows = snapshot?.rows ?? [];
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const appPids = new Set((apps?.running ?? []).map((app) => app.pid));
  const emulators = new Map((apps?.emulators ?? []).flatMap((emulator) => (emulator.pid === null ? [] : [[emulator.pid, emulator] as const])));
  const result = new Map<GroupKey, ReadonlyArray<Item>>();
  const open = (apps?.running ?? [])
    .map((app): Item => ({ kind: "app", key: `app-${String(app.pid)}`, name: app.name, app, row: byPid.get(app.pid) ?? null }))
    .sort((left, right) => weight(right.row, sortBy) - weight(left.row, sortBy));
  result.set("apps", open);
  const matched = new Set(rows.map((row) => row.pid));
  const loose = (apps?.emulators ?? [])
    .filter((emulator) => emulator.pid === null || !matched.has(emulator.pid))
    .map((emulator): Item => ({ kind: "emulator", key: `emulator-${emulator.kind}-${emulator.id}`, name: emulator.name, emulator, row: null }));
  for (const group of GROUPS) {
    if (group.key === "apps") continue;
    const processes = rows
      .filter((row) => row.group === group.key && !appPids.has(row.pid))
      .map((row): Item => ({ kind: "process", key: `${String(row.pid)}-${String(row.startTimeMs)}`, name: row.name, row, emulator: emulators.get(row.pid) ?? null }))
      .sort((left, right) => weight(right.row, sortBy) - weight(left.row, sortBy));
    result.set(group.key, group.key === "emulators" ? emulatorItems(loose, processes, apps?.emulators.length ?? 0) : processes);
  }
  return result;
};

type Order = ReadonlyMap<GroupKey, ReadonlyArray<string>>;

const orderOf = (items: ReadonlyMap<GroupKey, ReadonlyArray<Item>>): Order => new Map([...items].map(([group, list]) => [group, list.map((item) => item.key)]));

/**
 * Each group in its kept order, with new values in place: rows that are still there keep their places,
 * new rows follow in sorted order, gone rows drop out. So nothing moves under a finger between re-sorts.
 */
const arrange = (items: ReadonlyMap<GroupKey, ReadonlyArray<Item>>, order: Order): ReadonlyMap<GroupKey, ReadonlyArray<Item>> =>
  new Map(
    [...items].map(([group, list]) => {
      const byKey = new Map(list.map((item) => [item.key, item]));
      const kept = (order.get(group) ?? []).flatMap((key) => byKey.get(key) ?? []);
      const placed = new Set(kept.map((item) => item.key));
      return [group, [...kept, ...list.filter((item) => !placed.has(item.key))]];
    }),
  );

const SECOND = 1000;
const MINUTE = 60_000;
const DAY = 86_400_000;

const tally = (keys: ReadonlyArray<string>): ReadonlyMap<string, number> => keys.reduce((counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1), new Map<string, number>());

/**
 * When each process of a group started, by row key, for names listed more than once (several "claude") so their
 * rows tell apart: the time under a day ago ("started 5:14 AM"), with seconds when another of that name started in the
 * same minute ("started 5:24:07 AM"), the day before that ("started yesterday", "started Dec 3"). Rows that started in
 * the same second still read alike, so those add their process number ("started 6:26:39 AM · 48213").
 */
const startedLines = (list: ReadonlyArray<Item>, now: number): ReadonlyMap<string, string> => {
  const names = tally(list.map((item) => item.name));
  const timed = list.flatMap((item) =>
    item.row === null || (names.get(item.name) ?? 0) < 2
      ? []
      : [{ key: item.key, pid: item.row.pid, minute: `${item.name} ${String(Math.floor(item.row.startTimeMs / MINUTE))}`, second: `${item.name} ${String(Math.floor(item.row.startTimeMs / SECOND))}`, at: item.row.startTimeMs }],
  );
  const minutes = tally(timed.map((entry) => entry.minute));
  const seconds = tally(timed.map((entry) => entry.second));
  return new Map(
    timed.map((entry) => {
      const precision = (minutes.get(entry.minute) ?? 0) > 1 ? "second" : "minute";
      const pid = (seconds.get(entry.second) ?? 0) > 1 ? ` · ${String(entry.pid)}` : "";
      return [entry.key, `started ${now - entry.at < DAY ? formatClock(entry.at, precision) : sizedAgo(entry.at, now)}${pid}`];
    }),
  );
};

/** The key an order from this row's sheet is tracked under, `null` for an emulator with no process. */
const keyOf = (item: Item): string | null => (item.kind === "app" ? orderKey(item.app.pid, item.row?.startTimeMs ?? null) : item.kind === "process" ? orderKey(item.row.pid, item.row.startTimeMs) : null);

/**
 * One row of the table: the name, what it is or its state under it, and its usage on the right (in grey while the
 * list is kept). It opens its sheet, and shows busy while an order sent from that sheet is on its way.
 */
function ItemRow({ item, disabled, started, cores, sortBy }: { readonly item: Item; readonly disabled: boolean; readonly started: string | null; readonly cores: number; readonly sortBy: SortBy }) {
  const row = item.row;
  const sending = useStore(inFlight);
  const key = keyOf(item);
  const state = stateTags({ paused: row?.paused === true, throttled: row?.throttled === true });
  const tags = [
    item.kind === "app" && row?.group === "protected" ? "System" : null,
    ...state.tags,
    item.kind === "app" && item.app.active ? "In front" : null,
  ].filter((tag) => tag !== null);
  const parts = [row === null ? (item.kind === "emulator" ? EMULATOR_KIND[item.emulator.kind] : "Open") : null, started, ...tags].filter((part) => part !== null);
  // "started 5:14 AM" reads lowercase after a middot and takes a capital when it leads the line.
  const line = parts.join(" · ");
  const spent = row === null ? null : usage(row, cores, sortBy);
  const open = () => sheet.open(item.kind === "app" ? appSheet(item.app, item.row, started) : item.kind === "emulator" ? emulatorSheet(item.emulator) : processSheet(item.row, item.emulator, started));
  return (
    <Row
      title={item.name}
      detail={line === "" ? undefined : `${line.charAt(0).toUpperCase()}${line.slice(1)}`}
      detailTone={disabled ? "text3" : state.tone}
      trailing={spent === null ? { kind: "more" } : { kind: "value", lead: spent.other, text: spent.sorted, tone: disabled ? "textStale" : "text", more: true }}
      onPress={open}
      disabled={disabled}
      busy={key !== null && sending.has(key)}
    />
  );
}

/**
 * Every open app and process by group. Opens sorted or filtered when a screen passes `sortBy` or `query`. Rows keep
 * their places while values change; they re-sort on focus, on a sort change and on pull to refresh.
 */
export function AppsScreen() {
  const remote = useRemote();
  const params = useRoute<RouteProp<{ readonly Apps: AppsParams }, "Apps">>().params;
  const [sortBy, setSortBy] = useState<SortBy>(params?.sortBy ?? "cpu");
  const [snapshot, setSnapshot] = useState<ProcessesSnapshot | null>(null);
  const [apps, setApps] = useState<AppsSnapshot | null>(null);
  const [appsFailed, setAppsFailed] = useState(false);
  // When the Mac last sent either list, so a kept list says how old it is.
  const [heardAt, setHeardAt] = useState<number | null>(null);
  const [query, setQuery] = useState(params?.query ?? "");
  const [opened, setOpened] = useState(params);
  const [refreshing, setRefreshing] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<GroupKey>>(new Set());
  const [reload, setReload] = useState(0);
  const [round, setRound] = useState(0);
  const [kept, setKept] = useState<{ readonly round: number; readonly order: Order }>({ round: -1, order: new Map() });
  const signal = useSignal();
  const now = useNow(60_000);
  const cores = useCores();

  // Opened again with new params (another alert, another program): take its sort and filter.
  if (opened !== params) {
    setOpened(params);
    if (params?.sortBy !== undefined) setSortBy(params.sortBy);
    if (params?.query !== undefined) setQuery(params.query);
    setRound((last) => last + 1);
  }

  useFocusEffect(
    useCallback(
      () =>
        remote.connection.watch(
          (client) => client["processes.watch"]({ sortBy, limit: 200 }),
          (next) => {
            setSnapshot(next);
            processList.set(next);
            setHeardAt(Date.now());
          },
        ),
      [remote, sortBy],
    ),
  );
  useFocusEffect(
    useCallback(() => {
      let live = true;
      let loading = false;
      // One call at a time: a slow answer can't land after, and overwrite, a newer one.
      const load = () => {
        if (loading) return;
        loading = true;
        void remote.connection.call((client) => client["apps.list"]({})).then((result) => {
          loading = false;
          if (!live) return;
          if (result.ok) {
            setApps(result.value);
            setHeardAt(Date.now());
          }
          setAppsFailed(!result.ok);
        });
      };
      load();
      const timer = setInterval(load, APPS_EVERY_MS);
      return () => {
        live = false;
        clearInterval(timer);
      };
    }, [remote]),
  );
  useFocusEffect(useCallback(() => setRound((last) => last + 1), []));

  const hasData = snapshot !== null || apps !== null;
  // The first load waits only while the Mac answers; Try again starts the wait over.
  const waiting = signal && !hasData;

  const fresh = useMemo(() => itemsOf(snapshot, apps, sortBy), [snapshot, apps, sortBy]);
  // A re-sort takes the fresh order once; between re-sorts rows keep their places.
  let order = kept.order;
  if (kept.round !== round) {
    order = orderOf(fresh);
    setKept({ round, order });
  }
  const items = arrange(fresh, order);
  const needle = query.trim().toLowerCase();
  const sections = GROUPS.flatMap((group) => {
    const all = (items.get(group.key) ?? []).filter((item) => needle === "" || item.name.toLowerCase().includes(needle));
    if (all.length === 0) return [];
    const collapse = needle === "" && !expanded.has(group.key);
    return [{ group, all, shown: collapse ? all.slice(0, COLLAPSED) : all, started: startedLines(items.get(group.key) ?? [], now) }];
  });
  const askApps = () =>
    remote.connection.call((client) => client["apps.list"]({})).then((result) => {
      if (result.ok) {
        setApps(result.value);
        setHeardAt(Date.now());
      }
      setAppsFailed(!result.ok);
    });
  const tryAgain = () => {
    remote.connection.wake("manual");
    setReload((last) => last + 1);
    void askApps();
  };
  // Away with a kept list: the first section says how old it is, as the reading screens do.
  const age = signal ? null : keptLine(freshnessOf(false, heardAt, now), now);
  const refresh = () => {
    if (!signal) return;
    setRefreshing(true);
    setRound((last) => last + 1);
    void askApps().then(() => setRefreshing(false));
  };

  const listNext = sections.length > 0 && !(signal && appsFailed);

  return (
    <Screen refresh={{ refreshing, onRefresh: refresh, enabled: signal }}>
      <Reach />
      {/* Two Screen children, not one, so the screen's gap sits between the field and the sort. */}
      {signal || hasData ? <SearchField value={query} onChangeText={setQuery} placeholder="Search apps and processes" disabled={!signal} /> : null}
      {signal || hasData ? (
        // The picker keeps 12 under itself and the screen gaps 8: with the list right under it, both go, so the first
        // section header sits 16 dp under the picker as on every other screen.
        <View style={{ marginBottom: listNext ? -20 : 0 }}>
          <Segmented
            label="Sort apps by"
            options={SORTS}
            value={sortBy}
            disabled={!signal}
            onChange={(next) => {
              setSortBy(next);
              setRound((last) => last + 1);
            }}
          />
        </View>
      ) : null}
      {signal && appsFailed ? <Notice icon="warningCircle" tone="warning" title="Open apps didn't load" detail="Your Mac didn't answer. Trying again soon." action="Try now" onAction={tryAgain} /> : null}
      {waiting ? <Waiting key={reload} label="Loading apps" onRetry={tryAgain} /> : null}
      {!signal && !hasData ? <Empty icon="appWindow" title="Apps come back with your Mac" /> : null}
      {hasData && sections.length === 0 ? <Empty icon="magnifyingGlass" title="Nothing found" detail={needle === "" ? undefined : `No app or process matches "${query.trim()}"`} /> : null}
      {sections.map(({ group, all, shown, started }, index) => {
        // The first section's corner carries the kept list's age, so that section lists everything instead of a Show all.
        const dated = index === 0 && age !== null;
        const rows = dated ? all : shown;
        return (
          <Section
            key={group.key}
            title={group.label}
            meta={dated ? age : undefined}
            action={rows.length < all.length ? `Show all ${String(all.length)}` : undefined}
            onAction={() => setExpanded(new Set([...expanded, group.key]))}
          >
            {rows.map((item) => (
              <ItemRow key={item.key} item={item} disabled={!signal} cores={cores} sortBy={sortBy} started={started.get(item.key) ?? null} />
            ))}
          </Section>
        );
      })}
    </Screen>
  );
}

