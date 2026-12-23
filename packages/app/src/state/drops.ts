import { type Connection, Store } from "@vitals/client-runtime";
import { DeviceId, type Drop, type DropEvent, type DropFile, DropId, type DropTicket, type LanTls, type PushTarget, dropLabel } from "@vitals/contracts";
import { newId } from "@vitals/shared";
import type { DownloadJob, DropEndpoint, DropSummary, TransferEvent, UploadJob } from "@vitals/tailnet/drop";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface DropEngine {
  readonly supported: boolean;
  readonly upload: (job: UploadJob) => Promise<void>;
  readonly download: (job: DownloadJob) => Promise<void>;
  readonly cancel: (job: string) => Promise<void>;
  readonly listen: (listener: (event: TransferEvent) => void) => () => void;
  /** Uploads it takes at once: the iPhone hands them to iOS's background uploader, so it takes many. */
  readonly uploadSlots: number;
  /** Shows a drop on the system's live surfaces (Live Activity, Android's live notification). */
  readonly summarize: (summary: DropSummary) => void;
  /** Hears each Live Activity's push token (dropId, token). */
  readonly onActivityToken: (listener: (dropId: string, token: string) => void) => () => void;
}

export interface Shelf {
  readonly read: (key: string) => Promise<string | null>;
  readonly write: (key: string, value: string) => void;
}

const SavedFile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  path: Schema.NullOr(Schema.String),
  size: Schema.Number,
  mime: Schema.NullOr(Schema.String),
  uri: Schema.NullOr(Schema.String),
  at: Schema.Number,
});
export type SavedFile = typeof SavedFile.Type;

const SentDrop = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  bytes: Schema.Number,
  files: Schema.Number,
  mime: Schema.NullOr(Schema.String),
  at: Schema.Number,
});
export type SentDrop = typeof SentDrop.Type;

const Outgoing = Schema.Struct({ uri: Schema.String, name: Schema.String, path: Schema.NullOr(Schema.String), size: Schema.Number, mime: Schema.NullOr(Schema.String) });
export type OutgoingFile = typeof Outgoing.Type;

const Target = Schema.Struct({ dest: Schema.optionalKey(Schema.String), relay: Schema.optionalKey(DeviceId) });
/** Where an upload goes: a folder on the Mac (`dest`, else Downloads › Vitals), or on through the Mac to another phone (`relay`). */
export type DropTarget = typeof Target.Type;

const QueuedSend = Schema.Struct({
  id: Schema.String,
  files: Schema.Array(Outgoing),
  target: Target,
  at: Schema.Number,
  /** Why the Mac turned it down last time (busy, out of space); it stays queued and is offered again. */
  refused: Schema.optionalKey(Schema.String),
});
/** A send made while the Mac was out of reach. It waits on this device and is offered once the Mac is back. */
export type QueuedSend = typeof QueuedSend.Type;

const Upload = Schema.Struct({ fileId: Schema.String, uri: Schema.String });
type Upload = typeof Upload.Type;
type Uploads = Readonly<Record<string, ReadonlyArray<Upload>>>;

const decodeReceived = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(SavedFile)));
const decodeSent = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(SentDrop)));
const decodeUploads = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(Upload))));
const decodeFlag = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Boolean));
const decodeOutbox = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(QueuedSend)));
const decodeDropId = Schema.decodeUnknownOption(DropId);

interface Shelved {
  readonly received: ReadonlyArray<SavedFile>;
  readonly sent: ReadonlyArray<SentDrop>;
  readonly uploads: Uploads;
  readonly autoAccept: boolean;
  readonly outbox: ReadonlyArray<QueuedSend>;
}

/**
 * One file of a drop. `landed` only counts what the receiving side confirmed (the Mac's byte count for
 * uploads, the saved copy here for downloads), so it stays true while offline.
 */
export type FileStatus = "landed" | "moving" | "waiting" | "failed";

export interface FileLive {
  readonly file: DropFile;
  readonly status: FileStatus;
  readonly done: number;
}

/** What starting a send did: the Mac took it, or it waits here for the Mac to come back. */
export type SendResult = { readonly _tag: "Started"; readonly drop: Drop } | { readonly _tag: "Queued"; readonly queued: QueuedSend };

export interface DropLive {
  readonly done: number;
  readonly total: number;
  readonly route: "lan" | "tailnet" | null;
  /** Every file still moving is stuck (a retry is pending); one file still moving keeps it false. */
  readonly stalled: boolean;
  readonly failed: boolean;
  readonly files: ReadonlyArray<FileLive>;
}

export type DropFinish =
  | { readonly _tag: "Received"; readonly drop: Drop; readonly files: ReadonlyArray<SavedFile> }
  | { readonly _tag: "Sent"; readonly drop: Drop }
  | { readonly _tag: "Declined"; readonly drop: Drop };

