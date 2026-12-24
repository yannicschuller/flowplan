// When a warning starts, gets worse, is repeated and ends (#1558): pure
// functions over samples – no database, no clock, no sending
// (modules/admin-console/ops-warnings-server.ts does those). Thresholds: modules/shared/ops-warnings.ts.
//
// Every rule answers with a Reading:
// - known false: too few samples (a gap, a fresh start, statistics off) –
//   nothing starts, ends or is repeated on it;
// - level: the condition holds right now, as a warning or critical;
// - clear: the values are comfortably back (hysteresis). Between the two
//   (level null, clear false) a running warning stays, a new one does not
//   start.
import type { WarningFacts, WarningLevel, WarningState, WarningThresholds } from "@/modules/shared/ops-warnings";

const MINUTE = 60_000;
export const REMIND_AFTER_MS = 24 * 60 * MINUTE;
// A server that just started warms up: these minutes count for nothing.
export const WARM_UP_MINUTES = 10;
// The values must be back for this long before the all-clear.
export const CLEAR_MINUTES = 10;
export const RISE_MINUTES = 30;
export const PACE_HOURS = 3;
const FRESH_MS = 3 * MINUTE;
// Share of a window's minutes that must have a sample.
const COVERAGE = 0.8;

export type Reading = { known: boolean; level: WarningLevel | null; clear: boolean; facts: WarningFacts };
const unknown = (facts: WarningFacts = {}): Reading => ({ known: false, level: null, clear: false, facts });

/* ---------- The course of one warning ---------- */

export type Active = { level: WarningLevel; since: number; notifiedAt: number };
// What to send now, if anything. The level is latched: once critical, a
// warning stays that until it ends, so falling back and rising again does
// not send a second "critical".
export function nextStep(active: Active | null, reading: Reading, now: number): WarningState | null {
  if (!reading.known) return null;
  if (!active) return reading.level ? "start" : null;
  if (reading.level === "critical" && active.level === "warning") return "critical";
  if (!reading.level && reading.clear) return "end";
  return now - active.notifiedAt >= REMIND_AFTER_MS ? "reminder" : null;
}

/* ---------- Samples ---------- */

type Sample = { at: number; uptimeS: number };
export const median = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};
// The samples since the last start of the server and past its warm-up,
// oldest first. A restart shows as an uptime that fell.
export function warmSamples<S extends Sample>(samples: S[]): S[] {
  const sorted = [...samples].sort((a, b) => a.at - b.at);
  let from = 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i].uptimeS < sorted[i - 1].uptimeS) from = i;
  return sorted.slice(from).filter((s) => s.uptimeS >= WARM_UP_MINUTES * 60);
}
// The samples of the last `minutes`, or null when the newest is old or too
// many are missing.
function lastMinutes<S extends { at: number }>(samples: S[], minutes: number, now: number): S[] | null {
  const newest = samples.at(-1);
  if (!newest || now - newest.at > FRESH_MS) return null;
  const found = samples.filter((s) => s.at > newest.at - minutes * MINUTE);
  return found.length >= Math.ceil(minutes * COVERAGE) ? found : null;
}

/* ---------- Memory ---------- */

// used: without the reclaimable file cache (modules/admin-console/ops-warnings-server.ts).
export type MemorySample = Sample & { used: number; limit: number };
export function memoryReading(all: MemorySample[], t: WarningThresholds, now: number): Reading {
  const samples = warmSamples(all.filter((s) => s.limit > 0));
  const recent = lastMinutes(samples, t.memoryMinutes, now);
  if (!recent) return unknown();
  const share = (s: MemorySample) => s.used / s.limit;
  const last = recent.at(-1)!;
  const current = median(recent.slice(-3).map(share));
  const facts: WarningFacts = { reason: "level", share: share(last), used: last.used, limit: last.limit };
  // Half an hour ago (three minutes to either side), after the warm-up.
  const before = samples.filter((s) => Math.abs(last.at - RISE_MINUTES * MINUTE - s.at) <= 3 * MINUTE);
  const base = before.length >= 3 ? median(before.map(share)) : null;
  const rising = base !== null && current >= base * (1 + t.memoryRiseShare) && current > t.memoryRiseFloorShare;
  if (recent.every((s) => share(s) > t.memoryCriticalShare)) return { known: true, level: "critical", clear: false, facts };
  if (recent.every((s) => share(s) > t.memoryWarnShare)) return { known: true, level: "warning", clear: false, facts };
  if (rising) return { known: true, level: "warning", clear: false, facts: { ...facts, reason: "rise", share: current, base: base!, minutes: RISE_MINUTES } };
  const calm = lastMinutes(samples, CLEAR_MINUTES, now);
  // The rise is over once memory is below its floor again, or has stayed
  // near what it was half an hour ago.
  const settled = current < t.memoryRiseFloorShare - 0.05 || (base !== null && current < base * (1 + t.memoryRiseShare / 2));
  return { known: true, level: null, clear: !!calm && settled && calm.every((s) => share(s) < t.memoryWarnShare - 0.05), facts };
}

