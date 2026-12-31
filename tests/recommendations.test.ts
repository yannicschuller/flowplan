// The recommendation rules (lib/recommendations.ts): pure functions of a
// snapshot – each one triggers, stays quiet, and its edge cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as r from "../lib/recommendations";
import { LOCALES, translate } from "../lib/i18n";
import { ensureCatalog } from "../lib/i18n-catalogs-server";
import type { DayLoad, RecommendationInput, Thresholds } from "../lib/recommendations";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 16, 12);
const T: Thresholds = { ...r.DEFAULT_THRESHOLDS };
const GB = 1024 ** 3;

const day = (i: number, over: Partial<DayLoad> = {}): DayLoad => ({
  day: Math.floor(NOW / DAY) * DAY - (6 - i) * DAY,
  cpuPeak: 0.3,
  memPeak: 0.5,
  cpuMean: 0.1,
  memMean: 0.45,
  rssFirst: 400e6,
  rssLast: 410e6,
  activePeak: 10,
  p95: 120,
  gaps: 0,
  minutes: 1440,
  ...over,
});
function input(over: Partial<RecommendationInput> = {}): RecommendationInput {
  return {
    now: NOW,
    days: [0, 1, 2, 3, 4, 5, 6].map((i) => day(i)),
    limits: { cpu: 2, cpuLimited: true, memory: 2 * GB, memoryLimited: true },
    disk: { total: 100 * GB, free: 60 * GB, growthPerDay: 0.1 * GB, uploads: 10 * GB, database: 1 * GB, trashedPages: 10, versions: 100 },
    database: { backend: "sqlite", commandP95: 80, transactionMaxSeconds: null },
    setup: { backup: { enabled: true, lastAt: NOW - DAY / 2, error: null }, litestream: false, mail: true, version: "0.9.8", latest: null, plainHttp: false, metricsToken: null },
    routes: [],
    searchBacklog: 0,
    live: { documents: 4, connections: 6, activeNow: 3 },
    ai: { enabled: true, p95: 3000, requests: 50, cost: [2, 1.8], tokens: [200_000, 180_000], currency: "EUR", topFeature: { feature: ["Schreiben", "Writing"], share: 0.4 }, },
    errors: { requests: 10_000, errors: 5, previous: { requests: 9000, errors: 4 } },
    statisticsOn: true,
    ...over,
  };
}
const days = (fn: (i: number) => Partial<DayLoad>) => [0, 1, 2, 3, 4, 5, 6].map((i) => day(i, fn(i)));

test("a healthy instance has no recommendations", () => {
  assert.deepEqual(r.evaluate(input()).map((x) => x.id), []);
});

test("scale-up: CPU near the limit at peak times on 3 of 7 days, not on 2", () => {
  const hot = r.scaleUp(input({ days: days((i) => (i >= 4 ? { cpuPeak: 0.92 } : {})) }), T)!;
  assert.equal(hot.id, "scale-up");
  assert.match(hot.reason[0], /CPU über 80 % des Limits an 3 der letzten 7 Tage zu Stoßzeiten/);
  assert.match(hot.reason[1], /^CPU above 80 % of the limit on 3 of the last 7 days/);
  assert.equal(hot.docs[1], "https://docs.flowplan.org/en/sizing");
  assert.equal(r.scaleUp(input({ days: days((i) => (i >= 5 ? { cpuPeak: 0.92 } : {})) }), T), null);
  // Exactly at the threshold counts.
  assert.ok(r.scaleUp(input({ days: days((i) => (i >= 4 ? { memPeak: 0.8 } : {})) }), T));
  // Days with less than an hour of samples do not count.
  assert.equal(r.scaleUp(input({ days: days((i) => (i >= 4 ? { cpuPeak: 0.95, minutes: 30 } : {})) }), T), null);
  // Many people: PostgreSQL and replicas (the Kubernetes page).
  const big = r.scaleUp(input({ days: days((i) => (i >= 4 ? { cpuPeak: 0.95, activePeak: 120 } : {})) }), T)!;
  assert.deepEqual(big.docs, ["https://docs.flowplan.org/kubernetes", "https://docs.flowplan.org/en/kubernetes"]);
  // A lower threshold of days set by an administrator.
  assert.ok(r.scaleUp(input({ days: days((i) => (i === 6 ? { cpuPeak: 0.95 } : {})) }), { ...T, highDays: 1 }));
});

