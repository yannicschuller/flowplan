// A large PDF in pieces: what pdf.js needs for the page shown, rather than the
// whole file first. pdf.js asks for places of the file (components/
// pdf-document.tsx connects it); here they are fetched, several small ones in
// one request, each from the content the document was opened with.
//
// A place that cannot be had is not given up: pdf.js asks for each only once
// and would wait for it for good. It is kept, `trouble` says so to whoever
// waits (`until`) and to the views, and `retry` asks again: on request, when
// the connection is back, or with the next place somebody needs.
import { CONTENT_HEADER, CONTENT_PARAM, KEPT_HEADER, MAX_RANGES, contentRange, readParts } from "./file-pieces";

// Smaller files are one request, as they always were: the browser keeps them
// and is told "unchanged" next time.
export const PIECES_FROM = 2 * 1024 * 1024;
// Most files have what leads to a page in the beginning and at the very end.
export const HEAD_BYTES = 256 * 1024;
export const TAIL_BYTES = 256 * 1024;
// What pdf.js reads at least, and every place it asks for is made up of. Small:
// a scan names each of its pages between the pictures, and all of them are
// read to open it.
export const PIECE_BYTES = 8 * 1024;
// Up to this size several places go into one request; larger ones get their
// own, with what is next to them.
const SMALL = 128 * 1024;
const LARGE = 4 * 1024 * 1024;
// Somebody reads on, piece by piece (a long list of the file's objects): this
// much at a time then, rather than a request for each.
const AHEAD_BYTES = 256 * 1024;
const AT_ONCE = 4;
const REST_BYTES = 1024 * 1024;
// Places asked for one right after the other share a request.
const GATHER_MS = 2;
// Before a place is asked for again. `stalled`: no byte for this long, and the
// connection is gone, whatever the browser thinks. (Shorter in the tests.)
export const PIECE_TIMES = { waits: [1000, 3000], stalled: 30_000 };

export type PieceTrouble = "failed" | "changed";
// "changed": another content is at the address by now.
export class PiecesError extends Error {
  constructor(
    readonly trouble: PieceTrouble,
    message: string,
  ) {
    super(message);
  }
}
// No use in asking again at once.
class Refused extends Error {}

type Place = { begin: number; end: number };
// Neighbouring places, fetched together; `got`: how far it has arrived.
type Span = Place & { places: Place[]; bytes: Uint8Array; got: number };

// The size and the content of a file that can be had in pieces and is worth
// it; null: the answer is read whole. So are compressed answers (their places
// are not the file's), ones without a size, and files of other servers.
export function inPieces(response: Response): { total: number; content: string; kept: boolean } | null {
  const { headers } = response;
  const total = Number(headers.get("content-length")) || 0;
  const content = headers.get(CONTENT_HEADER);
  if (response.status !== 200 || !response.body || !content || total < PIECES_FROM) return null;
  if (headers.get("accept-ranges") !== "bytes" || headers.get("content-encoding")) return null;
  return { total, content, kept: headers.get(KEPT_HEADER) === "1" };
}

export class PdfPieces {
  // Takes what was asked for, one call for each `ask`.
  onPiece: (begin: number, bytes: Uint8Array) => void = () => {};
  // Bytes that arrived, as they do.
  onBytes: ((loaded: number) => void) | null = null;
  trouble: PieceTrouble | null = null;
  private loaded = 0;
  private stopped = false;
  private several = true;
  private running = 0;
  private gathering: ReturnType<typeof setTimeout> | undefined;
  private queue: Place[] = [];
  private missing: Place[] = [];
  private whole: Promise<Uint8Array> | null = null;
  // Fetched before pdf.js asks for it, the end of the file first.
  private ahead: (Place & { bytes: Promise<Uint8Array | null> })[] = [];
  private last = { end: -1, inRow: 0 };
  // All of the file, from the beginning on, for whoever wants it (`hold`).
  onRest: (bytes: Uint8Array) => void = () => {};
  private reached = 0;
  private wanted = 0;
  private filling: Promise<void> | null = null;
  private asking = new Set<AbortController>();
  private listeners = new Set<() => void>();

  constructor(
    private src: string,
    readonly total: number,
    private content: string,
    // The whole file is coming to this device anyway (the offline copy).
    readonly kept = false,
  ) {}

