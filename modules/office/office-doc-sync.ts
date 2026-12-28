// Text documents in Flowplan's own editor (modules/office/ui/document-editor.tsx):
// one Yjs document per editing session, carried by the office channel
// (modules/office/office-channel.ts). What this file settles:
//
// - Where the document begins. The first person makes the Yjs document out of
//   the docx (the "seed"); everybody else has to start from that very one, two
//   seeds would double the text. A seed is sent only with the first real
//   change, so opening a file leaves it alone. Of two seeds the first in the
//   server's order counts; everybody ignores the later one, and whoever sent
//   it starts again from the first (`onSeed`) and takes the own changes along.
//   Changes go out only once the seed they build on is in the order.
// - What is a change. The library writes into the document by itself while it
//   opens it; that waits here (`held`) and goes along with the first thing the
//   person does (`touch`).
// - The state for those who come later: a second document that has exactly the
//   updates the server has, in its order, and nothing that waits here.
//
// One byte in front of every update says what it is; larger ones are packed
// (a document is mostly XML as JSON and shrinks to about a tenth).
import * as Y from "yjs";
import type { ChannelUpdate } from "./office-channel";

export const REMOTE = Symbol("office");
const SEED = 1,
  PACKED = 2;
const PACK_BYTES = 4096,
  HOLD_MS = 120;
export type DocMessage = { seed: boolean; data: Uint8Array };

const through = async (data: Uint8Array, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([data.buffer instanceof ArrayBuffer ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)]).stream().pipeThrough(stream)).arrayBuffer());
const headed = (head: number, data: Uint8Array) => {
  const out = new Uint8Array(data.length + 1);
  out[0] = head;
  out.set(data, 1);
  return out;
};
export const packPlain = ({ seed, data }: DocMessage) => headed(seed ? SEED : 0, data);
export async function pack(message: DocMessage): Promise<Uint8Array> {
  if (message.data.length < PACK_BYTES || typeof CompressionStream === "undefined") return packPlain(message);
  return headed((message.seed ? SEED : 0) | PACKED, await through(message.data, new CompressionStream("gzip")));
}
export async function unpack(bytes: Uint8Array): Promise<DocMessage> {
  const data = bytes.subarray(1);
  return { seed: !!(bytes[0] & SEED), data: bytes[0] & PACKED ? await through(data, new DecompressionStream("gzip")) : data };
}

export type SyncChannel = {
  push: (data: Uint8Array) => void;
  // The window is not done with its changes before `work` is.
  hold?: (work: Promise<unknown>) => void;
  readonly pending: number;
  on: (event: "update", listener: (update: ChannelUpdate) => void) => () => void;
};
type Options = {
  channel: SyncChannel;
  // Somebody else's document counts from now on, not the one shown: a new one
  // has to be made from document() and joined.
  onSeed: () => void;
  // This window's own is the one that counts.
  onOwnSeed?: () => void;
  onError?: (cause: unknown) => void;
};

export class DocSync {
  // As the server has it.
  readonly server = new Y.Doc();
  // The first update, the document as it was made of the docx.
  seed: Uint8Array | null = null;
  // The document in the editor and what it holds that nobody else has.
  private live: Y.Doc | null = null;
  private held: Uint8Array[] = [];
  private touched = false;
  // This window's own seed: ready to go, then on its way.
  private ownSeed: Uint8Array | null = null;
  private packedSeed: Uint8Array | null = null;
  private seeding = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private work = Promise.resolve();
  private queued = 0;
  private stopped = false;
  private stops: (() => void)[] = [];

  constructor(private options: Options) {
    this.stops.push(options.channel.on("update", (update) => this.take(update)));
  }
  static async from(options: Options, state: Uint8Array | null): Promise<DocSync> {
    const sync = new DocSync(options);
    if (state) {
      sync.seed = (await unpack(state)).data;
      Y.applyUpdate(sync.server, sync.seed, REMOTE);
    }
    return sync;
  }
  get seeded() {
    return !!this.seed;
  }

