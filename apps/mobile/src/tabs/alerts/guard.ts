import { useFocusEffect } from "@react-navigation/native";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { GuardSettings, GuardState } from "@vitals/contracts";
import { useCallback, useRef, useState } from "react";

import { toast } from "../../kit/toast.tsx";

export type Edit = (settings: GuardSettings) => GuardSettings;

export type Guard = {
  readonly state: GuardState | null;
  readonly fresh: boolean;
  readonly update: (edit: Edit) => void;
};

/**
 * Watches the Mac's guard while the screen is focused. Edits show at once and save in order against what the
 * Mac last confirmed, and wait for a snapshot taken since focus, and since the last reconnect, so they never
 * build on stale rules.
 */
export const useGuard = (): Guard => {
  const remote = useRemote();
  const ready = useStore(remote.connection.state)._tag === "Ready";
  const [watched, setWatched] = useState<GuardState | null>(null);
  const [fresh, setFresh] = useState(false);
  const confirmed = useRef<GuardSettings | null>(null);
  const queue = useRef<Promise<void> | null>(null);

  const receive = useCallback((next: GuardState) => {
    confirmed.current = next.settings;
    setWatched(next);
    setFresh(true);
  }, []);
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
      const unwatch = remote.connection.watch((client) => client["guard.watch"]({}), receive);
      return () => {
        unsubscribe();
        unwatch();
      };
    }, [remote, receive]),
  );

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

  return { state: ready ? watched : null, fresh: ready && fresh, update };
};
