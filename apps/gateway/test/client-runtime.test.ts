import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";

import { type ConnectionState, type ConnectTiming, type Route, createConnection, knockOverLan, pair, pairOverLan, parsePairingUrl, probeLan } from "@vitals/client-runtime";
import { LAN_PROLOGUE, PROTOCOL_VERSION } from "@vitals/contracts";
import { type KeyPair, fromBase64Url, generateKeyPair, initiator } from "@vitals/noise";
import * as Schema from "effect/Schema";

import { quietGate } from "../src/lan/outOfStep.ts";
import { STALE_SAMPLE_MS } from "../src/live/Hubs.ts";
import { OWNER, adminOp, pairDevice, sample, startGateway } from "./harness.ts";

let gateway: Awaited<ReturnType<typeof startGateway>> | null = null;

afterEach(async () => {
  await gateway?.stop();
  gateway = null;
});

const withOwner: typeof fetch = Object.assign(
  (input: string | URL | Request, init?: RequestInit) =>
    fetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers).entries()), "tailscale-user-login": OWNER } }),
  { preconnect: fetch.preconnect },
);

const ownerSocket = (url: string) => new WebSocket(url, { headers: { "tailscale-user-login": OWNER } });

const rawSocket = (url: string) => {
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  return socket;
};

const tracked = (make: (url: string) => WebSocket) => {
  const sockets: Array<WebSocket> = [];
  return {
    sockets,
    make: (url: string) => {
      const socket = make(url);
      sockets.push(socket);
      return socket;
    },
  };
};

const phone = { name: "Pixel 9", platform: "android", model: "Pixel 9", appVersion: "1.0.0" } as const;

const lanPort = (lanBase: string) => Number(new URL(lanBase).port);

const pairByWifi = async (running: NonNullable<typeof gateway>, allow: boolean) => {
  const port = lanPort(running.lanBase);
  const probe = await probeLan("127.0.0.1", port, null, fetch);
  if (!probe.ok) throw new Error(`no LAN advert: ${probe.why}`);
  const advert = probe.advert;
  const device = generateKeyPair();
  const codes: Array<string> = [];
  const attempt = pairOverLan({
    host: "127.0.0.1",
    port,
    macKey: fromBase64Url(advert.key),
    device,
    info: phone,
    raw: rawSocket,
    onWaiting: (code) => codes.push(code),
  });
  await until(() => codes.length === 1 && running.app.received.some((message) => message.t === "pairPrompt"));
  const prompt = running.app.received.find((message) => message.t === "pairPrompt");
  if (prompt?.t !== "pairPrompt") throw new Error("no prompt");
  expect(prompt.prompt.code).toBe(codes[0] ?? "");
  expect(prompt.prompt.device.name).toBe("Pixel 9");
  await adminOp(running.app, { _tag: "ResolvePairPrompt", id: prompt.prompt.id, allow });
  return { outcome: await attempt.outcome, device, key: advert.key, port };
};

const until = async (check: () => boolean, ms = 4000) => {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error("condition not met in time");
    await Bun.sleep(20);
  }
};

const decodeProblem = Schema.decodeUnknownSync(Schema.Struct({ code: Schema.String, message: Schema.String }));

const openWithProtocol = (port: number, macKey: string, device: KeyPair, v: number) =>
  new Promise<void>((resolve) => {
    const noise = initiator({ localStatic: device, remoteStatic: fromBase64Url(macKey), prologue: new TextEncoder().encode(LAN_PROLOGUE) });
    const socket = rawSocket(`ws://127.0.0.1:${String(port)}/lan`);
    socket.addEventListener("open", () => socket.send(noise.writeMessage1(new TextEncoder().encode(JSON.stringify({ t: "connect", v, client: "old" })))));
    socket.addEventListener("message", () => {
      socket.close();
      resolve();
    });
    socket.addEventListener("close", () => resolve());
  });

