import { describe, expect, test } from "bun:test";
import { type Connection, type ConnectionState, NotConnected, Store, type VitalsClient } from "@vitals/client-runtime";
import { CommandRejected, DeviceId, Drop, type DropFile, Hello, PROTOCOL_VERSION } from "@vitals/contracts";
import type { DownloadJob, DropSummary, TransferEvent, UploadJob } from "@vitals/tailnet/drop";
import * as Schema from "effect/Schema";

import { type DropEngine, dropEndpoints, dropLabel, folderOf, MacDrops, nextJobs, putBack, REFRESH_EARLY_MS, refreshDelay, type Shelf, shouldAccept, ticketUsable } from "../src/state/drops.ts";

const me = Schema.decodeUnknownSync(DeviceId)("phone-1");
const decodeDrop = Schema.decodeUnknownSync(Drop);
const HOUR = 3_600_000;

const file = (id: string, size: number, extra: Partial<Record<keyof DropFile, unknown>> = {}) => ({ id, name: `${id}.mov`, path: null, size, mime: "video/quicktime", sha256: null, done: 0, ...extra });

const drop = (state: Drop["state"], files: ReadonlyArray<ReturnType<typeof file>>, direction: "in" | "out" = "in"): Drop => {
  const mac = { _tag: "Mac", name: "MacBook Pro" };
  const phone = { _tag: "Device", deviceId: me, name: "Pixel" };
  return decodeDrop({
    id: "drop-0001",
    from: direction === "in" ? mac : phone,
    to: direction === "in" ? phone : mac,
    files,
    bytes: files.reduce((sum, item) => sum + item.size, 0),
    done: 0,
    state,
    route: null,
    createdAt: 1,
    updatedAt: 1,
    error: null,
  });
};

interface Call {
  readonly method: string;
  readonly payload: unknown;
}

const client = new Proxy({}, { get: (_, method) => (payload: unknown): Call => ({ method: String(method), payload }) });

const fake = (respond: (call: Call) => unknown) => {
  const calls: Array<Call> = [];
  const connection: Connection = {
    state: new Store<ConnectionState>({ _tag: "Idle" }),
    call: async <A, E>(run: (client: VitalsClient) => unknown) => {
      const call = run(client as VitalsClient) as Call;
      calls.push(call);
      return { ok: true, value: respond(call) } as { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: E };
    },
    watch: () => () => {},
    wake: () => {},
    suspend: () => {},
    dispose: () => {},
  };
  return { connection, calls };
};

const engine = () => {
  const started: Array<DownloadJob | UploadJob> = [];
  const summaries: Array<DropSummary> = [];
  const listeners = new Set<(event: TransferEvent) => void>();
  const value: DropEngine = {
    supported: true,
    upload: async (job) => void started.push(job),
    download: async (job) => void started.push(job),
    cancel: async () => {},
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    uploadSlots: 6,
    summarize: (summary) => void summaries.push(summary),
    onActivityToken: () => () => {},
  };
  return { value, started, summaries, emit: (event: TransferEvent) => listeners.forEach((listener) => listener(event)) };
};

const shelf = (): Shelf => {
  const kept = new Map<string, string>();
  return { read: async (key) => kept.get(key) ?? null, write: (key, body) => void kept.set(key, body) };
};

const ticket = { ticket: "t".repeat(40), expiresAt: Date.now() + HOUR };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const readyHello = Schema.decodeUnknownSync(Hello)({
  protocol: PROTOCOL_VERSION,
  mac: null,
  keepAwake: null,
  lastEventSeq: 0,
  alerts: [],
  serverTime: 1,
  scopes: ["read", "operate", "files"],
  drop: true,
});

