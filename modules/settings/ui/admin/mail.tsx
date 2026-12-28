"use client";
// Administration → E-Mail: the SMTP state, its queue, the given-up e-mails
// (#1208: mark as resolved, send again, discard; the resolved ones in a
// collapsed history) and a test e-mail.
import { adminRequestError } from "../admin-directory";
import { useState } from "react";
import { ArrowClockwise, Check, CheckCircle, PaperPlaneTilt, Trash } from "@phosphor-icons/react";
import type { MailFailure, MailFailures } from "@/modules/notifications/mail-failures";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { confirmOf, EmptyState, ResponsiveTable, SaveState, StatusBadge, type Column } from "@/modules/ui/ui/form-primitives";
import { useAdmin, useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { dateTime, num } from "./monitoring-format";
import { useAdminSaveButton, AdminStatus, FixLink, useDocs, type StatusItem } from "./parts";

export default function MailSection() {
  const t = useT();
  const docs = useDocs();
  const { data, load, onError } = useAdminData();
  const [to, setTo] = useState("");
  const [status, run] = useAdminSaveButton();
  const [note, setNote] = useState("");
  if (!data) return <AdminLoading />;
  const mail = data.mail;
  const guide = docs("configuration-integrations", "e-mail-smtp");
  const items: StatusItem[] = [
    mail.configured
      ? { tone: "ok", label: t("SMTP eingerichtet", "SMTP set up") }
      : {
          tone: "warn",
          label: t("SMTP nicht eingerichtet", "SMTP not set up"),
        },
  ];
  // SMTP_TLS_REJECT_UNAUTHORIZED=false (#286): never silent.
  if (mail.configured && mail.tlsUnverified)
    items.push({ tone: "warn", label: t("Zertifikatsprüfung aus", "Certificate check off") });
  if (mail.configured && mail.failed)
    items.push({
      tone: "error",
      label: t(`${mail.failed} aufgegeben`, `${mail.failed} given up`),
    });
  if (mail.configured && mail.pending)
    items.push({
      tone: "info",
      label: t(`${mail.pending} in der Warteschlange`, `${mail.pending} queued`),
    });
  return (
    <>
      <AdminStatus items={items} action={!mail.configured ? <FixLink href={guide}>{t("So richtest du es ein", "How to set it up")}</FixLink> : undefined}>
        {mail.configured
          ? t(`${mail.sentWeek} E-Mails in 7 Tagen gesendet.`, `${mail.sentWeek} e-mails sent in 7 days.`)
          : t("Ohne SMTP verschickt K-Note keine E-Mails – Einladungen gehen nur per Link.", "Without SMTP K-Note sends no e-mail – invitations only go by link.")}
      </AdminStatus>
      <SettingGroup
        id="smtp"
        title={t("E-Mail-Versand", "Sending e-mail")}
        description={t(
          "Einladungen, Bestätigungen, Passwort-Links und Zusammenfassungen ungelesener Benachrichtigungen.",
          "Invitations, confirmations, password links and digests of unread notifications.",
        )}
      >
        {mail.configured ? (
          <>
            <SettingRow label={t("Server", "Server")} description={t("Aus SMTP_HOST und SMTP_PORT.", "From SMTP_HOST and SMTP_PORT.")}>
              <code className="admin-break wrap-anywhere [word-break:break-word]">{mail.host}</code>
            </SettingRow>
            {(mail.tlsUnverified || mail.tlsServername) && (
              <SettingRow
                label={t("Zertifikat", "Certificate")}
                description={
                  mail.tlsUnverified
                    ? t(
                        "Zertifikatsprüfung ausgeschaltet (SMTP_TLS_REJECT_UNAUTHORIZED=false): wer im Netz dazwischen sitzt, kann sich als Mailserver ausgeben und das SMTP-Passwort mitlesen. Sicherer: SMTP_TLS_CA und SMTP_TLS_SERVERNAME.",
                        "Certificate check switched off (SMTP_TLS_REJECT_UNAUTHORIZED=false): anyone on the network path can pose as the mail server and read the SMTP password. Safer: SMTP_TLS_CA and SMTP_TLS_SERVERNAME.",
                      )
                    : t(`Geprüft gegen den Namen ${mail.tlsServername} (SMTP_TLS_SERVERNAME).`, `Checked against the name ${mail.tlsServername} (SMTP_TLS_SERVERNAME).`)
                }
              >
                <StatusBadge tone={mail.tlsUnverified ? "warn" : "ok"}>{mail.tlsUnverified ? t("Nicht geprüft", "Not verified") : t("Geprüft", "Verified")}</StatusBadge>
              </SettingRow>
            )}
            <SettingRow label={t("Absender", "Sender")} description={t("Aus SMTP_FROM.", "From SMTP_FROM.")}>
              <code className="admin-break wrap-anywhere [word-break:break-word]">{mail.from}</code>
            </SettingRow>
            <SettingRow
              label={t("Warteschlange", "Queue")}
              description={t(
                `${mail.pending} wartend · ${mail.sentWeek} gesendet (7 Tage) · ${mail.failed} aufgegeben`,
                `${mail.pending} waiting · ${mail.sentWeek} sent (7 days) · ${mail.failed} given up`,
              )}
            >
              <StatusBadge tone={mail.failed ? "error" : "ok"}>{mail.failed ? t("Mit Fehlern", "With errors") : t("In Ordnung", "Fine")}</StatusBadge>
            </SettingRow>
          </>
        ) : (
          <SettingRow
            label={t("Einrichten", "Set up||action")}
            description={
              <>
                {t("In der Umgebung setzen:", "Set in the environment:")} <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASSWORD</code> {t("und", "and")}{" "}
                <code>SMTP_FROM</code>.
              </>
            }
          >
            <FixLink href={guide}>{t("Anleitung", "Guide")}</FixLink>
          </SettingRow>
        )}
        {mail.lastError && (
          <SettingRow label={t("Letzter Fehler", "Last error")} description={mail.lastError}>
            <StatusBadge tone="error">{t("Fehler", "Error")}</StatusBadge>
          </SettingRow>
        )}
      </SettingGroup>
      {mail.failures && (mail.failures.openTotal > 0 || mail.failures.resolvedTotal > 0) && <GivenUp failures={mail.failures} />}
      {mail.configured && (
        <SettingGroup
          id="test"
          title={t("Test-E-Mail", "Test e-mail")}
          description={t("Prüft Server, Zugangsdaten und Absender mit einer echten E-Mail.", "Checks server, credentials and sender with a real e-mail.")}
        >
          <form
            className="setting-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (status.state === "saving") return;
              setNote("");
              return run(async () => {
                await api("/api/admin/mail-test", { to });
                setNote(t(`Test-E-Mail an ${to} gesendet.`, `Test email sent to ${to}.`));
                load().catch((error) => onError(adminRequestError(error, t)));
              });
            }}
          >
            <div className="setting-text display-grid min-w-[0]">
              <label htmlFor="mail-test-to">{t("Empfänger", "Recipient")}</label>
              <small role="status">{note || t("Eine Adresse, die du lesen kannst.", "An address you can read.")}</small>
            </div>
            <div className="setting-control min-w-[0] admin-inline-form">
              <input id="mail-test-to" className="control-md" type="email" required value={to} onChange={(e) => setTo(e.target.value)} />
              <ConfirmButton type="submit" className="button" disabled={status.state === "saving"} state={confirmOf(status)} icon={<PaperPlaneTilt size={16} aria-hidden />} done={t("Gesendet", "Sent")}>
                {t("Test-E-Mail senden", "Send test email")}
              </ConfirmButton>
              <SaveState status={status} errorOnly />
            </div>
          </form>
        </SettingGroup>
      )}
    </>
  );
}

