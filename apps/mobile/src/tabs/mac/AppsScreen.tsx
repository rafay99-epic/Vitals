import { type RouteProp, useFocusEffect, useRoute } from "@react-navigation/native";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { sizedAgo } from "@vitals/app/state/disk.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow, useSignal } from "@vitals/app/state/useVitals.ts";
import { freshnessOf } from "@vitals/app/state/vitals.ts";
import type { AppsSnapshot, Emulator, ProcessGroupId, ProcessRow, ProcessesSnapshot, RunningApp } from "@vitals/contracts";
import { useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { Icon } from "../../kit/Icon.tsx";
import { Banner, Empty, Row, Screen, SearchField, Section, Segmented, Waiting } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { Txt } from "../../kit/Text.tsx";
import { useTheme } from "../../kit/theme.ts";
import { useCores } from "../../lib/remote.ts";
import type { AppsParams } from "../../navigation.ts";
import { Reach } from "../../Reach.tsx";
import { GROUP } from "../alerts/groups.ts";
import { keptLine } from "./freshness.ts";
import { appSheet, EMULATOR_KIND, emulatorSheet, inFlight, orderKey, processSheet, usage } from "./ProcessSheets.tsx";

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

/** Names listed more than once in a group (several "claude"): those rows also say when each one started. */
const repeatedNames = (list: ReadonlyArray<Item>): ReadonlySet<string> => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const item of list) (seen.has(item.name) ? repeated : seen).add(item.name);
  return repeated;
};

/** The key an order from this row's sheet is tracked under, `null` for an emulator with no process. */
const keyOf = (item: Item): string | null => (item.kind === "app" ? orderKey(item.app.pid, item.row?.startTimeMs ?? null) : item.kind === "process" ? orderKey(item.row.pid, item.row.startTimeMs) : null);

/**
 * A live row's usage: the other metric first in grey, the sorted one last in full text, so the column the list is
 * sorted by runs down the right edge. Dots say the row opens a sheet.
 */
function UsageValue({ other, sorted }: { readonly other: string; readonly sorted: string }) {
  const theme = useTheme();
  return (
    <View style={styles.usage}>
      <Txt tone="text3" tabular lines={1}>
        {`${other} · `}
        <Txt tabular>{sorted}</Txt>
      </Txt>
      <Icon name="dotsThree" size={22} color={theme.text2} />
    </View>
  );
}

/**
 * One row of the table: the name, what it is or its state under it, and its usage on the right (in grey while the
 * list is kept). It opens its sheet, and shows busy while an order sent from that sheet is on its way.
 */
function ItemRow({ item, disabled, started, cores, sortBy }: { readonly item: Item; readonly disabled: boolean; readonly started: string | null; readonly cores: number; readonly sortBy: SortBy }) {
  const row = item.row;
  const sending = useStore(inFlight);
  const key = keyOf(item);
  const tags = [
    item.kind === "app" && row?.group === "protected" ? "System" : null,
    row?.paused === true ? "Paused" : null,
    row?.throttled === true ? "Slowed" : null,
    item.kind === "app" && item.app.active ? "In front" : null,
  ].filter((tag) => tag !== null);
  const parts = [row === null ? (item.kind === "emulator" ? EMULATOR_KIND[item.emulator.kind] : "Open") : null, started, ...tags].filter((part) => part !== null);
  // "started 2 h ago" reads lowercase after a middot and takes a capital when it leads the line.
  const line = parts.join(" · ");
  const spent = row === null ? null : usage(row, cores, sortBy);
  const open = () => sheet.open(item.kind === "app" ? appSheet(item.app, item.row, started) : item.kind === "emulator" ? emulatorSheet(item.emulator) : processSheet(item.row, item.emulator, started));
  return (
    <Row
      title={item.name}
      detail={line === "" ? undefined : `${line.charAt(0).toUpperCase()}${line.slice(1)}`}
      detailTone={row?.paused === true && !disabled ? "warning" : "text3"}
      trailing={spent === null ? { kind: "more" } : disabled ? { kind: "value", text: `${spent.other} · ${spent.sorted}`, tone: "textStale", more: true } : { kind: "custom", node: <UsageValue other={spent.other} sorted={spent.sorted} /> }}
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
    return [{ group, all, shown: collapse ? all.slice(0, COLLAPSED) : all, repeated: repeatedNames(items.get(group.key) ?? []) }];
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

  return (
    <Screen refresh={{ refreshing, onRefresh: refresh, enabled: signal }}>
      <Reach />
      {signal || hasData ? (
        <>
          <SearchField value={query} onChangeText={setQuery} placeholder="Search apps and processes" disabled={!signal} />
          <Segmented
            options={SORTS}
            value={sortBy}
            disabled={!signal}
            onChange={(next) => {
              setSortBy(next);
              setRound((last) => last + 1);
            }}
          />
        </>
      ) : null}
      {signal && appsFailed ? <Banner icon="warningCircle" tone="warning" title="Couldn't read open apps" detail="Trying again." /> : null}
      {waiting ? <Waiting key={reload} label="Loading apps" onRetry={tryAgain} /> : null}
      {!signal && !hasData ? <Empty icon="appWindow" title="Apps come back with your Mac" /> : null}
      {hasData && sections.length === 0 ? <Empty icon="magnifyingGlass" title="Nothing found" detail={needle === "" ? undefined : `No app or process matches "${query.trim()}".`} /> : null}
      {sections.map(({ group, all, shown, repeated }, index) => {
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
              <ItemRow key={item.key} item={item} disabled={!signal} cores={cores} sortBy={sortBy} started={item.row !== null && repeated.has(item.name) ? `started ${sizedAgo(item.row.startTimeMs, now)}` : null} />
            ))}
          </Section>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The row's own 14 dp gap between a value and its dots.
  usage: { flexDirection: "row", alignItems: "center", gap: 14 },
});
