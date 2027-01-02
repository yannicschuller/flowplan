// "Senden rückgängig" (docs/specs/mail.md, part 3): a mail waits a few
// seconds in the browser before it goes out over SMTP; "Rückgängig" in that
// time takes it back into the editor. Nothing leaves the browser while it
// waits; one that is going out is listed until it is through (the page asks
// before it closes, components/mail/background.ts). Pure (the clock is passed in), for tests/mail-app.test.ts.

export type Timer = { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const realTimer: Timer = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export type QueuedSend<T> = { id: number; job: T; due: number };
// On its way: bytes written of all, once the upload has begun.
export type RunningSend<T> = { id: number; job: T; done: number; total: number };

export class UndoSendQueue<T> {
  private next = 1;
  private waiting = new Map<number, { job: T; due: number; handle: unknown }>();
  private going = new Map<number, RunningSend<T>>();
  private listeners = new Set<() => void>();
  private watchers = new Set<() => void>();

  constructor(
    // Sends for real; a failure is the caller's to show (the job comes back
    // through onFailed so it can be edited again).
    private readonly send: (job: T, progress: (done: number, total: number) => void) => Promise<void>,
    private readonly options: { timer?: Timer; now?: () => number; onFailed?: (job: T, error: unknown) => void } = {},
  ) {}

  private get timer() {
    return this.options.timer ?? realTimer;
  }
  private now() {
    return this.options.now ? this.options.now() : Date.now();
  }

  // Queues a mail; with 0 seconds it goes at once. Returns its id.
  enqueue(job: T, delayMs: number): number {
    const id = this.next++;
    if (delayMs <= 0) {
      void this.run(id, job);
      return id;
    }
    const handle = this.timer.set(() => {
      const entry = this.waiting.get(id);
      if (!entry) return;
      this.waiting.delete(id);
      this.changed();
      void this.run(id, entry.job);
    }, delayMs);
    this.waiting.set(id, { job, due: this.now() + delayMs, handle });
    this.changed();
    return id;
  }

  // "Rückgängig": the job back, or null when it is already on its way.
  cancel(id: number): T | null {
    const entry = this.waiting.get(id);
    if (!entry) return null;
    this.timer.clear(entry.handle);
    this.waiting.delete(id);
    this.changed();
    return entry.job;
  }

  // Sends everything waiting now (the page is about to close or lock).
  flush(): void {
    for (const [id, entry] of [...this.waiting]) {
      this.timer.clear(entry.handle);
      this.waiting.delete(id);
      void this.run(id, entry.job);
    }
    this.changed();
  }

  pending(): QueuedSend<T>[] {
    return [...this.waiting].map(([id, entry]) => ({ id, job: entry.job, due: entry.due }));
  }

  // The mails on their way (the same list while nothing changed).
  running(): readonly RunningSend<T>[] {
    return this.list;
  }
  private list: readonly RunningSend<T>[] = [];

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  // Also with each percent of a mail on its way.
  watch(listener: () => void): () => void {
    this.watchers.add(listener);
    return () => this.watchers.delete(listener);
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }

  private moved(id: number, now: RunningSend<T> | null) {
    if (now) this.going.set(id, now);
    else this.going.delete(id);
    this.list = [...this.going.values()];
    for (const watcher of this.watchers) watcher();
  }

  private async run(id: number, job: T) {
    this.moved(id, { id, job, done: 0, total: 0 });
    let percent = -1;
    try {
      await this.send(job, (done, total) => {
        const now = Math.floor((done / total) * 100);
        if (now === percent) return;
        percent = now;
        this.moved(id, { id, job, done, total });
      });
    } catch (error) {
      this.options.onFailed?.(job, error);
    } finally {
      this.moved(id, null);
    }
  }
}
