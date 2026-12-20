"use client";
// Settings → Konto & Sicherheit → Nachricht bei Inaktivität (#282,
// modules/auth/dead-man-switch.ts): one switch per workspace the person is a full
// member of – period, note, recipients, what counts as a sign of life, the
// coupling to emergency access (#281) – with its state ("nächste Erinnerung
// am …", "wird verschickt am …"), "Ich bin da" and a preview of the e-mail
// that renders it without sending.
import { z } from "zod/mini";
import { accountMessage } from "./account-message";
import { displayDateTime } from "@/modules/shared/display-date";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, StatusBadge, Switch } from "@/modules/ui/ui/form-primitives";
import {
  DEADMAN_DEFAULT_PERIOD,
  DEADMAN_MAX_NOTE,
  DEADMAN_MAX_RECIPIENTS,
  DEADMAN_PERIOD_DAYS,
  type DeadmanOverview,
  type DeadmanPreview,
  type DeadmanSource,
  type DeadmanWorkspace,
} from "@/modules/auth/dead-man-kinds";

const when = (ms: number | null) => (ms ? displayDateTime(ms) : "");
type Draft = { enabled: boolean; periodDays: number; note: string; recipients: string; source: DeadmanSource; grantEmergency: boolean };
const addresses = (text: string) =>
  text
    .split(/[\s,;]+/)
    .map((a) => a.trim())
    .filter(Boolean);