/* ---------- Disk ---------- */

export type DiskSample = { at: number; total: number; free: number };
// Hours until the disk is full at the pace of the last three hours:
// Infinity where it does not fill up, null where it cannot be told.
// The three hours are cut into six half hours: at least four of them must
// use up space, and the pace is the lower middle one (never more than the
// average) – one big upload or a backup fills one or two of them only.
export function hoursUntilFull(all: DiskSample[]): number | null {
  const last = all.at(-1);
  if (!last) return null;
  // Another disk or a new size: what was before says nothing.
  let from = all.length - 1;
  while (from > 0 && Math.abs(all[from - 1].total - last.total) <= last.total * 0.001) from--;
  const samples = all.slice(from);
  if (from > 0 && last.at - samples[0].at < PACE_HOURS * 60 * MINUTE) return Infinity;
  const half = 30 * MINUTE;
  const marks: number[] = [];
  for (let i = PACE_HOURS * 2; i >= 0; i--) {
    const around = samples.filter((s) => Math.abs(last.at - i * half - s.at) <= 2 * MINUTE);
    if (around.length < 2) return null;
    marks.push(median(around.map((s) => s.free)));
  }
  const used = marks.slice(1).map((free, i) => marks[i] - free);
  // Below a thousandth of a percent of the disk it is the noise of logs.
  if (used.filter((u) => u > last.total * 1e-5).length < 4) return Infinity;
  const sorted = [...used].sort((a, b) => a - b);
  const pace = Math.min(sorted[2], used.reduce((a, b) => a + b, 0) / used.length);
  return pace > 0 ? marks.at(-1)! / (pace * 2) : Infinity;
}
export function diskReading(all: DiskSample[], t: WarningThresholds, now: number, activeReason?: string): Reading {
  const samples = [...all].sort((a, b) => a.at - b.at).filter((s) => s.total > 0);
  const recent = lastMinutes(samples, 5, now);
  if (!recent) return unknown();
  const last = recent.at(-1)!;
  const free = median(recent.slice(-3).map((s) => s.free));
  const share = free / last.total;
  const hours = hoursUntilFull(samples);
  const low = share < t.diskWarnShare || free < t.diskWarnGb * 1024 ** 3;
  const facts: WarningFacts = { reason: low ? "free" : "pace", free, total: last.total, share };
  // Named while it is worth knowing (a week), rounded to a tenth.
  if (hours !== null && hours <= 168) facts.hours = Math.max(0.1, Math.round(hours * 10) / 10);
  if (share < t.diskCriticalShare || (hours !== null && hours < t.diskCriticalHours)) return { known: true, level: "critical", clear: false, facts };
  if (low || (hours !== null && hours < t.diskWarnHours)) return { known: true, level: "warning", clear: false, facts };
  const calm = lastMinutes(samples, CLEAR_MINUTES, now);
  const roomy = !!calm && calm.every((s) => s.free / s.total >= t.diskWarnShare * 1.2 && s.free >= t.diskWarnGb * 1.2 * 1024 ** 3);
  // A warning about the pace does not end on a gap in the samples.
  const slow = hours === null ? activeReason !== "pace" : hours >= t.diskWarnHours * 1.5;
  return { known: true, level: null, clear: roomy && slow, facts };
}

/* ---------- CPU ---------- */

