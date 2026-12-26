// The browser's end of the live channel of Flowplan's office editors
// (lib/office-live.ts): sends this window's updates one after another, hands
// every update to the editor exactly once and in the server's order – its
// own ones too, marked `mine` – and fetches what it missed. Without a
// connection the own updates wait and go out when it is back.
import { loadServerMessages, serverMessage } from "./server-message";
import { PAGE_LOCALE } from "./locale-tag";
import type { OpenedOffice, OfficeUpdate } from "./office-live";

export type ChannelUpdate = { seq: number; mine: boolean; user: string | null; data: Uint8Array };
export type OfficePeer = { client: string; user: { id: string; name: string }; data: unknown; at: number };
export type ChannelStatus = { pending: number; offline: boolean };
type Listeners = {
  update: (update: ChannelUpdate) => void;
  // Everybody else in the file and where they are; again on every change.
  peers: (peers: OfficePeer[]) => void;
  status: (status: ChannelStatus) => void;
  saved: (seq: number, version: number) => void;
  // The session is over: another version was uploaded, or this window is too
  // far behind (`reload`: opening the file again is all it takes).
  gone: (why: "gone" | "reload" | "revoked") => void;
  // A change was refused for good (no room left, no right any more).
  refused: (message: string, status: number) => void;
};
const PEER_MS = 45_000,
  PRESENCE_MS = 20_000,
  GAP_MS = 400;

