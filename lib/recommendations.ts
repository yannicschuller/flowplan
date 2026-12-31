// Recommendations for the administration, derived from the measurements
// (lib/server-metrics.ts, lib/metrics.ts, lib/ai-statistics.ts) and the
// setup: each rule is a pure function of a snapshot of those numbers and
// the thresholds, and says why in a sentence built from the numbers, with
// a page of the documentation. Gathering the snapshot, caching (at most
// every 15 minutes) and what administrators hid or postponed live in
// lib/recommendations-data.ts; this file does no I/O, so every rule is
// tested on its own (tests/recommendations.test.ts).
//
// Texts are German and English side by side ([de, en]) from say(de, en),
// whose English is a key of the catalogues (scripts/i18n.mjs): the browser
// translates each sentence as a whole (t(de, en), numbers as {0}, {1} …).
import type { RouteStat } from "./metrics";

const DAY = 86_400_000;

export const RECOMMENDATION_IDS = [
  "scale-up",
  "over-provisioned",
  "disk",
  "sqlite-postgres",
  "backup",
  "mail",
  "update",
  "https",
  "metrics-token",
  "calls-turn",
  "calls-stun",
  "slow-endpoints",
  "documents-per-person",
  "ai-latency",
  "ai-costs",
  "memory-growth",
  "error-jump",
  "restarts",
] as const;
export type RecommendationId = (typeof RECOMMENDATION_IDS)[number];
export type RecommendationGroup = "load" | "setup" | "performance" | "ai" | "anomaly";
export const RECOMMENDATION_GROUP: Record<RecommendationId, RecommendationGroup> = {
  "scale-up": "load",
  "over-provisioned": "load",
  disk: "load",
  "sqlite-postgres": "load",
  backup: "setup",
  mail: "setup",
  update: "setup",
  https: "setup",
  "metrics-token": "setup",
  "calls-turn": "setup",
  "calls-stun": "setup",
  "slow-endpoints": "performance",
  "documents-per-person": "performance",
  "ai-latency": "performance",
  "ai-costs": "ai",
  "memory-growth": "anomaly",
  "error-jump": "anomaly",
  restarts: "anomaly",
};

// Defaults; administrators change them under Überwachung → Empfehlungen.
export const DEFAULT_THRESHOLDS = {
  // Share of the limit at the busy time of a day (p95 of its minutes) …
  cpuHigh: 0.8,
  memHigh: 0.8,
  // … on at least this many of the last 7 days.
  highDays: 3,
  // Over-provisioned: below these at the busy time on every day (at least 3 days).
  cpuLow: 0.15,
  memLow: 0.4,
  // The disk: full within this many days, or used to this share.
  diskDaysLeft: 30,
  diskUsed: 0.85,
  // SQLite: from this many people active at once.
  sqliteActive: 75,
  // The last backup older than this.
  backupAgeDays: 3,
  // An endpoint slower than this (p95) with at least 20 requests a day.
  slowRouteMs: 2000,
  // Live documents per active person.
  documentsPerPerson: 8,
  // AI answers slower than this (p95 of the comparable requests of the
  // last 7 days, AI_LATENCY_FEATURES) …
  aiP95Ms: 20_000,
  // … with at least this many of them: the p95 of a handful of requests is
  // just the slowest one.
  aiMinRequests: 50,
  // AI cost (or tokens) of the last 7 days to the 7 before.
  aiGrowth: 2,
  // One feature's share of the AI tokens.
  aiFeatureShare: 0.7,
  // Process memory growing by this share over the days while people do not.
  memGrowth: 0.5,
  // 5xx rate of the last 24 h to the 24 h before (and at least 1 %).
  errorJump: 3,
  // Restarts (gaps in the samples) within 7 days.
  restarts: 3,
} as const;
export type Thresholds = { -readonly [K in keyof typeof DEFAULT_THRESHOLDS]: number };
export const THRESHOLD_LIMITS: Record<keyof Thresholds, [number, number]> = {
  cpuHigh: [0.3, 1],
  memHigh: [0.3, 1],
  highDays: [1, 7],
  cpuLow: [0, 0.5],
  memLow: [0, 0.8],
  diskDaysLeft: [1, 365],
  diskUsed: [0.5, 0.99],
  sqliteActive: [5, 10_000],
  backupAgeDays: [1, 60],
  slowRouteMs: [100, 60_000],
  documentsPerPerson: [1, 100],
  aiP95Ms: [1000, 300_000],
  aiMinRequests: [10, 100_000],
  aiGrowth: [1.1, 20],
  aiFeatureShare: [0.3, 1],
  memGrowth: [0.1, 5],
  errorJump: [1.5, 50],
  restarts: [1, 50],
};
export function cleanThresholds(raw: unknown): Thresholds {
  const out = { ...DEFAULT_THRESHOLDS } as Thresholds;
  if (raw && typeof raw === "object")
    for (const key of Object.keys(DEFAULT_THRESHOLDS) as (keyof Thresholds)[]) {
      const v = Number((raw as Record<string, unknown>)[key]);
      const [min, max] = THRESHOLD_LIMITS[key];
      if (Number.isFinite(v)) out[key] = Math.min(max, Math.max(min, v));
    }
  return out;
}

