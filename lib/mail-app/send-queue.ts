// "Senden rückgängig" (docs/specs/mail.md, part 3): a mail waits a few
// seconds in the browser before it goes out over SMTP; "Rückgängig" in that
// time takes it back into the editor. Nothing leaves the browser while it
// waits. Pure (the clock is passed in), for tests/mail-app.test.ts.

export type Timer = { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const realTimer: Timer = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export type QueuedSend<T> = { id: number; job: T; due: number };

export class UndoSendQueue<T> {
  private next = 1;
  private waiting = new Map<number, { job: T; due: number; handle: unknown }>();
  private listeners = new Set<() => void>();

  constructor(
    // Sends for real; a failure is the caller's to show (the job comes back
    // through onFailed so it can be edited again).
    private readonly send: (job: T) => Promise<void>,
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

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }

  private async run(_id: number, job: T) {
    try {
      await this.send(job);
    } catch (error) {
      this.options.onFailed?.(job, error);
    }
  }
}
