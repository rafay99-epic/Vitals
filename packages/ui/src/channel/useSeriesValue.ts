import { useEffect } from "react";
import { type SharedValue, useSharedValue } from "react-native-reanimated";

import type { GridSource, SeriesSource } from "../series.ts";

/** Mirrors a live source into a shared value, so worklets draw from it without a React render. */
const useMirror = <S extends { readonly subscribe: (listener: () => void) => () => void }, T>(source: S, read: (source: S) => T): SharedValue<T> => {
  const value = useSharedValue<T>(read(source));
  useEffect(() => {
    value.set(read(source));
    return source.subscribe(() => value.set(read(source)));
  }, [source, read, value]);
  return value;
};

const readValues = (source: SeriesSource): ReadonlyArray<number> => source.values();
const readRows = (source: GridSource): ReadonlyArray<ReadonlyArray<number>> => source.rows();

export const useSeriesValue = (source: SeriesSource): SharedValue<ReadonlyArray<number>> => useMirror(source, readValues);

export const useGridValue = (source: GridSource): SharedValue<ReadonlyArray<ReadonlyArray<number>>> => useMirror(source, readRows);
