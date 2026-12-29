// When a warning about the server starts, gets worse, is repeated and ends
// (lib/ops-warnings-rules.ts, #1558): pure decisions over made-up samples.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cpuReading,
  diskReading,
  errorsReading,
  hoursUntilFull,
  memoryReading,
  nextStep,
  noteCheck,
  queueReading,
  REMIND_AFTER_MS,
  serviceReading,
  type CpuSample,
  type DiskSample,
  type MemorySample,
  type Reading,
  type ServiceWatch,
} from "../lib/ops-warnings-rules";
import { cleanWarningSettings, thresholdConflict, warningLine, warningText, WARNING_DEFAULTS as T, WARNING_LIMITS, WARNING_TRIGGERS } from "../lib/ops-warnings";

const MIN = 60_000,
  HOUR = 60 * MIN,
  GB = 1024 ** 3;
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
// One value per minute, the last one a minute ago; `up`: minutes the
// server had been running at the last one.
const memory = (shares: number[], up = 600, now = NOW): MemorySample[] =>
  shares.map((share, i) => ({ at: now - (shares.length - i) * MIN, uptimeS: (up - (shares.length - 1 - i)) * 60, used: share * GB, limit: GB }));
const cpu = (shares: number[], up = 600): CpuSample[] => shares.map((share, i) => ({ at: NOW - (shares.length - i) * MIN, uptimeS: (up - (shares.length - 1 - i)) * 60, share }));
const flat = (n: number, value: number) => Array.from({ length: n }, () => value);
const verdict = (r: Reading) => [r.known, r.level, r.clear];

test("a warning's course: start, critical once, reminder after a day, end", () => {
  const holds = (level: "warning" | "critical" | null, clear = false): Reading => ({ known: true, level, clear, facts: {} });
  assert.equal(nextStep(null, holds(null, true), NOW), null);
  assert.equal(nextStep(null, holds("warning"), NOW), "start");
  const active = { level: "warning" as const, since: NOW, notifiedAt: NOW };
  assert.equal(nextStep(active, holds("warning"), NOW + MIN), null);
  assert.equal(nextStep(active, holds("critical"), NOW + MIN), "critical");
  const worse = { ...active, level: "critical" as const, notifiedAt: NOW + MIN };
  // Back to a warning and critical again: nothing new.
  assert.equal(nextStep(worse, holds("warning"), NOW + 2 * MIN), null);
  assert.equal(nextStep(worse, holds("critical"), NOW + 3 * MIN), null);
  // Between the thresholds it goes on, and is repeated a day after the last message.
  assert.equal(nextStep(worse, holds(null), NOW + REMIND_AFTER_MS), null);
  assert.equal(nextStep(worse, holds(null), NOW + MIN + REMIND_AFTER_MS), "reminder");
  assert.equal(nextStep(worse, holds(null, true), NOW + MIN + REMIND_AFTER_MS), "end");
  // Without samples nothing happens, not even a reminder.
  assert.equal(nextStep(worse, { known: false, level: null, clear: true, facts: {} }, NOW + 3 * REMIND_AFTER_MS), null);
  assert.equal(nextStep(null, { known: false, level: "critical", clear: false, facts: {} }, NOW), null);
});

test("memory: below, warning, critical, hysteresis", () => {
  assert.deepEqual(verdict(memoryReading(memory(flat(40, 0.6)), T, NOW)), [true, null, true]);
  assert.deepEqual(verdict(memoryReading(memory([...flat(35, 0.8), ...flat(5, 0.92)]), T, NOW)), [true, "warning", false]);
  // One of the five minutes below: not yet.
  assert.equal(memoryReading(memory([...flat(35, 0.8), 0.92, 0.92, 0.89, 0.92, 0.92]), T, NOW).level, null);
  assert.equal(memoryReading(memory([...flat(35, 0.8), ...flat(5, 0.97)]), T, NOW).level, "critical");
  // Exactly at the threshold is not above it.
  assert.equal(memoryReading(memory(flat(40, 0.9)), T, NOW).level, null);
  // Just below the threshold: no all-clear; ten minutes well below: yes.
  assert.deepEqual(verdict(memoryReading(memory(flat(40, 0.88)), T, NOW)), [true, null, false]);
  assert.equal(memoryReading(memory([...flat(31, 0.92), ...flat(9, 0.8)]), T, NOW).clear, false);
  assert.equal(memoryReading(memory([...flat(30, 0.92), ...flat(10, 0.8)]), T, NOW).clear, true);
});

