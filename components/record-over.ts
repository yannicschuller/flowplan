// A record opened from the start page or a Flowlet (#2075): it shows in the
// middle, over the screen one is on, instead of its database taking that
// screen's place. Without React, for the Flowlets' plain DOM code;
// components/record-over-host.tsx shows it.
import type { RelatedTarget } from "./use-related-record";

// Not "flowplan:record-over": that one is a record dragged over the sidebar
// (components/pointer-drag.ts).
export const RECORD_OVER = "flowplan:open-record-over";

// A record changed over the start page: its widgets load again once it closes.
export const RECORD_OVER_CHANGED = "flowplan:record-over-changed";

// Whether it opens here. False: nobody took it (a phone, the record's own
// database on screen, a database that opens records beside or as a page) –
// the caller then goes to the record's address as before.
export function openRecordOver(target: RelatedTarget): boolean {
  return !window.dispatchEvent(new CustomEvent<RelatedTarget>(RECORD_OVER, { detail: target, cancelable: true }));
}