test("scale-up: answers slower on the days with more people, together with some load", () => {
  const x = input({ days: days((i) => (i >= 4 ? { activePeak: 40, p95: 1500, cpuPeak: 0.85 } : { activePeak: 10, p95: 200 })) });
  const rec = r.scaleUp(x, T)!;
  assert.match(rec.reason[0], /langsamer \(p95 1,5 s statt 200 ms\)/);
  // Slower alone, without load near the limit: not a reason to scale.
  assert.equal(r.scaleUp(input({ days: days((i) => (i >= 4 ? { activePeak: 40, p95: 1500 } : { activePeak: 10, p95: 200 })) }), T), null);
});

test("over-provisioned: only with container limits, at least 3 full days, every day below", () => {
  const idle = days(() => ({ cpuPeak: 0.05, memPeak: 0.2 }));
  const rec = r.overProvisioned(input({ days: idle }), T)!;
  assert.match(rec.reason[0], /höchstens 5 % CPU und 20 % Arbeitsspeicher/);
  assert.equal(r.overProvisioned(input({ days: idle, limits: { cpu: 8, cpuLimited: false, memory: 16 * GB, memoryLimited: false } }), T), null);
  assert.equal(r.overProvisioned(input({ days: idle.slice(0, 2) }), T), null);
  assert.equal(r.overProvisioned(input({ days: idle.map((d, i) => (i === 3 ? { ...d, cpuPeak: 0.5 } : d)) }), T), null);
});

test("disk: full within the days left, or nearly full; nothing without numbers", () => {
  const soon = r.disk(input({ disk: { total: 100 * GB, free: 10 * GB, growthPerDay: 1 * GB, uploads: 50 * GB, database: 1 * GB, trashedPages: 5000, versions: 60_000 } }), T)!;
  assert.match(soon.reason[0], /in etwa 10 Tagen voll \(90 % belegt\)\. Uploads belegen 50 GB\. Es sind 60\.000 alte Versionen gespeichert\. Im Papierkorb liegen 5\.000 Seiten\./);
  assert.equal(soon.level, "info");
  assert.equal(r.disk(input({ disk: { ...input().disk, free: 5 * GB, growthPerDay: 1 * GB } }), T)!.level, "warn");
  assert.ok(r.disk(input({ disk: { ...input().disk, free: 12 * GB, growthPerDay: 0 } }), T));
  assert.equal(r.disk(input({ disk: { ...input().disk, free: 50 * GB, growthPerDay: -1 * GB } }), T), null);
  assert.equal(r.disk(input({ disk: { ...input().disk, total: null } }), T), null);
});

test("sqlite-postgres: many people at once on SQLite, slow changes, long locks; never on PostgreSQL", () => {
  assert.match(r.sqlitePostgres(input({ days: days((i) => (i === 6 ? { activePeak: 90 } : {})) }), T)!.reason[0], /^Bis zu 90 Personen sind gleichzeitig aktiv\./);
  assert.equal(r.sqlitePostgres(input({ days: days((i) => (i === 6 ? { activePeak: 90 } : {})), database: { backend: "postgres", commandP95: null, transactionMaxSeconds: null } }), T), null);
  assert.ok(r.sqlitePostgres(input({ database: { backend: "sqlite", commandP95: 80, transactionMaxSeconds: 3 } }), T));
  assert.equal(r.sqlitePostgres(input({ database: { backend: "sqlite", commandP95: 1500, transactionMaxSeconds: null } }), T), null);
  assert.ok(r.sqlitePostgres(input({ days: days(() => ({ activePeak: 40 })), database: { backend: "sqlite", commandP95: 1500, transactionMaxSeconds: null } }), T));
});

