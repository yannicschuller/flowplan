"use client";
// A record's history from the server (lib/record-history.ts: its stored
// entries, linked appointments and tasks, last contact and next step) for
// the record view: the Mail section (components/record-mail.tsx) and the
// History tab (components/record-history.tsx) read the same answer, so
// attaching a mail or adding a call shows in both at once.
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./ui";
import type { RecordEntry } from "@/lib/record-entries";
import type { RecordHistory } from "@/lib/record-history";

// `failed`: why the last read did not come (null: it did, or none ended yet).
type Slot = { data: RecordHistory | null; failed: unknown; run: number; key: string | null; listeners: Set<() => void> };
const slots = new Map<string, Slot>();
const slotOf = (rowId: string) => {
  let slot = slots.get(rowId);
  if (!slot) {
    slot = { data: null, failed: null, run: 0, key: null, listeners: new Set() };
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
  try {
    const data = await api<RecordHistory>(`/api/record-history?page=${pageId}&row=${rowId}`);
    if (run !== slot.run) return;
    slot.data = data;
    slot.failed = null;
  } catch (error) {
    if (run !== slot.run) return;
    slot.failed = error;
  }
  emit(slot);
}

// Sends one change (POST /api/record-history), puts its answer in the list
// at once and reads the rest (last contact, next step) again.
export async function changeRecordEntries(body: { action: "add" | "update" | "delete" | "attachMail"; pageId: string; rowId: string } & Record<string, unknown>): Promise<RecordEntry | null> {
  const answer = await api<RecordEntry | { ok: true }>("/api/record-history", body);
  const slot = slotOf(body.rowId);
  if (slot.data) {
    const current = slot.data.entries;
    const entries = body.action === "delete" ? current.filter((e) => e.id !== body.entryId) : "id" in answer ? [answer, ...current.filter((e) => e.id !== answer.id)].sort((a, b) => b.at.localeCompare(a.at)) : current;
    slot.data = { ...slot.data, entries };
    emit(slot);
  }
  void loadRecordHistory(body.pageId, body.rowId);
  return "id" in answer ? answer : null;
}

export function useRecordHistory(pageId: string, rowId: string, refreshKey: string | number) {
  const slot = slotOf(rowId);
  const subscribe = (listener: () => void) => {
    slot.listeners.add(listener);
    return () => {
      slot.listeners.delete(listener);
    };
  };
  const data = useSyncExternalStore(subscribe, () => slot.data, () => null);
  const failed = useSyncExternalStore(subscribe, () => slot.failed, () => null);
  useEffect(() => {
    // Read once per record version (both sections ask; one request).
    const key = `${pageId}:${refreshKey}`;
    if (slot.key === key) return;
    slot.key = key;
    void loadRecordHistory(pageId, rowId);
  }, [slot, pageId, rowId, refreshKey]);
  return { data, failed };
}