describe("drop endpoints", () => {
  test("Wi-Fi hosts first with the pin, then built-in Tailscale, then Tailscale", () => {
    const tls = { port: 47822, pin: `${"A".repeat(43)}=` };
    expect(dropEndpoints({ hosts: ["192.168.1.4", "192.168.1.4", "fe80::1"], tls, tailnet: "https://mac.tail.ts.net/", builtIn: true })).toEqual([
      { url: "https://192.168.1.4:47822", pin: tls.pin, tsnet: false },
      { url: "https://[fe80::1]:47822", pin: tls.pin, tsnet: false },
      { url: "https://mac.tail.ts.net", pin: null, tsnet: true },
      { url: "https://mac.tail.ts.net", pin: null, tsnet: false },
    ]);
  });

  test("no pin means no Wi-Fi route, and built-in Tailscale off skips tsnet", () => {
    expect(dropEndpoints({ hosts: ["10.0.0.2"], tls: undefined, tailnet: "https://mac.ts.net", builtIn: false })).toEqual([{ url: "https://mac.ts.net", pin: null, tsnet: false }]);
  });
});

describe("drop queue rules", () => {
  test("six files at a time", () => {
    const queued = (count: number) => Array.from({ length: count }, () => ({ state: "queued" as const }));
    expect(nextJobs([{ state: "running" as const }, ...queued(8)])).toHaveLength(5);
    expect(nextJobs([{ state: "done" as const }, ...queued(8)])).toHaveLength(6);
    expect(nextJobs([...Array.from({ length: 6 }, () => ({ state: "starting" as const })), ...queued(2)])).toHaveLength(0);
  });

  test("tickets refresh five minutes before they expire", () => {
    expect(refreshDelay(10 * 60_000, 0)).toBe(5 * 60_000);
    expect(refreshDelay(60_000, 0)).toBe(0);
    expect(ticketUsable({ ticket: "x", expiresAt: REFRESH_EARLY_MS + 1 }, 0)).toBe(true);
    expect(ticketUsable({ ticket: "x", expiresAt: REFRESH_EARLY_MS }, 0)).toBe(false);
  });

  test("auto-accept only Mac drops to this device that are asking", () => {
    expect(shouldAccept(drop("asking", [file("a", 1)]), me, true)).toBe(true);
    expect(shouldAccept(drop("asking", [file("a", 1)]), me, false)).toBe(false);
    expect(shouldAccept(drop("running", [file("a", 1)]), me, true)).toBe(false);
    expect(shouldAccept(drop("asking", [file("a", 1)], "out"), me, true)).toBe(false);
  });

  test("the engine gets the folder part of a file's path", () => {
    expect(folderOf("Trip/day 2/b.mov")).toBe("Trip/day 2");
    expect(folderOf("b.mov")).toBeNull();
    expect(folderOf(null)).toBeNull();
  });

  test("labels name one file, a shared folder, or a count", () => {
    expect(dropLabel(drop("running", [file("trip", 1)]))).toBe("trip.mov");
    expect(dropLabel(drop("running", [file("a", 1, { path: "Trip/a.mov" }), file("b", 1, { path: "Trip/day 2/b.mov" })]))).toBe("Trip");
    expect(dropLabel(drop("running", [file("a", 1), file("b", 1), file("c", 1)]))).toBe("3 files");
  });
});

describe("putBack", () => {
  const list = (...ids: ReadonlyArray<string>) => ids.map((id) => ({ id }));

  test("an undone item returns to its neighbours, whatever arrived or left since", () => {
    expect(putBack(list("new", "a", "c"), { id: "b" }, list("c", "d"))).toEqual(list("new", "a", "b", "c"));
    expect(putBack(list("new", "a", "d"), { id: "b" }, list("c", "d"))).toEqual(list("new", "a", "b", "d"));
    expect(putBack(list("new", "a"), { id: "b" }, list("c"))).toEqual(list("new", "a", "b"));
  });
});

