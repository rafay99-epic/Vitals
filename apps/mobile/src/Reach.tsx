import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { secondsLeft } from "@vitals/app/state/countdown.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import { formatClock } from "@vitals/shared";
import { useEffect, useState } from "react";

import { Notice } from "./kit/parts.tsx";
import { useMac } from "./lib/remote.ts";

const ROUTE_WORD = { lan: "Wi-Fi", tailnet: "Tailscale" } as const;

/** "Wi-Fi, then Tailscale": the routes the last try went through, in order. */
const triedRoutes = (failures: ReadonlyArray<{ readonly kind: keyof typeof ROUTE_WORD }>): string => [...new Set(failures.map((failure) => failure.kind))].map((kind) => ROUTE_WORD[kind]).join(", then ");

/** After this many failed tries the notice stops counting down and says the Mac is away. */
const AWAY_AFTER = 4;

/** Shows only after half a second, so a quick connect never flashes it. */
const useAfter = (ms: number): boolean => {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return shown;
};

function Connecting({ who }: { readonly who: string }) {
  const shown = useAfter(500);
  if (!shown) return null;
  return <Notice icon="clock" tone="neutral" title={`Connecting to ${who}`} detail="Trying Wi-Fi first, then Tailscale" />;
}

/**
 * The one way every screen that needs the Mac says it can't reach it: connecting, can't reach (still trying, with
 * the next try), away (stopped counting), or asleep. Each has Try now. Nothing renders while the Mac answers.
 */
export function Reach() {
  const remote = useRemote();
  const state = useStore(remote.connection.state);
  const asleep = useStore(remote.events.asleepSince);
  const at = useStore(remote.live.readingAt);
  const name = useMac()?.name ?? null;
  const who = name ?? "your Mac";
  const Who = name ?? "Your Mac";
  const now = useNow(1000);
  const tryNow = () => remote.connection.wake("manual");
  if (state._tag === "Connecting" || state._tag === "Idle" || (state._tag === "Ready" && state.hello.mac === null)) return <Connecting who={who} />;
  if (state._tag !== "Backoff") return null;
  const seen = at === null ? "" : ` · last seen ${formatClock(at)}`;
  if (asleep !== null) return <Notice icon="moonStars" tone="neutral" title={`${Who} is asleep`} detail={`Since ${formatClock(asleep)} · reconnects when it wakes`} action="Try now" onAction={tryNow} />;
  if (state.attempt >= AWAY_AFTER) return <Notice icon="wifiSlash" tone="neutral" title={`${Who} is away`} detail={`Reconnects on its own${seen}`} action="Try now" onAction={tryNow} />;
  const routes = triedRoutes(state.failures);
  return <Notice icon="wifiSlash" tone="warning" title={`Can't reach ${who}`} detail={`Next try in ${secondsLeft(state.retryAt, now)}${routes === "" ? "" : ` · tried ${routes}`}`} action="Try now" onAction={tryNow} />;
}