/* ---------- The snapshot the rules read ---------- */

export type DayLoad = {
  day: number;
  // Shares of the limit at the busy time (p95 of the day's minutes).
  cpuPeak: number;
  memPeak: number;
  cpuMean: number;
  memMean: number;
  // The process's memory at the start and end of the day.
  rssFirst: number;
  rssLast: number;
  // Most people active at once (null: statistics off).
  activePeak: number | null;
  // p95 of the day's requests (ms), null without requests.
  p95: number | null;
  // Gaps of more than 5 minutes in the samples (restarts, outages).
  gaps: number;
  minutes: number;
};
export type RecommendationInput = {
  now: number;
  days: DayLoad[];
  limits: { cpu: number; cpuLimited: boolean; memory: number; memoryLimited: boolean };
  disk: { total: number | null; free: number | null; growthPerDay: number | null /* Flowplan's own data, bytes a day */; uploads: number | null; database: number | null; trashedPages: number; versions: number };
  database: { backend: "sqlite" | "postgres"; commandP95: number | null; transactionMaxSeconds: number | null };
  setup: {
    backup: { enabled: boolean; lastAt: number | null; error: string | null };
    litestream: boolean;
    mail: boolean;
    version: string | null;
    latest: string | null;
    plainHttp: boolean;
    metricsToken: string | null;
  };
  // Calls without a media server (#952): whether a TURN server is set
  // (TURN_URLS and TURN_SECRET) and how many connections of calls did not
  // come about in the last 7 days (lib/calls/failures.ts). Optional: older
  // snapshots have none. `googleStun`: calls reach Google's STUN server
  // (no STUN or TURN of the instance, no media server, lib/calls/turn.ts);
  // `on`: calls are switched on in at least one workspace.
  calls?: { turn: boolean; failed: number; googleStun?: boolean; on?: boolean };
  routes: RouteStat[];
  searchBacklog: number;
  live: { documents: number; connections: number; activeNow: number };
  ai: {
    enabled: boolean;
    // Response time (p95) and count of the timed requests of the
    // AI_LATENCY_FEATURES over the last 7 days – the same requests.
    p95: number | null;
    requests: number;
    // The last 7 days and the 7 before: cost (null without prices) and tokens.
    cost: [number | null, number | null];
    tokens: [number, number];
    currency: string;
    topFeature: { feature: [string, string]; share: number } | null;
  };
  errors: { requests: number; errors: number; previous: { requests: number; errors: number } | null };
  statisticsOn: boolean;
};

// A sentence in German and English, and a name in it that is translated too.
export type Sentence = [de: string, en: string, name?: [string, string]];
export type Recommendation = {
  id: RecommendationId;
  group: RecommendationGroup;
  level: "warn" | "info";
  title: [string, string];
  // The whole reason, and its sentences: each is translated on its own.
  reason: [string, string];
  reasons: Sentence[];
  action: [string, string];
  // A page of docs.flowplan.org: German, English.
  docs: [string, string];
  // For a bug report (anomalies): numbers only.
  debug?: Record<string, unknown>;
};

/* ---------- Wording ---------- */

const DOCS = "https://docs.flowplan.org";
const docs = (slug: string): [string, string] => [`${DOCS}/${slug}`, `${DOCS}/en/${slug}`];
const n = (v: number, digits = 0): [string, string] => [v.toLocaleString("de-DE", { maximumFractionDigits: digits }), v.toLocaleString("en-US", { maximumFractionDigits: digits })];
const pct = (share: number): [string, string] => {
  const [de, en] = n(share * 100, share < 0.1 ? 1 : 0);
  return [`${de} %`, `${en} %`];
};
const size = (bytes: number): [string, string] => {
  const units: [number, string][] = [
    [1024 ** 4, "TB"],
    [1024 ** 3, "GB"],
    [1024 ** 2, "MB"],
    [1024, "kB"],
  ];
  const [factor, unit] = units.find(([f]) => bytes >= f) || [1, "B"];
  const [de, en] = n(bytes / factor, bytes / factor < 10 ? 1 : 0);
  return [`${de} ${unit}`, `${en} ${unit}`];
};
const seconds = (ms: number): [string, string] => {
  if (ms < 1000) {
    const [de, en] = n(ms);
    return [`${de} ms`, `${en} ms`];
  }
  const [de, en] = n(ms / 1000, 1);
  return [`${de} s`, `${en} s`];
};
const money = (v: number, currency: string): [string, string] => {
  const f = (locale: string) => {
    try {
      return v.toLocaleString(locale, { style: "currency", currency, maximumFractionDigits: 2 });
    } catch {
      return `${v.toFixed(2)} ${currency}`;
    }
  };
  return [f("de-DE"), f("en-US")];
};
// A sentence from fixed text and numbers. The English (template) string is a
// catalogue key, so always write both out here, never put them together.
const say = (de: string, en: string): [string, string] => [de, en];

