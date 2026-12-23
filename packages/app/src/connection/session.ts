import {
  type ConnectionOptions,
  deviceKeyText,
  macKeyBytes,
  outOfStepMessage,
  pair,
  pairOverLan,
  parsePairingDeepLink,
  parsePairingUrl,
  type PairingLink,
  Store,
  unpair,
} from "@vitals/client-runtime";
import { outdatedSide } from "@vitals/contracts";
import type { FoundMac } from "@vitals/discovery";
import type { KeyPair } from "@vitals/noise";
import * as Network from "expo-network";
import { AppState, Linking, Platform } from "react-native";

import { deviceInfo } from "../lib/device.ts";
import { forgetCalmAction, onCalmAction, prepareNotifications } from "../notifications/alerts";
import { startAlertWatch, stopAlertWatch, syncAlerts } from "../notifications/background";
import { clearCredentials, loadCredentials, saveCredentials } from "../persistence/credentials";
import { loadDeviceKey } from "../persistence/deviceKey";
import type { Credentials } from "../persistence/credentialsSchema.ts";
import { note } from "../state/journal.ts";
import { CLIENT_VERSION, Remote } from "../state/remote.ts";
import { localNetwork, macKeyOf, startNearby, stopNearby } from "./nearby.ts";
import { runTunnelOnDemand, signOutTunnel } from "./tunnel.ts";

const SUSPEND_AFTER_MS = 10_000;

export const stayConnected = new Store<boolean>(false);

export type Session =
  | { readonly status: "loading" }
  | { readonly status: "unpaired" }
  | { readonly status: "paired"; readonly remote: Remote };

export interface NearbyWait {
  readonly name: string;
  readonly code: string | null;
  readonly expiresAt: number | null;
}

export interface PairingState {
  readonly busy: boolean;
  readonly error: string | null;
  readonly nearby?: NearbyWait | null;
}

const NEARBY_FAILURES = {
  denied: "The Mac said no. Try again and click Allow on the Mac.",
  expired: "The Mac did not answer in time. Try again and click Allow on the Mac.",
  busy: "The Mac has too many requests waiting. Try again in a minute.",
  unreachable: "Could not reach the Mac on this Wi-Fi. Check that Remote is on.",
  mismatch: "That Mac answered with a different key. Pair with the QR on the Mac instead.",
  cancelled: null,
} as const;

const openSocket: ConnectionOptions["webSocket"] = (url, options) => {
  const socket = new WebSocket(url, typeof options === "string" || Array.isArray(options) ? options : undefined);
  socket.binaryType = "arraybuffer";
  return socket;
};

const OFF_LOCAL: ReadonlySet<Network.NetworkStateType> = new Set([Network.NetworkStateType.CELLULAR, Network.NetworkStateType.NONE]);

const trackLocalNetwork = (state: Network.NetworkState) => {
  localNetwork.set(state.type === undefined || !OFF_LOCAL.has(state.type));
  const type = state.type === undefined ? "unknown" : state.type.toLowerCase();
  note("net", state.isConnected === false ? `${type}, not connected` : state.isInternetReachable === false ? `${type}, no internet` : type);
};

const launchPairingLink = async (): Promise<PairingLink | null> => {
  if (Platform.OS === "web") return typeof globalThis.location === "undefined" ? null : parsePairingUrl(globalThis.location.href);
  const initial = await Linking.getInitialURL();
  return typeof initial === "string" ? parsePairingDeepLink(initial) : null;
};

/** True when a link points at the Mac this phone is already paired with. */
const sameMac = (link: PairingLink, credentials: Credentials | null): boolean =>
  credentials !== null && ((link.macKey !== null && link.macKey === credentials.macKey) || link.baseUrl === credentials.baseUrl);

/**
 * One local cleanup step of an unpair. A failure (the keychain refusing a delete) is noted and the unpair goes on,
 * so the phone never stays half unpaired with its connection already closed.
 */
const tidy = async <T>(what: string, step: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await step();
  } catch {
    note("pair", `${what} could not be cleared on this phone`);
    return fallback;
  }
};

class SessionManager {
  readonly session = new Store<Session>({ status: "loading" });
  readonly pairing = new Store<PairingState>({ busy: false, error: null });
  readonly welcome = new Store<boolean>(false);
  private teardown: (() => void) | null = null;
  private started = false;
  /** A pairing link opened from outside the app. It waits here until the user confirms it. */
  readonly offer = new Store<PairingLink | null>(null);
  private readonly usedCodes = new Set<string>();
  private keys: Promise<KeyPair | null> | null = null;
  private cancelNearby: (() => void) | null = null;
  /** Counts link pairings; a cancelled one is left behind by bumping it, and its answer is thrown away. */
  private pairRun = 0;
  /** The code of the link pairing that can still be cancelled; null once the Mac took it and the phone is saving it. */
  private pairingCode: string | null = null;

