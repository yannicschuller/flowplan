// Flag changes made here (read, unread, flagged) while a folder's sync is
// under way. The sync reads the flags from the server first and writes them
// into the cache and the list afterwards; a change made in between would be
// overwritten with the flags from before it (a mail marked read shown as
// unread again). Each change gets a number; a sync remembers the number it
// started at and lays every newer change, and every one not yet confirmed
// by the server, over what it read.
import { withFlag } from "./inbox";

export type FlagEdit = { seq: number; uids: Set<number>; flag: string; on: boolean; done: boolean; at: number };

// How long a confirmed change stays known: longer than any sync that could
// have started before it.
const KEEP_MS = 120_000;

export class FlagEdits {
  private seq = 0;
  private edits = new Map<string, FlagEdit[]>();

  // The number a sync of a folder starts at.
  mark() {
    return this.seq;
  }

  // A change of a folder; `done()` once the server confirmed it (or it was
  // rolled back, then `drop()`).
  begin(key: string, uids: number[], flag: string, on: boolean, now = Date.now()) {
    const edit: FlagEdit = { seq: ++this.seq, uids: new Set(uids), flag, on, done: false, at: now };
    const list = (this.edits.get(key) ?? []).filter((e) => !e.done || now - e.at < KEEP_MS);
    list.push(edit);
    this.edits.set(key, list);
    return {
      done: () => {
        edit.done = true;
        edit.at = Date.now();
      },
      drop: () => {
        const left = (this.edits.get(key) ?? []).filter((e) => e !== edit);
        if (left.length) this.edits.set(key, left);
        else this.edits.delete(key);
      },
    };
  }

  // The flags a sync that started at `since` read for a message, with the
  // changes it could not have seen laid over them, in order.
  apply(key: string, since: number, uid: number, flags: string[]): string[] {
    let out = flags;
    for (const e of this.edits.get(key) ?? []) if ((e.seq > since || !e.done) && e.uids.has(uid)) out = withFlag(out, e.flag, e.on);
    return out;
  }

  // Whether a sync that started at `since` missed a change of this folder.
  touched(key: string, since: number) {
    return (this.edits.get(key) ?? []).some((e) => e.seq > since || !e.done);
  }

  clear() {
    this.edits.clear();
  }
}
