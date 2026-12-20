import type { ConnectionState } from "@vitals/client-runtime";
import { sessions } from "@vitals/app/connection/session.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { secondsLeft } from "@vitals/app/state/countdown.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import { type CommandReceipt, type OutdatedSide, outdatedSide } from "@vitals/contracts";
import { formatClock, isAwayRoute, routeWord } from "@vitals/shared";
import { type ReactElement, useEffect, useState } from "react";

import type { IconName } from "./kit/Icon.tsx";
import { Notice } from "./kit/parts.tsx";
import { useMac } from "./lib/remote.ts";
import { ago } from "./tabs/mac/freshness.ts";

/** "Wi-Fi, then Tailscale": the routes the last try went through, in order, named by what they really are. */
const triedRoutes = (failures: ReadonlyArray<{ readonly kind: "lan" | "tailnet" }>, baseUrl: string | null): string => [...new Set(failures.map((failure) => routeWord(failure.kind, baseUrl)))].join(", then ");

/** What a connect tries, in order: Wi-Fi, then Tailscale only when an away route is saved. */
const plan = (baseUrl: string | null): string => (isAwayRoute(baseUrl) ? "Wi-Fi first, then Tailscale" : "Over Wi-Fi");


type Ending = { readonly icon: IconName; readonly title: (who: string) => string; readonly detail: string };

/** What the Mac is doing after this phone told it to stop: said plainly instead of "can't reach". */
const ENDINGS: Readonly<Record<string, Ending>> = {
  ShutDown: { icon: "power", title: (who) => `${who} was shut down`, detail: "Reconnects when it's back on" },
  Restart: { icon: "arrowClockwise", title: (who) => `${who} is restarting`, detail: "Reconnects when it's back" },
  LogOut: { icon: "signOut", title: (who) => `${who} logged out`, detail: "Reconnects when you log back in" },
};

/** An ending counts for half an hour after its countdown ran out, unless it was cancelled or refused. */
const ENDING_MS = 30 * 60_000;
const STOPPED: ReadonlySet<string> = new Set(["cancelled", "failed", "rejected"]);

const endingOf = (receipts: ReadonlyArray<CommandReceipt>, now: number): { readonly ending: Ending; readonly at: number; readonly deviceId: string } | null => {
  const counts = (receipt: CommandReceipt): boolean => ENDINGS[receipt.kind] !== undefined && receipt.deadlineAt !== null && receipt.deadlineAt <= now && now - receipt.deadlineAt < ENDING_MS && !STOPPED.has(receipt.status);
  let last: CommandReceipt | undefined;
  for (const receipt of receipts) if (counts(receipt)) last = receipt;
  const ending = last === undefined ? undefined : ENDINGS[last.kind];
  return last === undefined || ending === undefined || last.deadlineAt === null ? null : { ending, at: last.deadlineAt, deviceId: last.deviceId };
};

/** After this many failed tries (and a minute with no reading) the notice stops counting down and says the Mac is away. */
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
  const remote = useRemote();
  const baseUrl = useStore(remote.link).baseUrl;
  const at = useStore(remote.live.readingAt);
  // "Last seen" counts in minutes, so a slow clock is enough while connecting.
  const now = useNow(15_000);
  const shown = useAfter(500);
  if (!shown) return null;
  // The same shape as Can't reach (two lines, a Try now in place), so a failed connect doesn't push the page down.
  return <Notice icon="clock" tone="neutral" title={`Connecting to ${who}`} detail={`${plan(baseUrl)}\n${at === null ? "No reading yet" : `Last seen ${ago(at, now)}`}`} action="Try now" onAction={() => remote.connection.wake("manual")} />;
}

/**
 * The one way every screen that needs the Mac says it can't reach it: connecting, can't reach (still trying, with
 * the next try), away (stopped counting), or asleep. Each has Try now. Nothing renders while the Mac answers.
 */
export function Reach() {
  return useReach();
}

type Trouble = Extract<ConnectionState, { readonly _tag: "Backoff" | "Connecting" }>;

/** The reach notice as an element, or null while the Mac answers, for screens that stack it with other notices. */
export function useReach(): ReactElement | null {
  const remote = useRemote();
  const state = useStore(remote.connection.state);
  const who = useMac()?.name ?? null;
  // A retry after a failed try keeps the same notice in place, busy, instead of collapsing and coming back.
  const retrying = state._tag === "Connecting" && state.attempt > 1;
  if (!retrying && (state._tag === "Connecting" || state._tag === "Idle" || (state._tag === "Ready" && state.hello.mac === null))) return <Connecting who={who ?? "your Mac"} />;
  // Links that never come back by themselves say so on every screen, not only on the Mac tab.
  if (state._tag === "Revoked") return <Notice icon="xCircle" tone="error" title={`Removed on ${who ?? "your Mac"}`} detail="Pair again with a new code from the Mac" action="Pair again" onAction={() => void sessions.forget()} />;
  if (state._tag === "Incompatible") return <OutOfStep macProtocol={state.serverProtocol} />;
  if (state._tag === "Backoff" || (retrying && state._tag === "Connecting")) return <Unreachable state={state} name={who} />;
  return null;
}