export class OfficeError extends Error {
  constructor(message: string, readonly status: number, readonly gone = false) {
    super(message);
  }
}
const address = (fileId: string, action: string, query: Record<string, string | number> = {}) => {
  const search = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
  return `/api/office/files/${fileId}/${action}${search.size ? `?${search}` : ""}`;
};
async function answered(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body = (await response.json().catch(() => ({}))) as { error?: string; gone?: boolean };
  if (PAGE_LOCALE !== "de") await loadServerMessages().catch(() => {});
  throw new OfficeError(serverMessage(body.error) || `HTTP ${response.status}`, response.status, !!body.gone);
}
const send = async (url: string, body: BodyInit, json = false) =>
  answered(await fetch(url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": json ? "application/json" : "application/octet-stream" }, body }));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const bytes = (data: Uint8Array) => new Blob([data as Uint8Array<ArrayBuffer>]);

export const openOffice = async (fileId: string, view = false) => (await (await send(address(fileId, "open"), JSON.stringify({ view }), true)).json()) as OpenedOffice;

export class OfficeChannel {
  readonly client = crypto.randomUUID();
  // The last update the editor has.
  seq = 0;
  // The last one this window made that is in the server's order.
  mySeq = 0;
  private known = 0;
  private waiting = new Map<number, ChannelUpdate | null>();
  private queue: { op: string; data: Uint8Array }[] = [];
  private ops = 0;
  private sending = false;
  private offline = false;
  private fetching = false;
  private closed = false;
  private gapTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private presenceTimer: ReturnType<typeof setInterval> | undefined;
  private idle: (() => void)[] = [];
  private source: EventSource | null = null;
  private peers = new Map<string, OfficePeer>();
  private presence: unknown = undefined;
  private listeners: { [K in keyof Listeners]?: Set<Listeners[K]> } = {};

  // `generation` null: only looking at a file nobody edits; "gone" with
  // "reload" when somebody starts to.
  constructor(readonly fileId: string, readonly generation: string | null, readonly editing: boolean) {}

  on<K extends keyof Listeners>(event: K, listener: Listeners[K]): () => void {
    const set = ((this.listeners[event] as Set<Listeners[K]> | undefined) ??= new Set<Listeners[K]>()) as Set<Listeners[K]>;
    this.listeners[event] = set as never;
    set.add(listener);
    return () => void set.delete(listener);
  }
  private emit<K extends keyof Listeners>(event: K, ...args: Parameters<Listeners[K]>) {
    for (const listener of [...((this.listeners[event] as Set<(...a: Parameters<Listeners[K]>) => void> | undefined) ?? [])]) listener(...args);
  }

  // What the editor starts from: the room's state, or null (the stored file).
  // Then call start() once the editor listens.
  async loadState(): Promise<Uint8Array | null> {
    if (!this.generation) return null;
    const response = await answered(await fetch(address(this.fileId, "state", { generation: this.generation }), { credentials: "same-origin", cache: "no-store" }));
    if (response.status === 204) return null;
    this.seq = this.known = Number(response.headers.get("x-office-seq"));
    return new Uint8Array(await response.arrayBuffer());
  }
  // Resolves when the editor has everything there was when it started.
  async start(): Promise<void> {
    this.connect();
    if (this.generation) await this.catchUp();
    this.presenceTimer = setInterval(() => this.tell(), PRESENCE_MS);
  }
  private connect() {
    if (this.closed) return;
    const source = new EventSource(address(this.fileId, "live", { client: this.client, ...(this.generation ? { generation: this.generation } : {}), ...(this.editing ? { edit: 1 } : {}) }));
    this.source = source;
    source.onopen = () => {
      this.setOffline(false);
      this.tell();
      void this.pump();
    };
    source.onerror = () => {
      if (this.closed) return;
      this.setOffline(true);
      // The browser gives up after a refusal: tried again with patience.
      if (source.readyState === EventSource.CLOSED) this.retryTimer = setTimeout(() => this.connect(), 5000);
    };
    source.onmessage = (event) => this.hear(JSON.parse(event.data));
  }
  private hear(message: { type: string; generation?: string; seq?: number; lastSeq?: number; client?: string; user?: unknown; data?: unknown; version?: number }) {
    if (this.closed) return;
    if (message.type === "presence") {
      const client = message.client!;
      const fresh = !this.peers.has(client);
      if (message.data === null) this.peers.delete(client);
      else this.peers.set(client, { client, user: message.user as OfficePeer["user"], data: message.data, at: Date.now() });
      this.tellPeers();
      // Someone new: they get to know who is here.
      if (fresh && message.data !== null) this.tell();
      return;
    }
    if (message.type === "revoked") return this.end("revoked");
    if (message.type === "room") {
      if (message.generation !== this.generation) this.end("reload");
      return;
    }
    if (message.type === "gone" && (!message.generation || message.generation === this.generation)) return this.end("gone");
    if (message.type === "here") {
      this.expect(message.lastSeq ?? 0);
      this.tellPeers();
      return;
    }
    if (message.generation !== this.generation) return;
    if (message.type === "saved") return this.emit("saved", message.seq!, message.version!);
    if (message.type === "update") {
      const seq = message.seq!;
      if (seq > this.seq) this.waiting.set(seq, typeof message.data === "string" ? { seq, mine: false, user: String(message.user), data: fromBase64(message.data) } : null);
      this.expect(seq);
      this.drain();
    }
  }
  private expect(seq: number) {
    this.known = Math.max(this.known, seq);
    if (this.known > this.seq && !this.gapTimer)
      this.gapTimer = setTimeout(() => {
        this.gapTimer = undefined;
        if (this.known > this.seq) void this.catchUp().catch(() => {});
      }, GAP_MS);
  }
  private drain() {
    for (let next; (next = this.waiting.get(this.seq + 1)); ) this.take(next);
  }
  private take(update: ChannelUpdate) {
    this.waiting.delete(update.seq);
    this.seq = update.seq;
    if (update.mine) this.mySeq = update.seq;
    this.emit("update", update);
  }
  private async catchUp() {
    if (this.fetching || this.closed || !this.generation) return;
    this.fetching = true;
    try {
      for (;;) {
        const from = this.seq;
        const response = await answered(await fetch(address(this.fileId, "updates", { generation: this.generation, after: from }), { credentials: "same-origin", cache: "no-store" }));
        const { updates, lastSeq, reload } = (await response.json()) as { updates: OfficeUpdate[]; lastSeq: number; reload?: boolean };
        if (this.closed) return;
        if (reload) return this.end("reload");
        for (const u of updates) if (u.seq === this.seq + 1) this.take({ seq: u.seq, mine: u.client === this.client, user: u.user, data: fromBase64(u.data) });
        this.drain();
        this.known = Math.max(this.known, lastSeq);
        if (this.seq >= lastSeq || this.seq === from) return;
      }
    } catch (error) {
      if (error instanceof OfficeError && error.gone) return this.end("gone");
      throw error;
    } finally {
      this.fetching = false;
    }
  }

  // ---- This window's updates ----

  push(data: Uint8Array) {
    if (this.closed || !this.editing) return;
    this.queue.push({ op: `${this.client}-${++this.ops}`, data });
    this.status();
    void this.pump();
  }
  get pending() {
    return this.queue.length + (this.sending ? 1 : 0);
  }
  // Resolves once everything pushed is in the server's order and the editor
  // has it back; rejects when it cannot be sent.
  flush(): Promise<void> {
    if (!this.pending) return Promise.resolve();
    if (this.closed) return Promise.reject(new Error("closed"));
    return new Promise((done) => this.idle.push(done));
  }
  private async pump() {
    if (this.sending || this.closed || !this.generation) return;
    this.sending = true;
    try {
      while (this.queue.length && !this.closed) {
        const next = this.queue[0];
        const response = await send(address(this.fileId, "push", { generation: this.generation, client: this.client, op: next.op }), bytes(next.data));
        const { seq } = (await response.json()) as { seq: number };
        this.setOffline(false);
        this.queue.shift();
        if (seq > this.seq) {
          this.waiting.set(seq, { seq, mine: true, user: null, data: next.data });
          this.expect(seq);
          this.drain();
          // Somebody else's before it has not come yet.
          while (this.seq < seq && !this.closed) {
            await this.catchUp();
            if (this.seq < seq) await new Promise((done) => setTimeout(done, 50));
          }
        }
        this.status();
      }
      if (!this.queue.length) this.idle.splice(0).forEach((done) => done());
    } catch (error) {
      if (error instanceof OfficeError && error.gone) return this.end("gone");
      // Refused: the same again would be, too. It stays in the queue, so the
      // person can still save a copy, and goes with "try again".
      if (error instanceof OfficeError && error.status >= 400 && error.status < 500 && error.status !== 429 && error.status !== 408) this.emit("refused", error.message, error.status);
      else {
        this.setOffline(true);
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => void this.pump(), 3000);
      }
    } finally {
      this.sending = false;
    }
  }
  retry() {
    void this.pump();
  }
  private setOffline(offline: boolean) {
    if (offline === this.offline) return;
    this.offline = offline;
    this.status();
  }
  private status() {
    this.emit("status", { pending: this.queue.length, offline: this.offline });
  }

  // ---- Saving ----

  async store(seq: number, state: Uint8Array, file: Blob): Promise<number> {
    await send(address(this.fileId, "state", { generation: this.generation!, seq }), bytes(state));
    const response = await send(address(this.fileId, "save", { generation: this.generation!, seq }), file);
    return ((await response.json()) as { savedSeq: number }).savedSeq;
  }

  // ---- Who is here ----

  // Where this person is; small, sent at most a few times a second by the
  // editor. Repeated now and then, so that others know they are still here.
  setPresence(data: unknown) {
    this.presence = data;
    this.tell();
  }
  private tell() {
    if (this.presence === undefined || this.closed) return;
    void send(address(this.fileId, "presence", { client: this.client }), JSON.stringify({ data: this.presence }), true).catch(() => {});
  }
  private tellPeers() {
    const now = Date.now();
    for (const [client, peer] of this.peers) if (peer.at < now - PEER_MS) this.peers.delete(client);
    this.emit("peers", [...this.peers.values()]);
  }

  private end(why: "gone" | "reload" | "revoked") {
    if (this.closed) return;
    this.close();
    this.emit("gone", why);
  }
  close() {
    if (this.closed) return;
    if (this.presence !== undefined) {
      this.presence = null;
      this.tell();
    }
    this.closed = true;
    this.source?.close();
    clearTimeout(this.gapTimer);
    clearTimeout(this.retryTimer);
    clearInterval(this.presenceTimer);
  }
}
