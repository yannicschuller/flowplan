"use client";
// Administration → Überwachung: building blocks the tabs share – the card,
// the tab's live bar (live state and range), the worker and event texts,
// the list of events and the operations data (/api/admin/operations).
import { useEffect, useState, type ReactNode } from "react";
import { CheckCircle, Info, Megaphone, PaperPlaneTilt, WarningCircle, XCircle, type Icon } from "@phosphor-icons/react";
import type { MonitoringEvent } from "@/lib/admin-monitoring";
import type { OpsOverview } from "@/lib/admin-ops";
import { useT } from "../../i18n";
import { api } from "../../ui";
import { Select } from "../../select";
import { EmptyState, type Tone } from "../../settings-ui";
import { useAdmin } from "../admin-context";
import { AdminLoading } from "../shell";
import { LiveBadge } from "./live";
import type { useLive } from "./use-live";
import { ago, bytes, clock, dateTime, num } from "./monitoring-format";
import { restartTitle } from "./restart-labels";

export type T = (de: string, en: string) => string;
export type Range = "1h" | "24h" | "7d";

/* ---------- Card ---------- */

// A card of a tab's grid; `wide` spans both columns.
export function Card({ id, title, description, actions, wide, children }: { id: string; title: string; description?: ReactNode; actions?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`setting-group mon-card${wide ? " wide" : ""}`} id={id} aria-labelledby={`${id}-title`}>
      <header>
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="setting-group-actions">{actions}</div>}
      </header>
      <div className="mon-card-body">{children}</div>
    </section>
  );
}

/* ---------- A tab's live bar and its data ---------- */

// The live state of the tab's data, the range its charts share (where it
// has one) and, until the first answer, loading or the error.
export function TabFrame<D>({ live, range, onRange, extra, children }: { live: ReturnType<typeof useLive<D>>; range?: Range; onRange?: (range: Range) => void; extra?: ReactNode; children: (d: D) => ReactNode }) {
  const t = useT();
  return (
    <>
      <div className="mon-toolbar">
        <LiveBadge state={live.state} label={live.updatedAt ? t(`aktualisiert ${clock(live.updatedAt)}`, `updated ${clock(live.updatedAt)}`) : undefined} />
        {live.state === "error" && <span className="muted">{live.error}</span>}
        {extra}
        {range && onRange && <RangePicker range={range} onRange={onRange} />}
      </div>
      {!live.data ? (
        live.state === "error" ? (
          <EmptyState icon={<WarningCircle size={20} />} title={t("Die Überwachung ist nicht erreichbar.", "Monitoring is not reachable.")} action={<button type="button" className="button" onClick={() => void live.reload()}>{t("Erneut versuchen", "Try again")}</button>}>
            {live.error}
          </EmptyState>
        ) : (
          <AdminLoading />
        )
      ) : (
        children(live.data)
      )}
    </>
  );
}

export function RangePicker({ range, onRange }: { range: Range; onRange: (range: Range) => void }) {
  const t = useT();
  return (
    <label className="mon-range">
      <span>{t("Zeitraum", "Range")}</span>
      <Select value={range} onChange={(e) => onRange(e.target.value as Range)}>
        <option value="1h">{t("1 Stunde", "1 hour")}</option>
        <option value="24h">{t("24 Stunden", "24 hours")}</option>
        <option value="7d">{t("7 Tage", "7 days")}</option>
      </Select>
    </label>
  );
}

// The tabs' grid: two columns on wide screens, one on narrow ones.
export function Grid({ children }: { children: ReactNode }) {
  return <div className="mon-grid">{children}</div>;
}

// A bar of a share without a style attribute (strict CSP): an SVG rect.
export function ShareBar({ share, className }: { share: number; className?: string }) {
  return (
    <svg className={`mon-share${className ? ` ${className}` : ""}`} width="100%" height="6" aria-hidden>
      <rect width="100%" height="6" rx="3" className="mon-share-track" />
      <rect width={`${Math.max(1.5, Math.min(100, share * 100))}%`} height="6" rx="3" className="mon-share-fill" />
    </svg>
  );
}

/* ---------- Words ---------- */

