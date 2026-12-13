"use client";
// Administration → Überwachung → Empfehlungen (#settings/instance/monitoring/
// recommendations): what the measurements suggest (modules/admin/recommendations.ts),
// each with its reason in numbers, what to do and a page of the
// documentation; "Ausblenden" (while it lasts) and "Erinnere mich in 30
// Tagen"; anomalies offer their numbers for a bug report. Below, the
// thresholds and a switch per rule. The landing page's strip shows the same
// recommendations as notices.
import { monitoringCardBody } from "./monitoring-card-body";
import { useState } from "react";
import { ArrowSquareOut, Lightbulb } from "@phosphor-icons/react";
import type { Recommendations } from "@/modules/admin-console/recommendations-data";
import { DEFAULT_THRESHOLDS, RECOMMENDATION_IDS, THRESHOLD_LIMITS, type RecommendationId, type Thresholds } from "@/modules/admin/recommendations";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { EmptyState, StatusBadge, Switch } from "@/modules/ui/ui/form-primitives";
import { cn } from "@/modules/ui/cn";
import { dateTime } from "./monitoring-format";

type T = (de: string, en: string) => string;

const RULE_NAMES = {
  "scale-up": ["Mehr Leistung einplanen", "Plan for more capacity"],
  "over-provisioned": ["Limits zu großzügig", "Limits too generous"],
  disk: ["Speicherplatz", "Disk space"],
  "sqlite-postgres": ["SQLite → PostgreSQL", "SQLite → PostgreSQL"],
  backup: ["Sicherung", "Backup"],
  mail: ["E-Mail-Versand", "E-mail delivery"],
  update: ["Neue Version", "New version"],
  https: ["HTTPS", "HTTPS"],
  "metrics-token": ["Token für /api/metrics", "Token for /api/metrics"],
  "calls-turn": ["TURN-Server für Anrufe", "TURN server for calls"],
  "calls-stun": ["Googles STUN-Server für Anrufe", "Google's STUN server for calls"],
  "slow-endpoints": ["Langsame Endpunkte", "Slow endpoints"],
  "documents-per-person": ["Offene Dokumente je Person", "Open documents per person"],
  "ai-latency": ["KI-Antwortzeit", "AI response time"],
  "ai-costs": ["KI-Kosten", "AI costs"],
  "memory-growth": ["Speicher wächst (Leck?)", "Memory grows (leak?)"],
  "error-jump": ["Fehlerquote springt", "Error rate jumps"],
  restarts: ["Neustarts", "Restarts"],
} satisfies Record<RecommendationId, [string, string]>;
// Shares are edited in %, the rest as they are.
const SHARES = new Set<keyof Thresholds>(["cpuHigh", "memHigh", "cpuLow", "memLow", "diskUsed", "aiFeatureShare", "memGrowth"]);
const THRESHOLD_NAMES = {
  cpuHigh: ["CPU hoch ab (% des Limits)", "CPU high from (% of the limit)"],
  memHigh: ["RAM hoch ab (% des Limits)", "RAM high from (% of the limit)"],
  highDays: ["… an so vielen von 7 Tagen", "… on this many of 7 days"],
  cpuLow: ["CPU niedrig unter (%)", "CPU low below (%)"],
  memLow: ["RAM niedrig unter (%)", "RAM low below (%)"],
  diskDaysLeft: ["Speicherplatz voll in weniger als (Tage)", "Disk full in less than (days)"],
  diskUsed: ["Speicherplatz belegt ab (%)", "Disk used from (%)"],
  sqliteActive: ["PostgreSQL ab gleichzeitig aktiven Personen", "PostgreSQL from people active at once"],
  backupAgeDays: ["Sicherung alt ab (Tage)", "Backup old from (days)"],
  slowRouteMs: ["Endpunkt langsam ab (ms, p95)", "Endpoint slow from (ms, p95)"],
  documentsPerPerson: ["Offene Dokumente je Person ab", "Open documents per person from"],
  aiP95Ms: ["KI langsam ab (ms, p95 von Schreibassistent, Fragen, Datenbanken, Handschrift)", "AI slow from (ms, p95 of writing assistant, questions, databases, handwriting)"],
  aiMinRequests: ["… bei mindestens so vielen dieser Anfragen in 7 Tagen", "… with at least this many of these requests in 7 days"],
  aiGrowth: ["KI-Kosten gestiegen ab (Faktor zur Vorwoche)", "AI costs risen from (factor to the week before)"],
  aiFeatureShare: ["Eine KI-Funktion dominiert ab (%)", "One AI feature dominates from (%)"],
  memGrowth: ["RAM-Zuwachs ohne mehr Personen ab (%)", "Memory growth without more people from (%)"],
  errorJump: ["Fehlerquote gesprungen ab (Faktor)", "Error rate jumped from (factor)"],
  restarts: ["Neustarts in 7 Tagen ab", "Restarts in 7 days from"],
} satisfies Record<keyof Thresholds, [string, string]>;

