import type { ReadableStore } from "@vitals/client-runtime";
import { useMemo, useSyncExternalStore } from "react";

export const useStore = <T>(store: ReadableStore<T>): T => useSyncExternalStore(store.subscribe, store.get, store.get);

const shallowEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) || Array.isArray(b)) return false;
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  return left.length === right.size && left.every(([key, value]) => right.has(key) && Object.is(value, right.get(key)));
};

/**
 * A reader of `select(store.get())` that hands back its last result while the store holds the same value,
 * or while a fresh value selects to something shallow-equal. A store that re-emits an equal state then wakes no one.
 */
export const selector = <T, S>(store: ReadableStore<T>, select: (value: T) => S): (() => S) => {
  let cache: { readonly source: T; readonly value: S } | null = null;
  return () => {
    const source = store.get();
    if (cache !== null && Object.is(cache.source, source)) return cache.value;
    const fresh = select(source);
    const value = cache !== null && shallowEqual(cache.value, fresh) ? cache.value : fresh;
    cache = { source, value };
    return value;
  };
};

/** Subscribes to only what `select` picks from a store. Keep `select` at module level so its cache lives across renders. */
export const useSelect = <T, S>(store: ReadableStore<T>, select: (value: T) => S): S => {
  const read = useMemo(() => selector(store, select), [store, select]);
  return useSyncExternalStore(store.subscribe, read, read);
};