export function DeadManSwitchSettings({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const [data, setData] = useState<DeadmanOverview | null>(null),
    [editing, setEditing] = useState<string | null>(null),
    [draft, setDraft] = useState<Draft | null>(null),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<DeadmanPreview | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    const result = await api<DeadmanOverview>("/api/deadman", undefined, {}, signal);
    if (!signal?.aborted) setData(result);
  }, []);
  const refresh = useCallback((signal: AbortSignal) => {
    load(signal).catch((cause) => {
      if (!signal.aborted) onError(accountMessage(cause));
    });
  }, [load, onError]);
  useSubscription(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  type Command =
    | { action: "deadman.remove" | "deadman.checkin"; workspaceId: string }
    | ({ action: "deadman.save" | "deadman.preview" } & ReturnType<typeof body>);
  const act = async <Result,>(input: Command) => {
    setBusy(true);
    const work = async () => {
      try {
        const result = await api<Result>("/api/command", input);
        await load().catch((cause) => onError(accountMessage(cause)));
        return result ?? true;
      } catch (e) {
        onError(accountMessage(e));
        return null;
      }
    };
    return await work().finally(() => {
      setBusy(false);
    });
  };
  if (!data)
    return (
      <SettingGroup id="deadman" title={t("Nachricht bei Inaktivität", "Inactivity message")}>
        <SettingRow label={t("Status", "Status")}>
          <span className="settings-loading" role="status">
            {t("Wird geladen …", "Loading …")}
          </span>
        </SettingRow>
      </SettingGroup>
    );
  const startEdit = (w: DeadmanWorkspace) => {
    const s = w.switch;
    setEditing(w.workspaceId);
    setDraft({
      enabled: s ? s.state !== "off" : true,
      periodDays: s?.periodDays ?? DEADMAN_DEFAULT_PERIOD,
      note: s?.note ?? "",
      recipients: (s?.recipients ?? []).join("\n"),
      source: s?.source ?? "account",
      grantEmergency: s?.grantEmergency ?? false,
    });
  };
  const body = (workspaceId: string, d: Draft) => ({
    workspaceId,
    enabled: d.enabled,
    periodDays: d.periodDays,
    note: d.note,
    recipients: addresses(d.recipients),
    source: d.source,
    grantEmergency: d.grantEmergency,
  });
  const status = (w: DeadmanWorkspace) => {
    const s = w.switch;
    if (!s || s.state === "off") return <StatusBadge tone="off">{t("Aus", "Off")}</StatusBadge>;
    if (s.state === "fired") return <StatusBadge tone="error">{t(`Verschickt am ${when(s.firedAt)}`, `Sent on ${when(s.firedAt)}`)}</StatusBadge>;
    return <StatusBadge tone={s.nextWarningAt && s.nextWarningAt <= Date.now() + 7 * 86_400_000 ? "warn" : "ok"}>{t("Eingeschaltet", "On")}</StatusBadge>;
  };
  const recipientCount = draft ? addresses(draft.recipients).length : 0;
  return (
    <SettingGroup
      id="deadman"
      title={t("Nachricht bei Inaktivität", "Inactivity message")}
      description={t(
        "Nutzt du K-Note eine gewählte Zeit lang nicht, verschickt K-Note eine Notiz von dir an Menschen, die du auswählst – etwa damit deine Familie weiß, wie sie an deine Daten kommt. Vorher erinnern wir dich 7, 3 und 1 Tag vorher; jede Nutzung setzt die Frist zurück.",
        "If you do not use K-Note for a chosen time, K-Note sends a note of yours to people you choose – so your family knows how to reach your data, for example. We remind you 7, 3 and 1 day before; any use resets the period.",
      )}
    >
      {/* Not available: said once, by the row below with its reason (#579). */}
      {!data.available && (
        <SettingRow wide label={t("Nicht verfügbar", "Not available")}>
          <p className="deadman-note max-w-[62ch] [line-height:1.5]">
            {!data.enabled
              ? t(
                  "Die Administration hat die Nachricht bei Inaktivität für diese Instanz ausgeschaltet. Solange werden keine Erinnerungen und keine Nachrichten verschickt.",
                  "The administration switched the inactivity message off for this instance. Meanwhile no reminders and no messages are sent.",
                )
              : t(
                  "Auf dieser Instanz ist kein E-Mail-Versand eingerichtet. Ohne ihn kann K-Note dich nicht erinnern und keine Nachricht verschicken.",
                  "This instance has no e-mail delivery set up. Without it K-Note can neither remind you nor send a message.",
                )}
          </p>
        </SettingRow>
      )}
      <SettingRow
        wide
        label={t("Deine Arbeitsbereiche", "Your workspaces")}
        description={t(
          "Eine Nachricht je Arbeitsbereich, höchstens drei. Die Empfänger brauchen kein Konto; sie bekommen nur deine Notiz, nichts aus dem Arbeitsbereich.",
          "One message per workspace, at most three. Recipients need no account; they only get your note, nothing from the workspace.",
        )}
      >
        <ul className="emergency-list display-grid gap-[0] m-[0] p-[0] [list-style:none]">
          {data.workspaces.length === 0 && <li className="emergency-empty">{t("Du bist in keinem Arbeitsbereich Mitglied.", "You are not a member of any workspace.")}</li>}
          {data.workspaces.map((w) => {
            const s = w.switch;
            const open = editing === w.workspaceId && draft;
            return (
              <li key={w.workspaceId} className="emergency-item flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-10)_0] deadman-item">
                <span className="emergency-who display-grid gap-fixed-2 flex-[1_1_theme(--spacing-fixed-240)] min-w-[0]">
                  <strong>{w.name}</strong>
                  {s && s.state !== "off" && (
                    <small>
                      {t(`${s.periodDays} Tage ohne Nutzung`, `${s.periodDays} days without use`)} ·{" "}
                      {s.source === "workspace" ? t("nur dieser Arbeitsbereich zählt", "only this workspace counts") : t("jede Nutzung des Kontos zählt", "any use of the account counts")} ·{" "}
                      {t(`an ${s.recipients.join(", ")}`, `to ${s.recipients.join(", ")}`)}
                    </small>
                  )}
                  {s?.state === "armed" && (
                    <small>
                      {s.nextWarningAt ? t(`Nächste Erinnerung am ${when(s.nextWarningAt)}`, `Next reminder on ${when(s.nextWarningAt)}`) + " · " : ""}
                      {t(`Wird verschickt am ${when(s.fireAt)}, wenn du dich bis dahin nicht meldest`, `Sent on ${when(s.fireAt)} unless you check in by then`)}
                    </small>
                  )}
                  {s?.state === "fired" && (
                    <small>
                      {t(
                        `Verschickt am ${when(s.firedAt)} an ${s.firedTo.join(", ")}. Mit deiner nächsten Nutzung ist sie wieder eingeschaltet.`,
                        `Sent on ${when(s.firedAt)} to ${s.firedTo.join(", ")}. It is switched on again with your next use.`,
                      )}
                    </small>
                  )}
                </span>
                {status(w)}
                <span className="emergency-actions flex flex-wrap gap-fixed-6">
                  {s && s.state !== "off" && (
                    <button className="button compact" disabled={busy} onClick={() => act({ action: "deadman.checkin", workspaceId: w.workspaceId })}>
                      {t("Ich bin da", "I'm here")}
                    </button>
                  )}
                  {!open && (data.available || s) && (
                    <button className="button compact" disabled={busy} onClick={() => startEdit(w)}>
                      {s ? t("Bearbeiten", "Edit") : t("Einrichten", "Set up||action")}
                    </button>
                  )}
                </span>
                {open && (
                  <form
                    className="deadman-form display-grid gap-fixed-12 flex-[1_1_100%] p-[theme(--spacing-fixed-12)_0_theme(--spacing-fixed-4)]"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await act({ action: "deadman.save", ...body(w.workspaceId, draft) })) {
                        setEditing(null);
                        setDraft(null);
                      }
                    }}
                  >
                    <label className="deadman-field min-w-[0] deadman-inline items-start">
                      <Switch checked={draft.enabled} disabled={!data.available && !draft.enabled} onChange={(on) => setDraft({ ...draft, enabled: on })} label={t("Eingeschaltet", "On")} />
                      <span>{t("Eingeschaltet", "On")}</span>
                    </label>
                    <div className="deadman-row flex flex-wrap gap-fixed-12">
                      <label className="deadman-field min-w-[0]">
                        <span>{t("Verschicken nach", "Send after")}</span>
                        <Select className={CONTROL.sm} value={draft.periodDays} onChange={(e) => setDraft({ ...draft, periodDays: Number(e.target.value) })}>
                          {DEADMAN_PERIOD_DAYS.map((d) => (
                            <option key={d} value={d}>
                              {t(`${d} Tagen ohne Nutzung`, `${d} days without use`)}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <label className="deadman-field min-w-[0]">
                        <span>{t("Als Nutzung zählt", "Counts as use")}</span>
                        <Select className={CONTROL.md} value={draft.source} onChange={(e) => {
                          const source = e.target.value;
                          if (source === "account" || source === "workspace") setDraft({ ...draft, source });
                        }}>
                          <option value="account">{t("Jede Nutzung meines Kontos", "Any use of my account")}</option>
                          <option value="workspace">{t("Nur Nutzung dieses Arbeitsbereichs", "Only use of this workspace")}</option>
                        </Select>
                      </label>
                    </div>
                    <label className="deadman-field min-w-[0]">
                      <span>{t("Notiz", "Note")}</span>
                      <textarea
                        rows={6}
                        maxLength={DEADMAN_MAX_NOTE}
                        value={draft.note}
                        onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                        placeholder={t("Was sollen deine Angehörigen wissen? Zum Beispiel, wo deine Zugangsdaten liegen.", "What should your relatives know? Where your credentials are kept, for example.")}
                      />
                      <small>
                        {t(`${draft.note.length} von ${DEADMAN_MAX_NOTE} Zeichen. Text oder Markdown, so wie geschrieben verschickt – schreib keine Passwörter hinein.`, `${draft.note.length} of ${DEADMAN_MAX_NOTE} characters. Text or Markdown, sent as written – do not put passwords in it.`)}
                      </small>
                    </label>
                    <label className="deadman-field min-w-[0]">
                      <span>{t("Empfänger", "Recipients")}</span>
                      <textarea rows={3} value={draft.recipients} onChange={(e) => setDraft({ ...draft, recipients: e.target.value })} placeholder="name@example.com" />
                      <small>
                        {t(`Eine E-Mail-Adresse je Zeile, höchstens ${DEADMAN_MAX_RECIPIENTS} (jetzt ${recipientCount}). Jede Änderung melden wir dir per E-Mail.`, `One e-mail address per line, at most ${DEADMAN_MAX_RECIPIENTS} (now ${recipientCount}). We tell you of every change by e-mail.`)}
                      </small>
                    </label>
                    {data.emergency && (
                      <label className="deadman-field min-w-[0] deadman-inline items-start">
                        <Switch checked={draft.grantEmergency} onChange={(on) => setDraft({ ...draft, grantEmergency: on })} label={t("Notfallzugriff für meine Vertrauenspersonen sofort freigeben", "Grant emergency access to my trusted contacts at once")} />
                        <span>
                          {t("Notfallzugriff für meine Vertrauenspersonen sofort freigeben", "Grant emergency access to my trusted contacts at once")}
                          <small>
                            {data.trustedContacts
                              ? t(
                                  `Wird die Nachricht verschickt, bekommen deine Vertrauenspersonen (${data.trustedContacts}) ohne Wartezeit Lesezugriff – nur wer die Rolle schon mindestens so lange angenommen hat wie die eigene Wartezeit.`,
                                  `When the message is sent, your trusted contacts (${data.trustedContacts}) get read access without the waiting period – only those who accepted the role at least as long ago as their own waiting period.`,
                                )
                              : t("Du hast noch keine Vertrauenspersonen (siehe Notfallzugriff oben).", "You have no trusted contacts yet (see Emergency access above).")}
                          </small>
                        </span>
                      </label>
                    )}
                    <div className="emergency-actions flex flex-wrap gap-fixed-6">
                      <button className="button primary" type="submit" disabled={busy}>
                        {t("Speichern", "Save")}
                      </button>
                      <button
                        className="button"
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          const result = await act<DeadmanPreview>({ action: "deadman.preview", ...body(w.workspaceId, draft) });
                          if (result !== true && (z.util.isObject(result) || Array.isArray(result))) setPreview(result);
                        }}
                      >
                        {t("Vorschau der E-Mail", "Preview the e-mail")}
                      </button>
                      <button
                        className="button"
                        type="button"
                        onClick={() => {
                          setEditing(null);
                          setDraft(null);
                        }}
                      >
                        {t("Abbrechen", "Cancel")}
                      </button>
                      {s && (
                        <button
                          className="button danger"
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            if (await act({ action: "deadman.remove", workspaceId: w.workspaceId })) {
                              setEditing(null);
                              setDraft(null);
                            }
                          }}
                        >
                          {t("Entfernen", "Remove")}
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </SettingRow>
      <Modal sheet
        open={!!preview}
        onClose={() => setPreview(null)}
        title={t("Vorschau der E-Mail", "Preview of the e-mail")}
        wide
        actions={
          <button className="button" onClick={() => setPreview(null)}>
            {t("Schließen", "Close")}
          </button>
        }
      >
        {preview && (
          <div className="deadman-preview">
            <p className="deadman-note max-w-[62ch] [line-height:1.5]">{t("So sieht die E-Mail aus. Nichts wurde verschickt.", "This is what the e-mail looks like. Nothing was sent.")}</p>
            <dl>
              <dt>{t("Von", "From")}</dt>
              <dd>{preview.from}</dd>
              <dt>{t("An", "To")}</dt>
              <dd>{preview.to.join(", ") || "–"}</dd>
              <dt>{t("Betreff", "Subject")}</dt>
              <dd>{preview.subject}</dd>
            </dl>
            <pre className="emergency-markdown max-h-[60vh] overflow-auto whitespace-pre-wrap [word-break:break-word] [font-family:var(--font-mono,_ui-monospace,_monospace)] [font-size:var(--text-md)]">{preview.text}</pre>
          </div>
        )}
      </Modal>
    </SettingGroup>
  );
}
