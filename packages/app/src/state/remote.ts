import {
  BACKGROUND_RETRY_MAX_DELAY_MS,
  type Connection,
  type ConnectionOptions,
  type ConnectionState,
  createConnection,
  deviceKeyText,
  type Route,
  RETRY_MAX_DELAY_MS,
  type RouteKind,
  Store,
} from "@vitals/client-runtime";
import { orderLabel } from "./commands.ts";
import { type ActivityLevel, type Command, type CommandReceipt, type LanEndpoint, type MacRoutes, CommandId } from "@vitals/contracts";
import type { KeyPair } from "@vitals/noise";
import { newId } from "@vitals/shared";
import { motion, type ToastTone } from "@vitals/ui";
import * as Schema from "effect/Schema";
import Constants from "expo-constants";
import { AppState } from "react-native";

import { localNetwork, nearby, nearbyEndpoints } from "../connection/nearby.ts";
import { tunnel } from "../connection/tunnel.ts";
import { devicePushToken, pushTarget } from "../notifications/push";
import { openShelf } from "../persistence/dropShelf";
import { updateInfo } from "../features/updates/updateInfo";
import type { Credentials } from "../persistence/credentialsSchema.ts";
import { clientLog } from "./clientLog.ts";
import { MacClips } from "./clips.ts";
import { dropEngine } from "./dropEngine";
import { dropEndpoints, MacDrops } from "./drops.ts";
import { MacFiles } from "./files.ts";
import { MacTerminals } from "./terminal.ts";
import { diagnostics, instrumentConnection } from "./diagnostics.ts";
import { clearJournal, note } from "./journal.ts";
import { MacEvents } from "./events.ts";
import { LiveData } from "./live.ts";

const makeCommandId = Schema.decodeUnknownSync(CommandId);
const FLUSH_MS = 10_000;
// This module loads with the app, so it stands in for launch when timing the first connect.
const LAUNCHED_AT = Date.now();
const FIRST_SAMPLE_WINDOW_MS = 30_000;

const UPDATE = updateInfo();

/** This build as the Mac sees it: the app version, plus the over-the-air update it runs, if any. */
export const CLIENT_VERSION = `${Constants.expoConfig?.version ?? "0"}${UPDATE.embedded ? "" : `+${UPDATE.running}`}`;

export interface Toast {
  readonly message: string;
  readonly tone: ToastTone;
  readonly at: number;
}

const sameEndpoint = (left: LanEndpoint, right: LanEndpoint) => left.host === right.host && left.port === right.port;

const uniqueEndpoints = (endpoints: ReadonlyArray<LanEndpoint>): ReadonlyArray<LanEndpoint> =>
  endpoints.filter((endpoint, index) => endpoints.findIndex((other) => sameEndpoint(other, endpoint)) === index);

const lanEndpointsOf = (credentials: Credentials): ReadonlyArray<LanEndpoint> =>
  localNetwork.get() ? uniqueEndpoints([...nearbyEndpoints(credentials.macKey), ...(credentials.lan ?? [])]) : [];

const tunnelRoutes = (credentials: Credentials): ReadonlyArray<Route> => {
  const state = tunnel.get();
  return credentials.builtInTailscale === true && state._tag === "Ready" ? [{ _tag: "Lan", host: "127.0.0.1", port: state.port, tunnel: true }] : [];
};

export const routesOf = (credentials: Credentials): ReadonlyArray<Route> => [
  ...lanEndpointsOf(credentials).map((endpoint): Route => ({ _tag: "Lan", host: endpoint.host, port: endpoint.port })),
  ...tunnelRoutes(credentials),
  ...(credentials.baseUrl === null ? [] : [{ _tag: "Tailnet", baseUrl: credentials.baseUrl } satisfies Route]),
];

