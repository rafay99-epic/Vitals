import type { ConnectionState, RouteKind } from "@vitals/client-runtime";
import type { Hello, LiveSample, MacInfo } from "@vitals/contracts";
import { useCallback, useEffect, useState } from "react";

import { useRemote } from "../connection/useRemote.ts";
import { hasSignal, type Link, linkOf, sampleWord, stateWord, type Word } from "./vitals.ts";
import { useSelect, useStore } from "./useStore.ts";

/**
 * Picks from the connection state and re-renders only when the pick changes. The heartbeat re-emits an
 * equal Ready every 15 s, so components that need only part of it read through this, with a module-level `select`.
 */
export const useConnection = <S>(select: (state: ConnectionState) => S): S => useSelect(useRemote().connection.state, select);

export const isReady = (state: ConnectionState): boolean => state._tag === "Ready";

/** The session's hello while connected. It is one object per session, so a heartbeat keeps it. */
export const helloOf = (state: ConnectionState): Hello | null => (state._tag === "Ready" ? state.hello : null);

export const routeOf = (state: ConnectionState): RouteKind | null => (state._tag === "Ready" ? state.route : null);

/** The route in use and its last round trip, while connected. */
export const sessionOf = (state: ConnectionState) => (state._tag === "Ready" ? { route: state.route, latencyMs: state.latencyMs } : null);

export const macOf = (state: ConnectionState): MacInfo | null => (state._tag === "Ready" ? state.hello.mac : null);

/** The Mac's memory size, the top of the memory chart. */
export const memoryOf = (state: ConnectionState): number | null => macOf(state)?.memoryBytes ?? null;

/** When the current session started, while it has the Mac's info; one value per session, so heartbeats keep it. */
const liveSinceOf = (state: ConnectionState): number | null => (state._tag === "Ready" && state.hello.mac !== null ? state.since : null);

/** Whether the reading on screen came from the Mac during this session. */
export const useLive = (): boolean => {
  const since = useConnection(liveSinceOf);
  const at = useStore(useRemote().live.readingAt);
  return since !== null && at !== null && at >= since;
};

/** The live reading only: off the link this is `select(null)`, so a screen never passes an old number off as current. */
export const useLatest = <S>(select: (sample: LiveSample | null) => S): S => {
  const live = useLive();
  const value = useSelect(useRemote().live.latest, select);
  return live ? value : select(null);
};

/** The last reading, live or kept from earlier; pair it with `useFreshness` to show how old it is. */
export const useLastReading = <S>(select: (sample: LiveSample | null) => S): S => useSelect(useRemote().live.latest, select);

/** A live reading this quiet is shown as old. */
const QUIET_MS = 10_000;
/** A kept reading this old is not shown at all. */
const STALE_MS = 30 * 60_000;

export type Freshness =
  | { readonly kind: "live" }
  | { readonly kind: "saved"; readonly at: number }
  | { readonly kind: "old"; readonly at: number }
  | { readonly kind: "none" };

/** How current the reading on screen is, as of `now`. */
export const useFreshness = (now: number): Freshness => {
  const live = useLive();
  const at = useStore(useRemote().live.readingAt);
  if (at === null) return { kind: "none" };
  if (live && now - at < QUIET_MS) return { kind: "live" };
  return now - at < STALE_MS ? { kind: "saved", at } : { kind: "old", at };
};

export const useLink = (): Link => useConnection(linkOf);

export const useSignal = (): boolean => useConnection(hasSignal);

export const useWord = (): Word => {
  const remote = useRemote();
  const vitals = useSelect(remote.live.latest, sampleWord);
  const alerts = useStore(remote.events.alerts);
  const signal = useSignal();
  const asleep = useStore(remote.events.asleepSince) !== null;
  const calmed = useStore(remote.events.calmed);
  return stateWord({ vitals, alerts, signal, asleep, calmed });
};

export const useNow = (everyMs: number): number => {
  const [now, setNow] = useState(Date.now);
  const tick = useCallback(() => setNow(Date.now()), []);
  useEffect(() => {
    const timer = setInterval(tick, everyMs);
    return () => clearInterval(timer);
  }, [everyMs, tick]);
  return now;
};