test("backup: none set up, failed, old; Litestream counts", () => {
  const setup = input().setup;
  assert.equal(r.backup(input({ setup: { ...setup, backup: { enabled: false, lastAt: null, error: null } } }), T)!.title[0], "Keine Sicherung eingerichtet");
  assert.equal(r.backup(input({ setup: { ...setup, litestream: true, backup: { enabled: false, lastAt: null, error: null } } }), T), null);
  assert.match(r.backup(input({ setup: { ...setup, backup: { enabled: true, lastAt: NOW - DAY, error: "disk full" } } }), T)!.reason[0], /disk full/);
  assert.match(r.backup(input({ setup: { ...setup, backup: { enabled: true, lastAt: NOW - 4 * DAY, error: null } } }), T)!.reason[0], /4 Tage alt/);
  assert.ok(r.backup(input({ setup: { ...setup, backup: { enabled: true, lastAt: null, error: null } } }), T));
  assert.equal(r.backup(input(), T), null);
});

test("setup: mail, update, https, weak metrics token", () => {
  const setup = input().setup;
  assert.ok(r.mail(input({ setup: { ...setup, mail: false } }), T));
  assert.equal(r.mail(input(), T), null);
  assert.equal(r.update(input({ setup: { ...setup, latest: "0.9.9" } }), T)!.level, "info");
  assert.equal(r.update(input({ setup: { ...setup, latest: "0.11.0" } }), T)!.level, "warn");
  assert.equal(r.update(input(), T), null);
  assert.ok(r.https(input({ setup: { ...setup, plainHttp: true } }), T));
  assert.match(r.metricsToken(input({ setup: { ...setup, metricsToken: "short" } }), T)!.reason[0], /nur 5 Zeichen/);
  assert.equal(r.metricsToken(input({ setup: { ...setup, metricsToken: "x".repeat(40) } }), T), null);
});

test("calls (#952): failed connections without TURN recommend a TURN server", () => {
  assert.equal(r.callsTurn(input(), T), null, "an older snapshot without calls");
  assert.equal(r.callsTurn(input({ calls: { turn: false, failed: 0 } }), T), null);
  assert.equal(r.callsTurn(input({ calls: { turn: true, failed: 9 } }), T), null, "TURN is there: nothing to set up");
  const rec = r.callsTurn(input({ calls: { turn: false, failed: 3 } }), T)!;
  assert.equal(rec.level, "warn");
  assert.equal(rec.group, "setup");
  assert.match(rec.reason[0], /3 Verbindungen/);
  assert.match(rec.action[1], /TURN_URLS and TURN_SECRET/);
  assert.deepEqual(rec.docs, ["https://docs.flowplan.org/calls", "https://docs.flowplan.org/en/calls"]);
});

test("calls through Google's STUN server: a hint while calls are on somewhere", () => {
  assert.equal(r.callsStun(input(), T), null, "an older snapshot without calls");
  assert.equal(r.callsStun(input({ calls: { turn: false, failed: 0, googleStun: true, on: false } }), T), null, "calls switched off everywhere");
  assert.equal(r.callsStun(input({ calls: { turn: false, failed: 0, googleStun: false, on: true } }), T), null, "own STUN/TURN, none or the media server");
  const rec = r.callsStun(input({ calls: { turn: false, failed: 0, googleStun: true, on: true } }), T)!;
  assert.equal(rec.id, "calls-stun");
  assert.equal(rec.level, "info");
  assert.equal(rec.group, "setup");
  assert.equal(rec.reason[0], "Calls nutzen Googles STUN-Server; dabei sieht Google die IP-Adressen der Teilnehmenden.");
  assert.match(rec.action[0], /Compose-Profil „calls“.*STUN_URLS=none/);
  assert.deepEqual(rec.docs, ["https://docs.flowplan.org/calls", "https://docs.flowplan.org/en/calls"]);
});

