// The page lists the app got lately (lib/page-list.ts): who asks for the
// next one names it by its cursor and gets what changed since. Per person
// and workspace the last few – several tabs, and a tab that missed some
// changes. Only the lists are kept here; their pages are the ones every
// list of the workspace shares (lib/bootstrap-pages.ts). In this process
// only: a cursor another instance gave out, or one that is too old, is
// answered with the whole list.
import { randomBytes } from "node:crypto";
import type { Page } from "./types";

type Sent = { cursor: string; list: readonly Page[] };
const PER_PERSON = 4;

export class SentPageLists {
  private entries = new Map<string, Sent[]>();
  private held = 0;
  // `max`: places in all lists together (8 bytes each).
  constructor(private max = 2_000_000) {}
  // The list's cursor: one of its own for every list, not for its version –
  // a write between reading the version and the pages makes two lists of one
  // version, and changes built on the wrong one leave pages behind for good.
  note(key: string, list: readonly Page[]): string {
    const sent = this.entries.get(key) ?? [];
    this.entries.delete(key);
    this.entries.set(key, sent);
    let cursor = sent.find((s) => s.list === list)?.cursor;
    if (!cursor) {
      cursor = randomBytes(16).toString("base64url");
      sent.push({ cursor, list });
      this.held += list.length;
      if (sent.length > PER_PERSON) this.held -= sent.shift()!.list.length;
    }
    // Who asked longest ago goes first.
    for (const [oldest, lists] of this.entries) {
      if (this.held <= this.max || this.entries.size === 1) break;
      this.entries.delete(oldest);
      for (const s of lists) this.held -= s.list.length;
    }
    return cursor;
  }
  find(key: string, cursor: string) {
    return this.entries.get(key)?.find((s) => s.cursor === cursor)?.list;
  }
  get size() {
    return this.held;
  }
}
