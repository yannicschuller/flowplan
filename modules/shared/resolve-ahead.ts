// A synchronous renderer (HTML → Markdown, a whiteboard as SVG, sanitize
// transforms) with lookups that await the database (#127): the renderer
// runs once with lookups that note what they are asked and answer null,
// the noted lookups are resolved, and it runs again with the answers – until
// it asks nothing new (a few rounds: an answer can lead to further
// questions). The renderer must be free of side effects of its own; each
// lookup runs once per distinct arguments.
// The lookups of a context `C`, each allowed to return a promise.
export type Awaitable<C> = {
  [K in keyof C]: NonNullable<C[K]> extends (...args: infer A) => infer R ? (...args: A) => R | Promise<R> : C[K];
};

export class LookupPass {
  readonly pending: (() => Promise<void>)[] = [];

  read<A extends unknown[], R>(load: (...args: A) => R | Promise<R>) {
    const answers = new Map<string, { value: R | null }>();
    return (...args: A): R | null => {
      const key = JSON.stringify(args);
      const hit = answers.get(key);
      if (hit) return hit.value;
      const result = load(...args);
      const entry = { value: result instanceof Promise ? null : result };
      answers.set(key, entry);
      if (result instanceof Promise) {
        // Observe rejection immediately, even while waiting for earlier requests.
        const settled = Promise.allSettled([result]);
        this.pending.push(async () => {
          const [answer] = await settled;
          if (answer.status === "rejected") throw answer.reason;
          entry.value = answer.value;
        });
      }
      return entry.value;
    };
  }

  sync<A extends unknown[], R>(load: (...args: A) => R) {
    const answers = new Map<string, { value: R }>();
    return (...args: A): R => {
      const key = JSON.stringify(args);
      const hit = answers.get(key);
      if (hit) return hit.value;
      const value = load(...args);
      answers.set(key, { value });
      return value;
    };
  }
}

export async function withLookups<C, T>(prepare: (pass: LookupPass) => C, render: (sync: C) => T, rounds = 6): Promise<T> {
  const pass = new LookupPass();
  const sync = prepare(pass);
  for (let round = 0; ; round++) {
    // A pass with open questions may fail on the nulls it got: it is only
    // asked again once they are answered.
    try {
      const output = render(sync);
      if (!pass.pending.length) return output;
      if (output instanceof Promise) output.catch((error) => {
        if (!(error instanceof TypeError)) console.debug("Provisional render failed");
      });
    } catch (error) {
      if (!pass.pending.length) throw error;
    }
    for (const resolve of pass.pending) await resolve();
    pass.pending.length = 0;
    if (round >= rounds) return render(sync);
  }
}