export type CpuSample = Sample & { share: number };
export function cpuReading(all: CpuSample[], t: WarningThresholds, now: number): Reading {
  const samples = warmSamples(all);
  const calm = lastMinutes(samples, CLEAR_MINUTES, now);
  const recent = lastMinutes(samples, t.cpuMinutes, now);
  const last = samples.at(-1);
  const facts: WarningFacts = last ? { share: Math.min(1, last.share), over: t.cpuShare, minutes: t.cpuMinutes } : {};
  if (recent?.every((s) => s.share > t.cpuShare)) return { known: true, level: "warning", clear: false, facts };
  if (!calm && !recent) return unknown();
  return { known: true, level: null, clear: !!calm && calm.every((s) => s.share < t.cpuShare - 0.1), facts };
}

/* ---------- Server errors ---------- */

// Requests per minute as counted by the usage statistics; a minute without
// a row had none. `uptimeS`: how long the server has been counting.
export type ErrorMinute = { at: number; requests: number; errors: number };
export function errorsReading(rows: ErrorMinute[], t: WarningThresholds, now: number, counting: boolean, uptimeS: number): Reading {
  if (!counting || uptimeS < Math.max(WARM_UP_MINUTES, t.errorsMinutes) * 60) return unknown();
  // Written once a minute: the last full minute is surely there.
  const end = Math.floor(now / MINUTE) * MINUTE - MINUTE;
  const sum = (minutes: number) => {
    const found = rows.filter((r) => r.at >= end - minutes * MINUTE && r.at < end);
    const errors = found.reduce((a, r) => a + r.errors, 0),
      requests = found.reduce((a, r) => a + r.requests, 0);
    return { errors, requests, share: requests ? errors / requests : 0 };
  };
  const recent = sum(t.errorsMinutes);
  const facts: WarningFacts = { ...recent, minutes: t.errorsMinutes };
  if (recent.errors >= t.errorsCount && recent.share > t.errorsShare) return { known: true, level: "warning", clear: false, facts };
  // Back to normal: twice as long with at most half of it.
  const long = sum(t.errorsMinutes * 2);
  return { known: true, level: null, clear: long.errors <= t.errorsCount / 2 || long.share <= t.errorsShare / 2, facts };
}

/* ---------- Queues ---------- */

// oldestAt: since when the oldest entry that should have gone is waiting;
// lastDoneAt: when the queue last got something through.
export type QueueState = { waiting: number; oldestAt: number | null; lastDoneAt: number | null };
export function queueReading(q: QueueState | null, t: WarningThresholds, now: number): Reading {
  if (!q) return unknown();
  // A long queue that moves is not stuck.
  const since = q.waiting && q.oldestAt !== null ? Math.max(q.oldestAt, q.lastDoneAt ?? 0) : null;
  const minutes = since === null ? 0 : Math.max(0, (now - since) / MINUTE);
  const facts: WarningFacts = { waiting: q.waiting, minutes: Math.floor(minutes) };
  if (minutes > t.queueMinutes) return { known: true, level: "warning", clear: false, facts };
  return { known: true, level: null, clear: minutes <= t.queueMinutes / 2, facts };
}

/* ---------- Services ---------- */

// The checks of one service, in this process's memory: since when it has
// failed or answered without interruption.
export type ServiceWatch = { ok: boolean; since: number; checks: number; at: number };
export function noteCheck(watch: ServiceWatch | null, ok: boolean, now: number): ServiceWatch {
  // Not checked for a while (paused, asleep): what was before is no run.
  if (!watch || watch.ok !== ok || now - watch.at > 5 * MINUTE) return { ok, since: now, checks: 1, at: now };
  return { ...watch, checks: watch.checks + 1, at: now };
}
export function serviceReading(watch: ServiceWatch, t: WarningThresholds, now: number): Reading {
  const minutes = (now - watch.since) / MINUTE;
  // Half a minute of slack: the checks are a timer's, not a clock's.
  const long = watch.checks >= 2 && minutes >= t.serviceMinutes - 0.5;
  return { known: true, level: !watch.ok && long ? "critical" : null, clear: watch.ok && long, facts: { minutes: Math.max(1, Math.round(minutes)) } };
}