const learnRoutes = (credentials: Credentials, routes: MacRoutes, via: RouteKind): Credentials => {
  const pinned = credentials.macKey ?? null;
  const rekeyed = pinned !== null && pinned !== routes.key;
  if (rekeyed && via !== "tailnet") return credentials;
  return {
    ...credentials,
    ...(rekeyed ? { lanBound: false } : {}),
    macKey: routes.key,
    lan: routes.lan,
    baseUrl: routes.tailnet ?? credentials.baseUrl,
    owner: routes.owner ?? credentials.owner ?? null,
    ...(routes.tls === undefined ? {} : { tls: routes.tls }),
  };
};

export const dropEndpointsOf = (credentials: Credentials) =>
  dropEndpoints({ hosts: lanEndpointsOf(credentials).map((endpoint) => endpoint.host), tls: credentials.tls, tailnet: credentials.baseUrl, builtIn: credentials.builtInTailscale === true });

/** What a failed order says when the Mac gave no reason: its plain name, never the wire tag ("Mute didn't work."). */
const failedText = (tag: string): string => {
  const label = orderLabel(tag);
  return label === tag ? "Your Mac couldn't do that. Try again." : `${label} didn't work. Try again.`;
};

export class Remote {
  readonly connection: Connection;
  readonly live: LiveData;
  readonly events: MacEvents;
  readonly clips: MacClips;
  readonly drops: MacDrops;
  readonly files: MacFiles;
  readonly terminals: MacTerminals;
  readonly toast = new Store<Toast | null>(null);
  readonly link: Store<Credentials>;
  private disposed = false;
  private readonly flushTimer: ReturnType<typeof setInterval>;
  private flushing = false;
  private readonly stopSampleClock: (() => void) | null;
  private readonly stopFirstSample: () => void;
  private readonly stopMacMemory: () => void;

  private readonly stopNearbyWatch: () => void;
  private readonly stopLocalWatch: () => void;
  private readonly stopTunnelWatch: () => void;
  private readonly relink: (next: Credentials) => void;
  private readonly stopBind: () => void;
  private readonly stopPush: () => void;

