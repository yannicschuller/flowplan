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
import { ApiError, heldBySession } from "./ui";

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
};
const browser: LiveSourceEnv = {
  open: (url) => new EventSource(url) as unknown as Source,
  held: heldBySession,
  random: Math.random,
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
  constructor(
    readonly url: string,
    private readonly env: LiveSourceEnv = browser,
  ) {
    this.connect();
  }
  close() {
    this.over = true;
    clearTimeout(this.timer);
    this.source?.close();
    this.source = null;
  }
  private connect() {
    if (this.over) return;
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
