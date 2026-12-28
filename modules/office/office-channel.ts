// The browser's end of the live channel of Flowplan's office editors
// (modules/office/office-live.ts): sends this window's updates one after another, hands
// every update to the editor exactly once and in the server's order – its
// own ones too, marked `mine` – and fetches what it missed. Without a
// connection the own updates wait and go out when it is back; also after the
// editor was left (close), as long as the app is open. A window that closes
// sends what fits into a last message (leave).
import { loadServerMessages, serverMessage } from "@/modules/i18n/server-message";
import { PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import type { JsonValue } from "@/modules/shared/json-value";
import type { OfficeNow, OpenedOffice, OfficeUpdate } from "./office-live";

export type ChannelUpdate = { seq: number; mine: boolean; user: string | null; data: Uint8Array };
export type OfficePeer = { client: string; user: { id: string; name: string }; data: JsonValue; at: number };
export type ChannelStatus = { pending: number; offline: boolean };
// `kept`: not the file any more, but one of its versions (modules/office/office-live.ts).
export type Stored = { savedSeq: number; kept?: boolean };
export type Gone = "gone" | "reload" | "revoked";
// What a listener hears of each event.
type Events = {
  update: [update: ChannelUpdate];
  // Everybody else in the file and where they are; again on every change.
  peers: [peers: OfficePeer[]];
  status: [status: ChannelStatus];
  saved: [seq: number, version: number];
  // The file's name and folder and the person's rights, as they are now.
  here: [now: OfficeNow];
  // The session is over: another version was uploaded, or this window is too
  // far behind (`reload`: opening the file again is all it takes). Why the
  // file is out of reach (`revoked`), when there is more to say about it.
  gone: [why: Gone, reason?: string];
  // A change was refused for good (no room left, no right any more).
  refused: [message: string, status: number];
};
type Listeners = { [K in keyof Events]: Set<(...args: Events[K]) => void> };
// What the server says in the stream (Signal in modules/office/office-live.ts and
// app/api/office/files/[id]/[action]/handler.ts).
type Heard =
  | { type: "presence"; client: string; user: OfficePeer["user"]; data: JsonValue }
  | { type: "revoked"; error?: string }
  | { type: "room"; generation: string }
  | ({ type: "here" } & Partial<OfficeNow>)
  | { type: "gone"; generation?: string | null; version?: number }
  | { type: "saved"; generation: string; seq: number; version: number }
  | { type: "update"; generation: string; seq: number; client: string; user: string; data?: string };
const PEER_MS = 45_000,
  PRESENCE_MS = 20_000,
  GAP_MS = 400;
// What a closing page may still send, a little below the browsers' 64 KB.
const LAST_BYTES = 60_000;

export class OfficeError extends Error {
  constructor(message: string, readonly status: number, readonly gone = false) {
    super(message);
  }
}
// No answer at all: no connection, or the server is away.
export const isOffline = (cause: unknown) => cause instanceof OfficeError && cause.status === 0;
// What is tried again by itself: without a connection nothing else is to be expected.
const notNow = (cause: unknown) => {
  if (!isOffline(cause)) console.warn("Office channel", cause);
};
// The browser's question before the window closes; some want it said twice.
export const askToStay = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = true;
};
const ask = (url: string, init: RequestInit) =>
  fetch(url, { credentials: "same-origin", ...init }).catch((cause: unknown) => {
    throw new OfficeError(cause instanceof Error ? cause.message : String(cause), 0);
  });
const address = (fileId: string, action: string, query: Record<string, string | number> = {}) => {
  // Not `size`: Chrome knows it since 113, Safari since 17.
  const search = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString();
  return `/api/office/files/${fileId}/${action}${search && `?${search}`}`;
};
type Refusal = { error?: string; gone?: boolean };
async function refusalOf(response: Response): Promise<Refusal | null> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}
async function answered(response: Response): Promise<Response> {
  if (response.ok) return response;
  const answer = await refusalOf(response);
  // Not Flowplan's answer: a proxy speaks while the server restarts, even
  // its "404 page not found" says nothing about the file (#284). Only what
  // is too large for the proxy will be so again.
  if (!answer && response.status !== 413) throw new OfficeError(`HTTP ${response.status}`, 0);
  const body = answer ?? {};
  if (PAGE_LOCALE !== "de") await loadServerMessages().catch(() => console.debug("Server messages not loaded"));
  throw new OfficeError(serverMessage(body.error) || `HTTP ${response.status}`, response.status, !!body.gone);
}
const send = async (url: string, body: BodyInit, json = false) =>
  answered(await ask(url, { method: "POST", headers: { "Content-Type": json ? "application/json" : "application/octet-stream" }, body }));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const unshared = (data: Uint8Array): data is Uint8Array<ArrayBuffer> => data.buffer instanceof ArrayBuffer;