type JobState = "queued" | "starting" | "running" | "done" | "failed";

interface Job {
  readonly id: string;
  readonly dropId: DropId;
  readonly file: DropFile;
  readonly direction: "in" | "out";
  readonly uri: string | null;
  state: JobState;
  done: number;
  attempts: number;
  stalled: boolean;
  route: "lan" | "tailnet" | null;
}

export const PARALLEL_FILES = 6;
export const PUBLISH_MS = 250;
export const SUMMARY_MS = 1_000;
export const REFRESH_EARLY_MS = 5 * 60_000;
const KEEP = 200;
/** How long after asking a device for files (Transfer › This phone) its drop here starts without asking. */
const EXPECT_MS = 10 * 60_000;
const RETRIES = 2;
const ENDED: ReadonlySet<Drop["state"]> = new Set(["done", "failed", "cancelled", "declined"]);

export const jobIdOf = (dropId: string, fileId: string): string => `${dropId}/${fileId}`;

export const isEnded = (drop: Drop): boolean => ENDED.has(drop.state);

export const isIncoming = (drop: Drop, me: DeviceId): boolean => drop.to._tag === "Device" && drop.to.deviceId === me;

/** Who a drop comes from, in a sentence: "Your Mac" or the phone's name. */
export const senderOf = (drop: Drop): string => (drop.from._tag === "Mac" ? "Your Mac" : drop.from.name);

export const isOutgoing = (drop: Drop, me: DeviceId): boolean => drop.from._tag === "Device" && drop.from.deviceId === me;

export const shouldAccept = (drop: Drop, me: DeviceId, autoAccept: boolean): boolean => autoAccept && drop.state === "asking" && drop.from._tag === "Mac" && isIncoming(drop, me);

export const nextJobs = <J extends { readonly state: JobState }>(jobs: Iterable<J>, limit = PARALLEL_FILES): ReadonlyArray<J> => {
  const all = [...jobs];
  const busy = all.filter((job) => job.state === "running" || job.state === "starting").length;
  return all.filter((job) => job.state === "queued").slice(0, Math.max(0, limit - busy));
};

export const refreshDelay = (expiresAt: number, now: number): number => Math.max(0, expiresAt - now - REFRESH_EARLY_MS);

export const ticketUsable = (ticket: DropTicket | undefined, now: number): ticket is DropTicket => ticket !== undefined && ticket.expiresAt - now > REFRESH_EARLY_MS;

const hostPart = (host: string): string => (host.includes(":") && !host.startsWith("[") ? `[${host}]` : host);

export const dropEndpoints = (input: {
  readonly hosts: ReadonlyArray<string>;
  readonly tls: LanTls | undefined;
  readonly tailnet: string | null;
  readonly builtIn: boolean;
}): ReadonlyArray<DropEndpoint> => {
  const { tls } = input;
  const lan = tls === undefined ? [] : [...new Set(input.hosts)].map((host): DropEndpoint => ({ url: `https://${hostPart(host)}:${String(tls.port)}`, pin: tls.pin, tsnet: false }));
  const tailnet = input.tailnet?.replace(/\/+$/, "") ?? null;
  if (tailnet === null) return lan;
  return [...lan, ...(input.builtIn ? [{ url: tailnet, pin: null, tsnet: true }] : []), { url: tailnet, pin: null, tsnet: false }];
};

export const folderOf = (path: string | null): string | null => {
  const folders = (path ?? "").split("/").slice(0, -1).filter((part) => part !== "");
  return folders.length === 0 ? null : folders.join("/");
};

export const fileFinished = (drop: Drop, file: DropFile): boolean => file.done >= file.size && (file.size > 0 || drop.state === "done");

export { dropLabel } from "@vitals/contracts";

const fileTitle = (job: Job): string => (job.direction === "in" ? `Getting ${job.file.name} from your Mac` : `Sending ${job.file.name} to your Mac`);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : "The transfer failed");

/**
 * Drops between this device and the Mac. Bytes move through the engine (native on phones, fetch on
 * the web); this keeps the queue, the tickets and the lists of received and sent files.
 */
/** `list` with `gone` back in its place: before the first of `after`, the ones that followed it, still listed; last when none is. */
export const putBack = <T extends { readonly id: string }>(list: ReadonlyArray<T>, gone: T, after: ReadonlyArray<T>): ReadonlyArray<T> => {
  const next = after.find((item) => list.some((kept) => kept.id === item.id));
  const at = next === undefined ? list.length : list.findIndex((item) => item.id === next.id);
  return [...list.slice(0, at), gone, ...list.slice(at)];
};