/* ---------- The rules ---------- */

type Rule = (x: RecommendationInput, t: Thresholds) => Recommendation | null;
const make = (id: RecommendationId, level: Recommendation["level"], title: [string, string], reason: [string, string] | Sentence[], action: [string, string], link: [string, string], debug?: Record<string, unknown>): Recommendation => {
  const reasons = typeof reason[0] === "string" ? [reason as [string, string]] : (reason as Sentence[]);
  return {
    id,
    group: RECOMMENDATION_GROUP[id],
    level,
    title,
    reason: [reasons.map((s) => s[0]).join(" "), reasons.map((s) => s[1]).join(" ")],
    reasons,
    action,
    docs: link,
    ...(debug ? { debug } : {}),
  };
};

// CPU or memory near the limit at peak times on several days, or answers
// getting slower on the days with more people.
export const scaleUp: Rule = (x, t) => {
  const days = x.days.filter((d) => d.minutes >= 60);
  const cpuDays = days.filter((d) => d.cpuPeak >= t.cpuHigh).length;
  const memDays = days.filter((d) => d.memPeak >= t.memHigh).length;
  const byPeople = days.filter((d) => d.activePeak !== null && d.p95 !== null).sort((a, b) => a.activePeak! - b.activePeak!);
  let slower: { ratio: number; few: number; many: number } | null = null;
  if (byPeople.length >= 4) {
    const half = Math.floor(byPeople.length / 2);
    const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
    const low = median(byPeople.slice(0, half).map((d) => d.p95!)),
      high = median(byPeople.slice(-half).map((d) => d.p95!));
    const peopleLow = median(byPeople.slice(0, half).map((d) => d.activePeak!)),
      peopleHigh = median(byPeople.slice(-half).map((d) => d.activePeak!));
    if (low > 0 && high / low >= 1.5 && high >= 500 && peopleHigh >= peopleLow * 1.3) slower = { ratio: high / low, few: low, many: high };
  }
  if (cpuDays < t.highDays && memDays < t.highDays && !(slower && (cpuDays || memDays))) return null;
  const reasons: Sentence[] = [];
  const high = [pct(t.cpuHigh), pct(t.memHigh)];
  if (cpuDays >= t.highDays || (slower && cpuDays))
    reasons.push(say(`CPU über ${high[0][0]} des Limits an ${cpuDays} der letzten ${days.length} Tage zu Stoßzeiten.`, `CPU above ${high[0][1]} of the limit on ${cpuDays} of the last ${days.length} days at peak times.`));
  if (memDays >= t.highDays || (slower && memDays)) reasons.push(say(`Arbeitsspeicher über ${high[1][0]} des Limits an ${memDays} der letzten ${days.length} Tage.`, `Memory above ${high[1][1]} of the limit on ${memDays} of the last ${days.length} days.`));
  if (slower) {
    const [many, few] = [seconds(slower.many), seconds(slower.few)];
    reasons.push(say(`An Tagen mit mehr Personen antwortet Flowplan langsamer (p95 ${many[0]} statt ${few[0]}).`, `On days with more people, Flowplan answers more slowly (p95 ${many[1]} instead of ${few[1]}).`));
  }
  const big = x.days.some((d) => (d.activePeak ?? 0) >= t.sqliteActive);
  return make(
    "scale-up",
    "warn",
    say("Mehr Leistung einplanen", "Plan for more capacity"),
    reasons,
    big
      ? say("Erhöhe das CPU- und Speicherlimit – bei dieser Größe lohnen sich PostgreSQL und mehrere Instanzen.", "Raise the CPU and memory limit – at this size PostgreSQL and several instances pay off.")
      : x.limits.cpuLimited || x.limits.memoryLimited
        ? say("Erhöhe das CPU- und Speicherlimit des Containers.", "Raise the container's CPU and memory limit.")
        : say("Gib dem Rechner mehr CPU und Arbeitsspeicher.", "Give the machine more CPU and memory."),
    big ? docs("kubernetes") : docs("sizing"),
  );
};

