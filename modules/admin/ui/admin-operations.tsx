"use client";
// Health alerts to a webhook of the operator (modules/admin/admin-ops.ts), a card of
// Administration → Überwachung.
import { displayDateTime } from "@/modules/shared/display-date";
import { useId, useState } from "react";
import { ConfirmButton, useConfirm } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, StatusBadge } from "@/modules/ui/ui/form-primitives";
import type { AlertEvent, OpsOverview } from "@/modules/admin/admin-ops";
import { confirmAsk } from "@/modules/ui/ui/confirm-dialog";

// The form's parts (Tailwind, unit U4+). The actions row keeps `no-select`:
// the chrome rule of app/globals.css matched the old class name (`-actions`).
const ACTIONS = "no-select flex flex-wrap items-center gap-2 py-3.5 px-5.5 border-t border-t-border admin-main-narrow:py-3 admin-main-narrow:px-4";
const CHECK = "flex flex-row items-center gap-2.5 min-h-9 m-0 text-md-plus font-normal cursor-pointer admin-main-narrow:min-h-11";
const CHECK_INPUT = "flex-none size-4.5 m-0";

const when = (ms: number | null) =>
  ms ? displayDateTime(ms) : "–";

type AlertCommand =
  | { action: "alerts.save"; url: string; events: AlertEvent[]; newSecret?: boolean }
  | { action: "alerts.test" | "alerts.check" };

export function AlertsForm({
  alerts,
  busy,
  note,
  send,
  id,
}: {
  alerts: OpsOverview["alerts"];
  busy: boolean;
  note: string;
  send: (body: AlertCommand) => Promise<boolean>;
  id?: string;
}) {
  const t = useT();
  const own = useId();
  const save = useConfirm();
  const [url, setUrl] = useState(alerts.url);
  const [events, setEvents] = useState<AlertEvent[]>(alerts.events);
  const labels: [AlertEvent, string][] = [
    ["backup_failed", t("Backup fehlgeschlagen", "Backup failed")],
    ["storage_high", t("Speicher > 90 % des Kontingents", "Storage > 90 % of the quota")],
    ["worker_error", t("Worker-Fehler", "Worker error")],
    ["login_failures", t("Viele fehlgeschlagene Anmeldungen (50 in einer Stunde)", "Many failed sign-ins (50 in one hour)")],
    ["security", t("Sicherheitsvorfälle (sofort, siehe Sicherheit)", "Security incidents (right away, see Security)")],
    ["litestream_stuck", t("Litestream-Replik hängt (sofort, einmal je Vorfall)", "Litestream replica stuck (right away, once per incident)")],
    ["unexpected_restart", t("Unerwartete Neustarts: ein Absturz oder zwei in einer Stunde (sofort, einmal je Vorfall)", "Unexpected restarts: a crash or two within an hour (right away, once per incident)")],
    ["server_warning", t("Warnungen zum Server: Arbeitsspeicher, Speicherplatz, CPU, Fehler, Warteschlangen, Dienste (sofort, mit Entwarnung)", "Server warnings: memory, disk space, CPU, errors, queues, services (right away, with an all-clear)")],
  ];
  return (
    <SettingGroup
      id={id}
      title={t("Warnungen per Webhook", "Alerts by webhook")}
      description={t(
        "K-Note sendet eine signierte JSON-Nachricht (X-Flowplan-Signature: sha256=HMAC des Inhalts), sobald ein Ereignis eintritt – je Ereignis höchstens einmal am Tag. Leere Adresse schaltet die Warnungen aus.",
        "K-Note sends a signed JSON message (X-Flowplan-Signature: sha256=HMAC of the body) when an event occurs – at most once a day per event. An empty address turns alerts off.",
      )}
      actions={<StatusBadge tone={alerts.url ? "ok" : "off"}>{alerts.url ? t("Eingerichtet", "Set up") : t("Aus", "Off")}</StatusBadge>}
    >
      <form
        className="display-grid"
        onSubmit={(e) => {
          e.preventDefault();
          return save.run(() => send({ action: "alerts.save", url, events }));
        }}
      >
        <SettingRow label={t("Webhook-Adresse", "Webhook address")} description={t("https:// – z. B. ein Kanal in Slack, Teams oder ntfy.", "https:// – e.g. a channel in Slack, Teams or ntfy.")} id={`${own}-url`}>
          <input id={`${own}-url`} className={CONTROL.lg} type="url" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
        </SettingRow>
        <SettingRow label={t("Ereignisse", "Events")} description={t("Wofür eine Warnung gesendet wird.", "What sends an alert.")} wide>
          <fieldset className="display-grid gap-0.5 m-0 p-0 border-none">
            <legend className="sr-only">{t("Ereignisse", "Events")}</legend>
            {labels.map(([event, label]) => (
              <label key={event} className={CHECK}>
                <input
                  type="checkbox"
                  className={CHECK_INPUT}
                  checked={events.includes(event)}
                  onChange={(e) => setEvents((list) => (e.target.checked ? [...list, event] : list.filter((x) => x !== event)))}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        </SettingRow>
        {alerts.secret && (
          <SettingRow label={t("Signaturschlüssel", "Signing key")} description={t("Damit prüft der Empfänger die Signatur.", "The receiver checks the signature with it.")} id={`${own}-secret`}>
            <input id={`${own}-secret`} className={`${CONTROL.lg} font-mono`} readOnly value={alerts.secret} onFocus={(e) => e.target.select()} />
          </SettingRow>
        )}
        <div className={ACTIONS}>
          <ConfirmButton type="submit" className="button primary" disabled={busy} state={save.state} done={t("Gespeichert", "Saved")}>
            {t("Speichern", "Save")}
          </ConfirmButton>
          {alerts.url && (
            <>
              <ConfirmButton className="button" disabled={busy} done={t("Gesendet", "Sent")} onClick={() => send({ action: "alerts.test" })}>
                {t("Test senden", "Send test")}
              </ConfirmButton>
              <ConfirmButton className="button" disabled={busy} done={t("Geprüft", "Checked||verified")} onClick={() => send({ action: "alerts.check" })}>
                {t("Jetzt prüfen", "Check now")}
              </ConfirmButton>
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={async () => {
                  if (await confirmAsk(t("Neuen Signaturschlüssel erzeugen? Der Empfänger braucht ihn dann ebenfalls.", "Create a new signing secret? The receiver then needs it as well."), t("Neu erzeugen", "Create")))
                    await send({ action: "alerts.save", url, events, newSecret: true });
                }}
              >
                {t("Neuer Schlüssel", "New secret")}
              </button>
            </>
          )}
          {note && (
            <span className="muted" role="status">
              {note}
            </span>
          )}
        </div>
      </form>
      {!!alerts.sent.length && (
        <div className="mon-sent border-t border-t-border px-5.5 pt-3 pb-4 admin-main-narrow:px-4 admin-main-narrow:pb-3" data-alert-history>
          <h3 className="m-0 mb-2 text-sm font-semibold text-secondary-text">{t("Zuletzt gesendet", "Last sent")}</h3>
          <ul className="display-grid m-0 list-none gap-2 p-0">
            {alerts.sent.map((s) => (
              <li key={`${s.event}:${s.day}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem]">
                <StatusBadge tone={s.error ? "error" : "ok"}>{s.error ? t("Fehler", "Error") : `HTTP ${s.status}`}</StatusBadge>
                <span>{labels.find(([e]) => e === s.event)?.[1] || s.event}</span>
                <small className="muted wrap-anywhere">
                  {when(s.sent_at)}
                  {s.error ? ` · ${s.error}` : ""}
                </small>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingGroup>
  );
}
