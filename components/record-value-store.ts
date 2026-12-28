"use client";
// The properties of records shown in the text (#1885,
// lib/record-value-node.ts) as this tab knows them: one store for every
// open text, asked for in batches (POST /api/record-values) and drawn by
// components/record-value-view.ts.
//
// A value is asked for again when the workspace's live signal names its
// database (components/use-workspace-signals.ts) and after a minute; a
// computed one also when any other database changed. Without an answer
// (offline, a server that is restarting) the last value stays. What the
// person may not read is `null`, whatever the reason.
import { currentClockHours } from "@/lib/clock";
import { readerZone } from "@/lib/date-chip-show";
import { tr } from "@/lib/locale-tag";
import { RECORD_VALUES_LIMIT, recordValueKey, setShownRecordValue, type RecordValueRef } from "@/lib/record-value-node";
import type { RecordValue } from "@/lib/record-values-server";
import { recordValueText } from "./record-value-text";

const REFETCH_AFTER = 60_000;
const RETRY_AFTER = 15_000;
const REDRAW_AFTER = 800;
// Their value depends on other databases too.
const COMPUTED = new Set<RecordValue["type"]>(["relation", "rollup", "formula", "progress"]);

const known = new Map<string, { value: RecordValue | null; at: number }>();
const queued = new Map<string, RecordValueRef>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null,
  redraw: ReturnType<typeof setTimeout> | null = null,
  waitUntil = 0;
const notify = () => listeners.forEach((listener) => listener());
const later = (ms: number) => {
  redraw ??= setTimeout(() => {
    redraw = null;
    notify();
  }, ms);
};

async function load() {
  timer = null;
  const asked = [...queued].slice(0, RECORD_VALUES_LIMIT);
  if (!asked.length) return;
  for (const [key] of asked) queued.delete(key);
  try {
    const response = await fetch("/api/record-values", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values: asked.map(([, ref]) => ({ page: ref.pageId, row: ref.rowId, field: ref.fieldId })), zone: readerZone(), hours: currentClockHours() }),
    });
    if (!response.ok) throw new Error(String(response.status));
    const { values } = (await response.json()) as { values: (RecordValue | null)[] };
    const at = Date.now();
    asked.forEach(([key], i) => known.set(key, { value: values[i] ?? null, at }));
  } catch {
    // The last value stays; asked again after a pause.
    waitUntil = Date.now() + RETRY_AFTER;
    if (listeners.size) later(RETRY_AFTER);
  }
  if (queued.size) timer ??= setTimeout(load, 50);
  notify();
}

// The value of a property: null when it cannot be shown, undefined while it
// is not known yet.
export function recordValue(ref: RecordValueRef): RecordValue | null | undefined {
  const key = recordValueKey(ref);
  const found = known.get(key);
  const now = Date.now();
  if ((!found || now - found.at > REFETCH_AFTER) && now >= waitUntil && !queued.has(key)) {
    queued.set(key, ref);
    timer ??= setTimeout(load, 30);
  }
  return found?.value;
}

export function subscribeRecordValues(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Text a person takes out of the document (copied as plain text, a table
// that becomes a database) says what they see.
setShownRecordValue((ref) => {
  const value = ref ? known.get(recordValueKey(ref))?.value : null;
  return value === undefined ? null : value === null ? tr("Nicht verfügbar", "Not available") : recordValueText(value) || tr("Leer", "Empty");
});

function stale(pageIds: readonly string[]) {
  const pages = new Set(pageIds);
  let hit = false;
  for (const [key, entry] of known) {
    if (pages.size && !pages.has(key.slice(0, key.indexOf(":"))) && !(entry.value && COMPUTED.has(entry.value.type))) continue;
    entry.at = 0;
    hit = true;
  }
  if (hit && listeners.size) later(REDRAW_AFTER);
}
if (typeof window !== "undefined") {
  window.addEventListener("flowplan:workspace-changed", (event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    stale(Array.isArray(detail) ? detail.filter((p): p is string => typeof p === "string") : []);
  });
  window.addEventListener("online", () => {
    waitUntil = 0;
    stale([]);
  });
}