export const overProvisioned: Rule = (x, t) => {
  if (!x.limits.cpuLimited && !x.limits.memoryLimited) return null;
  const days = x.days.filter((d) => d.minutes >= 12 * 60);
  if (days.length < 3) return null;
  const cpu = Math.max(...days.map((d) => d.cpuPeak)),
    mem = Math.max(...days.map((d) => d.memPeak));
  if (cpu >= t.cpuLow || mem >= t.memLow) return null;
  const [peakCpu, peakMem] = [pct(cpu), pct(mem)];
  return make(
    "over-provisioned",
    "info",
    say("Limits sind großzügig", "Limits are generous"),
    say(`An ${days.length} Tagen höchstens ${peakCpu[0]} CPU und ${peakMem[0]} Arbeitsspeicher des Limits, auch zu Stoßzeiten.`, `On ${days.length} days at most ${peakCpu[1]} CPU and ${peakMem[1]} memory of the limit, at peak times too.`),
    say("Du kannst die Limits senken und Ressourcen sparen.", "You can lower the limits and save resources."),
    docs("sizing"),
  );
};

export const disk: Rule = (x, t) => {
  const { total, free, growthPerDay } = x.disk;
  if (!total || free === null) return null;
  const used = 1 - free / total;
  const daysLeft = growthPerDay && growthPerDay > 0 ? free / growthPerDay : null;
  const soon = daysLeft !== null && daysLeft <= t.diskDaysLeft;
  if (!soon && used < t.diskUsed) return null;
  const [share, room, grows, left] = [pct(used), size(free), size(growthPerDay ?? 0), n(Math.max(0, Math.floor(daysLeft ?? 0)))];
  const reasons: Sentence[] = [
    soon
      ? say(`Wachsen Flowplans Daten weiter um ${grows[0]} pro Tag, ist der Speicherplatz in etwa ${left[0]} Tagen voll (${share[0]} belegt).`, `If Flowplan's data keeps growing by ${grows[1]} a day, the disk is full in about ${left[1]} days (${share[1]} used).`)
      : say(`Der Speicherplatz ist zu ${share[0]} belegt (${room[0]} frei).`, `The disk is ${share[1]} used (${room[1]} free).`),
  ];
  const [uploads, versions, trashed] = [size(x.disk.uploads ?? 0), n(x.disk.versions), n(x.disk.trashedPages)];
  if (x.disk.uploads && x.disk.uploads > total * 0.3) reasons.push(say(`Uploads belegen ${uploads[0]}.`, `Uploads take ${uploads[1]}.`));
  if (x.disk.versions >= 50_000) reasons.push(say(`Es sind ${versions[0]} alte Versionen gespeichert.`, `${versions[1]} old versions are stored.`));
  if (x.disk.trashedPages >= 1000) reasons.push(say(`Im Papierkorb liegen ${trashed[0]} Seiten.`, `${trashed[1]} pages are in the trash.`));
  return make(
    "disk",
    soon && daysLeft! <= 7 ? "warn" : used >= 0.95 ? "warn" : "info",
    say("Speicherplatz wird knapp", "Disk space is running out"),
    reasons,
    say("Räum auf (Papierkorb, Versionen, große Uploads), vergrößere das Volume oder lagere Dateien auf S3 aus.", "Clean up (trash, versions, large uploads), grow the volume or move files to S3."),
    docs("configuration-storage"),
  );
};

export const sqlitePostgres: Rule = (x, t) => {
  if (x.database.backend !== "sqlite") return null;
  const peak = Math.max(0, ...x.days.map((d) => d.activePeak ?? 0));
  const slowWrites = x.database.commandP95 !== null && x.database.commandP95 >= 1000;
  const longLocks = x.database.transactionMaxSeconds !== null && x.database.transactionMaxSeconds >= 2;
  if (peak < t.sqliteActive && !(slowWrites && peak >= t.sqliteActive / 2) && !longLocks) return null;
  const reasons: Sentence[] = [];
  if (peak) reasons.push(say(`Bis zu ${n(peak)[0]} Personen sind gleichzeitig aktiv.`, `Up to ${n(peak)[1]} people are active at once.`));
  if (slowWrites) reasons.push(say(`Änderungen brauchen bis zu ${seconds(x.database.commandP95!)[0]} (p95).`, `Changes take up to ${seconds(x.database.commandP95!)[1]} (p95).`));
  if (longLocks) reasons.push(say(`Eine Schreibsperre von SQLite hielt ${seconds(x.database.transactionMaxSeconds! * 1000)[0]}.`, `A SQLite write lock was held for ${seconds(x.database.transactionMaxSeconds! * 1000)[1]}.`));
  reasons.push(say("SQLite lässt immer nur einen Schreibvorgang zu.", "SQLite allows only one write at a time."));
  return make(
    "sqlite-postgres",
    "info",
    say("Wechsel zu PostgreSQL erwägen", "Consider moving to PostgreSQL"),
    reasons,
    say("Mit PostgreSQL laufen Schreibvorgänge parallel, und später auch mehrere Instanzen.", "With PostgreSQL writes run in parallel, and later several instances too."),
    docs("postgresql"),
  );
};