test("memory: a rise by half within 30 minutes, above 70 % only", () => {
  const rise = memoryReading(memory([...flat(8, 0.45), ...Array.from({ length: 30 }, (_, i) => 0.45 + (i * 0.3) / 29)]), T, NOW);
  assert.equal(rise.level, "warning");
  assert.equal(rise.facts.reason, "rise");
  assert.ok(Math.abs(Number(rise.facts.base) - 0.45) < 0.02);
  // The same factor on a low level says nothing.
  assert.equal(memoryReading(memory([...flat(10, 0.2), ...flat(28, 0.6)]), T, NOW).level, null);
  // One minute's spike is not a rise.
  assert.equal(memoryReading(memory([...flat(39, 0.45), 0.8]), T, NOW).level, null);
  // It stays on the new level: over half an hour later the rise is over.
  assert.deepEqual(verdict(memoryReading(memory(flat(45, 0.75)), T, NOW)), [true, null, true]);
});

test("memory: gaps, a stopped sampler and a fresh start decide nothing", () => {
  assert.equal(memoryReading([], T, NOW).known, false);
  // The newest sample is ten minutes old.
  assert.equal(memoryReading(memory(flat(40, 0.97), 600, NOW - 10 * MIN), T, NOW).known, false);
  // Two of the last five minutes missing; one missing is fine.
  const list = memory(flat(40, 0.97));
  assert.equal(memoryReading(list.filter((_, i) => i !== 36 && i !== 38), T, NOW).known, false);
  assert.equal(memoryReading(list.filter((_, i) => i !== 37), T, NOW).level, "critical");
  // Started eight minutes ago: the warm-up counts for nothing …
  assert.equal(memoryReading(memory(flat(8, 0.97), 8), T, NOW).known, false);
  // … neither does what grows from it (no base for the rise yet).
  assert.equal(memoryReading(memory(Array.from({ length: 30 }, (_, i) => Math.min(0.8, 0.2 + i * 0.05)), 30), T, NOW).level, null);
  // Before the restart it was full: that does not count afterwards.
  const before = memory(flat(30, 0.97), 600, NOW - 8 * MIN);
  assert.equal(memoryReading([...before, ...memory(flat(8, 0.3), 8)], T, NOW).known, false);
});

const disk = (free: (minutesAgo: number) => number, total = 100 * GB, minutes = 190): DiskSample[] =>
  Array.from({ length: minutes }, (_, i) => ({ at: NOW - (minutes - i) * MIN, total, free: free(minutes - i) }));

test("disk: free share and gigabytes, critical, hysteresis", () => {
  assert.deepEqual(verdict(diskReading(disk(() => 40 * GB), T, NOW)), [true, null, true]);
  assert.equal(diskReading(disk(() => 9 * GB), T, NOW).level, "warning");
  assert.equal(diskReading(disk(() => 4 * GB), T, NOW).level, "critical");
  // 2 GB on a small disk: 15 % free and still a warning.
  assert.equal(diskReading(disk(() => 1.5 * GB, 10 * GB), T, NOW).level, "warning");
  // Between 10 and 12 %: no all-clear yet.
  assert.deepEqual(verdict(diskReading(disk(() => 11 * GB), T, NOW)), [true, null, false]);
  assert.equal(diskReading(disk((ago) => (ago > 9 ? 9 : 30) * GB), T, NOW).clear, false);
  assert.equal(diskReading(disk((ago) => (ago > 10 ? 9 : 30) * GB), T, NOW).clear, true);
  // Known as soon as there are five minutes, without a pace.
  assert.equal(diskReading(disk(() => 9 * GB, 100 * GB, 6), T, NOW).level, "warning");
  assert.equal(diskReading([], T, NOW).known, false);
});

test("disk: the pace – steady growth warns, one upload does not", () => {
  // 2 GB an hour, 40 GB left: 20 hours.
  const steady = diskReading(disk((ago) => 40 * GB + (ago / 60) * 2 * GB), T, NOW);
  assert.equal(steady.level, "warning");
  assert.equal(steady.facts.reason, "pace");
  assert.ok(Math.abs(Number(steady.facts.hours) - 20) < 0.5, String(steady.facts.hours));
  // 10 GB an hour, 40 GB left: 4 hours – critical.
  assert.equal(diskReading(disk((ago) => 40 * GB + (ago / 60) * 10 * GB), T, NOW).level, "critical");
  // 30 GB at once twenty minutes ago.
  const upload = disk((ago) => (ago > 20 ? 70 : 40) * GB);
  assert.equal(hoursUntilFull(upload), Infinity);
  assert.equal(diskReading(upload, T, NOW).level, null);
  // An upload on top of a slow growth: the slow pace counts.
  const both = hoursUntilFull(disk((ago) => (ago > 20 ? 70 : 40) * GB + (ago / 60) * 0.5 * GB))!;
  assert.ok(both > 70 && both < 90, String(both));
  // The noise of logs on a large disk.
  assert.equal(hoursUntilFull(disk((ago) => 40 * GB + ago * 10_000)), Infinity);
});