const bytes = (data: Uint8Array) => new Blob([unshared(data) ? data : new Uint8Array(data)]);

const toBase64 = (data: Uint8Array) => {
  let text = "";
  for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(text);
};

export const openOffice = async (fileId: string, fresh = false): Promise<OpenedOffice> => await (await send(address(fileId, "open"), JSON.stringify({ fresh }), true)).json();
// The stored file, or the content `url` names.
export const officeContent = async ({ id, version, url }: Pick<OpenedOffice["file"], "id" | "version" | "url">) => await answered(await ask(url ?? `/api/files/${id}?v=${version}`, { cache: "no-store" }));

// With the page the file lies on; without one there is nothing new to show.
const isNow = (message: { type: "here" } & Partial<OfficeNow>): message is { type: "here" } & OfficeNow => !!message.page;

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
  // The session is over: nothing more of this window gets into it.
  private over = false;
  private gapTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pumpTimer: ReturnType<typeof setTimeout> | undefined;
  private presenceTimer: ReturnType<typeof setInterval> | undefined;
  private idle: { done: () => void; failed: (error: Error) => void }[] = [];
  private source: EventSource | null = null;
  private peers = new Map<string, OfficePeer>();
  private presence: JsonValue | undefined = undefined;
  private listeners: Listeners = { update: new Set(), peers: new Set(), status: new Set(), saved: new Set(), here: new Set(), gone: new Set(), refused: new Set() };

  // `generation` null: only looking at a file nobody edits; "gone" with
  // "reload" when somebody starts to. `version`: the one that is shown.
  constructor(
    readonly fileId: string,
    readonly generation: string | null,
    readonly editing: boolean,
    private version?: number,
  ) {}

  on<K extends keyof Events>(event: K, listener: (...args: Events[K]) => void): () => void {
    const set = this.listeners[event];
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }
  private emit<K extends keyof Events>(event: K, ...args: Events[K]) {
    // Those who listen now: one who begins meanwhile hears of the next.
    for (const listener of Array.from(this.listeners[event])) listener(...args);
  }

  // What the editor starts from: the room's state, or null (the stored file).
  // Then call start() once the editor listens.
  async loadState(): Promise<Uint8Array | null> {
    if (!this.generation) return null;
    const response = await answered(await ask(address(this.fileId, "state", { generation: this.generation }), { cache: "no-store" }));
    if (response.status === 204) return null;
    this.seq = this.known = Number(response.headers.get("x-office-seq"));
    return new Uint8Array(await response.arrayBuffer());
  }
  // Everything there is, without following what comes.
  async read(): Promise<void> {
    await this.catchUp();
  }
  // Resolves when the editor has everything there was when it started.
  async start(): Promise<void> {
    this.connect();
    if (this.generation) await this.catchUp();
    this.presenceTimer = setInterval(() => this.tell(), PRESENCE_MS);
  }
  private connect() {
    if (this.closed) return;
    const source = new EventSource(address(this.fileId, "live", { client: this.client, ...(!!this.generation && { generation: this.generation }), ...(this.editing && { edit: 1 }), ...(!this.generation && !!this.version && { version: this.version }) }));
    this.source = source;
    source.onopen = () => {
      this.setOffline(false);
      this.tell();
      this.pump().catch(console.error);
    };
    source.onerror = () => {
      if (this.closed) return;
      this.setOffline(true);
      // The browser gives up after a refusal: tried again with patience.
      if (source.readyState === EventSource.CLOSED) this.retryTimer = setTimeout(() => this.connect(), 5000);
    };
    source.onmessage = (event) => this.hear(JSON.parse(event.data));
  }
  private hear(message: Heard) {
    if (this.closed) return;
    if (message.type === "presence") {
      const { client } = message;
      const fresh = !this.peers.has(client);
      if (message.data === null) this.peers.delete(client);
      else this.peers.set(client, { client, user: message.user, data: message.data, at: Date.now() });
      this.tellPeers();
      // Someone new: they get to know who is here.
      if (fresh && message.data !== null) this.tell();
      return;
    }
    if (message.type === "revoked") return this.end("revoked", message.error);
    if (message.type === "room") {
      if (message.generation !== this.generation) this.end("reload");
      return;
    }
    if (message.type === "gone" && (message.generation ?? null) === this.generation && !(message.version && message.version === this.version)) return this.end("gone");
    if (message.type === "here") {
      this.expect(message.lastSeq ?? 0);
      this.tellPeers();
      if (isNow(message)) this.emit("here", message);
      return;
    }
    if (message.generation !== this.generation) return;
    if (message.type === "saved") return this.emit("saved", message.seq, message.version);
    if (message.type === "update") {
      const { seq } = message;
      if (seq > this.seq) this.waiting.set(seq, message.data === undefined ? null : { seq, mine: false, user: String(message.user), data: fromBase64(message.data) });
      this.expect(seq);
      this.drain();
    }
  }
  private expect(seq: number) {
    this.known = Math.max(this.known, seq);
    if (this.known > this.seq && !this.gapTimer)
      this.gapTimer = setTimeout(() => {
        this.gapTimer = undefined;
        if (this.known > this.seq) this.catchUp().catch(notNow);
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
    if (this.fetching || this.over || !this.generation) return;
    this.fetching = true;
    try {
      for (;;) {
        const from = this.seq;
        const response = await answered(await ask(address(this.fileId, "updates", { generation: this.generation, after: from }), { cache: "no-store" }));
        const { updates, lastSeq, reload }: { updates: OfficeUpdate[]; lastSeq: number; reload?: boolean } = await response.json();
        if (this.over) return;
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
    if (!this.editing) return;
    this.queue.push({ op: `${this.client}-${++this.ops}`, data });
    this.status();
    this.pump().catch(console.error);
  }
  get pending() {
    return this.queue.length + (this.sending ? 1 : 0) + this.making;
  }
  // Something the editor still makes of the person's changes before it can
  // push them: nothing here is done until then.
  private making = 0;
  hold<T>(work: Promise<T>) {
    this.making++;
    const over = () => {
      this.making--;
      if (!this.sending) this.settle();
    };
    work.then(over, over);
  }
  private settle() {
    if (!this.queue.length && !this.making) this.idle.splice(0).forEach(({ done }) => done());
  }
  // Resolves once everything pushed is in the server's order and the editor
  // has it back; rejects when the session is over.
  flush(): Promise<void> {
    if (!this.pending) return Promise.resolve();
    if (this.over) return Promise.reject(new Error("closed"));
    return new Promise((done, failed) => this.idle.push({ done, failed }));
  }
  // Nothing more comes back for this window's updates, one way or another.
  async settled(): Promise<void> {
    try {
      await this.flush();
    } catch {
      // The session is over: that settles them, too.
    }
  }
  private async pump() {
    if (this.sending || this.over || !this.generation) return;
    this.sending = true;
    try {
      while (this.queue.length && !this.over) {
        const next = this.queue[0];
        const response = await send(address(this.fileId, "push", { generation: this.generation, client: this.client, op: next.op }), bytes(next.data));
        const { seq }: { seq: number } = await response.json();
        this.setOffline(false);
        this.queue.shift();
        if (seq > this.seq) {
          this.waiting.set(seq, { seq, mine: true, user: null, data: next.data });
          this.expect(seq);
          this.drain();
          // Somebody else's before it has not come yet.
          while (this.seq < seq && !this.over) {
            await this.catchUp();
            if (this.seq < seq) await new Promise((done) => setTimeout(done, 50));
          }
        }
        this.status();
      }
      if (this.known > this.seq) await this.catchUp();
      this.settle();
    } catch (error) {
      if (error instanceof OfficeError && error.gone) return this.end("gone");
      // Refused: the same again would be, too. It stays in the queue, so the
      // person can still save a copy, and goes with "try again".
      if (error instanceof OfficeError && error.status >= 400 && error.status < 500 && error.status !== 429 && error.status !== 408) {
        this.emit("refused", error.message, error.status);
        // The editor is gone, nobody can try again.
        if (this.closed) this.giveUp();
      } else {
        this.setOffline(true);
        clearTimeout(this.pumpTimer);
        this.pumpTimer = setTimeout(() => {
          this.pump().catch(console.error);
        }, 3000);
      }
    } finally {
      this.sending = false;
    }
  }
  retry() {
    this.pump().catch(console.error);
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

  async store(seq: number, state: Uint8Array, file: Blob): Promise<Stored> {
    await send(address(this.fileId, "state", { generation: this.generation!, seq }), bytes(state));
    return await this.save(seq, file);
  }
  // The session is over because of another version: this window's file joins
  // the earlier ones. false: this instance keeps none.
  async keep(file: Blob): Promise<boolean> {
    return !!(await this.save(this.seq, file)).kept;
  }
  private async save(seq: number, file: Blob): Promise<Stored> {
    const response = await send(address(this.fileId, "save", { generation: this.generation!, seq }), file);
    return await response.json();
  }

  // ---- Who is here ----

  // Where this person is; small, sent at most a few times a second by the
  // editor. Repeated now and then, so that others know they are still here.
  setPresence(data: JsonValue) {
    this.presence = data;
    this.tell();
  }
  private tell() {
    if (this.presence === undefined || this.closed) return;
    send(address(this.fileId, "presence", { client: this.client }), JSON.stringify({ data: this.presence }), true).catch(notNow);
  }
  private tellPeers() {
    const now = Date.now();
    for (const [client, peer] of this.peers) if (peer.at < now - PEER_MS) this.peers.delete(client);
    this.emit("peers", [...this.peers.values()]);
  }

  // The window closes, or the editor is left: the others see it at once and
  // the file is free for other programs. What is still waiting goes along,
  // as far as it fits; what arrives twice counts once (`op`).
  leave = () => this.lastWords();
  // Asked before it closes: what waits is sent now, while the page still
  // runs. Sent only when it goes, Chromium loses it now and then.
  asking() {
    if (this.pending && this.generation) this.lastWords(true);
  }
  private lastWords(stays = false) {
    const updates: { op: string; data: string }[] = [];
    let room = LAST_BYTES;
    for (const { op, data } of this.over ? [] : this.queue) {
      if ((room -= Math.ceil(data.length / 3) * 4 + op.length + 30) < 0) break;
      updates.push({ op, data: toBase64(data) });
    }
    const url = address(this.fileId, "leave", { client: this.client, ...(!!this.generation && { generation: this.generation }), ...(stays && { stays: 1 }) });
    const say = (words: typeof updates) => navigator.sendBeacon?.(url, new Blob([JSON.stringify({ updates: words })], { type: "application/json" }));
    // No room beside what is still on its way: at least the goodbye.
    if (say(updates) === false && !stays) say([]);
  }
  private end(why: Gone, reason?: string) {
    if (this.over) return;
    this.stop();
    this.giveUp();
    this.emit("gone", why, reason);
  }
  private giveUp() {
    this.over = true;
    clearTimeout(this.pumpTimer);
    this.idle.splice(0).forEach(({ failed }) => failed(new Error("closed")));
  }
  close() {
    if (this.closed) return;
    this.stop();
    // The editor gives its last changes while it goes.
    setTimeout(() => this.finish());
  }
  private finish() {
    if (this.over || !this.pending) return this.leave();
    // On its way in the background; closing the app now would lose it.
    const asked = (event: BeforeUnloadEvent) => {
      this.asking();
      askToStay(event);
    };
    addEventListener("beforeunload", asked);
    addEventListener("pagehide", this.leave);
    this.settled()
      .then(() => {
        removeEventListener("beforeunload", asked);
        removeEventListener("pagehide", this.leave);
        this.leave();
      })
      .catch(console.error);
  }
  private stop() {
    this.closed = true;
    this.source?.close();
    clearTimeout(this.gapTimer);
    clearTimeout(this.retryTimer);
    clearInterval(this.presenceTimer);
  }
}
