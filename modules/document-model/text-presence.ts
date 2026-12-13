// Cursors between members and guests of share links, as text addresses
// (modules/editor-kit/text-anchors.ts), kept in memory for a few seconds per document.
import { z } from "zod";
import { CURSOR_LEASE_MS, textCursorSchema, type CursorPeer } from "@/modules/document-model/cursor-protocol";
import { onBus, publish } from "@/modules/platform/cluster/bus";

const cursorEntry = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  text: textCursorSchema,
  source: z.enum(["member", "guest"]),
});
type Entry = z.infer<typeof cursorEntry> & { at: number };
const presence = z.object({
  prefix: z.string(),
  entry: z.union([cursorEntry, z.object({ id: z.string(), text: z.null() })]),
});
type Change = z.infer<typeof presence>["entry"];
const hub: typeof globalThis & { flowplanTextPresence?: Map<string, Map<string, Entry>> } = globalThis;
const documents = (hub.flowplanTextPresence ??= new Map());

export const presencePrefix = (pageId: string, rowId?: string | null) => `${pageId}:${rowId || ""}`;

function sweep(prefix: string, now: number) {
  const entries = documents.get(prefix);
  if (!entries) return undefined;
  for (const [id, entry] of entries) if (now - entry.at > CURSOR_LEASE_MS) entries.delete(id);
  if (!entries.size) documents.delete(prefix);
  return documents.get(prefix);
}

// Cluster mode: every instance keeps the cursors of every instance (they
// live seconds; modules/platform/cluster/bus.ts carries each change).
const bus: typeof globalThis & { flowplanTextPresenceBus?: boolean } = globalThis;
if (!bus.flowplanTextPresenceBus) {
  bus.flowplanTextPresenceBus = true;
  onBus("text-presence", (payload) => {
    const result = presence.safeParse(payload);
    if (result.success) store(result.data.prefix, result.data.entry, Date.now());
  });
}

// Stores or removes one cursor; true when the others should hear about it.
export function setTextPresence(
  prefix: string,
  entry: Change,
  now = Date.now(),
) {
  const changed = store(prefix, entry, now);
  // Also unchanged ones: the other instances renew the lease with it.
  if (changed || entry.text) publish("text-presence", { prefix, entry });
  return changed;
}
function store(prefix: string, entry: Change, now: number) {
  const entries = sweep(prefix, now) || new Map<string, Entry>();
  const before = entries.get(entry.id);
  if (!entry.text) {
    if (!before) return false;
    entries.delete(entry.id);
  } else entries.set(entry.id, { ...entry, at: now });
  if (entries.size) documents.set(prefix, entries);
  else documents.delete(prefix);
  return !before || !entry.text || JSON.stringify(before.text) !== JSON.stringify(entry.text);
}

// Cursors for one viewer: guests see everyone, members only the guests
// (members see each other through their Yjs cursors).
export function textPeers(prefix: string, exceptId: string, only?: "guest", now = Date.now()): CursorPeer[] {
  const entries = sweep(prefix, now);
  if (!entries) return [];
  return [...entries.values()]
    .filter((e) => e.id !== exceptId && (!only || e.source === only))
    .map((e) => ({
      id: e.id,
      userId: e.userId,
      name: e.name,
      text: e.text,
      expiresInMs: Math.max(0, e.at + CURSOR_LEASE_MS - now),
    }));
}
