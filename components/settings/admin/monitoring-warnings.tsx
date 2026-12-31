"use client";
// Administration → Überwachung → Betrieb → Warnungen zum Server (#1558,
// lib/ops-warnings-server.ts): what holds right now, and per trigger a
// switch and its thresholds. Which channels a warning takes is each
// administrator's own choice (Einstellungen → Benachrichtigungen).
import { useEffect, useState } from "react";
import type { warningsForAdmin } from "@/lib/ops-warnings-server";
import {
  isShareThreshold,
  isWholeThreshold,
  TRIGGER_THRESHOLDS,
  warningText,
  WARNING_DEFAULTS,
  WARNING_LIMITS,
  WARNING_TRIGGERS,
  type WarningThreshold,
  type WarningTrigger,
} from "@/lib/ops-warnings";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { ConfirmButton, useConfirm } from "../../confirm-button";
import { useT } from "../../i18n";
import { showUndo } from "../../toast";
import { api } from "../../ui";
import { StatusBadge, Switch } from "../../settings-ui";
import { Card } from "./monitoring-parts";
import { ago } from "./monitoring-format";

type T = (de: string, en: string) => string;
type Warnings = Awaited<ReturnType<typeof warningsForAdmin>>;

const triggerText = (trigger: WarningTrigger, t: T): [name: string, about: string] => {
  switch (trigger) {
    case "memory":
      return [t("Arbeitsspeicher", "Memory"), t("Gegen das Limit des Containers, sonst den ganzen Server; ohne freigebbaren Datei-Cache.", "Against the container's limit, else the whole server; without reclaimable file cache.")];
    case "disk":
      return [t("Speicherplatz", "Disk space"), t("Der Datenträger des Datenordners, auch nach dem Tempo der letzten drei Stunden.", "The data folder's disk, also by the pace of the last three hours.")];
    case "cpu":
      return [t("CPU", "CPU"), t("Was Flowplan von seinem CPU-Limit braucht.", "What Flowplan uses of its CPU limit.")];
    case "errors":
      return [t("Serverfehler", "Server errors"), t("Antworten ab 500, gezählt von der Statistik.", "Answers from 500 on, counted by the statistics.")];
    case "queues":
      return [t("Warteschlangen", "Queues"), t("E-Mail, Push, Webhooks und KI-Felder, wenn nichts mehr durchkommt.", "E-mail, push, webhooks and AI fields when nothing gets through.")];
    default:
      return [t("Dienste", "Services"), t("S3-Speicher und Datenbank. Immer kritisch.", "S3 storage and database. Always critical.")];
  }
};
const thresholdText = (key: WarningThreshold, t: T): string =>
  ({
    memoryWarnShare: t("Warnen ab (%)", "Warn from (%)"),
    memoryCriticalShare: t("Kritisch ab (%)", "Critical from (%)"),
    memoryMinutes: t("Dauer (Minuten)", "Duration (minutes)"),
    memoryRiseShare: t("Anstieg in 30 Minuten (%)", "Rise within 30 minutes (%)"),
    memoryRiseFloorShare: t("Anstieg zählt erst ab (%)", "Rise counts only from (%)"),
    diskWarnShare: t("Warnen unter (% frei)", "Warn below (% free)"),
    diskWarnGb: t("Warnen unter (GB frei)", "Warn below (GB free)"),
    diskCriticalShare: t("Kritisch unter (% frei)", "Critical below (% free)"),
    diskWarnHours: t("Warnen, wenn voll in (Stunden)", "Warn when full within (hours)"),
    diskCriticalHours: t("Kritisch, wenn voll in (Stunden)", "Critical when full within (hours)"),
    cpuShare: t("Warnen ab (%)", "Warn from (%)"),
    cpuMinutes: t("Dauer (Minuten)", "Duration (minutes)"),
    errorsCount: t("Fehler mindestens", "Errors at least"),
    errorsShare: t("Anteil der Anfragen über (%)", "Share of requests above (%)"),
    errorsMinutes: t("Zeitraum (Minuten)", "Period (minutes)"),
    queueMinutes: t("Stillstand (Minuten)", "Standstill (minutes)"),
    serviceMinutes: t("Ohne Antwort (Minuten)", "Without an answer (minutes)"),
  })[key];

// Shares are typed as percent.
const shown = (key: WarningThreshold, value: number) => String(isShareThreshold(key) ? Math.round(value * 1000) / 10 : value);

export function ActiveWarnings({ active }: { active: Warnings["active"] }) {
  const t = useT();
  return (
    <ul className="mon-advice mon-warnings-active">
      {active.map((w) => {
        const text = warningText(w.params, t, LOCALE_TAG);
        return (
          text && (
            <li key={`${w.trigger}:${w.subject}`} className={w.level === "critical" ? "critical" : "warn"}>
              <div className="mon-advice-head">
                <strong>
                  {text.title}
                  {text.host && ` (${text.host})`}
                </strong>
                <StatusBadge tone={w.level === "critical" ? "error" : "warn"}>{w.level === "critical" ? t("Kritisch", "Critical") : t("Warnung", "Warning")}</StatusBadge>
              </div>
              <p>{text.detail}</p>
              <p className="muted">{t(`Begonnen ${ago(w.since, t)}`, `Started ${ago(w.since, t)}`)}</p>
            </li>
          )
        );
      })}
    </ul>
  );
}

