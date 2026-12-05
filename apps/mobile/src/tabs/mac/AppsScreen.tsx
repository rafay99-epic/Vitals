import { useFocusEffect } from "@react-navigation/native";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { AppsSnapshot, Emulator, ProcessGroupId, ProcessRow, ProcessesSnapshot, RunningApp } from "@vitals/contracts";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Banner, Empty, Row, SearchField, Section, Segmented } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { useTheme } from "../../kit/theme.ts";
import { appSheet, EMULATOR_KIND, emulatorSheet, processSheet, usage } from "./ProcessSheets.tsx";

type GroupKey = "apps" | ProcessGroupId;
type SortBy = "cpu" | "memory";

const GROUPS: ReadonlyArray<{ readonly key: GroupKey; readonly label: string; readonly icon: IconName }> = [
  { key: "apps", label: "Open apps", icon: "appWindow" },
  { key: "agents", label: "Agents", icon: "sparkle" },
  { key: "emulators", label: "Emulators", icon: "deviceMobile" },
  { key: "devServers", label: "Dev servers", icon: "terminalWindow" },
  { key: "browsers", label: "Browsers", icon: "link" },
  { key: "other", label: "Background", icon: "gearSix" },
  { key: "protected", label: "System", icon: "shieldCheck" },
];

const SORTS: ReadonlyArray<{ readonly value: SortBy; readonly label: string }> = [
  { value: "cpu", label: "CPU" },
  { value: "memory", label: "Memory" },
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
      .map((row): Item => ({ kind: "process", key: `${String(row.pid)}-${String(row.startTimeMs)}`, name: row.name, row, emulator: emulators.get(row.pid) ?? null }));
    result.set(group.key, group.key === "emulators" ? emulatorItems(loose, processes, apps?.emulators.length ?? 0) : processes);
  }
  return result;
};

function ItemRow({ item, icon }: { readonly item: Item; readonly icon: IconName }) {
  const row = item.row;
  const tags = [
    item.kind === "app" && row?.group === "protected" ? "System" : null,
    row?.paused === true ? "Paused" : null,
    row?.throttled === true ? "Slowed" : null,
    item.kind === "app" && item.app.active ? "In front" : null,
  ].filter((tag) => tag !== null);
  const detail = [row === null ? (item.kind === "emulator" ? EMULATOR_KIND[item.emulator.kind] : "Open") : usage(row), ...tags].join(" · ");
  const open = () => sheet.open(item.kind === "app" ? appSheet(item.app, item.row) : item.kind === "emulator" ? emulatorSheet(item.emulator) : processSheet(item.row, item.emulator));
  return <Row icon={icon} title={item.name} detail={detail} detailTone={row?.paused === true ? "warning" : "text3"} onPress={open} />;
}

export function AppsScreen() {
  const remote = useRemote();
  const theme = useTheme();
  const [sortBy, setSortBy] = useState<SortBy>("cpu");
  const [snapshot, setSnapshot] = useState<ProcessesSnapshot | null>(null);
  const [apps, setApps] = useState<AppsSnapshot | null>(null);
  const [appsFailed, setAppsFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<GroupKey>>(new Set());

  useFocusEffect(useCallback(() => remote.connection.watch((client) => client["processes.watch"]({ sortBy, limit: 200 }), setSnapshot), [remote, sortBy]));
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
          if (result.ok) setApps(result.value);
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

  const items = useMemo(() => itemsOf(snapshot, apps, sortBy), [snapshot, apps, sortBy]);
  const needle = query.trim().toLowerCase();
  const sections = GROUPS.flatMap((group) => {
    const all = (items.get(group.key) ?? []).filter((item) => needle === "" || item.name.toLowerCase().includes(needle));
    if (all.length === 0) return [];
    const collapse = needle === "" && !expanded.has(group.key);
    return [{ group, all, shown: collapse ? all.slice(0, COLLAPSED) : all }];
  });
  const loading = snapshot === null && apps === null && !appsFailed;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 120, gap: 8 }}
    >
      <SearchField value={query} onChangeText={setQuery} placeholder="Search apps and processes" />
      <Segmented options={SORTS} value={sortBy} onChange={setSortBy} />
      {appsFailed ? <Banner icon="warningCircle" tone="warning" title="Open apps could not be read" detail="Trying again." /> : null}
      {loading ? (
        <View style={{ paddingVertical: 40 }}>
          <ActivityIndicator color={theme.text3} />
        </View>
      ) : null}
      {!loading && sections.length === 0 ? <Empty icon="magnifyingGlass" title="Nothing found" detail={needle === "" ? undefined : `No app or process matches "${query.trim()}".`} /> : null}
      {sections.map(({ group, all, shown }) => (
        <Section
          key={group.key}
          title={group.label}
          action={shown.length < all.length ? `Show all ${String(all.length)}` : undefined}
          onAction={() => setExpanded(new Set([...expanded, group.key]))}
        >
          {shown.map((item) => (
            <ItemRow key={item.key} item={item} icon={group.icon} />
          ))}
        </Section>
      ))}
    </ScrollView>
  );
}