  private deviceKey(): Promise<KeyPair | null> {
    this.keys ??= loadDeviceKey().catch(() => null);
    return this.keys;
  }

  /** A link from outside (a deep link, the system camera). Any app or web page can send one, so it only pairs once the user confirms. */
  receive(link: PairingLink | null): void {
    if (link !== null && !this.usedCodes.has(link.code)) this.offer.set(link);
  }

  acceptOffer(): void {
    if (this.pairing.get().busy) return;
    const link = this.offer.get();
    this.offer.set(null);
    void this.handleLink(link);
  }

  declineOffer(): void {
    this.offer.set(null);
  }

  /** Pairs with a link once. Refuses while another pairing runs, so two never race to save credentials. */
  async handleLink(link: PairingLink | null, quiet = false): Promise<boolean> {
    if (link === null || this.usedCodes.has(link.code) || this.pairing.get().busy) return false;
    this.usedCodes.add(link.code);
    const paired = await this.pairWith(link, quiet);
    if (!paired) this.usedCodes.delete(link.code);
    return paired;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    note("app", `opened ${CLIENT_VERSION} on ${Platform.OS} ${String(Platform.Version)}`);
    void (async () => {
      // Three independent reads; none waits for another, so the Mac tab can show sooner.
      const [credentials, launched, device] = await Promise.all([loadCredentials(), launchPairingLink(), this.deviceKey()]);
      note("app", credentials === null ? "not paired" : `paired with ${credentials.lan?.map((lan) => `${lan.host}:${String(lan.port)}`).join(", ") || "no Wi-Fi address"}${credentials.baseUrl === null ? "" : `, ${credentials.baseUrl}`}`);
      if (Platform.OS === "web") {
        // The browser opened this page on the pairing link the user followed. If that stale link
        // fails on a reload, keep the saved pairing instead of flashing the pairing screen.
        if (await this.handleLink(launched, credentials !== null)) return;
      } else if (launched !== null && !sameMac(launched, credentials)) {
        // A paired app that restarts (an update, a reload) still sees the link it was first opened with; that one is old news.
        this.receive(launched);
      }
      if (this.session.get().status === "paired") return;
      if (credentials === null) this.session.set({ status: "unpaired" });
      else this.open(credentials, device);
    })().catch((error: unknown) => {
      note("app", `could not read the saved pairing: ${error instanceof Error ? error.message : String(error)}`);
      this.pairing.set({ busy: false, error: error instanceof Error ? error.message : "Could not read this device's pairing. Pair again." });
      this.session.set({ status: "unpaired" });
    });
  }

  /** Pairs with a link. `quiet` failures leave the session alone, for a stale launch link. */
  async pairWith(link: PairingLink, quiet = false): Promise<boolean> {
    this.pairing.set({ busy: !quiet, error: null });
    try {
      return await this.completePairing(link, quiet);
    } catch {
      this.failPairing("Pairing could not be saved on this device. Try again.", quiet);
      return false;
    }
  }

  private failPairing(message: string, quiet: boolean): void {
    this.pairingCode = null;
    this.pairing.set({ busy: false, error: quiet ? null : message });
    if (!quiet && this.session.get().status === "loading") this.session.set({ status: "unpaired" });
  }

  private async completePairing(link: PairingLink, quiet: boolean): Promise<boolean> {
    const run = ++this.pairRun;
    this.pairingCode = link.code;
    const device = await this.deviceKey();
    // Cancelled before the Mac was asked: it never hears about it.
    if (run !== this.pairRun) return false;
    const lanKey = device === null ? null : deviceKeyText(device);
    note("pair", `QR pairing with ${link.baseUrl}`);
    const outcome = await pair(link, deviceInfo(), undefined, lanKey);
    if (run !== this.pairRun) {
      // Cancelled while the Mac answered: a session it made anyway is revoked, so the phone never ends up paired.
      if (outcome.ok) void unpair(link.baseUrl, outcome.response.token);
      return false;
    }
    if (!outcome.ok) {
      note("pair", `QR pairing failed: ${outcome.message}`);
      this.failPairing(outcome.message, quiet);
      return false;
    }
    // Too late to cancel from here: saving takes a moment, and stopping halfway would leave half a pairing.
    this.pairingCode = null;
    if (Platform.OS === "web") globalThis.history?.replaceState(null, "", "/");
    return this.adopt({
      baseUrl: link.baseUrl,
      token: outcome.response.token,
      deviceId: outcome.response.deviceId,
      scopes: outcome.response.scopes,
      pairedAt: Date.now(),
      macKey: link.macKey,
      lanBound: lanKey !== null,
    });
  }