type RecommendationAction =
  | { action: "recommendation.hide" | "recommendation.snooze" | "recommendation.restore"; id: RecommendationId }
  | { action: "recommendations.settings"; thresholds: Partial<Thresholds>; off: RecommendationId[] };

function isThreshold(key: string): key is keyof Thresholds {
  return Object.hasOwn(DEFAULT_THRESHOLDS, key);
}

export function Recommendations({ data, onChange }: { data: Recommendations; onChange: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const send = async (body: RecommendationAction) => {
    setBusy(true);
    try {
      await api("/api/admin/monitoring", body);
      onChange();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="setting-group mon-card" id="recommendations" aria-labelledby="recommendations-title">
      <header>
        <div>
          <h2 id="recommendations-title">{t("Empfehlungen", "Recommendations")}</h2>
          <p>{t(`Aus den Messwerten abgeleitet, zuletzt geprüft ${dateTime(data.at)} (höchstens alle 15 Minuten).`, `Derived from the measurements, last checked ${dateTime(data.at)} (at most every 15 minutes).`)}</p>
        </div>
      </header>
      <div className={`mon-card-body ${monitoringCardBody}`}>
        {!data.items.length ? (
          <EmptyState icon={<Lightbulb size={20} />} title={t("Keine Empfehlungen.", "No recommendations.")}>
            {t("Die Messwerte und die Einrichtung sehen gut aus.", "The measurements and the setup look fine.")}
          </EmptyState>
        ) : (
          <ul className="m-0 display-grid list-none gap-2.5 p-0">
            {data.items.map((r) => (
              <li key={r.id} className={cn("display-grid gap-1 rounded-[0.625rem] border border-border border-l-3 border-l-chart-1 px-3.5 py-3 text-md-plus", r.level, r.level === "warn" && "border-l-chart-4")}>
                <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1">
                  <strong>{t(r.title[0], r.title[1])}</strong>
                  <StatusBadge tone={r.level === "warn" ? "warn" : "info"}>{r.level === "warn" ? t("Wichtig", "Important") : t("Tipp", "Tip")}</StatusBadge>
                </div>
                <p className="m-0">{t(r.reason[0], r.reason[1])}</p>
                <p className="muted m-0">
                  {t(r.action[0], r.action[1])}{" "}
                  <a className="inline-flex items-center gap-[0.1875rem]" href={t(r.docs[0], r.docs[1])} target="_blank" rel="noopener noreferrer">
                    {t("Anleitung", "Guide")} <ArrowSquareOut size={12} aria-hidden />
                  </a>
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <button type="button" className="button compact" disabled={busy} onClick={() => send({ action: "recommendation.hide", id: r.id })}>
                    {t("Ausblenden", "Hide")}
                  </button>
                  <button type="button" className="button compact" disabled={busy} onClick={() => send({ action: "recommendation.snooze", id: r.id })}>
                    {t("Erinnere mich in 30 Tagen", "Remind me in 30 days")}
                  </button>
                  {r.debug && (
                    <button
                      type="button"
                      className="button compact"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(JSON.stringify({ recommendation: r.id, reason: r.reason[1], ...r.debug }, null, 2));
                          setCopied(r.id);
                        } catch {}
                      }}
                    >
                      {copied === r.id ? t("Kopiert", "Copied") : t("Debug-Daten kopieren", "Copy debug data")}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {data.quiet.length > 0 && (
          <details className="mt-3 text-md">
            <summary className="cursor-pointer text-secondary-text">{t(`${data.quiet.length} ausgeblendet`, `${data.quiet.length} hidden`)}</summary>
            <ul className="m-0 mt-2 display-grid list-none gap-1.5 p-0">
              {data.quiet.map((q) => (
                <li key={q.id} className="flex min-w-0 items-center justify-between gap-3">
                  <span>
                    {t(q.title[0], q.title[1])}
                    {q.until && <small className="muted"> · {t(`bis ${dateTime(q.until)}`, `until ${dateTime(q.until)}`)}</small>}
                  </span>
                  <button type="button" className="button compact" disabled={busy} onClick={() => send({ action: "recommendation.restore", id: q.id })}>
                    {t("Wieder anzeigen", "Show again")}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <AdviceSettings data={data} busy={busy} send={send} t={t} />
      </div>
    </section>
  );
}

function AdviceSettings({ data, busy, send, t }: { data: Recommendations; busy: boolean; send: (body: RecommendationAction) => Promise<void>; t: T }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [off, setOff] = useState<RecommendationId[]>(data.off);
  const [previous, setPrevious] = useState(data.off);
  if (previous !== data.off) {
    setPrevious(data.off);
    setOff(data.off);
  }
  const shown = (k: keyof Thresholds) => (SHARES.has(k) ? String(Math.round(data.thresholds[k] * 1000) / 10) : String(data.thresholds[k]));
  const dirty = Object.keys(draft).length > 0 || JSON.stringify([...off].sort()) !== JSON.stringify([...data.off].sort());
  return (
    <details className="mt-3 text-md">
      <summary className="cursor-pointer text-secondary-text">{t("Schwellen und Regeln", "Thresholds and rules")}</summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const thresholds = Object.fromEntries(
            Object.entries(draft)
              .map(([k, v]) => [k, Number(v.replace(",", ".")) / (isThreshold(k) && SHARES.has(k) ? 100 : 1)] as const)
              .filter(([, v]) => Number.isFinite(v)),
          );
          await send({ action: "recommendations.settings", thresholds, off });
          setDraft({});
        }}
      >
        <fieldset className="m-0 mt-2.5 min-w-0 border-0 p-0">
          <legend className="mb-1 font-semibold">{t("Regeln", "Rules")}</legend>
          <ul className="m-0 mt-2 display-grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-x-6 gap-y-1.5 p-0">
            {RECOMMENDATION_IDS.map((id) => (
              <li key={id} className="flex min-w-0 items-center justify-between gap-3">
                <span>{t(RULE_NAMES[id][0], RULE_NAMES[id][1])}</span>
                <Switch checked={!off.includes(id)} label={t(`${RULE_NAMES[id][0]} prüfen`, `Check ${RULE_NAMES[id][1]}`)} onChange={(on) => setOff((o) => (on ? o.filter((x) => x !== id) : [...o, id]))} />
              </li>
            ))}
          </ul>
        </fieldset>
        <fieldset className="m-0 mt-2.5 min-w-0 border-0 p-0">
          <legend className="mb-1 font-semibold">{t("Schwellen", "Thresholds")}</legend>
          <div className="display-grid grid-cols-[repeat(auto-fill,minmax(min(100%,13.75rem),1fr))] gap-x-4.5 gap-y-2.5">
            {Object.keys(DEFAULT_THRESHOLDS).filter(isThreshold).map((k) => {
              const [min, max] = THRESHOLD_LIMITS[k];
              const scale = SHARES.has(k) ? 100 : 1;
              return (
                <label key={k} className="display-grid min-w-0 gap-[0.1875rem] text-secondary-text text-sm-plus">
                  <span>{t(THRESHOLD_NAMES[k][0], THRESHOLD_NAMES[k][1])}</span>
                  <input
                    className="w-full min-w-0"
                    type="number"
                    min={min * scale}
                    max={max * scale}
                    step="any"
                    value={draft[k] ?? shown(k)}
                    onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
                  />
                  <small className="muted">{t(`Standard: ${Math.round(DEFAULT_THRESHOLDS[k] * scale * 10) / 10}`, `Default: ${Math.round(DEFAULT_THRESHOLDS[k] * scale * 10) / 10}`)}</small>
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <button type="submit" className="button primary compact" disabled={!dirty || busy}>
            {t("Speichern", "Save")}
          </button>
          <button
            type="button"
            className="button compact"
            disabled={busy}
            onClick={() => {
              setDraft({});
              return send({ action: "recommendations.settings", thresholds: { ...DEFAULT_THRESHOLDS }, off: [] });
            }}
          >
            {t("Standardwerte", "Defaults")}
          </button>
        </div>
      </form>
    </details>
  );
}