export const workerName = (key: string, t: T) =>
  (
    ({
      backup: t("Sicherung", "Backup"),
      "markdown-export": t("Markdown-Export", "Markdown export"),
      ai: t("KI-Hintergrundarbeit", "AI background work"),
      "calendar-sync": t("Kalender-Synchronisierung", "Calendar sync"),
      "issue-sync": t("Issue-Synchronisierung", "Issue sync"),
      "ldap-sync": t("LDAP-Abgleich", "LDAP sync"),
    }) as Record<string, string>
  )[key] || key;

export const TONE_ICON: Record<Tone, Icon> = { ok: CheckCircle, warn: WarningCircle, error: XCircle, info: Info, off: Info };
export const TONE_WORD = (tone: Tone, t: T) =>
  ({ ok: t("in Ordnung", "fine"), warn: t("Hinweis", "notice"), error: t("Fehler", "error"), info: t("Info", "info"), off: t("aus", "off") })[tone];

export const sum = (values: number[]) => values.reduce((a, n) => a + n, 0);

/* ---------- Events ---------- */

export function eventText(e: MonitoringEvent, t: T): { title: string; detail?: string } {
  switch (e.kind) {
    case "worker_error":
      return { title: t(`${workerName(e.subject || "", t)} meldet einen Fehler`, `${workerName(e.subject || "", t)} reports an error`), detail: e.detail };
    case "backup_ok":
      return { title: t("Sicherung erstellt", "Backup created"), detail: [e.subject, e.count ? bytes(e.count) : ""].filter(Boolean).join(" · ") };
    case "backup_failed":
      return { title: t("Sicherung fehlgeschlagen", "Backup failed"), detail: e.detail };
    case "export_ok":
      return { title: t("Markdown-Export ausgeführt", "Markdown export done") };
    case "export_failed":
      return { title: t("Markdown-Export fehlgeschlagen", "Markdown export failed"), detail: e.detail };
    case "alert_sent":
      return { title: t("Warnung per Webhook gesendet", "Alert sent by webhook"), detail: [e.subject, e.detail].filter(Boolean).join(" · ") };
    case "login_spike":
      return { title: t(`Viele fehlgeschlagene Anmeldungen (${num(e.count || 0)} in einer Stunde)`, `Many failed sign-ins (${num(e.count || 0)} in one hour)`) };
    case "rate_limit_spike":
      return { title: t(`Viele Anfragen über dem Limit (${num(e.count || 0)} in einer Stunde)`, `Many requests over the limit (${num(e.count || 0)} in one hour)`) };
    case "update":
      return { title: t(`Flowplan ${e.subject} ist verfügbar`, `Flowplan ${e.subject} is available`) };
    case "mail_failed":
      return { title: t(`${num(e.count || 0)} E-Mails aufgegeben`, `${num(e.count || 0)} e-mails given up`) };
    case "webhook_failed":
      return { title: t(`Webhook an ${e.subject} aufgegeben`, `Webhook to ${e.subject} given up`), detail: e.detail };
    case "maintenance":
      return { title: t(`Wartungshinweis bis ${dateTime(e.count || 0)}`, `Maintenance notice until ${dateTime(e.count || 0)}`), detail: e.detail };
    case "restore_pending":
      return { title: t("Wiederherstellung wartet auf den Neustart", "Restore waits for a restart") };
    case "started":
      return { title: t("Flowplan gestartet", "Flowplan started"), detail: e.subject ? `v${e.subject}` : undefined };
    case "restart":
      return { title: restartTitle(e.subject || "", t), detail: e.detail };
    case "admin": {
      // The audit action as the setting's name, where it has one.
      const names: Record<string, string> = {
        "admin.settings": t("Instanz", "Instance"),
        "admin.quota": t("Kontingent", "Quota"),
        "admin.userLimits": t("Grenzen je Person", "Limits per person"),
        "admin.groupLimits": t("Grenzen pro Gruppe", "Limits per group"),
        "admin.limitsImport": t("Grenzen und KI-Einstellungen importiert", "Limits and AI settings imported"),
        "admin.ai": t("KI", "AI"),
        "admin.aiProvider": t("KI-Anbieter der Instanz", "The instance's AI providers"),
        "admin.aiQuotas": t("KI-Kontingente", "AI quotas"),
        "admin.aiRule": t("KI-Modell und -Kontingent einer Person oder Gruppe", "AI model and quota of a person or group"),
        "admin.modulesOff": t("Funktionen dieser Instanz", "Features of this instance"),
        "admin.warnings": t("Warnungen zum Server", "Server warnings"),
        "admin.ops.alerts": t("Warnungen per Webhook", "Alerts by webhook"),
        "admin.ops.alerts.test": t("Testwarnung", "Test alert"),
        "admin.ops.maintenance": t("Wartungshinweis", "Maintenance notice"),
        "admin.mail.resolve": t("Aufgegebene E-Mails als erledigt markiert", "Given-up e-mails marked as resolved"),
        "admin.mail.retry": t("Aufgegebene E-Mails erneut gesendet", "Given-up e-mails sent again"),
        "admin.mail.discard": t("Aufgegebene E-Mails verworfen", "Given-up e-mails discarded"),
        "admin.metrics": t("Statistik", "Statistics"),
        "admin.metrics.clear": t("Statistik gelöscht", "Statistics deleted"),
        "admin.errors.clear": t("Fehlerdetails gelöscht", "Error details cleared"),
        "admin.litestream.rebuild": t("Litestream-Replik neu aufbauen", "Rebuild the Litestream replica"),
        "admin.litestream.rebuild.cancel": t("Neuaufbau der Litestream-Replik abgebrochen", "Rebuild of the Litestream replica cancelled"),
        "admin.litestream.restart": t("Neustart für die Litestream-Reparatur", "Restart for the Litestream repair"),
      };
      const name = names[e.subject || ""] || e.subject;
      return { title: t(`Einstellung geändert: ${name}`, `Setting changed: ${name}`), detail: e.detail };
    }
  }
}

