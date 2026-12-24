"use client";
// Administration → Überwachung: building blocks the tabs share – the card,
// the tab's live bar (live state and range), the worker and event texts,
// the list of events and the operations data (/api/admin/operations).
import { isOneOf } from "@/modules/shared/is-one-of";
import type { AlertsForm } from "@/modules/admin/ui/admin-operations";
import type { Range } from "@/modules/settings/ui/admin/monitoring-range";
export type { Range } from "@/modules/settings/ui/admin/monitoring-range";
import { monitoringCardBody } from "./monitoring-card-body";
import { monitoringRange, monitoringToolbar } from "./monitoring-toolbar";
import { useState, type ComponentProps, type ReactNode } from "react";
import { useSettingsResource } from "../panel-resource";
import { CheckCircle, Info, WarningCircle, XCircle, type Icon } from "@phosphor-icons/react";
import type { MonitoringEvent } from "@/modules/admin-console/admin-monitoring";
import type { OpsOverview } from "@/modules/admin/admin-ops";
import { useT } from "@/modules/i18n/ui/i18n";
import { classifyError, describeError } from "@/modules/shared/error-kinds";
import { api } from "@/modules/ui/ui/ui";
import { EmptyState, type Tone } from "@/modules/ui/ui/form-primitives";
import { useAdmin } from "../admin-context";
import { AdminLoading } from "../shell";
import { LiveBadge } from "./live";
import type { useLive } from "./use-live";
import { bytes, clock, dateTime, num } from "./monitoring-format";
import { restartTitle } from "./restart-labels";

export type T = (de: string, en: string) => string;

/* ---------- Card ---------- */