export class MacDrops {
  readonly supported = new Store<boolean | null>(null);
  readonly drops = new Store<ReadonlyArray<Drop>>([]);
  readonly live = new Store<ReadonlyMap<DropId, DropLive>>(new Map());
  readonly received = new Store<ReadonlyArray<SavedFile>>([]);
  readonly sent = new Store<ReadonlyArray<SentDrop>>([]);
  /** Start without asking. Off unless turned on: every transfer asks first, except ones this phone asked for. */
  readonly autoAccept = new Store<boolean>(false);
  readonly outbox = new Store<ReadonlyArray<QueuedSend>>([]);
  /** When the Mac last told this device about its drops; frozen while the connection is down. */
  readonly checkedAt = new Store<number | null>(null);
  readonly ready: Promise<void>;
  private uploads: Uploads = {};
  private readonly jobs = new Map<string, Job>();
  private readonly tickets = new Map<DropId, DropTicket>();
  private readonly ticketCalls = new Map<DropId, Promise<DropTicket | null>>();
  private readonly refreshTimers = new Map<DropId, ReturnType<typeof setTimeout>>();
  private readonly accepting = new Set<DropId>();
  private readonly unacked = new Map<string, () => Promise<boolean>>();
  private readonly reacked = new Set<string>();
  private readonly finishes = new Set<(finish: DropFinish) => void>();
  private readonly stops: Array<() => void> = [];
  private publishTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPublish = 0;
  private autoAcceptChanged = false;
  private readonly expected = new Map<DeviceId, number>();
  private disposed = false;
  private flushing = false;
  private readonly summarized = new Map<DropId, { readonly at: number; readonly state: DropSummary["state"] }>();
  private readonly flushed = new Set<(queuedId: string, drop: Drop) => void>();
  private readonly activityTokens = new Map<DropId, string>();

  constructor(
    private readonly connection: Connection,
    private readonly engine: DropEngine,
    private readonly shelf: Shelf,
    private readonly me: DeviceId,
    private readonly endpoints: () => ReadonlyArray<DropEndpoint>,
    private readonly report: (message: string) => void,
    pushTarget: Omit<PushTarget, "token"> | null = null,
  ) {
    this.ready = this.load();
    this.stops.push(engine.listen((event) => this.onTransfer(event)));
    const sendTokens = () => {
      if (pushTarget === null) return;
      for (const [id, token] of this.activityTokens) {
        void this.connection.call((client) => client["drop.activity"]({ id, token, ...pushTarget })).then((result) => {
          if (result.ok && this.activityTokens.get(id) === token) this.activityTokens.delete(id);
        });
      }
    };
    if (pushTarget !== null) {
      this.stops.push(
        engine.onActivityToken((dropId, token) => {
          const id = decodeDropId(dropId);
          if (id._tag !== "Some") return;
          this.activityTokens.set(id.value, token);
          sendTokens();
        }),
      );
    }
    let watching = false;
    this.stops.push(
      connection.state.subscribe(() => {
        const state = connection.state.get();
        if (state._tag !== "Ready") return;
        const supported = state.hello.drop === true && state.hello.scopes.includes("files");
        this.supported.set(supported);
        this.flushAcks();
        sendTokens();
        void this.ready.then(() => this.flushOutbox());
        this.pump();
        if (watching || !supported || !engine.supported) return;
        watching = true;
        this.stops.push(connection.watch((client) => client["drop.watch"]({}), (event) => void this.ready.then(() => this.apply(event))));
      }),
    );
  }

  /** Hears which drop a queued send became once the Mac took it. */
  onFlushed(listener: (queuedId: string, drop: Drop) => void): () => void {
    this.flushed.add(listener);
    return () => {
      this.flushed.delete(listener);
    };
  }

  get canSend(): boolean {
    return this.engine.supported && this.supported.get() === true;
  }

  onFinish(listener: (finish: DropFinish) => void): () => void {
    this.finishes.add(listener);
    return () => {
      this.finishes.delete(listener);
    };
  }

  setAutoAccept(on: boolean): void {
    this.autoAcceptChanged = true;
    this.autoAccept.set(on);
    this.save("autoAccept", on);
    if (on) for (const drop of this.drops.get()) this.reconcile(drop);
  }

  apply(event: DropEvent): void {
    if (this.disposed) return;
    this.checkedAt.set(Date.now());
    switch (event._tag) {
      case "Snapshot":
        this.drops.set(event.drops);
        for (const drop of event.drops) this.reconcile(drop);
        break;
      case "Changed":
        this.upsert(event.drop);
        this.reconcile(event.drop);
        break;
      case "Removed":
        this.drops.update((drops) => drops.filter((drop) => drop.id !== event.id));
        this.stopJobs(event.id);
        this.forget(event.id);
        break;
    }
    this.publish(true);
  }