  private async adopt(credentials: Credentials): Promise<boolean> {
    const previous = Platform.OS === "web" ? null : await loadCredentials().catch(() => null);
    try {
      await saveCredentials(credentials);
    } catch (error) {
      if (credentials.baseUrl !== null) void unpair(credentials.baseUrl, credentials.token);
      throw error;
    }
    if (previous !== null && previous.deviceId !== credentials.deviceId && previous.baseUrl !== null) void unpair(previous.baseUrl, previous.token);
    note("pair", `paired as ${credentials.deviceId}`);
    this.pairing.set({ busy: false, error: null, nearby: null });
    this.welcome.set(true);
    this.open(credentials, await this.deviceKey());
    return true;
  }

  /** Pairs over Wi-Fi. Refuses while another pairing runs; Cancel works from the first moment, even while the device key loads. */
  async pairNearby(mac: FoundMac): Promise<boolean> {
    if (this.pairing.get().busy) return false;
    const key = macKeyOf(mac);
    const name = mac.txt["n"] ?? mac.name;
    this.pairing.set({ busy: true, error: null, nearby: { name, code: null, expiresAt: null } });
    let cancelled = false;
    this.cancelNearby = () => {
      cancelled = true;
    };
    const device = await this.deviceKey();
    this.cancelNearby = null;
    if (cancelled) {
      this.pairing.set({ busy: false, error: null, nearby: null });
      return false;
    }
    if (key === null || device === null) {
      this.pairing.set({ busy: false, error: "This phone cannot keep a Wi-Fi key. Pair with the QR instead.", nearby: null });
      return false;
    }
    note("pair", `Wi-Fi pairing with ${name} at ${mac.host}:${String(mac.port)}`);
    const attempt = pairOverLan({
      host: mac.host,
      port: mac.port,
      macKey: macKeyBytes(key),
      device,
      info: deviceInfo(),
      raw: openSocket,
      onWaiting: (code, expiresAt) => this.pairing.set({ busy: true, error: null, nearby: { name, code, expiresAt } }),
    });
    this.cancelNearby = attempt.cancel;
    const outcome = await attempt.outcome;
    this.cancelNearby = null;
    if (!outcome.ok) {
      note("pair", `Wi-Fi pairing ${outcome.reason}: ${outcome.detail}`);
      const error = outcome.reason === "incompatible" ? outOfStepMessage(outdatedSide(outcome.macProtocol ?? null)) : NEARBY_FAILURES[outcome.reason];
      this.pairing.set({ busy: false, error, nearby: null });
      return false;
    }
    const found = { host: mac.host, port: mac.port };
    const lan = [found, ...outcome.result.routes.lan.filter((endpoint) => endpoint.host !== found.host || endpoint.port !== found.port)];
    try {
      return await this.adopt({
        baseUrl: outcome.result.routes.tailnet,
        token: outcome.result.token,
        deviceId: outcome.result.deviceId,
        scopes: outcome.result.scopes,
        pairedAt: Date.now(),
        macKey: outcome.result.routes.key,
        lan,
        owner: outcome.result.routes.owner ?? null,
        lanBound: true,
      });
    } catch {
      this.pairing.set({ busy: false, error: "Pairing could not be saved on this device. Try again.", nearby: null });
      return false;
    }
  }

  cancelPairNearby(): void {
    this.cancelNearby?.();
  }

  /** Stops a code or QR pairing, until the Mac has taken it. The code can be tried again; one the Mac took meanwhile says it was used. */
  cancelPair(): void {
    if (!this.pairing.get().busy || this.pairingCode === null) return;
    this.pairRun += 1;
    this.usedCodes.delete(this.pairingCode);
    this.pairingCode = null;
    note("pair", "QR pairing cancelled");
    this.pairing.set({ busy: false, error: null });
  }

  finishWelcome(): void {
    this.welcome.set(false);
  }

