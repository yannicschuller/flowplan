"use client";
// A record's history from the server (modules/mail/record-history.ts: its stored
// entries, linked appointments and tasks, last contact and next step) for
// the record view: the Mail section (modules/mail/ui/record-mail.tsx) and the
// History tab (modules/screens/ui/record-history.tsx) read the same answer, so
// attaching a mail or adding a call shows in both at once.
import { useCallback, useSyncExternalStore } from "react";
import { api, ApiError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { MailCardAttrs } from "@/modules/document-model/mail-card";
import type { RecordEntry } from "@/modules/databases/record-entries";
import type { RecordHistory } from "@/modules/mail/record-history";

// No longer allowed (a lock, a right taken): nothing of it stays on screen.
const denied = (cause: Error) => cause instanceof ApiError && [401, 403, 404, 423].includes(cause.status);

// `run`: the newest request; an older answer that comes later is dropped.
type Slot = { data: RecordHistory | null; failed: boolean; key: string | null; run: number; listeners: Set<() => void> };
const slots = new Map<string, Slot>();
const slotOf = (rowId: string) => {
  let slot = slots.get(rowId);
  if (!slot) {
    slot = { data: null, failed: false, key: null, run: 0, listeners: new Set() };
    slots.set(rowId, slot);
  }
  return slot;
};
const emit = (slot: Slot) => {
  for (const listener of slot.listeners) listener();
};

export async function loadRecordHistory(pageId: string, rowId: string) {
  const slot = slotOf(rowId);
  const run = ++slot.run;
  let data = slot.data;
  let failed = false;
  try {
    data = await api<RecordHistory>(`/api/record-history?page=${pageId}&row=${rowId}`);
  } catch (cause) {
    console.warn("A record's history could not be loaded", cause);
    failed = true;
    if (cause instanceof Error && denied(cause)) data = null;
  }
  if (run !== slot.run) return;
  slot.data = data;
  slot.failed = failed;
  emit(slot);
}
// Once per record version while the record shows (the Mail section and the
// History ask; one request), anew when it is opened again.
async function readOnce(pageId: string, rowId: string, refreshKey: string | number) {
  const slot = slotOf(rowId);
  const key = `${pageId}:${refreshKey}`;
  if (slot.key === key) return;
  slot.key = key;
  await loadRecordHistory(pageId, rowId);
}
function subscribeTo(rowId: string, listener: () => void) {
  const slot = slotOf(rowId);
  slot.listeners.add(listener);
  return () => {
    slot.listeners.delete(listener);
    // Closed: read anew when it opens again, never what was readable before.
    if (!slot.listeners.size && slots.get(rowId) === slot) {
      slot.run++;
      slots.delete(rowId);
    }
  };
}

type RecordEntryChange = { pageId: string; rowId: string } & (
  | { action: "add"; kind: "call" | "meeting" | "note"; at: string; text: string }
  | { action: "update"; entryId: string; at: string; text: string }
  | { action: "delete"; entryId: string }
  | { action: "attachMail"; card: MailCardAttrs }
);

// Sends one change (POST /api/record-history), puts its answer in the list
// at once and reads the rest (last contact, next step) again.
export async function changeRecordEntries(body: RecordEntryChange): Promise<RecordEntry | null> {
  let answer: RecordEntry | { ok: true };
  try {
    answer = await api<RecordEntry | { ok: true }>("/api/record-history", body);
  } catch (cause) {
    // Read again: it empties when reading is refused too (only writing may be).
    if (cause instanceof Error && denied(cause) && slots.has(body.rowId)) loadRecordHistory(body.pageId, body.rowId).catch(console.error);
    throw cause;
  }
  const slot = slots.get(body.rowId);
  if (slot?.data) {
    const current = slot.data.entries;
    const entries = body.action === "delete" ? current.filter((e) => e.id !== body.entryId) : "id" in answer ? [answer, ...current.filter((e) => e.id !== answer.id)].sort((a, b) => b.at.localeCompare(a.at)) : current;
    slot.data = { ...slot.data, entries };
    emit(slot);
  }
  // (It reports its own failure.)
  if (slot) loadRecordHistory(body.pageId, body.rowId).catch(console.error);
  return "id" in answer ? answer : null;
}

export function useRecordHistory(pageId: string, rowId: string, refreshKey: string | number) {
  const subscribe = useCallback((listener: () => void) => subscribeTo(rowId, listener), [rowId]);
  const data = useSyncExternalStore(subscribe, () => slotOf(rowId).data, () => null);
  const failed = useSyncExternalStore(subscribe, () => slotOf(rowId).failed, () => false);
  const read = useCallback(async () => await readOnce(pageId, rowId, refreshKey), [pageId, rowId, refreshKey]);
  useAbortableTask(read, { onError: console.error });
  return { data, failed };
}