const OUT_OF_STEP: Readonly<Record<OutdatedSide, string>> = { mac: "Update Vitals on your Mac", phone: "Update this app", unknown: "Update both apps" };

/** The phone and the Mac speak different versions: names the side to update, as the Mac tab does in full. */
function OutOfStep({ macProtocol }: { readonly macProtocol: number | null }) {
  return <Notice icon="downloadSimple" tone="warning" title={OUT_OF_STEP[outdatedSide(macProtocol)]} detail="Both have to be on the same version to talk" />;
}

/** Can't reach, away, asleep or shut down: the only branch that ticks every second, for its countdown and "last seen". */
function Unreachable({ state, name }: { readonly state: Trouble; readonly name: string | null }) {
  const remote = useRemote();
  const asleep = useStore(remote.events.asleepSince);
  const receipts = useStore(remote.events.receipts);
  const at = useStore(remote.live.readingAt);
  const baseUrl = useStore(remote.link).baseUrl;
  const now = useNow(1000);
  const who = name ?? "your Mac";
  const Who = name ?? "Your Mac";
  // When Try now was pressed, so the press shows busy even once the notice has stopped showing background tries.
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  const tryNow = () => {
    setPressedAt(Date.now());
    remote.connection.wake("manual");
  };
  const failed = state._tag === "Backoff" ? state.attempt : state.attempt - 1;
  // Away means a few tries failed and nothing came in for a minute, so "away" never sits beside "last seen just now".
  const away = failed >= AWAY_AFTER && (at === null || now - at >= AWAY_MS);
  const pressed = pressedAt !== null && now - pressedAt < PRESS_MS;
  // While it still counts down, a retry under 3 s away reads as running: busy once, not Try now beside "Trying again
  // now". Once away, background tries stay quiet and Try now stays put; only a press shows busy.
  const running = state._tag === "Connecting" || state.retryAt - now < SOON_MS;
  const trying = running && (!away || pressed);
  // Try now is always there and always pressable, in the same color, so the notice never changes shape or looks
  // disabled; only a press shows the spinner, while that try runs.
  const action = pressed && running ? { action: "Trying", busy: true } : { action: "Try now", onAction: tryNow };
  const seen = at === null ? "" : ` · last seen ${ago(at, now)}`;
  const ended = endingOf(receipts, now);
  if (ended !== null) return <Notice icon={ended.ending.icon} tone="neutral" title={ended.ending.title(Who)} detail={`${ended.deviceId === remote.credentials.deviceId ? "From this phone" : "From another device"} at ${formatClock(ended.at)} · ${ended.ending.detail.toLowerCase()}`} {...action} />;
  if (asleep !== null) return <Notice icon="moonStars" tone="neutral" title={`${Who} is asleep`} detail={`Since ${formatClock(asleep)} · reconnects when it wakes`} {...action} />;
  if (away) return <Notice icon="wifiSlash" tone="warning" title={`${Who} is away`} detail={`Reconnects on its own${seen}`} {...action} />;
  const routes = state._tag === "Backoff" ? triedRoutes(state.failures, baseUrl) : "";
  // Two lines in both phases: what was tried, then when the next try is, so the notice never changes size and a line
  // never ends on a dangling dot.
  const when = state._tag === "Connecting" || trying ? "retrying" : `next try in ${secondsLeft(state.retryAt, now)}`;
  const last = at === null ? `${when.charAt(0).toUpperCase()}${when.slice(1)}` : `Last seen ${ago(at, now)} · ${when}`;
  const detail = `${routes === "" ? plan(baseUrl) : `Tried ${routes}`}\n${last}`;
  return <Notice icon="wifiSlash" tone="warning" title={`Can't reach ${who}`} detail={detail} {...action} />;
}

/** A retry closer than this reads as "now" rather than a countdown that flickers through 2 s, 1 s, 0 s. */
const SOON_MS = 3000;

/** No reading for this long, after AWAY_AFTER failed tries, and the Mac reads as away. */
const AWAY_MS = 60_000;

/** How long a press of Try now shows busy while the Mac is away. */
const PRESS_MS = 6000;