  /** Offers `files` to the Mac. When the Mac is out of reach they wait in the outbox instead, and go once it's back. */
  async send(files: ReadonlyArray<OutgoingFile>, target: DropTarget = {}): Promise<SendResult | null> {
    if (!this.engine.supported || files.length === 0) return null;
    const key = newId();
    const offered = await this.offer(files, target, key);
    if (offered !== "offline") {
      if ("refused" in offered) {
        this.report(offered.refused);
        return null;
      }
      return { _tag: "Started", drop: offered };
    }
    const queued: QueuedSend = { id: key, files, target, at: Date.now() };
    this.setOutbox([...this.outbox.get(), queued]);
    if (this.connection.state.get()._tag === "Ready") void this.flushOutbox();
    return { _tag: "Queued", queued };
  }

  /** Drops a send that is still waiting in the outbox. */
  unqueue(id: string): void {
    this.setOutbox(this.outbox.get().filter((queued) => queued.id !== id));
  }

  /**
   * Pauses or resumes a drop. Paused, the Mac refuses bytes and each file's job waits and retries every
   * few seconds, keeping its progress (and a download's partial file), so Resume picks up within seconds.
   */
  async pause(id: DropId, paused: boolean): Promise<boolean> {
    const result = await this.connection.call((client) => client["drop.pause"]({ id, paused }));
    if (!result.ok) {
      this.report(result.error.message);
      return false;
    }
    this.upsert(result.value);
    this.reconcile(result.value);
    this.publish(true);
    return true;
  }

  /**
   * "offline" covers a Mac that never got the offer and one whose answer was lost; the key makes
   * offering again safe either way, since the Mac hands back the drop it already made.
   */
  private async offer(files: ReadonlyArray<OutgoingFile>, target: DropTarget, key: string): Promise<Drop | "offline" | { readonly refused: string }> {
    const offers = files.map((file) => ({ name: file.name, path: file.path, size: file.size, mime: file.mime, sha256: null }));
    const result = await this.connection.call((client) => client["drop.offer"]({ files: offers, ...target, key }));
    // A dropped session (NotConnected) or a call cut off mid-way (RpcClientError) may or may not have reached the Mac; both
    // queue, and the key makes the retry safe. Only an answer from the Mac counts as a refusal.
    if (!result.ok) return result.error._tag === "NotConnected" || result.error._tag === "RpcClientError" ? "offline" : { refused: result.error.message };
    const { drop, ticket } = result.value;
    this.tickets.set(drop.id, ticket);
    this.uploads = { ...this.uploads, [drop.id]: drop.files.flatMap((file, index) => (files[index] === undefined ? [] : [{ fileId: file.id, uri: files[index].uri }])) };
    this.save("uploads", this.uploads);
    this.upsert(drop);
    this.reconcile(drop);
    this.publish(true);
    return drop;
  }

  /**
   * Offers waiting sends one at a time, oldest first, until the outbox is empty (sends queued meanwhile
   * included). It stops at the first one the Mac can't be reached for or turns down; a turned-down send keeps
   * its reason and is offered again on the next connection or when another drop finishes.
   */
  private async flushOutbox(): Promise<void> {
    if (this.flushing || this.disposed) return;
    this.flushing = true;
    try {
      for (let queued = this.outbox.get()[0]; queued !== undefined; queued = this.outbox.get()[0]) {
        if (this.disposed || this.connection.state.get()._tag !== "Ready") return;
        const offered = await this.offer(queued.files, queued.target, queued.id);
        if (offered === "offline") return;
        if ("refused" in offered) {
          const id = queued.id;
          this.setOutbox(this.outbox.get().map((item) => (item.id === id ? { ...item, refused: offered.refused } : item)));
          return;
        }
        for (const listener of this.flushed) listener(queued.id, offered);
        this.unqueue(queued.id);
      }
    } finally {
      this.flushing = false;
    }
  }

  async pull(paths: ReadonlyArray<string>): Promise<Drop | null> {
    if (!this.engine.supported || paths.length === 0) return null;
    const result = await this.connection.call((client) => client["fs.get"]({ paths }));
    if (!result.ok) {
      this.report(result.error.message);
      return null;
    }
    const { drop, ticket } = result.value;
    this.tickets.set(drop.id, ticket);
    this.upsert(drop);
    this.reconcile(drop);
    this.publish(true);
    return drop;
  }

  /**
   * This phone just asked `from` for files: its next drop here was wanted, so it starts without asking.
   * Returns the undo, for when asking failed and no drop is coming.
   */
  expect(from: DeviceId): () => void {
    const until = Date.now() + EXPECT_MS;
    this.expected.set(from, until);
    return () => {
      if (this.expected.get(from) === until) this.expected.delete(from);
    };
  }