  constructor(
    credentials: Credentials,
    deviceKey: KeyPair | null,
    webSocket: ConnectionOptions["webSocket"],
    onLink: (credentials: Credentials) => void,
  ) {
    this.link = new Store(credentials);
    // When the last connect finished; cleared once its first reading arrives.
    let connectedAt: number | null = null;
    const relink = (next: Credentials) => {
      if (JSON.stringify(next) === JSON.stringify(this.link.get())) return;
      this.link.set(next);
      onLink(next);
    };
    this.relink = relink;
    this.connection = instrumentConnection(
      createConnection({
        routes: () => routesOf(this.link.get()),
        token: credentials.token,
        macKey: () => this.link.get().macKey ?? null,
        deviceKey,
        onRoutes: (routes, via) => relink(learnRoutes(this.link.get(), routes, via)),
        onConnected: (timing) => {
          connectedAt = Date.now();
          this.record("info", "client.conn.ready", { ...timing, sinceLaunchMs: connectedAt - LAUNCHED_AT });
        },
        lanEnrolled: () => this.link.get().lanBound === true,
        onLanUnknown: () => relink({ ...this.link.get(), lanBound: false }),
        clientVersion: CLIENT_VERSION,
        retryCapMs: () => (AppState.currentState === "active" ? RETRY_MAX_DELAY_MS : BACKGROUND_RETRY_MAX_DELAY_MS),
        webSocket,
        onTransition: (from, to) => {
          if (sameShape(from, to)) return;
          diagnostics.transition(from, to);
          note("link", lineOf(to));
          this.record(to._tag === "Backoff" ? "warn" : "info", "client.conn.state", transitionData(from, to));
        },
      }),
    );
    this.live = new LiveData(this.connection);
    this.stopSampleClock = diagnostics.enabled ? this.live.latest.subscribe(() => diagnostics.sample(Date.now())) : null;
    this.stopFirstSample = this.live.latest.subscribe(() => {
      if (connectedAt === null || this.live.receivedAt < connectedAt) return;
      const now = Date.now();
      // A reading that came much later belongs to a screen opened later, not to the connect.
      if (now - connectedAt > FIRST_SAMPLE_WINDOW_MS) {
        connectedAt = null;
        return;
      }
      const state = this.connection.state.get();
      this.record("info", "client.conn.firstSample", { afterConnectMs: now - connectedAt, sinceLaunchMs: now - LAUNCHED_AT, ...(state._tag === "Ready" ? { route: state.route } : {}) });
      connectedAt = null;
    });
    // The Mac's name and model are kept with the pairing, so the next launch can show them before connecting.
    this.stopMacMemory = this.connection.state.subscribe(() => {
      const state = this.connection.state.get();
      if (state._tag === "Ready" && state.hello.mac !== null) relink({ ...this.link.get(), mac: state.hello.mac });
    });
    this.events = new MacEvents(this.connection);
    this.clips = new MacClips(this.connection, (message) => this.show(message, "bad"));
    this.drops = new MacDrops(this.connection, dropEngine, openShelf(), credentials.deviceId, () => dropEndpointsOf(this.link.get()), (message) => this.show(message, "bad"), pushTarget);
    this.files = new MacFiles(this.connection);
    this.terminals = new MacTerminals(this.connection);
    this.flushTimer = setInterval(() => void this.flush(), FLUSH_MS);
    this.stopTunnelWatch = tunnel.subscribe(() => {
      if (tunnel.get()._tag === "Ready") this.connection.wake("network");
    });
    // Wi-Fi routes exist only on a local network; when that comes back, try them now rather than after the backoff.
    this.stopLocalWatch = localNetwork.subscribe(() => {
      if (localNetwork.get()) this.connection.wake("network");
    });
    this.stopNearbyWatch = nearby.subscribe(() => {
      const state = this.connection.state.get();
      if (state._tag === "Ready" && state.route === "lan") return;
      if (nearbyEndpoints(this.link.get().macKey).length > 0) this.connection.wake("network");
    });
    // Binds the Wi-Fi key once per Tailscale session. Heartbeats re-emit Ready with the same hello,
    // so a Mac that refuses the key is asked again on the next session, not every beat.
    let triedFor: object | null = null;
    this.stopBind = this.connection.state.subscribe(() => {
      const state = this.connection.state.get();
      if (deviceKey === null || this.link.get().lanBound === true) return;
      if (state._tag !== "Ready" || state.route !== "tailnet" || state.hello.routes === undefined || state.hello === triedFor) return;
      triedFor = state.hello;
      void this.connection.call((client) => client["device.lanKey"]({ key: deviceKeyText(deviceKey) })).then((result) => {
        if (!result.ok) return;
        relink({ ...this.link.get(), lanBound: true });
        this.connection.wake("network");
      });
    });
    // Hands the Mac this phone's push token once per session, so it can push alerts and transfers while Vitals is closed.
    let pushedFor: object | null = null;
    this.stopPush = this.connection.state.subscribe(() => {
      const state = this.connection.state.get();
      const target = pushTarget;
      if (target === null || state._tag !== "Ready" || state.hello === pushedFor) return;
      const hello = state.hello;
      // Heartbeats re-emit Ready with the same hello, so a token that wasn't there yet (notifications allowed later) is asked for again.
      void devicePushToken().then(async (token) => {
        if (token === null || pushedFor === hello) return;
        const result = await this.connection.call((client) => client["push.register"]({ token, ...target }));
        if (result.ok) pushedFor = hello;
      });
    });
  }

  setBuiltInTailscale(enabled: boolean): void {
    this.relink({ ...this.link.get(), builtInTailscale: enabled });
  }

  get credentials(): Credentials {
    return this.link.get();
  }

  record(level: ActivityLevel, kind: string, data: Record<string, unknown> = {}): void {
    if (this.disposed) return;
    clientLog.record(level, kind, data);
  }

  async run(command: Command): Promise<CommandReceipt | null> {
    this.record("info", "client.ui.command", { kind: command._tag });
    const result = await this.connection.call((client) => client["command.run"]({ commandId: makeCommandId(newId()), command }));
    if (result.ok) {
      if (command._tag === "CalmDown") this.events.expectCalm(result.value.id, command.alertId);
      this.events.receipt(result.value);
      if (result.value.status === "failed") this.show(result.value.error ?? failedText(command._tag), "bad");
      return result.value;
    }
    this.show(result.error.message, "bad");
    this.record("warn", "client.rpc.error", { method: "command.run", tag: result.error._tag });
    return null;
  }