  // The beginning from the answer that is here already; the rest of it is not
  // waited for.
  async head(response: Response): Promise<Uint8Array> {
    this.fetchAhead(Math.max(0, Math.floor((this.total - TAIL_BYTES) / PIECE_BYTES) * PIECE_BYTES), this.total);
    const reader = response.body!.getReader();
    const parts: Uint8Array[] = [];
    let length = 0;
    try {
      while (length < HEAD_BYTES) {
        const { done, value } = await inTime(reader.read());
        if (done) throw new Error("ended early");
        parts.push(value);
        length += value.length;
        this.count(value.length);
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    this.reached = length;
    return joined(parts, length);
  }

  // The rest of the file as well, one stretch after the other beside what is
  // asked for meanwhile, until it is there or nobody holds it any more.
  hold(): { done: Promise<void>; release: () => void } {
    this.wanted++;
    let held = true;
    return {
      done: (this.filling ??= this.fill().finally(() => (this.filling = null))),
      release: () => {
        if (held) this.wanted--;
        held = false;
      },
    };
  }
  private async fill() {
    while (this.reached < this.total) {
      // The page somebody looks at first.
      while (this.wanted && !this.stopped && (this.running || this.queue.length)) await pause(50);
      if (!this.wanted || this.stopped) throw new Error("given up");
      const [next] = await this.fetched([span([{ begin: this.reached, end: Math.min(this.total, this.reached + REST_BYTES) }])]).catch((error) => {
        if (error instanceof PiecesError) this.say(error.trouble);
        throw error;
      });
      if (this.stopped) throw new Error("given up");
      this.reached = next.end;
      this.onRest(next.bytes);
    }
  }

  ask(begin: number, end: number) {
    const place = { begin, end };
    const { last } = this;
    last.inRow = begin === last.end && end - begin <= PIECE_BYTES ? last.inRow + 1 : 0;
    last.end = end;
    const there = this.ahead.find((a) => begin >= a.begin && end <= a.end) ?? (last.inRow > 1 ? this.fetchAhead(begin, Math.min(this.total, begin + AHEAD_BYTES)) : null);
    if (!there) return this.enqueue([place]);
    void there.bytes.then((bytes) => {
      if (this.stopped) return;
      if (bytes) this.onPiece(begin, bytes.slice(begin - there.begin, end - there.begin));
      else this.enqueue([place]);
    });
  }
  private fetchAhead(begin: number, end: number) {
    const all = span([{ begin, end }]);
    const part = { begin, end, bytes: this.request([all]).then(() => all.bytes, () => null) };
    // The end of the file stays, of the others the newest.
    if (this.ahead.length > 2) this.ahead.splice(1, 1);
    this.ahead.push(part);
    // Could not be had: asked for like any other place from now on.
    void part.bytes.then((bytes) => {
      if (!bytes) this.ahead = this.ahead.filter((a) => a !== part);
    });
    return part;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  // False: there is nothing to ask for any more, the file is another one.
  retry = (): boolean => {
    if (this.trouble === "changed" || this.stopped) return false;
    if (this.trouble) {
      this.say(null);
      this.enqueue(this.missing.splice(0));
    }
    return true;
  };

  // `work` of pdf.js with this file: it ends with an error when a place cannot
  // be had, instead of waiting for it.
  until<T>(work: Promise<T>): Promise<T> {
    this.retry();
    return new Promise<T>((resolve, reject) => {
      const check = () => {
        if (!this.trouble) return;
        off();
        reject(new PiecesError(this.trouble, this.trouble));
      };
      const off = this.subscribe(check);
      work.then(
        (value) => (off(), resolve(value)),
        (error) => (off(), reject(error)),
      );
      check();
    });
  }

  stop() {
    this.stopped = true;
    this.queue = [];
    this.missing = [];
    this.ahead = [];
    this.whole = null;
    clearTimeout(this.gathering);
    for (const control of this.asking) control.abort();
    this.listen(false);
  }

  private say(trouble: PieceTrouble | null) {
    if (this.stopped || this.trouble === trouble || this.trouble === "changed") return;
    this.trouble = trouble;
    this.listen(trouble === "failed");
    for (const listener of [...this.listeners]) listener();
  }
  private listen(on: boolean) {
    if (typeof window === "undefined") return;
    window.removeEventListener("online", this.retry);
    if (on) window.addEventListener("online", this.retry);
  }
  private count(bytes: number) {
    this.loaded += bytes;
    this.onBytes?.(Math.min(this.loaded, this.total));
  }

  private enqueue(places: Place[]) {
    if (this.stopped || !places.length) return;
    this.queue.push(...places);
    this.gathering ??= setTimeout(() => {
      this.gathering = undefined;
      this.pump();
    }, GATHER_MS);
  }
  private pump() {
    if (this.stopped || this.gathering) return;
    while (this.queue.length && this.running < AT_ONCE) {
      const batch = this.next();
      this.running++;
      void this.deliver(batch).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }
  // What goes into the next request: one large place, or the small ones.
  private next(): Span[] {
    const spans: (Place & { places: Place[] })[] = [];
    for (const place of this.queue.sort((a, b) => a.begin - b.begin)) {
      const before = spans.at(-1);
      const gap = before ? place.begin - before.end : Infinity;
      const length = before ? place.end - before.begin : 0;
      if (before && ((gap < PIECE_BYTES && length <= SMALL) || (gap <= 4 * PIECE_BYTES && length > SMALL && length <= LARGE))) before.places.push(place), (before.end = Math.max(before.end, place.end));
      else spans.push({ ...place, places: [place] });
    }
    const small = spans.filter((s) => s.end - s.begin <= SMALL).slice(0, this.several ? MAX_RANGES : 1);
    const batch = small.length ? small : spans.slice(0, 1);
    const taken = new Set(batch.flatMap((s) => s.places));
    this.queue = this.queue.filter((place) => !taken.has(place));
    return batch.map((s) => span(s.places));
  }

  private async deliver(batch: Span[]) {
    try {
      const spans = await this.fetched(batch);
      if (this.stopped) return;
      for (const { places, begin, bytes } of spans) for (const place of places) this.onPiece(place.begin, places.length > 1 ? bytes.slice(place.begin - begin, place.end - begin) : bytes);
      // The connection is back: what was missing as well.
      if (this.trouble === "failed") this.retry();
    } catch (error) {
      if (this.stopped) return;
      // Nor will what waits be there.
      this.missing.push(...batch.flatMap((s) => s.places), ...this.queue.splice(0));
      this.say(error instanceof PiecesError ? error.trouble : "failed");
    }
  }

  private async fetched(batch: Span[]): Promise<Span[]> {
    for (let tries = 0; ; tries++)
      try {
        await this.request(batch);
        return batch;
      } catch (error) {
        if (this.stopped || error instanceof PiecesError || error instanceof Refused || tries >= PIECE_TIMES.waits.length) throw error;
        await pause(PIECE_TIMES.waits[tries]);
        if (this.stopped) throw error;
      }
  }
  private async request(all: Span[]): Promise<void> {
    if (this.whole) return this.cut(all, await this.whole);
    // One that broke off goes on where it did.
    const batch = all.filter((s) => s.got < s.end - s.begin);
    if (!batch.length) return;
    const ranges = batch.map((s) => `${s.begin + s.got}-${s.end - 1}`);
    const control = new AbortController();
    this.asking.add(control);
    try {
      const response = await inTime(
        fetch(`${this.src}${this.src.includes("?") ? "&" : "?"}${CONTENT_PARAM}=${encodeURIComponent(this.content)}`, {
          credentials: "same-origin",
          headers: { Range: `bytes=${ranges.join(",")}` },
          signal: control.signal,
        }),
      );
      const content = response.headers.get(CONTENT_HEADER);
      if (content && content !== this.content) throw new PiecesError("changed", "changed");
      // The whole file after all: a proxy that lets no ranges through, or the
      // offline copy.
      if (response.status === 200 && content) {
        this.whole ??= this.read(response).catch((error) => {
          this.whole = null;
          throw error;
        });
        return this.cut(batch, await this.whole);
      }
      if (batch.length > 1 && !/^multipart\/byteranges/i.test(response.headers.get("content-type") ?? "")) {
        // Not several at once, then: one by one.
        if (![206, 400, 416].includes(response.status)) throw refusal(response);
        this.several = false;
        control.abort();
        for (const one of batch) await this.request([one]);
        return;
      }
      if (response.status !== 206 || !content) throw refusal(response);
      if (batch.length > 1) {
        const parts = readParts(await this.read(response));
        for (const [i, s] of batch.entries()) {
          const part = parts[i];
          if (part?.start !== s.begin + s.got || part.end !== s.end - 1) throw new Error("other parts");
          s.bytes.set(part.bytes, s.got);
          s.got = s.end - s.begin;
        }
        return;
      }
      const [s] = batch;
      const range = contentRange(response.headers.get("content-range"));
      if (range?.start !== s.begin + s.got || range.end !== s.end - 1) throw new Error("another range");
      await this.read(response, s);
      if (s.got < s.end - s.begin) throw new Error("ended early");
    } finally {
      // What is left of an answer nobody reads.
      control.abort();
      this.asking.delete(control);
    }
  }
  private cut(batch: Span[], whole: Uint8Array) {
    if (whole.length !== this.total) throw new Error("another size");
    for (const s of batch) {
      s.bytes.set(whole.subarray(s.begin, s.end));
      s.got = s.end - s.begin;
    }
  }
  // The body, into `into` behind what it has already.
  private async read(response: Response, into?: Span): Promise<Uint8Array> {
    const reader = response.body!.getReader();
    const parts: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await inTime(reader.read());
      if (done) return into ? into.bytes : joined(parts, length);
      if (into) {
        into.bytes.set(value.subarray(0, into.bytes.length - into.got), into.got);
        into.got = Math.min(into.bytes.length, into.got + value.length);
      } else {
        parts.push(value);
        length += value.length;
      }
      this.count(value.length);
    }
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const span = (places: Place[]): Span => {
  const begin = places[0].begin,
    end = Math.max(...places.map((place) => place.end));
  return { begin, end, places, bytes: new Uint8Array(end - begin), got: 0 };
};
function joined(parts: Uint8Array[], length: number) {
  const all = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
const refusal = ({ status }: Response) => ([401, 403, 404, 410].includes(status) ? new Refused(String(status)) : new Error(String(status)));
function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("stalled")), PIECE_TIMES.stalled)))]).finally(() => clearTimeout(timer));
}