  /** Whether this phone takes `drop` on its own: the Mac's with Start without asking on, or one it asked another device for. */
  private takesOnItsOwn(drop: Drop): boolean {
    if (shouldAccept(drop, this.me, this.autoAccept.get())) return true;
    return drop.from._tag === "Device" && (this.expected.get(drop.from.deviceId) ?? 0) > Date.now();
  }

  /** An incoming drop waiting on this person: asking, and not one this phone takes on its own. */
  needsAnswer(drop: Drop): boolean {
    return drop.state === "asking" && isIncoming(drop, this.me) && !(this.engine.supported && this.takesOnItsOwn(drop));
  }

  async accept(id: DropId): Promise<boolean> {
    if (this.accepting.has(id)) return false;
    this.accepting.add(id);
    const result = await this.connection.call((client) => client["drop.accept"]({ id }));
    this.accepting.delete(id);
    if (!result.ok) {
      this.report(result.error.message);
      return false;
    }
    this.tickets.set(id, result.value.ticket);
    this.upsert(result.value.drop);
    this.reconcile(result.value.drop);
    this.publish(true);
    return true;
  }

  async decline(id: DropId): Promise<boolean> {
    const result = await this.connection.call((client) => client["drop.decline"]({ id }));
    if (!result.ok) this.report(result.error.message);
    else this.upsert(result.value);
    return result.ok;
  }

  retry(id: DropId): void {
    for (const job of this.jobs.values()) {
      if (job.dropId !== id || job.state !== "failed") continue;
      job.state = "queued";
      job.attempts = 0;
      job.stalled = false;
    }
    this.pump();
    this.publish(true);
  }

  async cancel(id: DropId): Promise<boolean> {
    this.stopJobs(id);
    const result = await this.connection.call((client) => client["drop.cancel"]({ id }));
    if (!result.ok) {
      this.report(result.error.message);
      return false;
    }
    this.upsert(result.value);
    this.reconcile(result.value);
    this.publish(true);
    return true;
  }

  /** Removes one received file from the history; Undo puts back only that one, keeping anything that arrived since. */
  forgetReceived(id: string): () => void {
    const before = this.received.get();
    const at = before.findIndex((file) => file.id === id);
    const gone = before[at];
    this.setReceived(before.filter((file) => file.id !== id));
    return () => {
      if (gone === undefined) return;
      const now = this.received.get();
      if (now.some((file) => file.id === id)) return;
      this.setReceived(putBack(now, gone, before.slice(at + 1)));
    };
  }

  /** Removes one sent drop from the history; Undo puts back only that one, keeping anything sent since. */
  forgetSent(id: string): () => void {
    const before = this.sent.get();
    const at = before.findIndex((drop) => drop.id === id);
    const gone = before[at];
    this.setSent(before.filter((drop) => drop.id !== id));
    return () => {
      if (gone === undefined) return;
      const now = this.sent.get();
      if (now.some((drop) => drop.id === id)) return;
      this.setSent(putBack(now, gone, before.slice(at + 1)));
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const stop of this.stops) stop();
    for (const job of this.jobs.values()) if (job.state === "running" || job.state === "starting") void this.engine.cancel(job.id).catch(() => undefined);
    this.jobs.clear();
    for (const timer of this.refreshTimers.values()) clearTimeout(timer);
    this.refreshTimers.clear();
    if (this.publishTimer !== null) clearTimeout(this.publishTimer);
    this.finishes.clear();
  }

  private async load(): Promise<void> {
    const [received, sent, uploads, autoAccept, outbox] = await Promise.all([
      this.read("received", decodeReceived),
      this.read("sent", decodeSent),
      this.read("uploads", decodeUploads),
      this.read("autoAccept", decodeFlag),
      this.read("outbox", decodeOutbox),
    ]);
    if (received !== null) this.received.set([...this.received.get(), ...received].slice(0, KEEP));
    if (sent !== null) this.sent.set([...this.sent.get(), ...sent].slice(0, KEEP));
    if (uploads !== null) this.uploads = { ...uploads, ...this.uploads };
    if (autoAccept !== null && !this.autoAcceptChanged) this.autoAccept.set(autoAccept);
    if (outbox !== null) this.outbox.set([...outbox, ...this.outbox.get()]);
  }

  private async read<A>(key: keyof Shelved, decode: (raw: unknown) => Option.Option<A>): Promise<A | null> {
    const raw = await this.shelf.read(key).catch(() => null);
    if (raw === null) return null;
    const decoded = decode(raw);
    return decoded._tag === "Some" ? decoded.value : null;
  }