test("slow endpoints name the route, its numbers and a known cause", () => {
  const route = (name: string, p95: number, requests = 50) => ({ route: name, requests, errors: 0, totalMs: p95 * requests, avgMs: p95 / 2, p95 });
  const rec = r.slowEndpoints(input({ routes: [route("GET /api/databases/:id/rows", 5000), route("GET /api/pages/:id", 2500)] }), T)!;
  assert.match(rec.reason[0], /GET \/api\/databases\/:id\/rows braucht p95 5 s bei 50 Anfragen\. Der Grund ist meist eine sehr große Datenbankansicht.* Ein weiterer Endpunkt liegt über 2 s\.$/);
  assert.match(rec.reason[1], / One more endpoint is above 2 s\.$/);
  assert.match(r.slowEndpoints(input({ routes: [route("GET /api/search", 3000)], searchBacklog: 4000 }), T)!.reason[0], /Suchindex wird gerade neu aufgebaut \(4\.000 Einträge warten\)/);
  // Rarely used or fast: quiet.
  assert.equal(r.slowEndpoints(input({ routes: [route("GET /api/export", 9000, 3), route("GET /api/pages/:id", 300)] }), T), null);
  assert.equal(r.slowEndpoints(input({ routes: [route("GET /api/x", 7000)] }), T)!.level, "warn");
  // The AI provider's time is the AI latency rule's: no "slow endpoint".
  assert.equal(r.slowEndpoints(input({ routes: [route("POST /api/ai/write", 20000, 23)] }), T), null);
  const mixed = r.slowEndpoints(input({ routes: [route("POST /api/ai/write", 20000, 23), route("GET /api/pages/:id", 2500)] }), T)!;
  assert.match(mixed.reason[0], /^GET \/api\/pages\/:id braucht p95/);
  assert.doesNotMatch(mixed.reason[0], /KI|weitere/);
});

test("documents per person", () => {
  assert.match(r.documentsPerPerson(input({ live: { documents: 40, connections: 120, activeNow: 4 } }), T)!.reason[0], /40 Dokumente sind live geöffnet bei 4 aktiven Personen \(10 je Person, 120 Verbindungen\)/);
  assert.equal(r.documentsPerPerson(input({ live: { documents: 40, connections: 40, activeNow: 1 } }), T), null);
  assert.equal(r.documentsPerPerson(input({ live: { documents: 20, connections: 20, activeNow: 10 } }), T), null);
});