export const backup: Rule = (x, t) => {
  const b = x.setup.backup;
  if (x.setup.litestream && b.enabled && !b.error) return null;
  if (!b.enabled && !x.setup.litestream)
    return make("backup", "warn", say("Keine Sicherung eingerichtet", "No backup set up"), say("Weder die geplante Sicherung noch Litestream ist eingeschaltet.", "Neither the scheduled backup nor Litestream is switched on."), say("Schalte die geplante Sicherung ein oder richte Litestream mit S3 ein.", "Switch on the scheduled backup or set up Litestream with S3."), docs("storage-and-backups"));
  if (!b.enabled) return null;
  const age = b.lastAt === null ? null : (x.now - b.lastAt) / DAY;
  if (b.error)
    return make("backup", "warn", say("Die letzte Sicherung ist fehlgeschlagen", "The last backup failed"), say(`Fehler: ${b.error.slice(0, 120)}`, `Error: ${b.error.slice(0, 120)}`), say("Prüf das Ziel der Sicherung und starte sie von Hand.", "Check the backup's target and start it by hand."), docs("storage-and-backups"));
  if (age === null || age >= t.backupAgeDays)
    return make(
      "backup",
      "warn",
      say("Sicherung ist alt", "Backup is old"),
      age === null ? say("Es gibt noch keine Sicherung.", "There is no backup yet.") : say(`Die letzte Sicherung ist ${n(Math.floor(age))[0]} Tage alt.`, `The last backup is ${n(Math.floor(age))[1]} days old.`),
      say("Prüf, ob die geplante Sicherung läuft.", "Check that the scheduled backup runs."),
      docs("storage-and-backups"),
    );
  return null;
};

export const mail: Rule = (x) =>
  x.setup.mail
    ? null
    : make("mail", "info", say("Kein E-Mail-Versand", "No e-mail delivery"), say("SMTP ist nicht eingerichtet: Einladungen, Passwort-Links und Warnungen gehen nicht per E-Mail raus.", "SMTP is not set up: invitations, password links and alerts are not sent by e-mail."), say("Trag einen SMTP-Server ein.", "Enter an SMTP server."), docs("configuration-integrations"));

export const update: Rule = (x) => {
  if (!x.setup.latest || !x.setup.version) return null;
  const [a, b] = [x.setup.version, x.setup.latest].map((v) => v.split(".").map(Number));
  const behind = (b[0] - a[0]) * 100 + (b[1] - a[1]);
  return make(
    "update",
    behind >= 2 ? "warn" : "info",
    say("Neue Version verfügbar", "New version available"),
    say(`Hier läuft ${x.setup.version}, aktuell ist ${x.setup.latest}.`, `This runs ${x.setup.version}, the current one is ${x.setup.latest}.`),
    say("Aktualisiere das Image – Sicherheitskorrekturen kommen nur mit neuen Versionen.", "Update the image – security fixes only come with new versions."),
    docs("operations"),
  );
};

export const https: Rule = (x) =>
  x.setup.plainHttp
    ? make("https", "warn", say("Ohne HTTPS erreichbar", "Reachable without HTTPS"), say("APP_URL ist eine http-Adresse: Passwörter gehen unverschlüsselt durchs Netz, Passkeys und die Apps funktionieren nicht.", "APP_URL is an http address: passwords cross the network unencrypted, passkeys and the apps do not work."), say("Setz einen Reverse Proxy mit TLS davor und stell APP_URL auf https.", "Put a reverse proxy with TLS in front and set APP_URL to https."), docs("coolify-and-proxy"))
    : null;

export const metricsToken: Rule = (x) =>
  x.setup.metricsToken !== null && x.setup.metricsToken.length < 24
    ? make("metrics-token", "warn", say("Schwacher Token für /api/metrics", "Weak token for /api/metrics"), say(`FLOWPLAN_METRICS_TOKEN hat nur ${x.setup.metricsToken.length} Zeichen.`, `FLOWPLAN_METRICS_TOKEN has only ${x.setup.metricsToken.length} characters.`), say("Nimm einen zufälligen Token mit mindestens 32 Zeichen.", "Use a random token of at least 32 characters."), docs("monitoring"))
    : null;

// Calls that could not connect, and no TURN server to relay: people
// behind strict firewalls cannot take part (#952). Flowplan itself never
// relays media.
export const callsTurn: Rule = (x) =>
  x.calls && !x.calls.turn && x.calls.failed > 0
    ? make(
        "calls-turn",
        "warn",
        say("Anrufe ohne TURN-Server", "Calls without a TURN server"),
        say(`In den letzten 7 Tagen kamen ${x.calls.failed} Verbindungen in Anrufen nicht zustande – meist hinter strengen Firewalls, die nur ein TURN-Server überbrückt.`, `In the last 7 days, ${x.calls.failed} connections in calls did not come about – mostly behind strict firewalls that only a TURN server bridges.`),
        say("Richte einen TURN-Server ein (coturn im Compose-Profil „calls“) und setz TURN_URLS und TURN_SECRET.", "Set up a TURN server (coturn in the Compose profile “calls”) and set TURN_URLS and TURN_SECRET."),
        docs("calls"),
        { failed: x.calls.failed },
      )
    : null;

