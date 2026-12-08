import { stayConnected } from "@vitals/app/connection/session.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { isReady, macOf, useConnection } from "@vitals/app/state/useVitals.ts";
import type { ConnectionState } from "@vitals/client-runtime";
import { type OutdatedSide, outdatedSide } from "@vitals/contracts";
import { useEffect } from "react";
import { AppState } from "react-native";

import { describeLink, holdLink, linkHeld, releaseLink } from "vitals-share";
import { shareFiles } from "./lib/share.ts";

const OUT_OF_STEP_LINE: Record<OutdatedSide, string> = {
  phone: "Update Vitals Remote to connect",
  mac: "Update Vitals on your Mac to connect",
  unknown: "Update Vitals and this app to connect",
};

/** The notification's line for a connection state. Plain words, nothing the link can't back up. */
const lineOf = (state: ConnectionState): string => {
  switch (state._tag) {
    case "Ready":
      return `Connected over ${state.route === "lan" ? "Wi-Fi" : "Tailscale"}`;
    case "Idle":
    case "Connecting":
      return "Connecting";
    case "Backoff":
      return "Reconnecting";
    case "Suspended":
      return "Paused";
    case "Revoked":
      return "Removed on the Mac";
    case "Incompatible":
      return OUT_OF_STEP_LINE[outdatedSide(state.serverProtocol)];
  }
};

const endedOf = (state: ConnectionState): boolean => state._tag === "Revoked" || state._tag === "Incompatible";

/**
 * Keeps the link to the Mac alive while paired, even with the app closed (Android), behind one
 * ongoing notification. It starts each time the app opens; Disconnect in the notification stops it
 * until the next open. The Mac removing this phone stops it for good.
 */
export function LinkSync() {
  const line = useConnection(lineOf);
  const ready = useConnection(isReady);
  const ended = useConnection(endedOf);
  const saved = useStore(useRemote().link).mac;
  // Off the link the Mac still has a name: the one it last introduced itself with.
  const name = (useConnection(macOf) ?? saved)?.name ?? "Your Mac";
  const sharing = useStore(shareFiles);

  useEffect(() => {
    if (ended) return;
    if (AppState.currentState === "active") void holdLink();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void holdLink();
    });
    return () => {
      subscription.remove();
      releaseLink();
    };
  }, [ended]);

  // Held means stay connected. Let go with the app in the background (Disconnect) and the session pauses it.
  useEffect(() => linkHeld.subscribe(() => stayConnected.set(linkHeld.get())), []);

  useEffect(() => describeLink(name, ready && sharing ? `${line} · sharing files` : line), [name, line, ready, sharing]);

  return null;
}