type ActBody = { action: "mail.resolve" | "mail.retry" | "mail.discard"; id?: string };

// Given-up e-mails (#1208): the open ones count as an incident until they are
// resolved, sent again or discarded; resolved ones stay in the history.
function GivenUp({ failures }: { failures: MailFailures }) {
  const t = useT();
  const { load, onError } = useAdmin();
  const [busy, setBusy] = useState(false);
  const act = async (body: ActBody) => {
    if (body.action === "mail.discard") {
      const question = body.id
        ? t("Diese E-Mail verwerfen? Sie wird nicht mehr gesendet.", "Discard this e-mail? It will not be sent.")
        : t(`Alle ${failures.openTotal} offenen aufgegebenen E-Mails verwerfen? Sie werden nicht mehr gesendet.`, `Discard all ${failures.openTotal} open given-up e-mails? They will not be sent.`);
      if (!(await confirmDanger(question, t("Verwerfen", "Discard")))) return false;
    }
    setBusy(true);
    try {
      await api("/api/admin/operations", body);
      await load();
      return true;
    } catch (error) {
      onError(adminRequestError(error, t));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const press = (body: ActBody) => () => {
    act(body).catch((error) => onError(adminRequestError(error, t)));
  };
  const open = failures.openTotal;
  const buttons = (f: MailFailure) => (
    <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
      <ConfirmButton className="text-button" disabled={busy} done={t("Eingereiht", "Queued")} onClick={() => act({ action: "mail.retry", id: f.id })}>
        {t("Erneut senden", "Send again")}
      </ConfirmButton>
      {!f.resolvedAt && (
        <button type="button" className="text-button" disabled={busy} onClick={press({ action: "mail.resolve", id: f.id })}>
          {t("Erledigt", "Resolved")}
        </button>
      )}
      <button type="button" className="text-button danger" disabled={busy} onClick={press({ action: "mail.discard", id: f.id })}>
        {t("Verwerfen", "Discard")}
      </button>
    </span>
  );
  const recipient: Column<MailFailure> = { key: "to", header: t("Empfänger", "Recipient"), primary: true, render: (f) => <span className="mono">{f.recipient}</span> };
  const error: Column<MailFailure> = { key: "error", header: t("Fehler", "Error"), render: (f) => f.error || "–" };
  const actions: Column<MailFailure> = { key: "actions", header: "", align: "end", render: buttons };
  return (
    <SettingGroup
      id="given-up"
      title={t("Aufgegebene E-Mails", "Given-up e-mails")}
      description={t(
        "Nach acht Versuchen aufgegeben. Ist die Ursache behoben, sende sie erneut oder markiere sie als erledigt: Erledigte zählen nicht mehr als Störung und bleiben 30 Tage im Verlauf. Geht später eine E-Mail an dieselbe Adresse raus, ist das von selbst erledigt.",
        "Given up after eight attempts. Once the cause is fixed, send them again or mark them as resolved: resolved ones no longer count as a problem and stay in the history for 30 days. When a later e-mail to the same address goes out, that resolves them by itself.",
      )}
      actions={
        open > 0 ? (
          <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
            <ConfirmButton className="button" disabled={busy} icon={<ArrowClockwise size={16} aria-hidden />} done={t("Eingereiht", "Queued")} onClick={() => act({ action: "mail.retry" })}>
              {open > 1 ? t("Alle erneut senden", "Send all again") : t("Erneut senden", "Send again")}
            </ConfirmButton>
            <button type="button" className="button" disabled={busy} onClick={press({ action: "mail.resolve" })}>
              <Check size={16} aria-hidden /> {open > 1 ? t("Alle als erledigt markieren", "Mark all as resolved") : t("Als erledigt markieren", "Mark as resolved")}
            </button>
            <button type="button" className="button danger" disabled={busy} onClick={press({ action: "mail.discard" })}>
              <Trash size={16} aria-hidden /> {open > 1 ? t("Alle verwerfen", "Discard all") : t("Verwerfen", "Discard")}
            </button>
          </span>
        ) : undefined
      }
    >
      {open > 0 ? (
        <>
          <ResponsiveTable
            label={t("Offene aufgegebene E-Mails", "Open given-up e-mails")}
            rows={failures.open}
            rowKey={(f) => f.id}
            columns={[
              recipient,
              error,
              { key: "attempts", header: t("Versuche", "Attempts"), align: "end", hideOnPhone: true, render: (f) => num(f.attempts) },
              { key: "at", header: t("Aufgegeben", "Given up"), render: (f) => dateTime(f.failedAt) },
              actions,
            ]}
          />
          {open > failures.open.length && <p className="muted">{t(`Die neuesten ${failures.open.length} von ${num(open)}.`, `The latest ${failures.open.length} of ${num(open)}.`)}</p>}
        </>
      ) : (
        <div className="setting-row wide">
          <EmptyState icon={<CheckCircle size={20} />} title={t("Keine offenen – alles erledigt.", "None open – all resolved.")} />
        </div>
      )}
      {failures.resolvedTotal > 0 && (
        <details className="setting-row wide admin-details">
          <summary>{t(`Erledigt (${num(failures.resolvedTotal)})`, `Resolved (${num(failures.resolvedTotal)})`)}</summary>
          <ResponsiveTable
            label={t("Erledigte aufgegebene E-Mails", "Resolved given-up e-mails")}
            rows={failures.resolved}
            rowKey={(f) => f.id}
            columns={[
              recipient,
              error,
              { key: "at", header: t("Aufgegeben", "Given up"), hideOnPhone: true, render: (f) => dateTime(f.failedAt) },
              {
                key: "resolved",
                header: t("Erledigt", "Resolved"),
                render: (f) =>
                  f.resolvedBy === null
                    ? t(`${dateTime(f.resolvedAt ?? 0)} · von selbst (spätere E-Mail zugestellt)`, `${dateTime(f.resolvedAt ?? 0)} · by itself (a later e-mail was delivered)`)
                    : f.resolvedBy
                      ? t(`${dateTime(f.resolvedAt ?? 0)} · von ${f.resolvedBy}`, `${dateTime(f.resolvedAt ?? 0)} · by ${f.resolvedBy}`)
                      : dateTime(f.resolvedAt ?? 0),
              },
              actions,
            ]}
          />
        </details>
      )}
    </SettingGroup>
  );
}