test("AI latency: only on enough comparable requests (#516)", () => {
  const ai = input().ai;
  // 60 slow chat requests: it fires and says which requests it counted.
  const slow = r.aiLatency(input({ ai: { ...ai, p95: 30_000, requests: 60 } }), T)!;
  assert.equal(slow.id, "ai-latency");
  assert.match(slow.reason[0], /brauchten p95 30 s \(60 Anfragen in den letzten 7 Tagen; Zusammenfassungen, Pläne und andere lange Aufgaben nicht mitgezählt\)/);
  assert.match(slow.reason[1], /^AI answers in the writing assistant, to questions, in databases and for handwriting took p95 30 s \(60 requests in the last 7 days;/);
  // 11 slow requests are no sample: their p95 is just the slowest one.
  assert.equal(r.aiLatency(input({ ai: { ...ai, p95: 30_000, requests: 11 } }), T), null);
  assert.equal(r.aiLatency(input({ ai: { ...ai, p95: 30_000, requests: 49 } }), T), null);
  assert.ok(r.aiLatency(input({ ai: { ...ai, p95: 30_000, requests: 50 } }), T));
  // The sample size is a threshold of its own.
  assert.ok(r.aiLatency(input({ ai: { ...ai, p95: 30_000, requests: 11 } }), { ...T, aiMinRequests: 10 }));
  // A p95 of about 12 s reads as 15 s (#516: the 10–30 s bucket is split) and does not fire at 20 s.
  assert.equal(r.aiLatency(input({ ai: { ...ai, p95: 15_000, requests: 60 } }), T), null);
  // Fast enough, off, or no timed request.
  assert.equal(r.aiLatency(input({ ai: { ...ai, p95: 19_000, requests: 500 } }), T), null);
  assert.equal(r.aiLatency(input({ ai: { ...ai, p95: 30_000, requests: 60, enabled: false } }), T), null);
  assert.equal(r.aiLatency(input({ ai: { ...ai, p95: null, requests: 0 } }), T), null);
  // Long-by-nature features are not compared.
  assert.deepEqual([...r.AI_LATENCY_FEATURES].sort(), ["ask", "database", "handwriting", "write"]);
  for (const long of ["actions", "summarize", "flashcards", "whiteboard", "workflows", "embeddings"]) assert.ok(!(r.AI_LATENCY_FEATURES as readonly string[]).includes(long));
});

test("AI costs: rising sharply, the feature using most; tokens when there are no prices", () => {
  const ai = input().ai;
  const rec = r.aiCosts(input({ ai: { ...ai, cost: [25, 10], topFeature: { feature: ["Fragen", "Questions"], share: 0.8 } } }), T)!;
  assert.match(rec.reason[0], /auf 25,00\s€ gestiegen \(das 2,5-Fache der 7 Tage davor\)\. „Fragen“ braucht 80 % davon\. Grenzen je Arbeitsbereich gibt es nicht\./);
  assert.equal(r.aiCosts(input({ ai: { ...ai, cost: [15, 10] } }), T), null);
  // Tiny sums are no trend.
  assert.equal(r.aiCosts(input({ ai: { ...ai, cost: [0.5, 0.1] } }), T), null);
  assert.ok(r.aiCosts(input({ ai: { ...ai, cost: [null, null], tokens: [900_000, 300_000] } }), T));
  assert.equal(r.aiCosts(input({ ai: { ...ai, cost: [null, null], tokens: [900_000, 0] } }), T), null);
});

test("memory growing without more people is a possible leak, with debug data; a restart or more people is not", () => {
  const leak = days((i) => ({ rssFirst: 300e6 + i * 80e6, rssLast: 380e6 + i * 80e6, activePeak: 10 }));
  const rec = r.memoryGrowth(input({ days: leak }), T)!;
  assert.match(rec.reason[0], /seit 7 Tagen immer mehr Arbeitsspeicher \(286 MB → 820 MB, \+187 %\)/);
  assert.equal((rec.debug!.rss as unknown[]).length, 7);
  assert.equal(r.memoryGrowth(input({ days: leak.map((d, i) => ({ ...d, activePeak: 10 + i * 30 })) }), T), null);
  assert.equal(r.memoryGrowth(input({ days: leak.map((d, i) => (i === 3 ? { ...d, gaps: 1 } : d)) }), T), null);
  assert.equal(r.memoryGrowth(input({ days: leak.map((d, i) => (i === 3 ? { ...d, rssLast: 200e6 } : d)) }), T), null);
});

test("error rate jump and restarts", () => {
  assert.match(r.errorJump(input({ errors: { requests: 10_000, errors: 400, previous: { requests: 10_000, errors: 20 } } }), T)!.reason[0], /^4 % der Anfragen/);
  assert.equal(r.errorJump(input({ errors: { requests: 10_000, errors: 400, previous: null } }), T), null);
  assert.equal(r.errorJump(input({ errors: { requests: 100, errors: 50, previous: { requests: 100, errors: 0 } } }), T), null);
  assert.equal(r.errorJump(input({ errors: { requests: 10_000, errors: 50, previous: { requests: 10_000, errors: 1 } } }), T), null);
  assert.ok(r.restarts(input({ days: days((i) => ({ gaps: i % 2 })) }), T));
  assert.equal(r.restarts(input({ days: days((i) => ({ gaps: i === 1 ? 2 : 0 })) }), T), null);
});

test("evaluate: rules switched off are skipped, warnings first; thresholds are clamped", () => {
  const x = input({ setup: { ...input().setup, mail: false, plainHttp: true } });
  assert.deepEqual(r.evaluate(x).map((y) => y.id), ["https", "mail"]);
  assert.deepEqual(r.evaluate(x, T, ["https"]).map((y) => y.id), ["mail"]);
  const clean = r.cleanThresholds({ cpuHigh: 5, highDays: 0, restarts: "x", unknown: 1 });
  assert.equal(clean.cpuHigh, 1);
  assert.equal(clean.highDays, 1);
  assert.equal(clean.restarts, r.DEFAULT_THRESHOLDS.restarts);
  assert.equal("unknown" in clean, false);
});

test("disk growth counts Flowplan's own data, not the disk's free space", () => {
  const day = 86_400_000;
  // Newest first: 82 MB in 7 days.
  const rows = [7, 3, 0].map((d) => ({ at: d * day, bytes: 149e6 - (7 - d) * (82e6 / 7) }));
  assert.equal(Math.round(r.dataGrowthPerDay(rows)!), Math.round(82e6 / 7));
  assert.equal(r.dataGrowthPerDay(rows.slice(0, 2)), null);
  assert.equal(r.dataGrowthPerDay([{ at: 1.5 * day, bytes: 2 }, { at: day, bytes: 1 }, { at: 0, bytes: 0 }]), null);
});

// #1989: every sentence is a text of the catalogues, so no language shows English.
test("every text of a recommendation is translated in every language", async () => {
  const base = input();
  const setup = base.setup;
  const route = (name: string) => ({ route: name, requests: 1234, p95: 7000 }) as unknown as RecommendationInput["routes"][number];
  const busy = days((i) => (i >= 4 ? { activePeak: 90, p95: 1500, cpuPeak: 0.85, memPeak: 0.9 } : { activePeak: 10, p95: 200 }));
  const cases: Partial<RecommendationInput>[] = [
    { days: busy },
    { days: busy.map((d) => ({ ...d, activePeak: d.activePeak! / 5 })) },
    { days: busy.map((d) => ({ ...d, activePeak: d.activePeak! / 5 })), limits: { ...base.limits, cpuLimited: false, memoryLimited: false } },
    { days: days(() => ({ cpuPeak: 0.05, memPeak: 0.2 })) },
    { disk: { total: 100 * GB, free: 10 * GB, growthPerDay: GB, uploads: 50 * GB, database: GB, trashedPages: 5000, versions: 60_000 } },
    { disk: { total: 100 * GB, free: 4 * GB, growthPerDay: null, uploads: null, database: GB, trashedPages: 0, versions: 0 } },
    { days: busy, database: { backend: "sqlite", commandP95: 1500, transactionMaxSeconds: 3 } },
    { setup: { ...setup, mail: false, plainHttp: true, metricsToken: "short", latest: "1.2.0", backup: { enabled: false, lastAt: null, error: null } } },
    { setup: { ...setup, backup: { enabled: true, lastAt: NOW, error: "disk full" } } },
    { setup: { ...setup, backup: { enabled: true, lastAt: null, error: null } } },
    { setup: { ...setup, backup: { enabled: true, lastAt: NOW - 9 * DAY, error: null } } },
    { calls: { turn: false, failed: 3, googleStun: true, on: true } },
    ...["GET /api/databases/:id/rows", "POST /api/export", "POST /api/import", "GET /(pages)", "GET /api/search", "GET /api/other"].map((name, i) => ({ routes: [route(name), ...Array.from({ length: i }, () => route("GET /api/x"))], searchBacklog: 4000 })),
    { live: { documents: 40, connections: 120, activeNow: 4 } },
    { ai: { ...base.ai, p95: 30_000, requests: 60, cost: [25, 10], topFeature: { feature: ["Fragen", "Questions"], share: 0.8 } } },
    { ai: { ...base.ai, cost: [null, null], tokens: [500_000, 100_000] } },
    { days: days((i) => ({ rssFirst: 300e6 + i * 80e6, rssLast: 380e6 + i * 80e6 })) },
    { errors: { requests: 10_000, errors: 400, previous: { requests: 10_000, errors: 20 } } },
    { days: days((i) => ({ gaps: i % 2 })) },
  ];
  const all = cases.flatMap((c) => r.evaluate(input(c)));
  assert.deepEqual([...new Set(all.map((x) => x.id))].sort(), [...r.RECOMMENDATION_IDS].sort(), "every rule is looked at");
  for (const locale of LOCALES) {
    if (locale === "de" || locale.startsWith("en")) continue;
    await ensureCatalog(locale);
    const t = translate(locale);
    for (const x of all) for (const [de, en] of [x.title, x.action, ...x.reasons]) if (!en.startsWith("Error: ")) assert.notEqual(t(de, en), en, `${locale}: ${en}`);
  }
});