test("disk: too short a history or a gap gives no pace; a new size starts over", () => {
  assert.equal(hoursUntilFull(disk((ago) => 40 * GB + (ago / 60) * 10 * GB, 100 * GB, 120)), null);
  const gap = disk((ago) => 40 * GB + (ago / 60) * 10 * GB).filter((s) => Math.abs(NOW - s.at - 60 * MIN) > 10 * MIN);
  assert.equal(hoursUntilFull(gap), null);
  // … and a warning about the pace does not end on the gap, one about the free space does.
  assert.equal(diskReading(gap, T, NOW, "pace").clear, false);
  assert.equal(diskReading(gap, T, NOW, "free").clear, true);
  const enlarged = [...disk((ago) => 5 * GB + (ago / 60) * GB, 50 * GB).slice(0, -30), ...disk(() => 60 * GB, 100 * GB, 30)];
  assert.equal(hoursUntilFull(enlarged), Infinity);
  assert.equal(diskReading(enlarged, T, NOW, "pace").clear, true);
});

test("CPU: 15 minutes above 90 %, hysteresis, gaps, warm-up", () => {
  assert.equal(cpuReading(cpu([...flat(10, 0.3), ...flat(15, 0.95)]), T, NOW).level, "warning");
  assert.equal(cpuReading(cpu([...flat(11, 0.3), ...flat(14, 0.95)]), T, NOW).level, null);
  assert.deepEqual(verdict(cpuReading(cpu(flat(25, 0.85)), T, NOW)), [true, null, false]);
  assert.deepEqual(verdict(cpuReading(cpu([...flat(15, 0.95), ...flat(10, 0.5)]), T, NOW)), [true, null, true]);
  assert.equal(cpuReading(cpu([...flat(16, 0.95), ...flat(9, 0.5)]), T, NOW).clear, false);
  // Starting up: 20 minutes at full load, ten of them the warm-up.
  assert.equal(cpuReading(cpu(flat(20, 1), 20), T, NOW).level, null);
  assert.equal(cpuReading(cpu(flat(6, 1), 6), T, NOW).known, false);
  assert.equal(cpuReading(cpu(flat(25, 0.95)).filter((_, i) => i % 2), T, NOW).known, false);
  assert.equal(cpuReading([], T, NOW).known, false);
});

const errors = (perMinute: number[], requests = 20) => perMinute.map((e, i) => ({ at: NOW - (perMinute.length + 1 - i) * MIN, requests, errors: e }));
test("server errors: count and share, hysteresis, statistics off, warm-up", () => {
  assert.equal(errorsReading(errors(flat(10, 2)), T, NOW, true, 99_999).level, "warning");
  // 19 errors, or 20 among a thousand requests: no.
  assert.equal(errorsReading(errors([1, ...flat(9, 2)]), T, NOW, true, 99_999).level, null);
  assert.equal(errorsReading(errors(flat(10, 2), 100), T, NOW, true, 99_999).level, null);
  // The errors are eleven minutes old: over the window, not yet over.
  const older = errorsReading(errors([20, ...flat(10, 0)]), T, NOW, true, 99_999);
  assert.deepEqual([older.level, older.clear], [null, false]);
  assert.equal(errorsReading(errors([20, ...flat(20, 0)]), T, NOW, true, 99_999).clear, true);
  assert.equal(errorsReading([], T, NOW, true, 99_999).clear, true);
  assert.equal(errorsReading(errors(flat(10, 9)), T, NOW, false, 99_999).known, false);
  assert.equal(errorsReading(errors(flat(10, 9)), T, NOW, true, 9 * 60).known, false);
});

test("queues: stuck when nothing gets through, not when they are long", () => {
  const q = (waiting: number, oldest: number | null, done: number | null) => queueReading({ waiting, oldestAt: oldest === null ? null : NOW - oldest * MIN, lastDoneAt: done === null ? null : NOW - done * MIN }, T, NOW);
  assert.deepEqual(verdict(q(0, null, null)), [true, null, true]);
  assert.equal(q(3, 31, null).level, "warning");
  assert.equal(q(3, 30, null).level, null);
  // The oldest waits for hours, the queue moves.
  assert.deepEqual(verdict(q(900, 300, 1)), [true, null, true]);
  assert.equal(q(900, 300, 45).level, "warning");
  // Hysteresis: half the time.
  assert.equal(q(3, 20, null).clear, false);
  assert.equal(q(3, 15, null).clear, true);
  assert.equal(queueReading(null, T, NOW).known, false);
});