  async forget(): Promise<void> {
    const current = this.session.get();
    if (Platform.OS === "web") {
      if (current.status === "paired") current.remote.connection.suspend();
      if (!(await clearCredentials())) {
        if (current.status === "paired") {
          current.remote.connection.wake("manual");
          current.remote.show("Could not reach your Mac to unpair. Try again.", "bad");
        }
        return;
      }
      this.close();
      this.session.set({ status: "unpaired" });
      return;
    }
    if (current.status === "paired") current.remote.discardQueued();
    const forgotten = current.status === "paired" && (await current.remote.connection.call((client) => client["device.forget"]({}))).ok;
    // Built-in Tailscale signs out too, so pairing a Mac on another tailnet never reuses this login.
    await tidy("Tailscale sign out", signOutTunnel, undefined);
    this.close();
    await tidy("Alert watch", stopAlertWatch, undefined);
    await tidy("Notification tap", forgetCalmAction, undefined);
    const cleared = await tidy<boolean | null>("Saved pairing", () => clearCredentials(forgotten), null);
    const revoked = cleared === true || forgotten;
    note("pair", cleared === null ? "unpaired; the saved pairing could not be erased" : revoked ? "unpaired" : "unpaired here; the Mac could not be told");
    this.pairing.set({
      busy: false,
      // A pairing left in the keychain comes back on the next launch, so that is said first.
      error: cleared === null ? "This phone couldn't erase its saved pairing. Close Vitals, open it and unpair again." : revoked ? null : "Unpaired here, but the Mac could not be reached. Revoke this device in Vitals on the Mac.",
    });
    this.session.set({ status: "unpaired" });
  }

  private open(credentials: Credentials, deviceKey: KeyPair | null): void {
    this.close();
    const remote = new Remote(
      credentials,
      deviceKey,
      openSocket,
      (next) => void saveCredentials(next).catch(() => undefined),
    );
    let active = true;
    void prepareNotifications().then(async (granted) => {
      if (granted && active) remote.record("info", "client.alerts.watch", { background: await startAlertWatch() });
    });
    // The shade mirrors the Mac's open alerts: new ones are posted, cleared ones taken down.
    // Only a Ready connection's list is the real set; before that the store is still empty.
    // Also re-run on return to the app, which catches alerts held back until notifications were allowed.
    const syncShade = () => {
      if (remote.connection.state.get()._tag === "Ready") void syncAlerts(remote.events.alerts.get(), AppState.currentState === "active");
    };
    const stopAlerts = remote.events.alerts.subscribe(syncShade);
    let queuedCalm: (() => void) | null = null;
    const calmDown = () => void remote.run({ _tag: "CalmDown", alertId: null });
    const stopCalm = onCalmAction(() => {
      if (remote.connection.state.get()._tag === "Ready") return calmDown();
      queuedCalm ??= remote.connection.state.subscribe(() => {
        if (remote.connection.state.get()._tag !== "Ready") return;
        queuedCalm?.();
        queuedCalm = null;
        calmDown();
      });
    });
    let suspendTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelSuspend = () => {
      if (suspendTimer !== null) clearTimeout(suspendTimer);
      suspendTimer = null;
    };
    const suspendLater = () => {
      if (suspendTimer === null && !stayConnected.get()) suspendTimer = setTimeout(() => remote.connection.suspend(), SUSPEND_AFTER_MS);
    };
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        syncShade();
        cancelSuspend();
        remote.record("info", "client.app.fg");
        remote.connection.wake("foreground");
      } else if (suspendTimer === null) {
        remote.record("info", "client.app.bg");
        void remote.flush();
        suspendLater();
      }
    });
    const stopHold = stayConnected.subscribe(() => {
      if (stayConnected.get()) cancelSuspend();
      else if (AppState.currentState !== "active") suspendLater();
    });
    const network = Network.addNetworkStateListener(() => {
      // With the link held in the background (Android), a Wi-Fi to cellular switch reconnects now, not after the backoff.
      if (AppState.currentState === "active" || stayConnected.get()) remote.connection.wake("network");
    });
    const stopTunnelWatch = runTunnelOnDemand(remote.connection, () => remote.credentials);
    this.teardown = () => {
      active = false;
      stopTunnelWatch();
      cancelSuspend();
      stopHold();
      appState.remove();
      network.remove();
      stopCalm();
      queuedCalm?.();
      stopAlerts();
      remote.dispose();
    };
    this.session.set({ status: "paired", remote });
  }

  private close(): void {
    this.teardown?.();
    this.teardown = null;
  }
}

export const sessions = new SessionManager();

if (Platform.OS !== "web") {
  void Network.getNetworkStateAsync().then(trackLocalNetwork, () => undefined);
  // Registered before any paired listener, so `localNetwork` is current by the time that one wakes the link.
  Network.addNetworkStateListener(trackLocalNetwork);
  Linking.addEventListener("url", ({ url }) => sessions.receive(parsePairingDeepLink(url)));
  if (AppState.currentState === "active") startNearby();
  AppState.addEventListener("change", (state) => {
    if (state !== "active") return stopNearby();
    // Started while the phone dozed, the app can read "no network" and get no change event after
    // it wakes, which would leave Wi-Fi out of the routes. Coming back to the front re-reads it.
    void Network.getNetworkStateAsync().then(trackLocalNetwork, () => undefined);
    startNearby();
  });
}