  private save<K extends keyof Shelved>(key: K, value: Shelved[K]): void {
    this.shelf.write(key, JSON.stringify(value));
  }

  private setReceived(next: ReadonlyArray<SavedFile>): void {
    this.received.set(next.slice(0, KEEP));
    this.save("received", this.received.get());
  }

  private setOutbox(next: ReadonlyArray<QueuedSend>): void {
    this.outbox.set(next);
    this.save("outbox", next);
  }

  private setSent(next: ReadonlyArray<SentDrop>): void {
    this.sent.set(next.slice(0, KEEP));
    this.save("sent", this.sent.get());
  }

  private upsert(drop: Drop): void {
    this.drops.update((drops) => (drops.some((item) => item.id === drop.id) ? drops.map((item) => (item.id === drop.id ? drop : item)) : [drop, ...drops]));
  }

  private reconcile(drop: Drop): void {
    if (this.disposed) return;
    const incoming = isIncoming(drop, this.me);
    const outgoing = isOutgoing(drop, this.me);
    if (!incoming && !outgoing) return;
    if (isEnded(drop)) return this.end(drop, incoming);
    if (incoming && drop.state === "asking" && this.engine.supported && this.takesOnItsOwn(drop)) {
      if (drop.from._tag === "Device") this.expected.delete(drop.from.deviceId);
      void this.accept(drop.id);
      return;
    }
    if (drop.state !== "running") return;
    const uploads = new Map((this.uploads[drop.id] ?? []).map((upload) => [upload.fileId, upload.uri]));
    const kept = new Set(incoming ? this.received.get().map((file) => file.id) : []);
    for (const file of drop.files) {
      const id = jobIdOf(drop.id, file.id);
      if (incoming && kept.has(id)) {
        if (!this.jobs.has(id) && !this.unacked.has(id) && !this.reacked.has(id)) {
          this.reacked.add(id);
          this.confirm(id, drop.id, file.id, null);
        }
        continue;
      }
      if (this.jobs.has(id) || (outgoing && fileFinished(drop, file))) continue;
      const uri = outgoing ? (uploads.get(file.id) ?? null) : null;
      if (outgoing && uri === null) continue;
      this.jobs.set(id, { id, dropId: drop.id, file, direction: incoming ? "in" : "out", uri, state: "queued", done: 0, attempts: 0, stalled: false, route: null });
    }
    this.pump();
  }

  private end(drop: Drop, incoming: boolean): void {
    this.closeSummary(drop);
    this.activityTokens.delete(drop.id);
    if (this.outbox.get().some((queued) => queued.refused !== undefined)) void this.flushOutbox();
    const ran = [...this.jobs.values()].some((job) => job.dropId === drop.id);
    this.stopJobs(drop.id);
    this.forget(drop.id);
    if (incoming) {
      const prefix = `${drop.id}/`;
      if (ran && drop.state === "done") this.emit({ _tag: "Received", drop, files: this.received.get().filter((file) => file.id.startsWith(prefix)) });
      return;
    }
    if (this.uploads[drop.id] === undefined) return;
    const { [drop.id]: _ended, ...rest } = this.uploads;
    this.uploads = rest;
    this.save("uploads", rest);
    if (drop.state === "done") {
      this.setSent([{ id: drop.id, label: dropLabel(drop), bytes: drop.bytes, files: drop.files.length, mime: drop.files[0]?.mime ?? null, at: drop.updatedAt }, ...this.sent.get()]);
      this.emit({ _tag: "Sent", drop });
    }
    if (drop.state === "declined") this.emit({ _tag: "Declined", drop });
  }

  private stopJobs(dropId: DropId): void {
    for (const job of this.jobs.values()) {
      if (job.dropId !== dropId) continue;
      if (job.state === "running" || job.state === "starting") void this.engine.cancel(job.id).catch(() => undefined);
      this.jobs.delete(job.id);
    }
    this.pump();
  }

  private forget(dropId: DropId): void {
    this.tickets.delete(dropId);
    const timer = this.refreshTimers.get(dropId);
    if (timer !== undefined) clearTimeout(timer);
    this.refreshTimers.delete(dropId);
  }

  private pump(): void {
    if (this.disposed) return;
    const all = [...this.jobs.values()];
    const next = [...nextJobs(all.filter((job) => job.direction === "out"), this.engine.uploadSlots), ...nextJobs(all.filter((job) => job.direction === "in"))];
    for (const job of next) void this.start(job);
  }