// A card of a tab's grid; `wide` spans both columns.
export function Card({ id, title, description, actions, wide, className, children }: { id: string; title: string; description?: ReactNode; actions?: ReactNode; wide?: boolean; className?: string; children: ReactNode }) {
  return (
    <section className={`setting-group mon-card${wide ? " wide" : ""}${className ? ` ${className}` : ""}`} id={id} aria-labelledby={`${id}-title`}>
      <header>
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="setting-group-actions flex flex-wrap gap-fixed-8">{actions}</div>}
      </header>
      <div className={monitoringCardBody}>{children}</div>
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
      <div className={monitoringToolbar}>
        <LiveBadge state={live.state} label={live.updatedAt ? t(`aktualisiert ${clock(live.updatedAt)}`, `updated ${clock(live.updatedAt)}`) : undefined} />
        {live.state === "error" && !!live.data && <span className="muted">{describeError({ kind: classifyError(live.error).kind }, t).title}</span>}
        {extra}
        {range && onRange && <RangePicker range={range} onRange={onRange} />}
      </div>
      {!live.data ? (
        live.state === "error" ? (
          <EmptyState icon={<WarningCircle size={20} />} title={t("Die Überwachung ist nicht erreichbar.", "Monitoring is not reachable.")} action={<button type="button" className="button" onClick={live.reload}>{t("Erneut versuchen", "Try again")}</button>}>
            {describeError({ kind: classifyError(live.error).kind }, t).title}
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
    <label className={monitoringRange}>
      <span>{t("Zeitraum", "Range")}</span>
      <select value={range} onChange={(e) => {
        const { value } = e.target;
        if (isOneOf(["1h", "24h", "7d"], value)) onRange(value);
      }}>
        <option value="1h">{t("1 Stunde", "1 hour")}</option>
        <option value="24h">{t("24 Stunden", "24 hours")}</option>
        <option value="7d">{t("7 Tage", "7 days")}</option>
      </select>
    </label>
  );
}

// In the settings body, setting groups keep the shell’s own bottom margin.
export function Grid({ children }: { children: ReactNode }) {
  return (
    <div className="display-grid grid-cols-2 comms-narrow:grid-cols-1 items-stretch gap-3.5 mb-3.5 *:min-w-0 [&>:not(.settings-body_.setting-group)]:m-0 [&>:is(.wide,#errors,#upstream,#restarts,#workers,#litestream,#alerts)]:col-span-full">
      {children}
    </div>
  );
}

export { ShareBar } from "./monitoring-share-bar";

/* ---------- Words ---------- */

export function monitoringLabel(labels: Record<string, string>, key: string) {
  return labels[key];
}

export const workerName = (key: string, t: T) =>
  monitoringLabel({
    backup: t("Sicherung", "Backup"),
    "markdown-export": t("Markdown-Export", "Markdown export"),
    ai: t("KI-Hintergrundarbeit", "AI background work"),
    "calendar-sync": t("Kalender-Synchronisierung", "Calendar sync"),
    "issue-sync": t("Issue-Synchronisierung", "Issue sync"),
    "ldap-sync": t("LDAP-Abgleich", "LDAP sync"),
  }, key) || key;

export const TONE_ICON = { ok: CheckCircle, warn: WarningCircle, error: XCircle, info: Info, off: Info } satisfies Record<Tone, Icon>;
export const TONE_WORD = (tone: Tone, t: T) =>
  ({ ok: t("in Ordnung", "fine"), warn: t("Hinweis", "notice"), error: t("Fehler", "error"), info: t("Info", "info"), off: t("aus", "off") })[tone];

export const sum = (values: number[]) => values.reduce((a, n) => a + n, 0);

/* ---------- Events ---------- */

type EventText = { title: string; detail?: string };

export function eventText(e: MonitoringEvent, t: T): EventText {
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
      return { title: t(`K-Note ${e.subject} ist verfügbar`, `K-Note ${e.subject} is available`) };
    case "mail_failed":
      return { title: t(`${num(e.count || 0)} E-Mails aufgegeben`, `${num(e.count || 0)} e-mails given up`) };
    case "webhook_failed":
      return { title: t(`Webhook an ${e.subject} aufgegeben`, `Webhook to ${e.subject} given up`), detail: e.detail };
    case "maintenance":
      return { title: t(`Wartungshinweis bis ${dateTime(e.count || 0)}`, `Maintenance notice until ${dateTime(e.count || 0)}`), detail: e.detail };
    case "restore_pending":
      return { title: t("Wiederherstellung wartet auf den Neustart", "Restore waits for a restart") };
    case "started":
      return { title: t("K-Note gestartet", "K-Note started"), detail: e.subject ? `v${e.subject}` : undefined };
    case "restart":
      return { title: restartTitle(e.subject || "", t), detail: e.detail };
    case "admin": {
      // The audit action as the setting's name, where it has one.
      const names = {
        "admin.settings": t("Instanz", "Instance"),
        "admin.quota": t("Kontingent", "Quota"),
        "admin.userLimits": t("Grenzen je Person", "Limits per person"),
        "admin.groupLimits": t("Grenzen pro Gruppe", "Limits per group"),
        "admin.limitsImport": t("Grenzen und KI-Einstellungen importiert", "Limits and AI settings imported"),
        "admin.ai": t("KI", "AI"),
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
      const name = monitoringLabel(names, e.subject || "") || e.subject;
      return { title: t(`Einstellung geändert: ${name}`, `Setting changed: ${name}`), detail: e.detail };
    }
  }
}

export const eventTone = (e: MonitoringEvent): Tone => (e.level === "error" ? "error" : e.level === "warn" ? "warn" : e.level === "ok" ? "ok" : "info");

/* ---------- Operations data (workers, alerts) ---------- */

// /api/admin/operations: loaded where workers or the alerts' form are shown
// (`load`), else only when an alert action is sent.
export function useOps(load = true) {
  const t = useT();
  const { onError } = useAdmin();
  const failed = (error: string) => onError(describeError({ kind: classifyError(error).kind }, t).title);
  const { query, replace: setData } = useSettingsResource<OpsOverview>("/api/admin/operations", { enabled: load, onError: failed });
  const data = query.isError ? null : query.data ?? null;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const send = async (body: Parameters<ComponentProps<typeof AlertsForm>["send"]>[0]) => {
    setBusy(true);
    setNote("");
    const work = async () => {
      try {
        const { test, sent, ...overview } = await api<OpsOverview & { test?: { status: number | null; error: string | null }; sent?: unknown[] }>("/api/admin/operations", body);
        await setData(overview);
        if (test) {
          const { status, error } = test;
          const detail = status !== null && Number.isInteger(status) && status >= 100 && status <= 599 ? `HTTP ${status}` : t("Netzwerkfehler", "Network error");
          setNote(error ? t(`Test fehlgeschlagen: ${detail}`, `Test failed: ${detail}`) : t("Test-Benachrichtigung gesendet.", "Test notification sent."));
        }
        if (sent) setNote(t(`${sent.length} Warnungen gesendet.`, `${sent.length} alerts sent.`));
        return true;
      } catch (error) {
        onError(describeError({ kind: classifyError(error).kind }, t).title);
        return false;
      }
    };
    return await work().finally(() => {
      setBusy(false);
    });
  };
  return { data, busy, note, send };
}
export type Ops = ReturnType<typeof useOps>;