describe("phone and Mac on different protocols", () => {
  test("pairing from another protocol is refused with the side to update, and the Mac hears it once per phone", async () => {
    const running = await startGateway();
    gateway = running;
    const attempt = async (name: string, protocol: number | null) => {
      const created = await adminOp(running.app, { _tag: "CreatePairing" });
      if (created.ok?._tag !== "CreatePairing") throw new Error("no pairing");
      const device = { name, platform: "android", model: "Emu", appVersion: "0.75" };
      return withOwner(`${running.base}/api/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(protocol === null ? { code: created.ok.code, device } : { code: created.ok.code, device, protocol }),
      });
    };
    const older = await attempt("Old phone", PROTOCOL_VERSION - 1);
    expect(older.status).toBe(426);
    expect(decodeProblem(await older.json()).message).toBe("This Mac runs a newer Vitals. Update this app, then pair again.");
    expect((await attempt("Old phone", PROTOCOL_VERSION - 1)).status).toBe(426);
    const newer = await attempt("New phone", PROTOCOL_VERSION + 1);
    expect(decodeProblem(await newer.json()).message).toContain("Update Vitals on the Mac");
    await until(() => running.app.received.filter((message) => message.t === "phoneOutOfStep").length === 2);
    expect(running.app.received.filter((message) => message.t === "phoneOutOfStep")).toEqual([
      { t: "phoneOutOfStep", phone: "Old phone", update: "phone" },
      { t: "phoneOutOfStep", phone: "New phone", update: "mac" },
    ]);
    expect((await attempt("Store build without the field", null)).status).toBe(200);
  });

  test("the phone checks the Mac's protocol before pairing and names the side to update", async () => {
    const asked: Array<string> = [];
    const olderMac: typeof fetch = Object.assign(
      async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        asked.push(new URL(url).pathname);
        return Response.json({ ok: true, protocol: PROTOCOL_VERSION - 1 });
      },
      { preconnect: fetch.preconnect },
    );
    const outcome = await pair({ baseUrl: "http://mac.test", code: "ABCDEFGH" }, { name: "Test phone", platform: "android", model: "Emu", appVersion: "1.0.0" }, olderMac);
    expect(outcome).toEqual({ ok: false, message: "This Mac runs an older Vitals. Update Vitals on the Mac (Settings, Check for Updates), then pair again." });
    expect(asked).toEqual(["/api/health"]);
  });

  test("against a newer Mac the phone still asks to pair, so the Mac can tell its owner, and names this app as behind", async () => {
    const asked: Array<string> = [];
    const newerMac: typeof fetch = Object.assign(
      async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        asked.push(new URL(url).pathname);
        return url.endsWith("/api/health") ? Response.json({ ok: true, protocol: PROTOCOL_VERSION + 1 }) : Response.json({ code: "protocol_incompatible", message: "x" }, { status: 426 });
      },
      { preconnect: fetch.preconnect },
    );
    const outcome = await pair({ baseUrl: "http://mac.test", code: "ABCDEFGH" }, { name: "Test phone", platform: "android", model: "Emu", appVersion: "1.0.0" }, newerMac);
    expect(outcome).toEqual({ ok: false, message: "This Mac runs a newer Vitals. Update this app, then pair again." });
    expect(asked).toEqual(["/api/health", "/api/pair"]);
  });
});

describe("client runtime against the gateway", () => {
  test("pairs from a QR link, reaches Ready, streams, suspends and wakes", async () => {
    gateway = await startGateway();
    const created = await adminOp(gateway.app, { _tag: "CreatePairing" });
    if (created.ok?._tag !== "CreatePairing") throw new Error("no pairing");
    const link = parsePairingUrl(`${gateway.base}/pair#code=${created.ok.code}`);
    expect(link?.code).toBe(created.ok.code);
    if (link === null) throw new Error("bad link");
    const paired = await pair(link, { name: "Test phone", platform: "android", model: "Emu", appVersion: "1.0.0" }, withOwner);
    if (!paired.ok) throw new Error(paired.message);

    const transitions: Array<ConnectionState["_tag"]> = [];
    const base = gateway.base;
    const connection = createConnection({
      routes: () => [{ _tag: "Tailnet", baseUrl: base }],
      token: paired.response.token,
      clientVersion: "test",
      webSocket: ownerSocket,
      fetch: withOwner,
      onTransition: (_, next) => transitions.push(next._tag),
    });
    await until(() => connection.state.get()._tag === "Ready");

    const seen: Array<number> = [];
    const stop = connection.watch((client) => client["stats.live"]({ topics: ["cpu"] }), (value) => seen.push(value.seq));
    await Bun.sleep(100);
    gateway.app.emit({ t: "sample", data: sample(41) });
    await until(() => seen.includes(41));

    connection.suspend();
    await until(() => connection.state.get()._tag === "Suspended");
    connection.wake("foreground");
    await until(() => connection.state.get()._tag === "Ready");
    gateway.app.emit({ t: "sample", data: sample(42) });
    await until(() => seen.includes(42));

    const result = await connection.call((client) => client["apps.list"]({}));
    expect(result.ok).toBe(true);
    stop();
    connection.dispose();
    expect(transitions).toContain("Suspended");
  });

  test("a revoked device lands in Revoked instead of retrying forever", async () => {
    gateway = await startGateway();
    const created = await adminOp(gateway.app, { _tag: "CreatePairing" });
    if (created.ok?._tag !== "CreatePairing") throw new Error("no pairing");
    const paired = await pair(
      { baseUrl: gateway.base, code: created.ok.code },
      { name: "Test phone", platform: "android", model: "Pixel", appVersion: "1.0.0" },
      withOwner,
    );
    if (!paired.ok) throw new Error(paired.message);
    const base = gateway.base;
    const connection = createConnection({
      routes: () => [{ _tag: "Tailnet", baseUrl: base }],
      token: paired.response.token,
      clientVersion: "test",
      webSocket: ownerSocket,
      fetch: withOwner,
      random: () => 0,
    });
    await until(() => connection.state.get()._tag === "Ready");
    gateway.app.silentQueries = true;
    const inFlight = connection.call((client) => client["apps.list"]({}));
    await Bun.sleep(100);
    await adminOp(gateway.app, { _tag: "RevokeDevice", deviceId: paired.response.deviceId });
    await until(() => connection.state.get()._tag === "Revoked", 8000);
    expect((await inFlight).ok).toBe(false);
    connection.dispose();
  });

  test("pairs over Wi-Fi once the Mac allows it, then connects and streams on the Wi-Fi route", async () => {
    gateway = await startGateway();
    const running = gateway;
    const { outcome, device, key, port } = await pairByWifi(running, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.result.routes.key).toBe(key);
    expect(running.app.received.some((message) => message.t === "pairPromptEnded")).toBe(true);

    const connection = createConnection({
      routes: () => [{ _tag: "Lan", host: "127.0.0.1", port }],
      token: outcome.result.token,
      macKey: () => key,
      deviceKey: device,
      clientVersion: "test",
      webSocket: rawSocket,
    });
    await until(() => connection.state.get()._tag === "Ready");
    const ready = connection.state.get();
    expect(ready._tag === "Ready" ? ready.route : null).toBe("lan");
    expect(ready._tag === "Ready" ? ready.hello.routes?.key : null).toBe(key);

    const seen: Array<number> = [];
    const stop = connection.watch((client) => client["stats.live"]({ topics: ["cpu"] }), (value) => seen.push(value.seq));
    await Bun.sleep(100);
    running.app.emit({ t: "sample", data: sample(51) });
    await until(() => seen.includes(51));
    expect((await connection.call((client) => client["apps.list"]({}))).ok).toBe(true);
    stop();
    connection.dispose();
  });

  test("a new live stream gets the last sample only while it is fresh", async () => {
    gateway = await startGateway();
    const running = gateway;
    const { outcome, device, key, port } = await pairByWifi(running, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    const connection = createConnection({ routes: () => [{ _tag: "Lan", host: "127.0.0.1", port }], token: outcome.result.token, macKey: () => key, deviceKey: device, clientVersion: "test", webSocket: rawSocket });
    await until(() => connection.state.get()._tag === "Ready");
    running.app.emit({ t: "sample", data: sample(7) });
    await Bun.sleep(50);
    const fresh: Array<number> = [];
    const stopFresh = connection.watch((client) => client["stats.live"]({ topics: ["cpu"] }), (value) => fresh.push(value.seq));
    await until(() => fresh.includes(7));
    stopFresh();
    setSystemTime(new Date(Date.now() + STALE_SAMPLE_MS + 1_000));
    try {
      const late: Array<number> = [];
      const stopLate = connection.watch((client) => client["stats.live"]({ topics: ["cpu"] }), (value) => late.push(value.seq));
      await Bun.sleep(300);
      expect(late).toEqual([]);
      running.app.emit({ t: "sample", data: sample(8) });
      await until(() => late.includes(8));
      stopLate();
    } finally {
      setSystemTime();
    }
    connection.dispose();
  });

  test("a denied Wi-Fi pairing creates no device", async () => {
    gateway = await startGateway();
    const { outcome } = await pairByWifi(gateway, false);
    expect(outcome).toEqual({ ok: false, reason: "denied", detail: "the Mac answered denied" });
    const listed = await adminOp(gateway.app, { _tag: "ListDevices" });
    expect(listed.ok?._tag === "ListDevices" ? listed.ok.devices.length : -1).toBe(0);
  });

  test("prefers Wi-Fi when both routes answer and falls back to Tailscale when Wi-Fi is gone", async () => {
    gateway = await startGateway();
    const running = gateway;
    const { outcome, device, key, port } = await pairByWifi(running, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    const both: ReadonlyArray<Route> = [
      { _tag: "Lan", host: "127.0.0.1", port },
      { _tag: "Tailnet", baseUrl: running.base },
    ];
    const options = { token: outcome.result.token, macKey: () => key, deviceKey: device, clientVersion: "test", webSocket: ownerSocket, fetch: withOwner };
    const preferred = createConnection({ ...options, routes: () => both });
    await until(() => preferred.state.get()._tag === "Ready");
    const first = preferred.state.get();
    expect(first._tag === "Ready" ? first.route : null).toBe("lan");
    preferred.dispose();

    const fallback = createConnection({ ...options, routes: () => [{ _tag: "Lan", host: "127.0.0.1", port: port + 7 }, { _tag: "Tailnet", baseUrl: running.base }] });
    await until(() => fallback.state.get()._tag === "Ready", 6000);
    const second = fallback.state.get();
    expect(second._tag === "Ready" ? second.route : null).toBe("tailnet");
    fallback.dispose();
  });

  test("connects over Wi-Fi as soon as it answers, without waiting for a slow Tailscale check", async () => {
    gateway = await startGateway();
    const running = gateway;
    const { outcome, device, key, port } = await pairByWifi(running, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    const slowTailnet: typeof fetch = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).startsWith(running.base)) await Bun.sleep(2_000);
        return withOwner(input, init);
      },
      { preconnect: fetch.preconnect },
    );
    const timings: Array<ConnectTiming> = [];
    const startedAt = Date.now();
    const connection = createConnection({
      routes: () => [{ _tag: "Lan", host: "127.0.0.1", port }, { _tag: "Tailnet", baseUrl: running.base }],
      token: outcome.result.token,
      macKey: () => key,
      deviceKey: device,
      clientVersion: "test",
      webSocket: ownerSocket,
      fetch: slowTailnet,
      onConnected: (timing) => timings.push(timing),
    });
    await until(() => connection.state.get()._tag === "Ready");
    expect(Date.now() - startedAt).toBeLessThan(1_500);
    expect(timings).toHaveLength(1);
    expect(timings[0]?.route).toBe("lan");
    expect(timings[0]?.routes).toBe(2);
    expect(timings[0]?.probeMs ?? Infinity).toBeLessThan(1_500);
    connection.dispose();
  });

  test("a phone pinned to a different Mac key never connects over Wi-Fi", async () => {
    gateway = await startGateway();
    const { outcome, device, port } = await pairByWifi(gateway, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    const impostorKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const connection = createConnection({
      routes: () => [{ _tag: "Lan", host: "127.0.0.1", port }],
      token: outcome.result.token,
      macKey: () => impostorKey,
      deviceKey: device,
      clientVersion: "test",
      webSocket: rawSocket,
      random: () => 0,
    });
    await until(() => connection.state.get()._tag === "Backoff");
    const state = connection.state.get();
    expect(state._tag === "Backoff" ? state.failures[0]?.kind : null).toBe("lan");
    expect(state._tag === "Backoff" ? state.failures[0]?.detail : null).toBe(`127.0.0.1:${String(port)} a Vitals Mac with a different key`);
    connection.dispose();
  });

  test("the Mac logs a Wi-Fi handshake made for another Mac's key", async () => {
    gateway = await startGateway();
    const port = lanPort(gateway.lanBase);
    const stranger = generateKeyPair();
    const attempt = pairOverLan({ host: "127.0.0.1", port, macKey: generateKeyPair().publicKey, device: stranger, info: phone, raw: rawSocket, onWaiting: () => undefined });
    const outcome = await attempt.outcome;
    expect(outcome.ok ? null : outcome.detail).toMatch(/^the Mac closed it before answering/);
    const db = new Database(join(gateway.dataDir, "activity.db"), { readonly: true });
    const refused = () => db.query<{ data_json: string }, []>("SELECT data_json FROM events WHERE kind = 'lan.refused'").all();
    await until(() => refused().length > 0);
    expect(JSON.parse(refused()[0]?.data_json ?? "{}")).toMatchObject({ why: "handshake for another Mac key" });
    db.close();
  });

  test("a knock over Wi-Fi tells a known phone from a stranger", async () => {
    gateway = await startGateway();
    const { outcome, device, key, port } = await pairByWifi(gateway, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    const knock = (as: typeof device) => knockOverLan({ host: "127.0.0.1", port, macKey: fromBase64Url(key), device: as, client: "test", raw: rawSocket });
    expect(await knock(device)).toEqual({ ok: true });
    expect(await knock(generateKeyPair())).toEqual({ ok: false, unknown: true, why: "the Mac answered unknown" });
  });

  test("a Wi-Fi probe that misses says why", async () => {
    gateway = await startGateway();
    const port = lanPort(gateway.lanBase);
    const closed = await probeLan("127.0.0.1", port + 7, null, fetch);
    expect(closed.ok ? null : closed.why.startsWith("no connection")).toBe(true);
    const http = await probeLan("127.0.0.1", Number(new URL(gateway.base).port), null, fetch);
    expect(http.ok ? null : http.why).toMatch(/^answered/);
  });

  test("moves a live session from Tailscale to Wi-Fi without dropping the stream", async () => {
    gateway = await startGateway();
    const running = gateway;
    const { outcome, device, key, port } = await pairByWifi(running, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    let lanPortNow = port + 7;
    const connection = createConnection({
      routes: () => [
        { _tag: "Lan", host: "127.0.0.1", port: lanPortNow },
        { _tag: "Tailnet", baseUrl: running.base },
      ],
      token: outcome.result.token,
      macKey: () => key,
      deviceKey: device,
      clientVersion: "test",
      webSocket: ownerSocket,
      fetch: withOwner,
    });
    await until(() => connection.state.get()._tag === "Ready", 6000);
    const before = connection.state.get();
    expect(before._tag === "Ready" ? before.route : null).toBe("tailnet");

    const tags: Array<string> = [];
    const unsubscribe = connection.state.subscribe(() => tags.push(connection.state.get()._tag));
    const seen: Array<number> = [];
    const stop = connection.watch((client) => client["stats.live"]({ topics: ["cpu"] }), (value) => seen.push(value.seq));
    await Bun.sleep(100);
    running.app.emit({ t: "sample", data: sample(61) });
    await until(() => seen.includes(61));

    lanPortNow = port;
    connection.wake("network");
    await until(() => {
      const now = connection.state.get();
      return now._tag === "Ready" && now.route === "lan";
    }, 6000);
    expect(tags.filter((tag) => tag !== "Ready")).toEqual([]);
    await Bun.sleep(150);
    running.app.emit({ t: "sample", data: sample(62) });
    await until(() => seen.includes(62));
    unsubscribe();
    stop();
    connection.dispose();
  });

  test("dispose closes the live socket", async () => {
    gateway = await startGateway();
    const paired = await pairDevice(gateway);
    const opened = tracked(ownerSocket);
    const base = gateway.base;
    const connection = createConnection({
      routes: () => [{ _tag: "Tailnet", baseUrl: base }],
      token: paired.token,
      clientVersion: "test",
      webSocket: opened.make,
      fetch: withOwner,
    });
    await until(() => connection.state.get()._tag === "Ready");
    expect(opened.sockets.filter((socket) => socket.readyState === WebSocket.OPEN)).toHaveLength(1);
    connection.dispose();
    await until(() => opened.sockets.every((socket) => socket.readyState === WebSocket.CLOSED));
    expect((await connection.call((client) => client["apps.list"]({}))).ok).toBe(false);
  });

  test("a call made while connecting waits for the session", async () => {
    gateway = await startGateway();
    const paired = await pairDevice(gateway);
    const base = gateway.base;
    const connection = createConnection({
      routes: () => [{ _tag: "Tailnet", baseUrl: base }],
      token: paired.token,
      clientVersion: "test",
      webSocket: ownerSocket,
      fetch: withOwner,
    });
    expect(connection.state.get()._tag).not.toBe("Ready");
    expect((await connection.call((client) => client["apps.list"]({}))).ok).toBe(true);
    connection.dispose();
  });

  test("a session lost right after connecting backs off before reconnecting", async () => {
    gateway = await startGateway();
    const paired = await pairDevice(gateway);
    const opened = tracked(ownerSocket);
    const base = gateway.base;
    const connection = createConnection({
      routes: () => [{ _tag: "Tailnet", baseUrl: base }],
      token: paired.token,
      clientVersion: "test",
      webSocket: opened.make,
      fetch: withOwner,
      random: () => 0,
    });
    await until(() => connection.state.get()._tag === "Ready");
    opened.sockets[0]?.close();
    await until(() => connection.state.get()._tag === "Backoff");
    const state = connection.state.get();
    expect(state._tag === "Backoff" ? state.attempt : null).toBe(1);
    await until(() => connection.state.get()._tag === "Ready");
    connection.dispose();
  });

  test("a removed phone on Wi-Fi only stays Revoked when it tries again", async () => {
    gateway = await startGateway();
    const running = gateway;
    const { outcome, device, key, port } = await pairByWifi(running, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    let bound = true;
    const tags: Array<ConnectionState["_tag"]> = [];
    const connection = createConnection({
      routes: () => [{ _tag: "Lan", host: "127.0.0.1", port }],
      token: outcome.result.token,
      macKey: () => key,
      deviceKey: device,
      clientVersion: "test",
      webSocket: rawSocket,
      lanEnrolled: () => bound,
      onLanUnknown: () => {
        bound = false;
      },
      onTransition: (_, next) => tags.push(next._tag),
      random: () => 0,
    });
    await until(() => connection.state.get()._tag === "Ready");
    await adminOp(running.app, { _tag: "RevokeDevice", deviceId: outcome.result.deviceId });
    await until(() => connection.state.get()._tag === "Revoked", 8000);

    const mark = tags.length;
    connection.wake("foreground");
    await until(() => tags.slice(mark).some((tag) => tag === "Revoked" || tag === "Backoff"));
    expect(tags.slice(mark)).toEqual(["Connecting", "Revoked"]);
    expect(bound).toBe(true);
    connection.dispose();
  });

  test("a call in flight when the session moves to Wi-Fi still gets its answer", async () => {
    gateway = await startGateway();
    const running = gateway;
    const { outcome, device, key, port } = await pairByWifi(running, true);
    if (!outcome.ok) throw new Error(outcome.reason);
    let lanPortNow = port + 7;
    const connection = createConnection({
      routes: () => [
        { _tag: "Lan", host: "127.0.0.1", port: lanPortNow },
        { _tag: "Tailnet", baseUrl: running.base },
      ],
      token: outcome.result.token,
      macKey: () => key,
      deviceKey: device,
      clientVersion: "test",
      webSocket: ownerSocket,
      fetch: withOwner,
    });
    await until(() => connection.state.get()._tag === "Ready", 6000);

    let answer: () => void = () => {};
    running.app.answer = (query) =>
      query._tag === "Apps" ? new Promise((resolve) => (answer = () => resolve({ _tag: "Apps", result: { running: [], emulators: [] } }))) : null;
    const inFlight = connection.call((client) => client["apps.list"]({}));
    await until(() => running.app.received.some((message) => message.t === "query" && message.q._tag === "Apps"));

    lanPortNow = port;
    connection.wake("network");
    await until(() => {
      const now = connection.state.get();
      return now._tag === "Ready" && now.route === "lan";
    }, 6000);
    answer();
    expect((await inFlight).ok).toBe(true);
    connection.dispose();
  });
});

describe("out-of-step notices over Wi-Fi", () => {
  test("a paired phone on another protocol is refused and the Mac hears it by name; a stranger is refused silently", async () => {
    const running = await startGateway();
    gateway = running;
    const paired = await pairByWifi(running, true);
    if (!paired.outcome.ok) throw new Error("pairing failed");
    await openWithProtocol(paired.port, paired.key, paired.device, PROTOCOL_VERSION - 1);
    await openWithProtocol(paired.port, paired.key, generateKeyPair(), PROTOCOL_VERSION - 1);
    await until(() => running.app.received.some((message) => message.t === "phoneOutOfStep"));
    await Bun.sleep(100);
    expect(running.app.received.filter((message) => message.t === "phoneOutOfStep")).toEqual([{ t: "phoneOutOfStep", phone: "Pixel 9", update: "phone" }]);
  });
});

describe("out-of-step notices", () => {
  test("one per phone per quiet period, and no more than three a minute in all", () => {
    const gate = quietGate(600_000);
    expect(gate("a", 0)).toBe(true);
    expect(gate("a", 1_000)).toBe(false);
    expect(gate("b", 2_000)).toBe(true);
    expect(gate("c", 3_000)).toBe(true);
    expect(gate("d", 4_000)).toBe(false);
    expect(gate("d", 61_000)).toBe(true);
  });
});
