// Documents that take long to load and much memory (PDFs), by address: each
// is loaded once for everything that shows it. Who borrows one gives it back;
// of those nobody shows, the last `idle` stay for a way back and the others
// are closed. What is asked for with `keep` stays until the page is reloaded.
type Entry<T> = { src: string | null; doc: Promise<T>; users: number; kept: boolean };

export function sharedDocuments<T>({ idle, close }: { idle: number; close: (doc: T) => unknown }) {
  // In the order they were last given back.
  const entries = new Set<Entry<T>>();
  const find = (src: string) => {
    for (const entry of entries) if (entry.src === src) return entry;
  };
  const add = (src: string, doc: Promise<T>, kept: boolean) => {
    const entry: Entry<T> = { src, doc, users: 0, kept };
    entries.add(entry);
    // Asked for again next time.
    doc.catch(() => entries.delete(entry));
    return entry;
  };
  const trim = () => {
    const unused = [...entries].filter((entry) => !entry.users && !entry.kept);
    for (const entry of unused.slice(0, Math.max(0, unused.length - idle))) {
      entries.delete(entry);
      entry.doc.then(close).catch(() => {});
    }
  };
  return {
    keep(src: string, load: () => Promise<T>) {
      const entry = find(src) ?? add(src, load(), true);
      entry.kept = true;
      return entry.doc;
    },
    borrow(src: string, load: () => Promise<T>) {
      const entry = find(src) ?? add(src, load(), false);
      entry.users++;
      let back = false;
      return {
        doc: entry.doc,
        release() {
          if (back) return;
          back = true;
          entry.users--;
          if (entry.users || entry.kept || !entries.delete(entry)) return;
          entries.add(entry);
          trim();
        },
      };
    },
    has: (src: string) => !!find(src),
    // One that was loaded elsewhere.
    put: (src: string, doc: Promise<T>) => void add(src, doc, true),
    // Another document is at the address now. Who shows the old one has it
    // until it is given back, and then it is among the last few: its pages
    // may still be on the screen until the new ones are drawn.
    forget(at: (src: string) => boolean) {
      for (const entry of [...entries])
        if (entry.src !== null && at(entry.src)) {
          entry.src = null;
          if (entry.kept) entries.delete(entry);
        }
      trim();
    },
  };
}
