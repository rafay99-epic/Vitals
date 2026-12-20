import { useFocusEffect } from "@react-navigation/native";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { isReady, useConnection } from "@vitals/app/state/useVitals.ts";
import type { GuardSettings, GuardState } from "@vitals/contracts";
import { useCallback, useRef, useState } from "react";

import { toast } from "../../kit/toast.tsx";

export type Edit = (settings: GuardSettings) => GuardSettings;

export type Guard = {
  readonly state: GuardState | null;
  readonly fresh: boolean;
  readonly update: (edit: Edit) => void;
  /** Watches again from scratch. Resolves on the next snapshot, or after a few seconds without one. */
  readonly retry: () => Promise<void>;
  /** Counts retries, so a waiting line can start over with each one. */
  readonly attempt: number;
};

/** How long a retry waits for the Mac's next snapshot before it gives up quietly. */
const RETRY_MS = 5000;

/**
 * Watches the Mac's guard while the screen is focused. Edits show at once and save in order against what the
 * Mac last confirmed, and wait for a snapshot taken since focus, and since the last reconnect, so they never
 * build on stale rules.
 */
export const useGuard = (): Guard => {
  const remote = useRemote();
  const ready = useConnection(isReady);
  const [watched, setWatched] = useState<GuardState | null>(null);
  const [fresh, setFresh] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const confirmed = useRef<GuardSettings | null>(null);
  const queue = useRef<Promise<void> | null>(null);
  const waiters = useRef<Array<() => void>>([]);
  const unwatch = useRef<(() => void) | null>(null);

  const receive = useCallback((next: GuardState) => {
    confirmed.current = next.settings;
    setWatched(next);
    setFresh(true);
    for (const done of waiters.current.splice(0)) done();
  }, []);
  const watch = useCallback(() => {
    unwatch.current?.();
    unwatch.current = remote.connection.watch((client) => client["guard.watch"]({}), receive);
  }, [remote, receive]);
  useFocusEffect(
    useCallback(() => {
      setFresh(false);
      // A dropped connection may have missed changes made on the Mac: wait for the next session's snapshot.
      const unsubscribe = remote.connection.state.subscribe(() => {
        if (remote.connection.state.get()._tag === "Ready") return;
        confirmed.current = null;
        setWatched(null);
        setFresh(false);
      });
      watch();
      return () => {
        unsubscribe();
        unwatch.current?.();
        unwatch.current = null;
      };
    }, [remote, watch]),
  );

  const retry = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, RETRY_MS);
      waiters.current.push(() => {
        clearTimeout(timer);
        resolve();
      });
      remote.connection.wake("manual");
      setAttempt((last) => last + 1);
      // Only while the screen is focused; out of focus there is nothing to watch.
      if (unwatch.current !== null) watch();
    });

  const revert = () => setWatched((current) => (current === null || confirmed.current === null ? current : { ...current, settings: confirmed.current }));
  const save = async (edit: Edit) => {
    const base = confirmed.current;
    if (base === null) return;
    const result = await remote.connection.call((client) => client["guard.update"](edit(base)));
    if (!result.ok) {
      toast.show(result.error.message, { tone: "bad" });
      revert();
      return;
    }
    confirmed.current = result.value;
    setWatched((current) => (current === null ? current : { ...current, settings: result.value }));
  };
  const update = (edit: Edit) => {
    setWatched((current) => (current === null ? current : { ...current, settings: edit(current.settings) }));
    queue.current = (queue.current ?? Promise.resolve())
      .then(() => save(edit))
      .catch(() => {
        toast.show("That change didn't save. Try again.", { tone: "bad" });
        revert();
      });
  };

  return { state: ready ? watched : null, fresh: ready && fresh, update, retry, attempt };
};