  private async start(job: Job): Promise<void> {
    job.state = "starting";
    const ticket = await this.ticketFor(job.dropId, job.attempts > 0);
    if (this.jobs.get(job.id) !== job) return;
    if (ticket === null && this.connection.state.get()._tag !== "Ready") {
      job.state = "queued";
      job.stalled = true;
      this.publish(true);
      return;
    }
    if (ticket === null) return this.fail(job, "Your Mac did not let this transfer start");
    job.state = "running";
    const base = { job: job.id, title: fileTitle(job), endpoints: this.endpoints(), ticket: ticket.ticket, dropId: job.dropId, fileId: job.file.id, size: job.file.size };
    try {
      if (job.direction === "in") await this.engine.download({ ...base, name: job.file.name, path: folderOf(job.file.path), mime: job.file.mime });
      else if (job.uri !== null) await this.engine.upload({ ...base, uri: job.uri });
    } catch (error) {
      this.onTransfer({ type: "error", job: job.id, message: messageOf(error), retryable: false });
    }
  }

  private ticketFor(dropId: DropId, fresh: boolean): Promise<DropTicket | null> {
    const known = this.tickets.get(dropId);
    if (!fresh && ticketUsable(known, Date.now())) {
      if (!this.refreshTimers.has(dropId)) this.scheduleRefresh(dropId, known);
      return Promise.resolve(known);
    }
    const pending = this.ticketCalls.get(dropId);
    if (pending !== undefined) return pending;
    const call = this.connection
      .call((client) => client["drop.ticket"]({ id: dropId }))
      .then((result) => {
        this.ticketCalls.delete(dropId);
        if (!result.ok || this.disposed) return null;
        this.tickets.set(dropId, result.value);
        this.scheduleRefresh(dropId, result.value);
        return result.value;
      });
    this.ticketCalls.set(dropId, call);
    return call;
  }

  private scheduleRefresh(dropId: DropId, ticket: DropTicket): void {
    const previous = this.refreshTimers.get(dropId);
    if (previous !== undefined) clearTimeout(previous);
    const timer = setTimeout(() => {
      this.refreshTimers.delete(dropId);
      if (this.unfinished(dropId)) void this.ticketFor(dropId, true);
    }, refreshDelay(ticket.expiresAt, Date.now()));
    this.refreshTimers.set(dropId, timer);
  }

  private unfinished(dropId: DropId): boolean {
    for (const job of this.jobs.values()) if (job.dropId === dropId && job.state !== "done" && job.state !== "failed") return true;
    return false;
  }

  private onTransfer(event: TransferEvent): void {
    const job = this.jobs.get(event.job);
    if (job === undefined) return;
    switch (event.type) {
      case "progress":
        job.done = event.done;
        job.route = event.route;
        job.stalled = false;
        this.publish(false);
        return;
      case "done":
        job.state = "done";
        job.done = job.file.size;
        job.stalled = false;
        if (job.direction === "in") this.landed(job, event.sha256, event.uri);
        this.pump();
        this.publish(true);
        return;
      case "error":
        if (event.retryable) {
          job.stalled = true;
          this.publish(true);
          return;
        }
        if (job.attempts < RETRIES) {
          job.attempts += 1;
          job.state = "queued";
          job.stalled = true;
          this.pump();
          this.publish(true);
          return;
        }
        this.fail(job, event.message);
    }
  }

  private fail(job: Job, reason: string): void {
    job.state = "failed";
    job.stalled = false;
    this.report(reason);
    this.pump();
    this.publish(true);
  }

  private landed(job: Job, sha256: string, uri: string | null): void {
    const expected = this.drops.get().find((drop) => drop.id === job.dropId)?.files.find((file) => file.id === job.file.id)?.sha256 ?? job.file.sha256;
    if (expected !== null && sha256 !== "" && expected !== sha256) return this.fail(job, `${job.file.name} arrived damaged. Send it again.`);
    const saved: SavedFile = { id: job.id, name: job.file.name, path: job.file.path, size: job.file.size, mime: job.file.mime, uri, at: Date.now() };
    this.setReceived([saved, ...this.received.get().filter((file) => file.id !== saved.id)]);
    this.confirm(job.id, job.dropId, job.file.id, sha256 === "" ? null : sha256);
  }

  private confirm(id: string, dropId: DropId, fileId: DropFile["id"], sha256: string | null): void {
    const ack = async (): Promise<boolean> => {
      const result = await this.connection.call((client) => client["drop.received"]({ id: dropId, fileId, sha256 }));
      if (!result.ok) return false;
      this.upsert(result.value);
      this.reconcile(result.value);
      this.publish(true);
      return true;
    };
    this.unacked.set(id, ack);
    void ack().then((ok) => ok && this.unacked.delete(id));
  }

  private flushAcks(): void {
    for (const [id, ack] of this.unacked) void ack().then((ok) => ok && this.unacked.delete(id));
  }