// Calls that find each other through Google's STUN server: Google sees the
// IP addresses of the people calling. The default when the instance names
// no STUN or TURN server; STUN_URLS=none switches it off.
export const callsStun: Rule = (x) =>
  x.calls?.googleStun && x.calls.on
    ? make(
        "calls-stun",
        "info",
        say("Anrufe über Googles STUN-Server", "Calls through Google's STUN server"),
        say("Calls nutzen Googles STUN-Server; dabei sieht Google die IP-Adressen der Teilnehmenden.", "Calls use Google's STUN server; Google sees the IP addresses of the participants."),
        say("Richte einen eigenen TURN/STUN ein (Compose-Profil „calls“) oder schalte es mit STUN_URLS=none ab.", "Set up your own TURN/STUN (Compose profile “calls”) or switch it off with STUN_URLS=none."),
        docs("calls"),
      )
    : null;

// A known cause per kind of route, for the reason.
function routeCause(route: string, backlog: number): [string, string] | null {
  if (/\/search|search\./.test(route) && backlog >= 500) return say(`Der Suchindex wird gerade neu aufgebaut (${n(backlog)[0]} Einträge warten).`, `The search index is being rebuilt (${n(backlog)[1]} entries waiting).`);
  if (/rows|database|views|collection/.test(route)) return say("Der Grund ist meist eine sehr große Datenbankansicht (Filter, Gruppen oder Formeln über viele Einträge).", "The reason is usually a very large database view (filters, groups or formulas over many records).");
  if (/export|archive|backup/.test(route)) return say("Exporte und Sicherungen dauern bei großen Bereichen lange.", "Exports and backups take long for large spaces.");
  if (/import/.test(route)) return say("Der Grund ist ein großer Import.", "The reason is a large import.");
  if (/\(pages\)/.test(route)) return say("Gemessen ist das erste Laden der Seiten (Rendern auf dem Server).", "This is the first load of pages (rendering on the server).");
  return null;
}
// Requests to the AI provider are left out: their time is the model's,
// mostly streamed while the person already reads the answer, and the AI
// latency rule (aiLatency, #516) judges them with thresholds of its own.
const isAiRoute = (route: string) => /\/api\/ai\/|\bai\b|\bai\./.test(route);
export const slowEndpoints: Rule = (x, t) => {
  const slow = x.routes.filter((r) => !isAiRoute(r.route) && (r.p95 ?? 0) >= t.slowRouteMs && r.requests >= 20).sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0));
  if (!slow.length) return null;
  const top = slow[0];
  const cause = routeCause(top.route, x.searchBacklog);
  const [took, limit, more] = [seconds(top.p95!), n(t.slowRouteMs / 1000, 1), slow.length - 1];
  const reasons: Sentence[] = [say(`${top.route} braucht p95 ${took[0]} bei ${n(top.requests)[0]} Anfragen.`, `${top.route} takes p95 ${took[1]} over ${n(top.requests)[1]} requests.`)];
  if (cause) reasons.push(cause);
  if (more === 1) reasons.push(say(`Ein weiterer Endpunkt liegt über ${limit[0]} s.`, `One more endpoint is above ${limit[1]} s.`));
  else if (more) reasons.push(say(`${more} weitere Endpunkte liegen über ${limit[0]} s.`, `${more} more endpoints are above ${limit[1]} s.`));
  return make(
    "slow-endpoints",
    (top.p95 ?? 0) >= t.slowRouteMs * 3 ? "warn" : "info",
    say("Langsame Endpunkte", "Slow endpoints"),
    reasons,
    say("Sieh dir unter Überwachung → Server an, was die Zeit braucht.", "See under Monitoring → Server what takes the time."),
    docs("monitoring"),
  );
};

export const documentsPerPerson: Rule = (x, t) => {
  const people = x.live.activeNow;
  if (people < 2 || x.live.documents < 10) return null;
  const per = x.live.documents / people;
  if (per < t.documentsPerPerson) return null;
  return make(
    "documents-per-person",
    "info",
    say("Viele offene Dokumente je Person", "Many open documents per person"),
    say(
      `${n(x.live.documents)[0]} Dokumente sind live geöffnet bei ${n(people)[0]} aktiven Personen (${n(per, 1)[0]} je Person, ${n(x.live.connections)[0]} Verbindungen).`,
      `${n(x.live.documents)[1]} documents are open live with ${n(people)[1]} active people (${n(per, 1)[1]} per person, ${n(x.live.connections)[1]} connections).`,
    ),
    say("Jedes offene Dokument hält eine Verbindung und Speicher – viele Tabs mit Seiten sind der übliche Grund.", "Every open document holds a connection and memory – many tabs with pages are the usual reason."),
    docs("sizing"),
  );
};

