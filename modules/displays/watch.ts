// What a connected display learns within seconds although nobody signals it
// (docs/specs/displays.md §3 "events"): its presenter signed out or lost the
// page, somebody writes in the notes of the running meeting, a recording
// started. Looked up while a stream is open and only after something was
// written (modules/platform/db.ts writeGeneration; with several processes every time).
import { z } from "zod";
import { hasPeers } from "@/modules/platform/cluster/processes";
import { writeGeneration } from "@/modules/platform/db-write-notes";
import { HttpError } from "@/modules/platform/http-error";
import { withReadMemo } from "@/modules/platform/read-memo";
import { eventText } from "./events";
import { displayNotes, notesMark } from "./notes";
import { presentState } from "./present";
import { displayRow } from "./store";

export const WATCH_MS = 5_000;
// The clock moves things as well: a booking begins, a presenter falls silent.
const ANYWAY = 6;
const closedStream = z.looseObject({ code: z.literal("ERR_INVALID_STATE") });

type Seen = { present: string; notes: string };
async function look(id: string, now: number): Promise<Seen | null> {
  const display = await displayRow(id);
  return display ? await withReadMemo(async () => ({ present: (await presentState(display, now))?.id ?? "", notes: await notesMark(display, now) })) : null;
}
export function watchDisplay(id: string, send: (chunk: string) => void): () => void {
  let seen: Seen | null = null;
  let generation = -1;
  let round = 0;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    const current = writeGeneration();
    if (seen && current === generation && !hasPeers() && ++round % ANYWAY) return;
    busy = true;
    try {
      const next = await look(id, Date.now());
      const before = seen;
      seen = next;
      generation = current;
      if (!next || !before) return;
      if (next.present !== before.present || !next.notes !== !before.notes) send(eventText("state"));
      if (next.notes && next.notes !== before.notes) {
        const display = await displayRow(id);
        if (display) send(eventText("notes", { rev: (await displayNotes(display)).rev }));
      }
    } catch (error) {
      // A closed stream, or the notes went in between: the next look tells.
      if (!(error instanceof HttpError) && !closedStream.safeParse(error).success) console.error("A display could not be looked after", error);
    } finally {
      busy = false;
    }
  };
  const next = () => {
    tick().catch(console.error);
  };
  const timer = setInterval(next, WATCH_MS);
  next();
  return () => clearInterval(timer);
}