  private emit(finish: DropFinish): void {
    for (const listener of this.finishes) listener(finish);
  }

  private publish(now: boolean): void {
    if (this.disposed) return;
    const wait = now ? 0 : this.lastPublish + PUBLISH_MS - Date.now();
    if (wait > 0) {
      this.publishTimer ??= setTimeout(() => {
        this.publishTimer = null;
        this.publish(true);
      }, wait);
      return;
    }
    if (this.publishTimer !== null) clearTimeout(this.publishTimer);
    this.publishTimer = null;
    this.lastPublish = Date.now();
    const live = this.measure();
    this.live.set(live);
    this.summarize(live);
  }

  private measure(): ReadonlyMap<DropId, DropLive> {
    const live = new Map<DropId, DropLive>();
    const kept = new Set(this.received.get().map((file) => file.id));
    for (const drop of this.drops.get()) {
      const incoming = isIncoming(drop, this.me);
      if (isEnded(drop) || !(incoming || isOutgoing(drop, this.me))) continue;
      let done = 0;
      let route: DropLive["route"] = null;
      let watched = 0;
      let stuck = 0;
      let failed = false;
      const files: Array<FileLive> = [];
      for (const file of drop.files) {
        const id = jobIdOf(drop.id, file.id);
        const job = this.jobs.get(id);
        const server = incoming ? 0 : Math.min(file.done, file.size);
        const landed = job?.state === "done" || (incoming ? kept.has(id) : fileFinished(drop, file));
        const moved = landed ? file.size : Math.max(job?.done ?? 0, server);
        done += moved;
        route = job?.route ?? route;
        if (job !== undefined && (job.state === "running" || job.state === "starting" || (job.state === "queued" && job.stalled))) {
          watched += 1;
          if (job.stalled) stuck += 1;
        }
        failed ||= job?.state === "failed";
        const status: FileStatus = landed ? "landed" : job?.state === "failed" ? "failed" : job?.state === "running" || job?.state === "starting" ? "moving" : "waiting";
        files.push({ file, status, done: moved });
      }
      live.set(drop.id, { done: Math.min(done, drop.bytes), total: drop.bytes, route: route ?? drop.route, stalled: watched > 0 && stuck === watched, failed, files });
    }
    return live;
  }

  private summarize(live: ReadonlyMap<DropId, DropLive>): void {
    const now = Date.now();
    const online = this.connection.state.get()._tag === "Ready";
    for (const drop of this.drops.get()) {
      const entry = live.get(drop.id);
      if (entry === undefined || (drop.state !== "running" && drop.state !== "paused")) continue;
      const state: DropSummary["state"] = drop.state === "paused" ? "paused" : !online && entry.stalled ? "offline" : "moving";
      const last = this.summarized.get(drop.id);
      if (last !== undefined && last.state === state && now - last.at < SUMMARY_MS) continue;
      this.summarized.set(drop.id, { at: now, state });
      this.engine.summarize(summaryOf(drop, entry, state, isIncoming(drop, this.me)));
    }
  }

  private closeSummary(drop: Drop): void {
    if (!this.summarized.delete(drop.id)) return;
    const live = this.live.get().get(drop.id);
    const state: DropSummary["state"] = drop.state === "done" ? "done" : drop.state === "failed" ? "failed" : "cancelled";
    const incoming = isIncoming(drop, this.me);
    const counted = live === undefined ? null : summaryOf(drop, live, state, incoming);
    const files = drop.files.length;
    this.engine.summarize({
      ...(counted ?? { dropId: drop.id, title: summaryTitle(drop, incoming), files, filesDone: 0, bytes: drop.bytes, bytesDone: 0 }),
      ...(state === "done" ? { filesDone: files, bytesDone: drop.bytes } : {}),
      state,
    });
  }
}

const summaryTitle = (drop: Drop, incoming: boolean): string =>
  incoming ? `Getting ${dropLabel(drop)} from ${drop.from._tag === "Mac" ? "your Mac" : drop.from.name}` : `Sending ${dropLabel(drop)} to your Mac`;

/** Counts only what the receiving side confirmed: the Mac's byte count for uploads, the bytes saved here for downloads. */
const summaryOf = (drop: Drop, live: DropLive, state: DropSummary["state"], incoming: boolean): DropSummary => ({
  dropId: drop.id,
  title: summaryTitle(drop, incoming),
  files: live.files.length,
  filesDone: live.files.filter((item) => item.status === "landed").length,
  bytes: live.total,
  bytesDone: live.files.reduce((sum, item) => sum + (item.status === "landed" ? item.file.size : incoming ? item.done : Math.min(item.file.done, item.file.size)), 0),
  state,
});