// The features whose requests the AI latency rule compares (#516): one
// call that answers a person waiting for it, with a bounded answer – so a
// high p95 means the model or its server is slow. Left out, as long by
// nature: summaries (whole pages, documents, meetings, digests), "actions"
// (the multi-round plans of Ask AI and proposals from transcripts),
// flashcards (from PDFs), whiteboards (board summaries, diagrams),
// workflows (background runs) and embeddings (not timed).
export const AI_LATENCY_FEATURES = ["write", "ask", "database", "handwriting"] as const;

export const aiLatency: Rule = (x, t) => {
  if (!x.ai.enabled || x.ai.p95 === null || x.ai.requests < t.aiMinRequests || x.ai.p95 < t.aiP95Ms) return null;
  const [p95de, p95en] = seconds(x.ai.p95);
  const [countDe, countEn] = n(x.ai.requests);
  return make(
    "ai-latency",
    "info",
    say("KI antwortet langsam", "AI answers slowly"),
    say(
      `KI-Antworten im Schreibassistenten, auf Fragen, in Datenbanken und zu Handschrift brauchten p95 ${p95de} (${countDe} Anfragen in den letzten 7 Tagen; Zusammenfassungen, Pläne und andere lange Aufgaben nicht mitgezählt).`,
      `AI answers in the writing assistant, to questions, in databases and for handwriting took p95 ${p95en} (${countEn} requests in the last 7 days; summaries, plans and other long tasks not counted).`,
    ),
    say("Ein kleineres oder schnelleres Modell (oder mehr Leistung für Ollama) hilft.", "A smaller or faster model (or more power for Ollama) helps."),
    docs("ai"),
  );
};

export const aiCosts: Rule = (x, t) => {
  if (!x.ai.enabled) return null;
  const [costNow, costBefore] = x.ai.cost;
  const [tokNow, tokBefore] = x.ai.tokens;
  const reasons: Sentence[] = [];
  if (costNow !== null && costBefore !== null && costBefore > 0 && costNow / costBefore >= t.aiGrowth && costNow >= 1) {
    const [cost, times] = [money(costNow, x.ai.currency), n(costNow / costBefore, 1)];
    reasons.push(say(`Die Kosten der letzten 7 Tage sind auf ${cost[0]} gestiegen (das ${times[0]}-Fache der 7 Tage davor).`, `The cost of the last 7 days rose to ${cost[1]} (${times[1]} times the 7 days before).`));
  } else if (costNow === null && tokBefore > 0 && tokNow / tokBefore >= t.aiGrowth && tokNow >= 100_000) {
    const times = n(tokNow / tokBefore, 1);
    reasons.push(say(`Die Tokens der letzten 7 Tage sind auf das ${times[0]}-Fache gestiegen.`, `The tokens of the last 7 days rose to ${times[1]} times.`));
  }
  if (!reasons.length) return null;
  const top = x.ai.topFeature;
  if (top && top.share >= t.aiFeatureShare) reasons.push([...say(`„${top.feature[0]}“ braucht ${pct(top.share)[0]} davon.`, `“${top.feature[1]}” uses ${pct(top.share)[1]} of it.`), top.feature]);
  reasons.push(say("Grenzen je Arbeitsbereich gibt es nicht.", "There are no limits per workspace."));
  return make(
    "ai-costs",
    "warn",
    say("KI-Kosten steigen", "AI costs are rising"),
    reasons,
    say("Senk das Limit je Person und Stunde (FLOWPLAN_AI_REQUESTS_PER_HOUR), schalte die teuerste Funktion ab oder nimm ein günstigeres Modell.", "Lower the limit per person and hour (FLOWPLAN_AI_REQUESTS_PER_HOUR), switch off the most expensive feature or use a cheaper model."),
    docs("ai"),
  );
};

export const memoryGrowth: Rule = (x, t) => {
  const days = x.days.filter((d) => d.minutes >= 60);
  if (days.length < 3) return null;
  const first = days[0],
    last = days[days.length - 1];
  // Growing day after day (each day ends above the one before, give or take 5 %).
  const steady = days.every((d, i) => i === 0 || d.rssLast >= days[i - 1].rssLast * 0.95);
  const growth = first.rssFirst ? last.rssLast / first.rssFirst - 1 : 0;
  const peopleThen = first.activePeak ?? 0,
    peopleNow = last.activePeak ?? 0;
  const morePeople = peopleThen > 0 ? peopleNow / peopleThen - 1 : peopleNow > 0 ? 1 : 0;
  // A restart in between resets the memory: no steady growth then.
  if (!steady || growth < t.memGrowth || morePeople >= growth / 2 || days.some((d) => d.gaps > 0)) return null;
  const [from, to, plus] = [size(first.rssFirst), size(last.rssLast), pct(growth)];
  return make(
    "memory-growth",
    "warn",
    say("Arbeitsspeicher wächst ohne mehr Nutzung", "Memory grows without more use"),
    say(
      `Flowplan belegt seit ${days.length} Tagen immer mehr Arbeitsspeicher (${from[0]} → ${to[0]}, +${plus[0]}), die Zahl der Personen blieb gleich – vielleicht ein Speicherleck.`,
      `Flowplan has used more and more memory for ${days.length} days (${from[1]} → ${to[1]}, +${plus[1]}), while the number of people stayed the same – possibly a memory leak.`,
    ),
    say("Kopier die Debug-Daten in einen Fehlerbericht; ein Neustart gibt den Speicher bis dahin frei.", "Copy the debug data into a bug report; a restart frees the memory until then."),
    docs("monitoring"),
    { rss: days.map((d) => ({ day: new Date(d.day).toISOString().slice(0, 10), first: d.rssFirst, last: d.rssLast, activePeak: d.activePeak })) },
  );
};