export const eventTone = (e: MonitoringEvent): Tone => (e.level === "error" ? "error" : e.level === "warn" ? "warn" : e.level === "ok" ? "ok" : "info");

export function EventList({ events }: { events: MonitoringEvent[] }) {
  const t = useT();
  return (
    <ul className="mon-events" tabIndex={0} aria-label={t("Ereignisse", "Events")}>
      {events.map((e, i) => {
        const text = eventText(e, t);
        const tone = eventTone(e);
        const ToneIcon = e.kind === "maintenance" ? Megaphone : e.kind === "alert_sent" ? PaperPlaneTilt : TONE_ICON[tone];
        return (
          <li key={`${e.kind}-${e.at}-${i}`}>
            <span className={`mon-event-icon ${tone}`} aria-hidden>
              <ToneIcon size={15} weight="bold" />
            </span>
            <div>
              <strong>
                <span className="sr-only">{TONE_WORD(tone, t)}: </span>
                {text.title}
              </strong>
              {text.detail && <small>{text.detail}</small>}
            </div>
            <time dateTime={new Date(e.at).toISOString()} title={dateTime(e.at)}>
              {ago(e.at, t)}
            </time>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Operations data (workers, alerts) ---------- */

// /api/admin/operations: loaded where workers or the alerts' form are shown
// (`load`), else only when an alert action is sent.
export function useOps(load = true) {
  const t = useT();
  const { onError } = useAdmin();
  const [data, setData] = useState<OpsOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!load) return;
    api<OpsOverview>("/api/admin/operations")
      .then(setData)
      .catch((e) => onError((e as Error).message));
  }, [onError, load]);
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setNote("");
    try {
      const answer = await api<OpsOverview & { test?: { status: number | null; error: string | null }; sent?: unknown[] }>("/api/admin/operations", body);
      setData(answer);
      if (answer.test)
        setNote(answer.test.error ? t(`Test fehlgeschlagen: ${answer.test.error}`, `Test failed: ${answer.test.error}`) : "");
      if (answer.sent) setNote(answer.sent.length === 1 ? t("1 Warnung gesendet.", "1 alert sent.") : t(`${answer.sent.length} Warnungen gesendet.`, `${answer.sent.length} alerts sent.`));
      return !answer.test?.error;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { data, busy, note, send };
}
export type Ops = ReturnType<typeof useOps>;
