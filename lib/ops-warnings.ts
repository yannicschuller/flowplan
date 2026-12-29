// Proactive warnings to the instance's administrators (#1558): what is
// watched, the thresholds with their defaults and bounds, and the words of a
// warning. Client-safe: the settings (monitoring-warnings.tsx) and the inbox
// (lib/notification-display.ts) use it as well as the server. When a warning
// starts and ends is decided in lib/ops-warnings-rules.ts; the numbers, the
// stored state and the sending are in lib/ops-warnings-server.ts.

export const WARNING_TRIGGERS = ["memory", "disk", "cpu", "errors", "queues", "services"] as const;
export type WarningTrigger = (typeof WARNING_TRIGGERS)[number];
export type WarningLevel = "warning" | "critical";
export type WarningState = "start" | "critical" | "reminder" | "end";
export const WARNING_QUEUES = ["mail", "push", "webhooks", "ai"] as const;
export type WarningQueue = (typeof WARNING_QUEUES)[number];

// Shares are 0..1, the rest in the unit of the name.
export const WARNING_DEFAULTS = {
  memoryWarnShare: 0.9,
  memoryCriticalShare: 0.95,
  memoryMinutes: 5,
  // "Up by half within 30 minutes and above 70 %".
  memoryRiseShare: 0.5,
  memoryRiseFloorShare: 0.7,
  diskWarnShare: 0.1,
  diskWarnGb: 2,
  diskCriticalShare: 0.05,
  diskWarnHours: 24,
  diskCriticalHours: 6,
  cpuShare: 0.9,
  cpuMinutes: 15,
  errorsCount: 20,
  errorsShare: 0.05,
  errorsMinutes: 10,
  queueMinutes: 30,
  serviceMinutes: 3,
};
export type WarningThresholds = typeof WARNING_DEFAULTS;
export type WarningThreshold = keyof WarningThresholds;
export const WARNING_LIMITS: Record<WarningThreshold, [min: number, max: number]> = {
  memoryWarnShare: [0.5, 0.98],
  memoryCriticalShare: [0.6, 0.99],
  memoryMinutes: [3, 60],
  memoryRiseShare: [0.2, 3],
  memoryRiseFloorShare: [0.3, 0.95],
  diskWarnShare: [0.01, 0.5],
  diskWarnGb: [0, 1000],
  diskCriticalShare: [0.005, 0.4],
  diskWarnHours: [2, 720],
  diskCriticalHours: [1, 168],
  cpuShare: [0.5, 0.99],
  cpuMinutes: [5, 120],
  errorsCount: [5, 10_000],
  errorsShare: [0.005, 0.9],
  errorsMinutes: [5, 60],
  queueMinutes: [10, 1440],
  serviceMinutes: [2, 60],
};
export const isShareThreshold = (key: WarningThreshold) => key.endsWith("Share");
// Whole numbers only (minutes, hours, a count).
export const isWholeThreshold = (key: WarningThreshold) => /Minutes|Hours|Count/.test(key);
export const TRIGGER_THRESHOLDS: Record<WarningTrigger, readonly WarningThreshold[]> = {
  memory: ["memoryWarnShare", "memoryCriticalShare", "memoryMinutes", "memoryRiseShare", "memoryRiseFloorShare"],
  disk: ["diskWarnShare", "diskWarnGb", "diskCriticalShare", "diskWarnHours", "diskCriticalHours"],
  cpu: ["cpuShare", "cpuMinutes"],
  errors: ["errorsCount", "errorsShare", "errorsMinutes"],
  queues: ["queueMinutes"],
  services: ["serviceMinutes"],
};
// Pairs whose critical side must be the worse one.
export function thresholdConflict(t: WarningThresholds): "memory" | "disk" | "diskHours" | null {
  if (t.memoryCriticalShare < t.memoryWarnShare) return "memory";
  if (t.diskCriticalShare > t.diskWarnShare) return "disk";
  if (t.diskCriticalHours > t.diskWarnHours) return "diskHours";
  return null;
}

