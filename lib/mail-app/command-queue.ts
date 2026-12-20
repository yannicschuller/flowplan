// One account's IMAP work, one task at a time (components/mail/runtime.ts:
// a SELECT of one task must not fall between another's SELECT and FETCH).
// Opening a message is urgent: a priority task runs next, before the
// background work that is still waiting (folder counts, syncs), after the
// task that is running now and the priority tasks before it.

type Entry = { priority: boolean; start: () => void };

export class CommandQueue {
  private waiting: Entry[] = [];
  private running = false;

  run<T>(work: () => Promise<T>, options: { priority?: boolean } = {}): Promise<T> {
    const priority = !!options.priority;
    return new Promise<T>((resolve, reject) => {
      const entry: Entry = {
        priority,
        start: () => {
          Promise.resolve()
            .then(work)
            .then(resolve, reject)
            .finally(() => {
              this.running = false;
              this.next();
            });
        },
      };
      if (priority) {
        let at = 0;
        while (at < this.waiting.length && this.waiting[at].priority) at++;
        this.waiting.splice(at, 0, entry);
      } else this.waiting.push(entry);
      this.next();
    });
  }

  /** Tasks waiting (not counting the running one). */
  get pending(): number {
    return this.waiting.length;
  }

  private next() {
    if (this.running) return;
    const entry = this.waiting.shift();
    if (!entry) return;
    this.running = true;
    entry.start();
  }
}
