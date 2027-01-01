// A live channel of an open page (a document, a whiteboard, a notebook, a
// shared page): an EventSource that comes back.
//
// The browser reconnects by itself when a stream simply ends – the server
// restarted, or cut it because this device slept and read nothing
// (lib/event-stream.ts). But one answer that is no stream (a proxy's 502
// while the server starts) closes an EventSource for good, and the page
// would poll until it is opened again. This one is opened anew then, after
// a moment that doubles with every failure in a row, spread so that not
// every tab comes at once. close() ends it: the page is left, or its rights
// are ("revoked").
//
// A tab hidden for a minute closes it ("down", as when the server is away)
// and opens it again when shown (components/while-shown.ts); one that began
// in the background opens it only then. `url` as a function is asked at every
// opening: the editor says what it has by then.
import { ApiError, heldBySession } from "./ui";
import { shownEnv, whileShown, type ShownEnv } from "./while-shown";

type Source = {
  readonly readyState: number;
  close: () => void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
};
export type LiveSourceEnv = {
  open: (url: string) => Source;
  // Signed out: asking would only be refused (components/ui.tsx).
  held: (url: string) => boolean;
  random: () => number;
  shown?: ShownEnv;
};
const browser: LiveSourceEnv = {
  open: (url) => new EventSource(url) as unknown as Source,
  held: heldBySession,
  random: Math.random,
  shown: shownEnv,
};
export const FIRST_MS = 2_000;
export const LONGEST_MS = 60_000;
const CLOSED = 2;
// The answer of a request that stands in for the channel says that this
// person may not (or no longer) see it: asking on at that pace is no use.
export const refusedAccess = (error: unknown) => error instanceof ApiError && [401, 403, 404, 410, 423].includes(error.status);

export class LiveSource {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  // Down for now; it is opened again unless this closes it.
  onerror: (() => void) | null = null;
  private source: Source | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private over = false;
  private paused: boolean;
  private unwatch: (() => void) | undefined;
  // The address of the last opening.
  url = "";
  constructor(
    private readonly address: string | (() => string),
    private readonly env: LiveSourceEnv = browser,
  ) {
    this.paused = !!env.shown?.hidden();
    this.connect();
    if (env.shown)
      this.unwatch = whileShown(
        {
          paused: this.paused,
          pause: () => {
            this.paused = true;
            clearTimeout(this.timer);
            this.source?.close();
            this.source = null;
            this.onerror?.();
          },
          resume: () => {
            this.paused = false;
            this.failures = 0;
            this.connect();
          },
        },
        env.shown,
      );
  }
  close() {
    this.over = true;
    this.unwatch?.();
    clearTimeout(this.timer);
    this.source?.close();
    this.source = null;
  }
  private connect() {
    if (this.over || this.paused) return;
    this.url = typeof this.address === "function" ? this.address() : this.address;
    if (this.env.held(this.url)) return this.later(LONGEST_MS);
    const source = (this.source = this.env.open(this.url));
    source.onopen = () => this.onopen?.();
    source.onmessage = (event) => {
      this.failures = 0;
      this.onmessage?.(event);
    };
    source.onerror = () => {
      this.onerror?.();
      if (!this.over && source.readyState === CLOSED) this.later(Math.min(FIRST_MS * 2 ** this.failures++, LONGEST_MS));
    };
  }
  private later(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), ms * (0.75 + this.env.random() / 2));
  }
}
