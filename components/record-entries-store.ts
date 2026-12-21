"use client";
// A record's stored history entries (lib/record-entries.ts) for the record
// view: the Mail section (components/record-mail.tsx) and the History tab
// (components/record-history.tsx) read the same list, so attaching a mail
// or adding a call shows in both at once.
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./ui";
import type { RecordEntry } from "@/lib/record-entries";

type Slot = { entries: RecordEntry[] | null; failed: boolean; key: string | number | null; listeners: Set<() => void> };
const slots = new Map<string, Slot>();
const slotOf = (rowId: string) => {
  let slot = slots.get(rowId);
  if (!slot) {
    slot = { entries: null, failed: false, key: null, listeners: new Set() };
    slots.set(rowId, slot);
  }
  return slot;
};
const emit = (slot: Slot) => {
  for (const listener of slot.listeners) listener();
};

export async function loadRecordEntries(pageId: string, rowId: string) {
  const slot = slotOf(rowId);
  try {
    const { entries } = await api<{ entries: RecordEntry[] }>(`/api/record-history?page=${pageId}&row=${rowId}`);
    slot.entries = entries;
    slot.failed = false;
  } catch {
    slot.failed = true;
  }
  emit(slot);
}

// Sends one change (POST /api/record-history) and puts its answer in the list.
export async function changeRecordEntries(body: { action: "add" | "update" | "delete" | "attachMail"; pageId: string; rowId: string } & Record<string, unknown>): Promise<RecordEntry | null> {
  const answer = await api<RecordEntry | { ok: true }>("/api/record-history", body);
  const slot = slotOf(body.rowId);
  const current = slot.entries ?? [];
  if (body.action === "delete") slot.entries = current.filter((e) => e.id !== body.entryId);
  else if ("id" in answer) slot.entries = [answer, ...current.filter((e) => e.id !== answer.id)].sort((a, b) => b.at.localeCompare(a.at));
  emit(slot);
  return "id" in answer ? answer : null;
}

export function useRecordEntries(pageId: string, rowId: string, refreshKey: string | number) {
  const slot = slotOf(rowId);
  const state = useSyncExternalStore(
    (listener) => {
      slot.listeners.add(listener);
      return () => slot.listeners.delete(listener);
    },
    () => slot.entries,
    () => null,
  );
  const failed = useSyncExternalStore(
    (listener) => {
      slot.listeners.add(listener);
      return () => slot.listeners.delete(listener);
    },
    () => slot.failed,
    () => false,
  );
  useEffect(() => {
    // Read once per record version (both sections ask; one request).
    const key = `${pageId}:${refreshKey}`;
    if (slot.key === key) return;
    slot.key = key;
    void loadRecordEntries(pageId, rowId);
  }, [slot, pageId, rowId, refreshKey]);
  return { entries: state, failed };
}