  /**
   * Cancels a pending order. Resolves the Mac's receipt, whose status says whether the cancel landed: an order that
   * already ran answers with how it ended. A failure is shown and resolves null.
   */
  async cancel(receipt: CommandReceipt): Promise<CommandReceipt | null> {
    const result = await this.connection.call((client) => client["command.cancel"]({ commandId: receipt.id }));
    if (!result.ok) {
      this.show(result.error.message, "bad");
      return null;
    }
    this.events.receipt(result.value);
    return result.value;
  }

  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  show(message: string, tone: Toast["tone"] = "ok"): void {
    if (tone === "bad") this.record("warn", "client.ui.failure", { message });
    const toast = { message, tone, at: Date.now() };
    this.toast.set(toast);
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      if (this.toast.get() === toast) this.toast.set(null);
    }, motion.toastHold);
  }

  async flush(): Promise<void> {
    if (this.flushing || this.connection.state.get()._tag !== "Ready") return;
    const batch = clientLog.take(200);
    if (batch.length === 0) return;
    this.flushing = true;
    const result = await this.connection.call((client) => client["activity.ingest"]({ events: batch }));
    if (result.ok) clientLog.remove(batch.map((event) => event.eventId));
    this.flushing = false;
  }

  discardQueued(): void {
    clientLog.clear();
  }

  async clearLogs(): Promise<number | null> {
    clientLog.clear();
    clearJournal();
    diagnostics.clearFaults();
    const result = await this.connection.call((client) => client["activity.clear"]({}));
    return result.ok ? result.value.removed : null;
  }

  dispose(): void {
    this.disposed = true;
    this.stopNearbyWatch();
    this.stopLocalWatch();
    this.stopTunnelWatch();
    this.stopBind();
    this.stopPush();
    this.stopSampleClock?.();
    this.stopFirstSample();
    this.stopMacMemory();
    clearInterval(this.flushTimer);
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.live.dispose();
    this.events.dispose();
    this.clips.dispose();
    this.drops.dispose();
    this.files.dispose();
    this.terminals.dispose();
    this.connection.dispose();
  }
}

/** One journal line for a connection state, with every route's low-level reason when it failed. */
const lineOf = (state: ConnectionState): string => {
  switch (state._tag) {
    case "Ready":
      return `connected over ${state.route === "lan" ? "Wi-Fi" : "Tailscale"} to ${state.hello.mac?.name ?? "the Mac"}${state.latencyMs === null ? "" : ` in ${String(state.latencyMs)} ms`}`;
    case "Backoff":
      return [
        `failed (try ${String(state.attempt)}, next in ${String(Math.max(0, Math.round((state.retryAt - Date.now()) / 1000)))} s): ${state.reason}`,
        ...state.failures.map((failure) => `  ${failure.kind}: ${failure.reason}${failure.detail === undefined ? "" : ` (${failure.detail})`}`),
      ].join("\n");
    case "Connecting":
      return state.attempt === 1 ? "connecting" : `connecting, try ${String(state.attempt)}`;
    case "Revoked":
      return `removed: ${state.reason}`;
    case "Incompatible":
      return `incompatible, the Mac speaks protocol ${String(state.serverProtocol ?? "unknown")}`;
    case "Suspended":
      return "paused in the background";
    case "Idle":
      return "idle";
  }
};

const sameShape = (from: ConnectionState, to: ConnectionState): boolean =>
  from._tag === "Ready" && to._tag === "Ready" && from.route === to.route;

const transitionData = (from: ConnectionState, to: ConnectionState): Record<string, unknown> => ({
  from: from._tag,
  to: to._tag,
  ...(to._tag === "Backoff" ? { attempt: to.attempt, delayMs: to.retryAt - Date.now(), reason: to.reason, failures: to.failures } : {}),
  ...(to._tag === "Ready" ? { route: to.route } : {}),
});
