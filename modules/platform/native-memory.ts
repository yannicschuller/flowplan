// What grew native memory (#1054): before and after every background job
// (modules/platform/background-jobs.ts trackJob/launchJob), every round of a singleton
// duty (modules/platform/cluster/leader.ts leaderDuty – the file texts with PDF and OCR,
// the scheduled backups …) and every long job of the worker threads
// (modules/platform/worker-pool.ts offThread: exports, the reading of imports) this
// process measures its native memory – RSS without the V8 heap and the
// buffers V8 knows of, as the process table shows it
// (modules/platform/server-metrics.ts nativeBytes) – and keeps the work that grew it
// most: per process at most KEEP entries of the last day, in memory only.
// Administration → Überwachung → Server shows them for every process of the
// host (askPeers), so a jump of the graph can be named.
//
// Two figures per entry: the growth when the work ended, and what of it was
// still there a minute later (`kept`) – V8 gives freed pages back only after
// a few idle seconds, so the first alone overstates work that allocated a
// lot on the heap (a large ZIP import measured +390 MB at its end, −400 MB
// ten seconds later). Work that ran at the same time as other measured work
// is marked (`overlapped`): the growth may be the other's.
//
// Nothing personal: the kind is a fixed code (job.import, duty.file-text,
// thread.export.markdown …) – never a file name, label or account.
import { z } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";
import { answerPeers, askPeers, multiProcess, processIndex } from "./cluster/processes";

const MB = 1024 * 1024;
export const NATIVE_KEEP = 10;
export const NATIVE_KEEP_MS = 24 * 3_600_000;
// Growth below this is noise (allocator, JIT code) and not kept.
export const NATIVE_MIN_BYTES = 8 * MB;
// When `kept` is read after the work ended.
export const NATIVE_SETTLE_MS = 60_000;

export type NativeGrowth = {
  kind: string;
  // When the work ended, how long it ran (ms).
  at: number;
  ms: number;
  // Native memory before and after, and after minus before.
  before: number;
  after: number;
  growth: number;
  // after minus before again a minute later (null until then).
  kept: number | null;
  // Other measured work ran at the same time.
  overlapped: boolean;
  // The process (1 … n with several, 0 for a single one).
  process: number;
};

type Memory = { rss: number; heapTotal: number; external: number };
type Running = { overlapped: boolean };
type State = { entries: NativeGrowth[]; running: Set<Running>; sample: () => Memory };
const holder: typeof globalThis & { flowplanNativeGrowth?: State } = globalThis;
const state = (): State => (holder.flowplanNativeGrowth ??= { entries: [], running: new Set(), sample: () => process.memoryUsage() });
// Work measured inside other measured work (an export's worker thread job
// inside its background job) counts with the outer one.
const inside = new AsyncLocalStorage<true>();

export const nativeOf = (m: Memory) => Math.max(0, m.rss - m.heapTotal - m.external);
// A fixed code only (letters, digits, dot, dash), at most 60 characters.
export const nativeKind = (kind: string) =>
  kind
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .slice(0, 60) || "other";

// The entries kept: of the last day, the KEEP that grew most.
export function keepTop(entries: NativeGrowth[], now = Date.now(), keep = NATIVE_KEEP): NativeGrowth[] {
  return entries
    .filter((e) => now - e.at < NATIVE_KEEP_MS)
    .sort((a, b) => b.growth - a.growth || b.at - a.at)
    .slice(0, keep);
}

// Records one finished piece of work (exported for the tests).
export function noteNativeGrowth(entry: Omit<NativeGrowth, "kept" | "process"> & { kept?: number | null; process?: number }, now = Date.now()): NativeGrowth | null {
  const s = state();
  if (entry.growth < NATIVE_MIN_BYTES) return null;
  const kept: NativeGrowth = { ...entry, kind: nativeKind(entry.kind), kept: entry.kept ?? null, process: entry.process ?? processIndex() };
  s.entries = keepTop([...s.entries, kept], now);
  return s.entries.includes(kept) ? kept : null;
}

// Runs `work` and records how much it grew this process's native memory.
export async function measureNative<T>(kind: string, work: () => Promise<T> | T): Promise<T> {
  if (inside.getStore()) return await work();
  const s = state();
  let before: number;
  try {
    before = nativeOf(s.sample());
  } catch {
    return await work();
  }
  const mine: Running = { overlapped: s.running.size > 0 };
  for (const other of s.running) other.overlapped = true;
  s.running.add(mine);
  const started = Date.now();
  try {
    return await inside.run(true, work);
  } finally {
    s.running.delete(mine);
    try {
      const after = nativeOf(s.sample());
      const entry = noteNativeGrowth({ kind, at: Date.now(), ms: Date.now() - started, before, after, growth: after - before, overlapped: mine.overlapped });
      if (entry) {
        const timer = setTimeout(() => {
          try {
            entry.kept = nativeOf(s.sample()) - before;
          } catch {}
        }, NATIVE_SETTLE_MS);
        timer.unref?.();
      }
    } catch {}
  }
}

// This process's entries.
export const ownNativeGrowth = (now = Date.now()) => keepTop(state().entries, now);

// The entries of every process of this host (the others asked over the
// supervisor's channel), the KEEP that grew most.
const growthKind = z.string();
export async function nativeGrowthTop(now = Date.now()): Promise<NativeGrowth[]> {
  const own = ownNativeGrowth(now);
  if (!multiProcess()) return own;
  const peers = await askPeers<NativeGrowth[] | null>("native-growth", null, 800);
  const all = [...own];
  for (const list of peers) if (Array.isArray(list)) for (const e of list) if (e && growthKind.safeParse(e.kind).success && Number.isFinite(e.growth)) all.push(e);
  return keepTop(all, now);
}
answerPeers("native-growth", () => ownNativeGrowth());

// Tests: a stand-in for process.memoryUsage(), and a fresh list.
export function resetNativeGrowth(sample?: () => Memory) {
  holder.flowplanNativeGrowth = { entries: [], running: new Set(), sample: sample ?? (() => process.memoryUsage()) };
}