export const errorJump: Rule = (x, t) => {
  const p = x.errors.previous;
  if (!p || x.errors.requests < 200) return null;
  const now = x.errors.errors / x.errors.requests;
  const before = p.requests ? p.errors / p.requests : 0;
  if (now < 0.01 || now < Math.max(before, 0.001) * t.errorJump) return null;
  return make(
    "error-jump",
    "warn",
    say("Fehlerquote gesprungen", "Error rate jumped"),
    say(`${pct(now)[0]} der Anfragen der letzten 24 Stunden endeten mit einem Serverfehler (5xx), am Tag davor ${pct(before)[0]}.`, `${pct(now)[1]} of the requests of the last 24 hours ended in a server error (5xx), the day before ${pct(before)[1]}.`),
    say("Sieh in die Ereignisse und das Log des Containers; die Debug-Daten helfen in einem Fehlerbericht.", "Check the events and the container's log; the debug data help in a bug report."),
    docs("monitoring"),
    { requests: x.errors.requests, errors: x.errors.errors, previous: p },
  );
};

export const restarts: Rule = (x, t) => {
  const count = x.days.reduce((a, d) => a + d.gaps, 0);
  if (count < t.restarts) return null;
  return make(
    "restarts",
    "warn",
    say("Häufige Neustarts", "Frequent restarts"),
    count === 1
      ? say("Flowplan war in den letzten 7 Tagen einmal für mehr als 5 Minuten weg (Neustarts oder Ausfälle).", "Flowplan was gone for more than 5 minutes once in the last 7 days (restarts or outages).")
      : say(`Flowplan war in den letzten 7 Tagen ${n(count)[0]} Mal für mehr als 5 Minuten weg (Neustarts oder Ausfälle).`, `Flowplan was gone for more than 5 minutes ${n(count)[1]} times in the last 7 days (restarts or outages).`),
    say("Prüf, ob der Container wegen zu wenig Arbeitsspeicher beendet wird (OOM); die Debug-Daten helfen in einem Fehlerbericht.", "Check whether the container is stopped for lack of memory (OOM); the debug data help in a bug report."),
    docs("monitoring"),
    { gaps: x.days.map((d) => ({ day: new Date(d.day).toISOString().slice(0, 10), gaps: d.gaps, memPeak: Math.round(d.memPeak * 100) / 100 })) },
  );
};

export const RULES: Record<RecommendationId, Rule> = {
  "scale-up": scaleUp,
  "over-provisioned": overProvisioned,
  disk,
  "sqlite-postgres": sqlitePostgres,
  backup,
  mail,
  update,
  https,
  "metrics-token": metricsToken,
  "calls-turn": callsTurn,
  "calls-stun": callsStun,
  "slow-endpoints": slowEndpoints,
  "documents-per-person": documentsPerPerson,
  "ai-latency": aiLatency,
  "ai-costs": aiCosts,
  "memory-growth": memoryGrowth,
  "error-jump": errorJump,
  restarts,
};

// Every rule that is not switched off, warnings first.
export function evaluate(input: RecommendationInput, thresholds: Thresholds = { ...DEFAULT_THRESHOLDS }, off: RecommendationId[] = []): Recommendation[] {
  const out: Recommendation[] = [];
  for (const id of RECOMMENDATION_IDS) {
    if (off.includes(id)) continue;
    try {
      const r = RULES[id](input, thresholds);
      if (r) out.push(r);
    } catch {
      // One rule's bad number never hides the others.
    }
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "warn" ? -1 : 1));
}

// Bytes per day between the oldest and the newest of the rows (newest first),
// over at least two days; null when there is too little history.
export function dataGrowthPerDay(rows: { at: number; bytes: number }[]): number | null {
  if (rows.length < 3) return null;
  const newest = rows[0],
    oldest = rows[rows.length - 1];
  const span = (newest.at - oldest.at) / 86_400_000;
  return span >= 2 ? (newest.bytes - oldest.bytes) / span : null;
}