  // Updates come in order and are applied in order, though some have to be
  // unpacked first.
  private take(update: ChannelUpdate) {
    if (!this.queued && !(update.data[0] & PACKED)) return this.apply({ seed: !!(update.data[0] & SEED), data: update.data.subarray(1) }, update.mine);
    this.queued++;
    this.work = this.work
      .then(async () => this.apply(await unpack(update.data), update.mine))
      .catch((error) => this.options.onError?.(error))
      .finally(() => {
        this.queued--;
      });
    // It may be the seed that counts instead of the own one.
    if (!this.seed) this.options.channel.hold?.(this.work);
  }
  // Everything received so far is in `server`.
  async settled() {
    while (this.queued) await this.work;
  }
  private apply({ seed, data }: DocMessage, mine: boolean) {
    if (this.stopped) return;
    if (!seed) {
      Y.applyUpdate(this.server, data, REMOTE);
      if (!mine && this.live) Y.applyUpdate(this.live, data, REMOTE);
      return;
    }
    if (mine) this.seeding = false;
    // A second one: too late, whoever sent it.
    if (this.seed) return;
    this.seed = data;
    Y.applyUpdate(this.server, data, REMOTE);
    if (mine) {
      this.ownSeed = this.packedSeed = null;
      this.options.onOwnSeed?.();
      return this.send();
    }
    this.ownSeed = this.packedSeed = null;
    this.leave();
    // The next document is again changed by nobody yet.
    this.touched = false;
    this.options.onSeed();
  }

  // ---- The editor's document ----

  // The document an editor starts from: what the server has, or (`before`)
  // only its seed, with join() bringing the rest.
  document(before = false): Y.Doc {
    const doc = new Y.Doc();
    if (this.seed) Y.applyUpdate(doc, before ? this.seed : Y.encodeStateAsUpdate(this.server), REMOTE);
    return doc;
  }
  // From now on `doc` gets what the others do and its own changes go out.
  // Without a seed yet, what `doc` holds now is this window's.
  join(doc: Y.Doc) {
    this.leave();
    this.live = doc;
    if (this.seed) {
      const missing = Y.encodeStateAsUpdate(this.server, Y.encodeStateVector(doc));
      this.held = [Y.encodeStateAsUpdate(doc, Y.encodeStateVector(this.server))];
      Y.applyUpdate(doc, missing, REMOTE);
    } else {
      const seed = (this.ownSeed = Y.encodeStateAsUpdate(doc));
      this.held = [];
      pack({ seed: true, data: seed })
        .then((packed) => this.ownSeed === seed && (this.packedSeed = packed))
        .catch((error) => console.warn("The document goes out unpacked", error));
    }
    const hear = (update: Uint8Array, origin: Y.Transaction["origin"]) => {
      if (origin === REMOTE || this.live !== doc) return;
      this.held.push(update);
      if (this.touched) this.soon();
    };
    doc.on("update", hear);
    this.unhear = () => doc.off("update", hear);
  }
  private unhear: (() => void) | null = null;
  private leave() {
    this.unhear?.();
    this.unhear = null;
    this.live = null;
    this.held = [];
  }
  // The person does something with the document (types, pastes, a button):
  // what changes from here on is theirs.
  touch() {
    this.touched = true;
  }
  get changed() {
    return this.touched;
  }
  private soon() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.send();
    }, HOLD_MS);
  }
  // What is still held here goes out now. `leaving`: the window may be gone
  // before the own seed is answered, so what was written on it goes right
  // behind it. When another seed was first, nobody can use it: it stays
  // without effect, and here onSeed takes the changes along as ever.
  send(leaving = false) {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.touched || !this.held.length || this.stopped) return;
    if (!this.seed) {
      if (!this.ownSeed) return;
      if (!this.seeding) this.options.channel.push(this.packedSeed ?? packPlain({ seed: true, data: this.ownSeed }));
      this.seeding = true;
      if (!leaving) return;
    }
    const data = this.held.length === 1 ? this.held[0] : Y.mergeUpdates(this.held);
    this.held = [];
    this.options.channel.push(packPlain({ seed: false, data }));
  }
  get waiting() {
    return this.touched && this.held.length > 0;
  }
  // For those who come later: what the server has now, and nothing else.
  async state(): Promise<Uint8Array> {
    await this.settled();
    return pack({ seed: true, data: Y.encodeStateAsUpdate(this.server) });
  }
  stop() {
    this.send();
    this.stopped = true;
    this.leave();
    this.stops.forEach((stop) => stop());
    this.server.destroy();
  }
}