export type WarningSettings = { off: WarningTrigger[]; thresholds: WarningThresholds };
// Stored settings, however old or broken: unknown keys go, values outside
// their bounds are brought back, a pair that contradicts itself is the default.
export function cleanWarningSettings(raw: unknown): WarningSettings {
  const source = (raw && typeof raw === "object" ? raw : {}) as { off?: unknown; thresholds?: unknown };
  const given = (source.thresholds && typeof source.thresholds === "object" ? source.thresholds : {}) as Record<string, unknown>;
  const thresholds = { ...WARNING_DEFAULTS };
  for (const key of Object.keys(WARNING_DEFAULTS) as WarningThreshold[]) {
    const value = given[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const [min, max] = WARNING_LIMITS[key];
    const bounded = Math.min(max, Math.max(min, value));
    thresholds[key] = isWholeThreshold(key) ? Math.round(bounded) : bounded;
  }
  const back = (...keys: WarningThreshold[]) => keys.forEach((key) => (thresholds[key] = WARNING_DEFAULTS[key]));
  if (thresholds.memoryCriticalShare < thresholds.memoryWarnShare) back("memoryWarnShare", "memoryCriticalShare");
  if (thresholds.diskCriticalShare > thresholds.diskWarnShare) back("diskWarnShare", "diskCriticalShare");
  if (thresholds.diskCriticalHours > thresholds.diskWarnHours) back("diskWarnHours", "diskCriticalHours");
  const off = Array.isArray(source.off) ? WARNING_TRIGGERS.filter((trigger) => (source.off as unknown[]).includes(trigger)) : [];
  return { off, thresholds };
}

/* ---------- The words ---------- */

// What a warning carries (notifications.params, ops_warnings.facts): numbers
// and fixed keys, the host's name when there are several, nothing else.
export type WarningFacts = Record<string, string | number>;
type T = (de: string, en: string) => string;

// The card of the monitoring a warning leads to.
export function warningLink(trigger: string) {
  const card = trigger === "errors" ? "errors" : trigger === "queues" ? "queues" : trigger === "services" ? "health" : "server";
  return `#settings/instance/monitoring/${card}`;
}

export const queueName = (queue: string, t: T) =>
  queue === "mail" ? t("E-Mail", "E-mail") : queue === "push" ? t("Push", "Push") : queue === "webhooks" ? t("Webhooks", "Webhooks") : t("KI-Felder", "AI fields");

function warningTitle(p: Record<string, string>, t: T): string {
  const critical = p.level === "critical";
  const end = p.state === "end";
  switch (p.trigger) {
    case "memory":
      return end ? t("Entwarnung: Arbeitsspeicher wieder im grünen Bereich", "All clear: memory is back to normal") : critical ? t("Arbeitsspeicher fast voll", "Memory almost full") : t("Arbeitsspeicher wird knapp", "Memory is running low");
    case "disk":
      return end ? t("Entwarnung: wieder genug Speicherplatz", "All clear: enough disk space again") : critical ? t("Speicherplatz fast aufgebraucht", "Disk almost full") : t("Speicherplatz wird knapp", "Disk space is running low");
    case "cpu":
      return end ? t("Entwarnung: CPU nicht mehr ausgelastet", "All clear: CPU no longer at its limit") : t("CPU dauerhaft ausgelastet", "CPU constantly at its limit");
    case "errors":
      return end ? t("Entwarnung: kaum noch Serverfehler", "All clear: hardly any server errors left") : t("Viele Serverfehler", "Many server errors");
    case "queues": {
      const queue = queueName(p.queue, t);
      return end ? t(`Entwarnung: Warteschlange ${queue} läuft wieder`, `All clear, queue moving again: ${queue}`) : t(`Warteschlange ${queue} steht`, `Queue stuck: ${queue}`);
    }
    default:
      if (p.service === "database") return end ? t("Entwarnung: Datenbank wieder erreichbar", "All clear: database reachable again") : t("Datenbank nicht erreichbar", "Database not reachable");
      return end ? t("Entwarnung: S3-Speicher wieder erreichbar", "All clear: S3 storage reachable again") : t("S3-Speicher nicht erreichbar", "S3 storage not reachable");
  }
}

// "Etwa 5 Stunden" – whole hours, minutes below one.
const span = (minutes: number, t: T) => {
  const m = Math.max(1, Math.round(minutes));
  if (m === 1) return t("1 Minute", "1 minute");
  if (m < 90) return t(`${m} Minuten`, `${m} minutes`);
  const h = Math.round(m / 60);
  if (h === 1) return t("1 Stunde", "1 hour");
  return h < 48 ? t(`${h} Stunden`, `${h} hours`) : t(`${Math.round(h / 24)} Tage`, `${Math.round(h / 24)} days`);
};

// Why the bucket's check failed (CheckCause of lib/cluster/health.ts).
function s3Cause(p: Record<string, string>, t: T): string {
  switch (p.cause) {
    case "http":
      return t(`Der Speicher hat mit HTTP ${p.status} geantwortet.`, `The storage answered with HTTP ${p.status}.`);
    case "timeout":
      return t("Der Speicher hat nicht innerhalb von 3 Sekunden geantwortet.", "The storage did not answer within 3 seconds.");
    case "dns":
      return t("Der Hostname des Speichers ließ sich nicht auflösen (DNS).", "The storage's host name could not be resolved (DNS).");
    case "refused":
      return t("Der Speicher hat die Verbindung abgelehnt.", "The storage refused the connection.");
    case "tls":
      return t("Das Zertifikat des Speichers wurde nicht akzeptiert (TLS).", "The storage's certificate was not accepted (TLS).");
    case "network":
      return t("Die Verbindung zum Speicher ist abgebrochen.", "The connection to the storage broke off.");
    default:
      return "";
  }
}

// The numbers, then what to do next.
function warningDetail(p: Record<string, string>, t: T, tag: string): string {
  const n = (key: string) => Number(p[key]) || 0;
  const num = (value: number, digits = 0) => value.toLocaleString(tag, { maximumFractionDigits: digits });
  const percent = (key: string) => `${num(n(key) * 100, n(key) < 0.1 ? 1 : 0)} %`;
  const size = (value: number) => (value >= 1024 ** 4 ? `${num(value / 1024 ** 4, 1)} TB` : value >= 1024 ** 3 ? `${num(value / 1024 ** 3, 1)} GB` : `${num(value / 1024 ** 2)} MB`);
  const end = p.state === "end";
  const parts: string[] = [];
  let next = "";
  switch (p.trigger) {
    case "memory": {
      const used = size(n("used")),
        limit = size(n("limit"));
      if (!end && p.reason === "rise") parts.push(t(`In ${span(n("minutes"), t)} von ${percent("base")} auf ${percent("share")} gestiegen (${used} von ${limit}).`, `Up from ${percent("base")} to ${percent("share")} within ${span(n("minutes"), t)} (${used} of ${limit}).`));
      else parts.push(t(`${percent("share")} belegt (${used} von ${limit}).`, `${percent("share")} in use (${used} of ${limit}).`));
      next = t("Sieh nach, was den Speicher braucht, oder erhöhe das Limit.", "Check what uses the memory, or raise the limit.");
      break;
    }
    case "disk":
      parts.push(t(`Noch ${size(n("free"))} von ${size(n("total"))} frei (${percent("share")}).`, `${size(n("free"))} of ${size(n("total"))} left (${percent("share")}).`));
      if (!end && p.hours) parts.push(t(`Bei diesem Tempo voll in etwa ${span(n("hours") * 60, t)}.`, `At this pace full in about ${span(n("hours") * 60, t)}.`));
      next = t("Räume alte Sicherungen und Dateien auf oder vergrößere den Datenträger.", "Clear out old backups and files, or enlarge the disk.");
      break;
    case "cpu":
      if (end) parts.push(t(`Zuletzt ${percent("share")}.`, `Most recently ${percent("share")}.`));
      else parts.push(t(`Seit mindestens ${span(n("minutes"), t)} über ${percent("over")}, zuletzt ${percent("share")}.`, `Above ${percent("over")} for at least ${span(n("minutes"), t)}, most recently ${percent("share")}.`));
      next = t("Sieh nach, was die CPU braucht, oder gib dem Server mehr Kerne.", "Check what uses the CPU, or give the server more cores.");
      break;
    case "errors":
      parts.push(t(`${num(n("errors"))} Fehler bei ${num(n("requests"))} Anfragen in ${span(n("minutes"), t)} (${percent("share")}).`, `${num(n("errors"))} errors in ${num(n("requests"))} requests within ${span(n("minutes"), t)} (${percent("share")}).`));
      next = t("Unter „Fehler im Detail“ steht, was fehlschlägt.", "“Errors in detail” shows what fails.");
      break;
    case "queues":
      if (end) {
        parts.push(n("waiting") ? t(`Noch ${num(n("waiting"))} wartend.`, `${num(n("waiting"))} still waiting.`) : t("Es wartet nichts mehr.", "Nothing is waiting any more."));
        break;
      }
      parts.push(t(`Seit ${span(n("minutes"), t)} kommt nichts durch, ${num(n("waiting"))} wartend.`, `Nothing has got through for ${span(n("minutes"), t)}, ${num(n("waiting"))} waiting.`));
      next =
        p.queue === "mail"
          ? t("Prüfe den SMTP-Server.", "Check the SMTP server.")
          : p.queue === "push"
            ? t("Prüfe die Verbindung zum Push-Relay und nach außen.", "Check the connection to the push relay and to the internet.")
            : p.queue === "webhooks"
              ? t("Prüfe, ob der Server nach außen kommt und die Empfänger antworten.", "Check that the server reaches the internet and the receivers answer.")
              : t("Prüfe den KI-Anbieter.", "Check the AI provider.");
      break;
    default:
      if (end) parts.push(t(`Die Störung dauerte etwa ${span(n("minutes"), t)}.`, `The disruption lasted about ${span(n("minutes"), t)}.`));
      else parts.push(t(`Seit ${span(n("minutes"), t)} keine brauchbare Antwort.`, `No usable answer for ${span(n("minutes"), t)}.`));
      if (!end && p.service === "s3" && s3Cause(p, t)) parts.push(s3Cause(p, t));
      next = p.service === "database" ? t("Prüfe den Datenbankserver und das Log von Flowplan.", "Check the database server and Flowplan's log.") : t("Prüfe die Verbindung zum Bucket und die Zugangsdaten.", "Check the connection to the bucket and its credentials.");
  }
  if (p.state === "reminder") parts.unshift(t(`Besteht seit ${span(n("lasting"), t)}.`, `Ongoing for ${span(n("lasting"), t)}.`));
  if (!end && next) parts.push(next);
  return parts.join(" ");
}

// A warning in words; null when the values are not one (an older or broken row).
export function warningText(params: Record<string, unknown>, t: T, tag: string): { title: string; detail: string; host: string } | null {
  const p = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v ?? "")]));
  if (!(WARNING_TRIGGERS as readonly string[]).includes(p.trigger)) return null;
  return { title: warningTitle(p, t), detail: warningDetail(p, t, tag), host: p.host || "" };
}
// … as one line, for push, e-mail, chat apps and the webhook.
export function warningLine(params: Record<string, unknown>, t: T, tag: string): string | null {
  const text = warningText(params, t, tag);
  // The titles of an all-clear have a colon of their own.
  return text && `${text.title}${text.host ? ` (${text.host})` : ""}${params.state === "end" ? "." : ":"} ${text.detail}`;
}
