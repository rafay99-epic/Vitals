import { useEffect } from "react";
import { type SharedValue, useSharedValue } from "react-native-reanimated";

import type { GridSource, SeriesSource } from "../series.ts";

/** Mirrors a live source into a shared value, so worklets draw from it without a React render. */
const useMirror = <T>(read: () => T, subscribe: (listener: () => void) => () => void): SharedValue<T> => {
  const value = useSharedValue<T>(read());
  useEffect(() => {
    value.set(read());
    return subscribe(() => value.set(read()));
  }, [read, subscribe, value]);
  return value;
};

export const useSeriesValue = (source: SeriesSource): SharedValue<ReadonlyArray<number>> => useMirror(source.values, source.subscribe);

export const useGridValue = (source: GridSource): SharedValue<ReadonlyArray<ReadonlyArray<number>>> => useMirror(source.rows, source.subscribe);