describe("MacDrops", () => {
  test("with Start without asking on, accepts on its own, downloads six at a time, and confirms each file with its hash", async () => {
    const asking = drop("asking", ["a", "b", "c", "d", "e", "f", "g"].map((id) => file(id, 10)));
    const running = { ...asking, state: "running" as const };
    const { connection, calls } = fake((call) => (call.method === "drop.accept" ? { drop: running, ticket } : running));
    const transfers = engine();
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], () => {});
    await drops.ready;
    drops.setAutoAccept(true);
    const finished: Array<string> = [];
    drops.onFinish((finish) => finished.push(finish._tag));
    drops.apply({ _tag: "Snapshot", drops: [asking] });
    await settle();
    expect(calls.map((call) => call.method)).toEqual(["drop.accept"]);
    await settle();
    expect(transfers.started.map((job) => job.fileId)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(transfers.started[0]?.title).toBe("Getting a.mov from your Mac");
    transfers.emit({ type: "done", job: transfers.started[0]?.job ?? "", sha256: "f".repeat(64), uri: "file:///a.mov" });
    await settle();
    expect(transfers.started.map((job) => job.fileId)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
    expect(calls.at(-1)).toEqual({ method: "drop.received", payload: { id: asking.id, fileId: "a", sha256: "f".repeat(64) } });
    expect(drops.received.get().map((saved) => saved.name)).toEqual(["a.mov"]);
    drops.apply({ _tag: "Changed", drop: { ...running, state: "done" } });
    expect(finished).toEqual(["Received"]);
    drops.dispose();
  });

  test("a drop from another phone waits for an answer, unless this phone asked that phone for it", async () => {
    const other = Schema.decodeUnknownSync(DeviceId)("phone-2");
    const fromPhone: Drop = { ...drop("asking", [file("a", 10)]), from: { _tag: "Device", deviceId: other, name: "Prometheus" } };
    const { connection, calls } = fake((call) => (call.method === "drop.accept" ? { drop: { ...fromPhone, state: "running" }, ticket } : null));
    const drops = new MacDrops(connection, engine().value, shelf(), me, () => [], () => {});
    await drops.ready;
    drops.apply({ _tag: "Snapshot", drops: [fromPhone] });
    await settle();
    expect(calls).toEqual([]);
    expect(drops.needsAnswer(fromPhone)).toBe(true);

    drops.expect(other);
    expect(drops.needsAnswer(fromPhone)).toBe(false);
    drops.apply({ _tag: "Changed", drop: fromPhone });
    await settle();
    expect(calls.map((call) => call.method)).toEqual(["drop.accept"]);
    drops.dispose();
  });

  test("asks first by default, with Start without asking off", async () => {
    const { connection, calls } = fake(() => null);
    const drops = new MacDrops(connection, engine().value, shelf(), me, () => [], () => {});
    await drops.ready;
    expect(drops.autoAccept.get()).toBe(false);
    drops.apply({ _tag: "Snapshot", drops: [drop("asking", [file("a", 10)])] });
    await settle();
    expect(calls).toEqual([]);
    drops.dispose();
  });

  test("a non-retryable error re-issues the job with a fresh ticket, a retryable one waits for the engine", async () => {
    const running = drop("running", [file("a", 10)]);
    const { connection, calls } = fake((call) => (call.method === "drop.ticket" ? ticket : running));
    const transfers = engine();
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], () => {});
    await drops.ready;
    drops.apply({ _tag: "Snapshot", drops: [running] });
    await settle();
    expect(transfers.started).toHaveLength(1);
    const job = transfers.started[0]?.job ?? "";
    transfers.emit({ type: "error", job, message: "Wi-Fi dropped", retryable: true });
    await settle();
    expect(transfers.started).toHaveLength(1);
    expect(drops.live.get().get(running.id)?.stalled).toBe(true);
    transfers.emit({ type: "error", job, message: "Ticket expired", retryable: false });
    await settle();
    expect(transfers.started).toHaveLength(2);
    expect(calls.filter((call) => call.method === "drop.ticket")).toHaveLength(2);
    drops.dispose();
  });

  test("a retry while the phone is offline waits for the connection instead of failing", async () => {
    const running = drop("running", [file("a", 10)]);
    const { connection, calls } = fake((call) => (call.method === "drop.ticket" ? ticket : running));
    const online = connection.call;
    const offline: Connection["call"] = async () => ({ ok: false, error: new NotConnected({ message: "offline" }) });
    const transfers = engine();
    const reports: Array<string> = [];
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], (message) => reports.push(message));
    await drops.ready;
    drops.apply({ _tag: "Snapshot", drops: [running] });
    await settle();
    const job = transfers.started[0]?.job ?? "";
    Object.assign(connection, { call: offline });
    connection.state.set({ _tag: "Backoff", attempt: 1, retryAt: Date.now() + 1_000, reason: "Can't reach your Mac", failures: [] });
    transfers.emit({ type: "error", job, message: "The Mac no longer has this transfer", retryable: false });
    await settle();
    expect(transfers.started).toHaveLength(1);
    expect(reports).toEqual([]);
    Object.assign(connection, { call: online });
    connection.state.set({ _tag: "Ready", hello: readyHello, since: Date.now(), route: "lan", latencyMs: 5 });
    await settle();
    expect(transfers.started).toHaveLength(2);
    expect(calls.filter((call) => call.method === "drop.ticket").length).toBeGreaterThan(0);
    drops.dispose();
  });

  test("a transfer that keeps failing says Stopped, and Try again starts it over", async () => {
    const running = drop("running", [file("a", 10)]);
    const { connection } = fake((call) => (call.method === "drop.ticket" ? ticket : running));
    const transfers = engine();
    const reports: Array<string> = [];
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], (message) => reports.push(message));
    await drops.ready;
    drops.apply({ _tag: "Snapshot", drops: [running] });
    await settle();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      transfers.emit({ type: "error", job: transfers.started.at(-1)?.job ?? "", message: "The Mac refused part of the file", retryable: false });
      await settle();
    }
    expect(drops.live.get().get(running.id)?.failed).toBe(true);
    expect(reports).toEqual(["The Mac refused part of the file"]);
    const before = transfers.started.length;
    drops.retry(running.id);
    await settle();
    expect(transfers.started.length).toBe(before + 1);
    expect(drops.live.get().get(running.id)?.failed).toBe(false);
    drops.dispose();
  });

  test("progress reaches the store at most four times a second", async () => {
    const running = drop("running", [file("a", 100)]);
    const { connection } = fake(() => ticket);
    const transfers = engine();
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], () => {});
    await drops.ready;
    drops.apply({ _tag: "Snapshot", drops: [running] });
    await settle();
    let published = 0;
    drops.live.subscribe(() => published++);
    const job = transfers.started[0]?.job ?? "";
    for (let done = 1; done <= 50; done++) transfers.emit({ type: "progress", job, done, total: 100, route: "lan" });
    expect(published).toBeLessThanOrEqual(1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(drops.live.get().get(running.id)).toMatchObject({ done: 50, total: 100, route: "lan", stalled: false, failed: false });
    drops.dispose();
  });

  test("sending offers the files, uploads once the Mac lets it run, and lists it as sent", async () => {
    const offered = drop("asking", [file("a", 10), file("b", 10)], "out");
    const { connection } = fake(() => ({ drop: offered, ticket }));
    const transfers = engine();
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], () => {});
    await drops.ready;
    await drops.send([
      { uri: "file:///a.mov", name: "a.mov", path: null, size: 10, mime: null },
      { uri: "file:///b.mov", name: "b.mov", path: null, size: 10, mime: null },
    ]);
    expect(transfers.started).toEqual([]);
    drops.apply({ _tag: "Changed", drop: { ...offered, state: "running" } });
    await settle();
    expect(transfers.started.map((job) => ("uri" in job ? job.uri : null))).toEqual(["file:///a.mov", "file:///b.mov"]);
    drops.apply({ _tag: "Changed", drop: { ...offered, state: "done" } });
    expect(drops.sent.get().map((sent) => sent.label)).toEqual(["2 files"]);
    drops.dispose();
  });

  test("an outgoing drop resumes after a restart from the saved file list", async () => {
    const offered = drop("asking", [file("a", 10)], "out");
    const saved = shelf();
    const first = fake(() => ({ drop: offered, ticket }));
    const before = new MacDrops(first.connection, engine().value, saved, me, () => [], () => {});
    await before.ready;
    await before.send([{ uri: "file:///a.mov", name: "a.mov", path: null, size: 10, mime: null }]);
    before.dispose();
    const transfers = engine();
    const after = new MacDrops(fake(() => ticket).connection, transfers.value, saved, me, () => [], () => {});
    await after.ready;
    after.apply({ _tag: "Snapshot", drops: [{ ...offered, state: "running" }] });
    await settle();
    expect(transfers.started.map((job) => ("uri" in job ? job.uri : null))).toEqual(["file:///a.mov"]);
    after.dispose();
  });

  test("after a restart, files already kept are confirmed again and the rest download, whatever the Mac counted as served", async () => {
    const saved = shelf();
    saved.write("received", JSON.stringify([{ id: "drop-0001/a", name: "a.mov", path: null, size: 10, mime: null, uri: "content://a", at: 1 }]));
    const running = drop("running", [file("a", 10, { done: 10 }), file("b", 10, { done: 10 })]);
    const { connection, calls } = fake((call) => (call.method === "drop.ticket" ? ticket : running));
    const transfers = engine();
    const drops = new MacDrops(connection, transfers.value, saved, me, () => [], () => {});
    await drops.ready;
    drops.apply({ _tag: "Snapshot", drops: [running] });
    await settle();
    expect(calls.find((call) => call.method === "drop.received")).toEqual({ method: "drop.received", payload: { id: running.id, fileId: "a", sha256: null } });
    expect(transfers.started.map((job) => job.fileId)).toEqual(["b"]);
    drops.dispose();
  });

  test("a send made while the Mac is out of reach waits in the outbox, survives a restart, and goes when the Mac is back", async () => {
    const offered = drop("running", [file("a", 10)], "out");
    const saved = shelf();
    const offline = fake(() => ({ drop: offered, ticket }));
    Object.assign(offline.connection, { call: async () => ({ ok: false, error: new NotConnected({ message: "offline" }) }) });
    const reports: Array<string> = [];
    const before = new MacDrops(offline.connection, engine().value, saved, me, () => [], (message) => reports.push(message));
    await before.ready;
    const result = await before.send([{ uri: "file:///a.mov", name: "a.mov", path: null, size: 10, mime: null }]);
    expect(result?._tag).toBe("Queued");
    expect(before.outbox.get()).toHaveLength(1);
    expect(reports).toEqual([]);
    before.dispose();

    const online = fake((call) => (call.method === "drop.offer" ? { drop: offered, ticket } : ticket));
    const transfers = engine();
    const after = new MacDrops(online.connection, transfers.value, saved, me, () => [], () => {});
    await after.ready;
    expect(after.outbox.get()).toHaveLength(1);
    online.connection.state.set({ _tag: "Ready", hello: readyHello, since: Date.now(), route: "lan", latencyMs: 5 });
    await settle();
    await settle();
    const offers = online.calls.filter((call) => call.method === "drop.offer");
    expect(offers).toHaveLength(1);
    expect(offers[0]?.payload).toMatchObject({ key: result?._tag === "Queued" ? result.queued.id : "missing" });
    expect(after.outbox.get()).toEqual([]);
    expect(transfers.started.map((job) => ("uri" in job ? job.uri : null))).toEqual(["file:///a.mov"]);
    after.dispose();
  });

  test("every waiting send goes once the Mac is back, oldest first", async () => {
    const offered = drop("running", [file("a", 10)], "out");
    const { connection, calls } = fake((call) => (call.method === "drop.offer" ? { drop: offered, ticket } : ticket));
    const online = connection.call;
    Object.assign(connection, { call: async () => ({ ok: false, error: new NotConnected({ message: "offline" }) }) });
    const drops = new MacDrops(connection, engine().value, shelf(), me, () => [], () => {});
    await drops.ready;
    await drops.send([{ uri: "file:///a.mov", name: "a.mov", path: null, size: 10, mime: null }]);
    await drops.send([{ uri: "file:///b.mov", name: "b.mov", path: null, size: 10, mime: null }]);
    expect(drops.outbox.get()).toHaveLength(2);
    Object.assign(connection, { call: online });
    connection.state.set({ _tag: "Ready", hello: readyHello, since: Date.now(), route: "lan", latencyMs: 5 });
    for (let tick = 0; tick < 4; tick += 1) await settle();
    const names = calls.filter((call) => call.method === "drop.offer").map((call) => JSON.stringify(call.payload).match(/"name":"(\w)\.mov"/)?.[1]);
    expect(names).toEqual(["a", "b"]);
    expect(drops.outbox.get()).toEqual([]);
    drops.dispose();
  });

  test("pausing asks the Mac and keeps each file's job and progress, so resuming carries on", async () => {
    const running = drop("running", [file("a", 10), file("b", 10)], "out");
    let answer: Drop = { ...running, state: "paused" };
    const { connection, calls } = fake((call) => (call.method === "drop.offer" ? { drop: running, ticket } : call.method === "drop.pause" ? answer : ticket));
    const transfers = engine();
    const cancelled: Array<string> = [];
    const drops = new MacDrops(connection, { ...transfers.value, cancel: async (job) => void cancelled.push(job) }, shelf(), me, () => [], () => {});
    await drops.ready;
    await drops.send([
      { uri: "file:///a.mov", name: "a.mov", path: null, size: 10, mime: null },
      { uri: "file:///b.mov", name: "b.mov", path: null, size: 10, mime: null },
    ]);
    await settle();
    transfers.emit({ type: "progress", job: transfers.started[0]?.job ?? "", done: 6, total: 10, route: "lan" });

    expect(await drops.pause(running.id, true)).toBe(true);
    expect(calls.at(-1)).toEqual({ method: "drop.pause", payload: { id: running.id, paused: true } });
    expect(cancelled).toEqual([]);
    expect(drops.live.get().get(running.id)?.files.map((item) => item.done)).toEqual([6, 0]);

    answer = running;
    await drops.pause(running.id, false);
    await settle();
    expect(transfers.started).toHaveLength(2);
    drops.dispose();
  });

  test("each file says whether the Mac has it, it's moving, waiting or failed", async () => {
    const running = drop("running", [file("a", 10, { done: 10 }), file("b", 10, { done: 4 }), file("c", 10), file("d", 10)], "out");
    const { connection } = fake((call) => (call.method === "drop.offer" ? { drop: running, ticket } : ticket));
    const transfers = engine();
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], () => {});
    await drops.ready;
    await drops.send(["a", "b", "c", "d"].map((name) => ({ uri: `file:///${name}.mov`, name: `${name}.mov`, path: null, size: 10, mime: null })));
    await settle();
    const failing = transfers.started.find((job) => job.fileId === "d")?.job ?? "";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      transfers.emit({ type: "error", job: failing, message: "The Mac refused part of the file", retryable: false });
      await settle();
    }
    const files = drops.live.get().get(running.id)?.files ?? [];
    expect(files.map((item) => [item.file.id, item.status, item.done])).toEqual([
      ["a", "landed", 10],
      ["b", "moving", 4],
      ["c", "moving", 0],
      ["d", "failed", 0],
    ]);
    drops.dispose();
  });

  test("the system's live surfaces get confirmed counts, and a last word when the drop ends", async () => {
    const running = drop("running", [file("a", 10, { done: 10 }), file("b", 10, { done: 4 }), file("c", 10)], "out");
    const { connection } = fake((call) => (call.method === "drop.offer" ? { drop: running, ticket } : ticket));
    const transfers = engine();
    const drops = new MacDrops(connection, transfers.value, shelf(), me, () => [], () => {});
    await drops.ready;
    await drops.send(["a", "b", "c"].map((name) => ({ uri: `file:///${name}.mov`, name: `${name}.mov`, path: null, size: 10, mime: null })));
    await settle();
    transfers.emit({ type: "progress", job: transfers.started.find((job) => job.fileId === "c")?.job ?? "", done: 9, total: 10, route: "lan" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(transfers.summaries.at(0)).toEqual({ dropId: running.id, title: "Sending 3 files to your Mac", files: 3, filesDone: 1, bytes: 30, bytesDone: 14, state: "moving" });
    expect(transfers.summaries.length).toBe(1);
    drops.apply({ _tag: "Changed", drop: { ...running, state: "done" } });
    expect(transfers.summaries.at(-1)).toMatchObject({ dropId: running.id, files: 3, filesDone: 3, bytesDone: 30, state: "done" });
    drops.dispose();
  });

  test("uploads use the engine's own slots, downloads keep six", async () => {
    const names = Array.from({ length: 10 }, (_, index) => `f${String(index)}`);
    const offered = drop("running", names.map((name) => file(name, 10)), "out");
    const { connection } = fake((call) => (call.method === "drop.offer" ? { drop: offered, ticket } : ticket));
    const transfers = engine();
    const drops = new MacDrops(connection, { ...transfers.value, uploadSlots: 32 }, shelf(), me, () => [], () => {});
    await drops.ready;
    await drops.send(names.map((name) => ({ uri: `file:///${name}.mov`, name: `${name}.mov`, path: null, size: 10, mime: null })));
    await settle();
    expect(transfers.started).toHaveLength(10);
    drops.dispose();
  });

  test("a Live Activity's push token goes to the Mac with this app's push target", async () => {
    const { connection, calls } = fake(() => ({}));
    const transfers = engine();
    let hear: (dropId: string, token: string) => void = () => {};
    const target = { topic: "com.syntaxlabtechnology.vitals.remote.dev", environment: "sandbox" } as const;
    const drops = new MacDrops(connection, { ...transfers.value, onActivityToken: (listener) => ((hear = listener), () => {}) }, shelf(), me, () => [], () => {}, target);
    await drops.ready;
    hear("drop-0001", "ab".repeat(32));
    hear("../not-a-drop", "ab".repeat(32));
    await settle();
    expect(calls).toEqual([{ method: "drop.activity", payload: { id: "drop-0001", token: "ab".repeat(32), ...target } }]);
    drops.dispose();
  });

  test("a send the Mac turns down stays queued with its reason and goes on a later try", async () => {
    const offered = drop("running", [file("a", 10)], "out");
    const { connection, calls } = fake((call) => (call.method === "drop.offer" ? { drop: offered, ticket } : ticket));
    const online = connection.call;
    Object.assign(connection, { call: async () => ({ ok: false, error: new NotConnected({ message: "offline" }) }) });
    const drops = new MacDrops(connection, engine().value, shelf(), me, () => [], () => {});
    await drops.ready;
    await drops.send([{ uri: "file:///a.mov", name: "a.mov", path: null, size: 10, mime: null }]);
    Object.assign(connection, { call: async () => ({ ok: false, error: new CommandRejected({ message: "Your Mac needs 2 GB free for this" }) }) });
    connection.state.set({ _tag: "Ready", hello: readyHello, since: Date.now(), route: "lan", latencyMs: 5 });
    for (let tick = 0; tick < 4; tick += 1) await settle();
    expect(drops.outbox.get().map((item) => item.refused)).toEqual(["Your Mac needs 2 GB free for this"]);
    Object.assign(connection, { call: online });
    connection.state.set({ _tag: "Ready", hello: { ...readyHello }, since: Date.now(), route: "lan", latencyMs: 5 });
    for (let tick = 0; tick < 4; tick += 1) await settle();
    expect(drops.outbox.get()).toEqual([]);
    expect(calls.filter((call) => call.method === "drop.offer")).toHaveLength(1);
    drops.dispose();
  });

  test("a call cut off mid-way queues the send instead of losing it", async () => {
    const { connection } = fake(() => ({}));
    Object.assign(connection, { call: async () => ({ ok: false, error: { _tag: "RpcClientError", message: "The Mac took too long to answer" } }) });
    const reports: Array<string> = [];
    const drops = new MacDrops(connection, engine().value, shelf(), me, () => [], (message) => reports.push(message));
    await drops.ready;
    const result = await drops.send([{ uri: "file:///a.mov", name: "a.mov", path: null, size: 10, mime: null }]);
    expect(result?._tag).toBe("Queued");
    expect(drops.outbox.get()).toHaveLength(1);
    expect(reports).toEqual([]);
    drops.dispose();
  });
});
