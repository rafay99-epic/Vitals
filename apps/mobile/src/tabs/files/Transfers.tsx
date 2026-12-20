import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { formatAmount } from "@vitals/app/features/clips/format.ts";
import type { Moving } from "@vitals/app/state/clips.ts";
import { fraction, type Progress as TransferProgress } from "@vitals/app/state/transfer.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { routeOf, useConnection } from "@vitals/app/state/useVitals.ts";
import { Alert } from "react-native";

import { useTheme } from "../../kit/theme.ts";
import { Dock, toast } from "../../kit/toast.tsx";
import { HELD } from "../../lib/drops.ts";
import { useFocusedRoute } from "./TransferBar.tsx";
import { TransferRow } from "./TransferRows.tsx";

/** Text-only sends finish in one call, so they get no progress, unless they're waiting for the Mac. */
const visible = (moving: Moving, progress: TransferProgress): boolean => moving.direction === "down" || progress.total > 0 || progress.phase === "waiting";

const cancel = (moving: Moving) => {
  if (moving.transfer.stopped) return;
  moving.transfer.cancel();
  toast.show(moving.direction === "up" ? "Stopped. Nothing was left on the Mac." : "Stopped. Nothing was saved.");
};

/** Asks before stopping, like every other transfer. */
const confirmStop = (moving: Moving) =>
  Alert.alert(`Stop ${moving.transfer.label}?`, moving.direction === "up" ? "Nothing is left on the Mac." : "Nothing is saved.", [
    { text: "Keep Going", style: "cancel" },
    { text: "Stop", style: "destructive", onPress: () => cancel(moving) },
  ]);

/** The Mac may clone or zip a file before the first chunk, which can take a while for big folders. */
const preparing = (moving: Moving, progress: TransferProgress): boolean => moving.direction === "down" && progress.done === 0 && progress.phase === "running";

/**
 * "3.1 of 7.9 MB · 39%", "Preparing on your Mac", "Placing on your Mac" once uploaded, or the amount and why it
 * waits while the connection is down, like a held drop. Offline the percent goes: a frozen one reads as progress.
 */
const amountLine = (moving: Moving, progress: TransferProgress, offline: boolean): string => {
  if (progress.phase === "waiting") return progress.total > 0 ? `${formatAmount(progress.done, progress.total, false)} · ${HELD}` : HELD;
  if (moving.direction === "up" && progress.phase === "done") return "Placing on your Mac";
  if (preparing(moving, progress)) return "Preparing on your Mac";
  return formatAmount(progress.done, progress.total, !offline);
};

/** Name, how far, the route while it moves, a bar and Stop while it can still stop: the same row every transfer uses. `docked` puts it in a Dock. */
function Moved({ moving, docked }: { readonly moving: Moving; readonly docked: boolean }) {
  const theme = useTheme();
  const progress = useStore(moving.transfer.progress);
  const via = useConnection(routeOf);
  if (!visible(moving, progress)) return null;
  // While the Mac can't be reached the amount is a kept number: grey, with no route word.
  const offline = via === null;
  const route = via === null ? null : via === "lan" ? "Wi-Fi" : "Tailscale";
  const amount = amountLine(moving, progress, offline);
  const live = route !== null && progress.phase === "running" && !preparing(moving, progress);
  const waiting = progress.phase === "waiting";
  const canStop = progress.phase === "running" || waiting;
  const row = (
    <TransferRow
      outgoing={moving.direction === "up"}
      tint={offline ? theme.text3 : waiting ? theme.warning : theme.brandText}
      bar={offline ? theme.text3 : waiting ? theme.warning : theme.progress}
      title={moving.transfer.label}
      line={live ? `${amount} · ${route}` : amount}
      tone={waiting && !offline ? "warning" : "text3"}
      progress={fraction(progress)}
      controls={canStop ? [{ icon: "x", label: "Stop", onPress: () => confirmStop(moving) }] : []}
      wide={!docked}
      docked={docked}
    />
  );
  // Docked, the band comes and goes with the row, so a text-only send never leaves an empty band behind.
  return docked ? <Dock>{row}</Dock> : row;
}

/** Clipboard downloads and uploads in the dock above the tabs, each with Stop. The Clipboard screen lists them itself. */
export function TransferStrip() {
  const moving = useStore(useRemote().clips.moving);
  const route = useFocusedRoute();
  if (route === "Clipboard") return null;
  return moving.map((item) => <Moved key={item.id} moving={item} docked />);
}

/** The same transfers as rows on the Clipboard screen. */
export function TransferCard() {
  const moving = useStore(useRemote().clips.moving);
  return moving.map((item) => <Moved key={item.id} moving={item} docked={false} />);
}