test("services: several failing checks in a row, several good ones to end", () => {
  let w: ServiceWatch | null = null;
  const run = (ok: boolean, minute: number) => {
    w = noteCheck(w, ok, NOW + minute * MIN);
    return serviceReading(w, T, NOW + minute * MIN);
  };
  assert.deepEqual(verdict(run(false, 0)), [true, null, false]);
  assert.equal(run(false, 1).level, null);
  // One good answer starts the count again.
  assert.deepEqual(verdict(run(true, 2)), [true, null, false]);
  assert.equal(run(false, 3).level, null);
  assert.equal(run(false, 5).level, null);
  assert.equal(run(false, 6).level, "critical");
  assert.equal(run(true, 7).clear, false);
  assert.equal(run(true, 10).clear, true);
  // Not checked for half an hour: no run of failures over the gap.
  run(false, 11);
  assert.equal(run(false, 41).level, null);
});

test("settings: defaults, bounds, contradictions, unknown keys", () => {
  assert.deepEqual(cleanWarningSettings(null), { off: [], thresholds: T });
  for (const [key, [min, max]] of Object.entries(WARNING_LIMITS)) assert.ok(min <= T[key as keyof typeof T] && T[key as keyof typeof T] <= max, key);
  const s = cleanWarningSettings({ off: ["cpu", "nonsense"], thresholds: { cpuShare: 7, cpuMinutes: 12.4, memoryMinutes: "x", hidden: 1, diskWarnGb: 0 } });
  assert.deepEqual(s.off, ["cpu"]);
  assert.equal(s.thresholds.cpuShare, 0.99);
  assert.equal(s.thresholds.cpuMinutes, 12);
  assert.equal(s.thresholds.memoryMinutes, T.memoryMinutes);
  assert.equal(s.thresholds.diskWarnGb, 0);
  assert.ok(!("hidden" in s.thresholds));
  assert.equal(cleanWarningSettings({ thresholds: { memoryWarnShare: 0.97 } }).thresholds.memoryWarnShare, T.memoryWarnShare);
  assert.equal(thresholdConflict({ ...T, memoryWarnShare: 0.97 }), "memory");
  assert.equal(thresholdConflict({ ...T, diskCriticalShare: 0.2 }), "disk");
  assert.equal(thresholdConflict({ ...T, diskWarnHours: 3 }), "diskHours");
  assert.equal(thresholdConflict(T), null);
});

test("the words: numbers, what to do next, about when the disk is full", () => {
  const en = (_: string, text: string) => text;
  const line = (p: Record<string, unknown>) => warningLine(p, en, "en-GB");
  assert.equal(
    line({ trigger: "disk", level: "critical", state: "start", reason: "pace", free: 40 * GB, total: 100 * GB, share: 0.4, hours: 4 }),
    "Disk almost full: 40 GB of 100 GB left (40 %). At this pace full in about 4 hours. Clear out old backups and files, or enlarge the disk.",
  );
  assert.equal(
    line({ trigger: "memory", level: "warning", state: "reminder", reason: "level", share: 0.923, used: 1.8 * GB, limit: 2 * GB, lasting: 1440, host: "web-2" }),
    "Memory is running low (web-2): Ongoing for 24 hours. 92 % in use (1.8 GB of 2 GB). Check what uses the memory, or raise the limit.",
  );
  assert.equal(line({ trigger: "services", service: "database", level: "critical", state: "end", minutes: 12 }), "All clear: database reachable again. The disruption lasted about 12 minutes.");
  for (const cause of ["timeout", "http", "dns", "refused", "tls", "network"])
    assert.notEqual(line({ trigger: "services", service: "s3", state: "start", minutes: 3, cause, status: 503 }), line({ trigger: "services", service: "s3", state: "start", minutes: 3 }), cause);
  for (const trigger of WARNING_TRIGGERS)
    for (const state of ["start", "critical", "reminder", "end"]) {
      const text = warningText({ trigger, state, level: "critical", queue: "mail", service: "s3", minutes: 3, lasting: 9, share: 0.5 }, (de) => de, "de-DE")!;
      assert.ok(text.title && text.detail, `${trigger} ${state}`);
      assert.doesNotMatch(text.title + text.detail, /undefined|NaN/);
    }
  assert.equal(warningText({ trigger: "other" }, en, "en-GB"), null);
});