export function WarningsCard({ data, onChange }: { data: Warnings; onChange: () => void }) {
  const t = useT();
  const [off, setOff] = useState<WarningTrigger[]>(data.off);
  const [draft, setDraft] = useState<Partial<Record<WarningThreshold, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useConfirm();
  const saved = data.off.join();
  // The page polls: only another saved value resets what is being changed.
  useEffect(() => setOff(saved ? (saved.split(",") as WarningTrigger[]) : []), [saved]);
  const dirty = Object.keys(draft).length > 0 || [...off].sort().join() !== [...data.off].sort().join();
  const save = async (body: { off: WarningTrigger[]; thresholds: Partial<Record<WarningThreshold, number>> }) => {
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/monitoring", { action: "warnings.save", ...body });
      setDraft({});
      setOff(body.off);
      onChange();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const restoreDefaults = async () => {
    const before = { off: data.off, thresholds: data.thresholds };
    const ok = await save({ off: [], thresholds: { ...WARNING_DEFAULTS } });
    if (ok) showUndo(t("Standardwerte eingesetzt.", "Defaults applied."), () => save(before));
    return ok;
  };
  return (
    <Card
      wide
      id="warnings"
      title={t("Warnungen zum Server", "Server warnings")}
      description={t(
        "Meldet sich bei allen Administratoren, bevor es eng wird: einmal zu Beginn, noch einmal, wenn es kritisch wird, nach 24 Stunden als Erinnerung und mit einer Entwarnung am Ende.",
        "Tells all administrators before things get tight: once at the start, once more when it becomes critical, a reminder after 24 hours and an all-clear at the end.",
      )}
      actions={
        <StatusBadge tone={data.active.some((w) => w.level === "critical") ? "error" : data.active.length ? "warn" : off.length === WARNING_TRIGGERS.length ? "off" : "ok"}>
          {data.active.length ? t(`${data.active.length} aktiv`, `${data.active.length} active`) : off.length === WARNING_TRIGGERS.length ? t("aus", "off") : t("keine Warnung", "no warning")}
        </StatusBadge>
      }
    >
      {data.active.length > 0 && <ActiveWarnings active={data.active} />}
      <form
        className="mon-warnings"
        onSubmit={(e) => {
          e.preventDefault();
          const thresholds = Object.fromEntries(
            Object.entries(draft)
              .map(([key, value]) => [key, Number(value.replace(",", ".")) / (isShareThreshold(key as WarningThreshold) ? 100 : 1)] as const)
              .filter(([, value]) => Number.isFinite(value)),
          );
          void saving.run(() => save({ off, thresholds }));
        }}
      >
        {WARNING_TRIGGERS.map((trigger) => {
          const [name, about] = triggerText(trigger, t);
          const on = !off.includes(trigger);
          return (
            <fieldset key={trigger} data-off={on ? undefined : ""}>
              <legend className="sr-only">{name}</legend>
              <div className="mon-warnings-head">
                <div>
                  <strong>{name}</strong>
                  <small className="muted">{about}</small>
                  {trigger === "errors" && on && !data.counting && (
                    <small className="mon-warnings-hint">{t("Die Statistik ist aus – ohne sie gibt es diese Warnung nicht.", "Statistics are off – without them this warning does not exist.")}</small>
                  )}
                </div>
                <Switch checked={on} disabled={busy} label={t(`Warnen: ${name}`, `Warn about: ${name}`)} onChange={(next) => setOff((o) => (next ? o.filter((x) => x !== trigger) : [...o, trigger]))} />
              </div>
              {on && (
                <div className="mon-warnings-fields">
                  {TRIGGER_THRESHOLDS[trigger].map((key) => {
                    const [min, max] = WARNING_LIMITS[key];
                    return (
                      <label key={key}>
                        <span>{thresholdText(key, t)}</span>
                        <input
                          type="number"
                          required
                          min={shown(key, min)}
                          max={shown(key, max)}
                          step={isWholeThreshold(key) ? 1 : "any"}
                          value={draft[key] ?? shown(key, data.thresholds[key])}
                          disabled={busy}
                          onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                        />
                        <small className="muted">{t(`Standard: ${shown(key, WARNING_DEFAULTS[key])}`, `Default: ${shown(key, WARNING_DEFAULTS[key])}`)}</small>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          );
        })}
        <div className="mon-advice-actions">
          <ConfirmButton type="submit" className="button primary compact" state={saving.state} done={t("Gespeichert", "Saved")} disabled={!dirty || busy}>
            {t("Speichern", "Save")}
          </ConfirmButton>
          <ConfirmButton className="button compact" done={t("Gespeichert", "Saved")} disabled={busy} onClick={restoreDefaults}>
            {t("Standardwerte", "Defaults")}
          </ConfirmButton>
          <span className="mon-warnings-hint" role="status">
            {error}
          </span>
        </div>
        <p className="muted mon-small">
          {t("Kanäle wählt jeder Administrator selbst:", "Each administrator chooses the channels:")} <a href="#settings/notifications/kinds">{t("Einstellungen → Benachrichtigungen", "Settings → Notifications")}</a>
        </p>
      </form>
    </Card>
  );
}
