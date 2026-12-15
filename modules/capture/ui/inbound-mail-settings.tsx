"use client";
// Settings → Allgemein (workspace) → "E-Mail-Eingang": addresses that turn incoming
// mail into pages or records (modules/capture/inbound-mail.ts). Owners create them with
// a target, allowed senders and an optional signing key, copy the webhook
// URL (or the IMAP address), rotate the token and remove them.
import { displayDateTime } from "@/modules/shared/display-date";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { ArrowsClockwise, Copy, EnvelopeSimple, Plus, Trash } from "@phosphor-icons/react";
import { tr } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import type { Page } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api, friendlyError } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, StatusBadge } from "@/modules/ui/ui/form-primitives";

type Address = {
  id: string;
  label: string;
  pageId: string;
  target: { title: string; kind: string; deleted: boolean };
  senders: string[];
  signed: boolean;
  webhookUrl: string;
  email: string;
  lastReceivedAt: number | null;
  lastError: string | null;
  received: number;
};
type Listing = { imap: boolean; domain: string; addresses: Address[] };

const when = (ms: number | null) =>
  ms ? displayDateTime(new Date(ms)) : tr("noch nie", "never yet");

type InboundProps = { workspaceId: string; pages: Page[]; onError: (message: string) => void };
type InboundAction =
  | { action: "inbound.save"; pageId: string; label: string; senders: string[]; secret?: string }
  | { action: "inbound.rotate" | "inbound.delete"; id: string };

export function InboundMailSettings(props: InboundProps) {
  return <WorkspaceAddresses key={props.workspaceId} {...props} />;
}

function WorkspaceAddresses({ workspaceId, pages, onError }: InboundProps) {
  const t = useT();
  const [data, setData] = useState<Listing | null>(null);
  const [pageId, setPageId] = useState("");
  const [label, setLabel] = useState("");
  const [senders, setSenders] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const liveErrorRef = useLiveRef(onError);
  const targets = pages.filter((p) => p.workspace_id === workspaceId && !p.deleted_at && !p.synced && !p.journal_date && (p.kind === "document" || p.kind === "database" || p.kind === "workflow"));
  const canCreate = !!data && targets.some((p) => p.id === pageId) && !!senders.trim();
  const load = useCallback((signal: AbortSignal) =>
    api<Listing>(`/api/inbound-mail?workspace=${workspaceId}`, undefined, {}, signal), [workspaceId]);
  useAbortableTask(load, {
    reload,
    onSuccess: (next) => {
      setData(next);
      setBusy(false);
      pending.current = false;
    },
    onError: (error) => {
      setFailed(true);
      setBusy(false);
      pending.current = false;
      onError(friendlyError(error));
    },
  });
  function refresh() {
    setData(null);
    setFailed(false);
    setReload((n) => n + 1);
  }
  async function act(body: InboundAction) {
    if (!liveErrorRef.current || pending.current || !data) return;
    pending.current = true;
    setBusy(true);
    try {
      await api("/api/command", { workspaceId, ...body });
      if (!liveErrorRef.current) return;
      if (body.action === "inbound.save") {
        setLabel("");
        setSenders("");
        setSecret("");
        setAdding(false);
      }
      refresh();
    } catch (error) {
      pending.current = false;
      setBusy(false);
      liveErrorRef.current?.(friendlyError(error));
    }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      liveErrorRef.current?.(friendlyError(null));
    }
  }
  const unexpectedError = () => liveErrorRef.current?.(friendlyError(null));
  const form = (
    <form
      method="post"
      action="/api/auth/no-script"
      className="ws-form display-grid gap-fixed-14"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canCreate) return;
        act({
          action: "inbound.save",
          pageId,
          label: label.trim(),
          senders: senders.split(/[\s,;]+/).filter(Boolean),
          ...(!!secret.trim() && { secret: secret.trim() }),
        }).catch(unexpectedError);
      }}
    >
      <div className="ws-field display-grid gap-fixed-6 min-w-0">
        <label htmlFor="inbound-target">{t("Ziel der E-Mails", "Target of the e-mails")}</label>
        <Select id="inbound-target" disabled={busy} required value={pageId} onChange={(e) => setPageId(e.target.value)}>
          <option value="">{t("Ziel wählen …", "Choose a target …")}</option>
          {targets.map((p) => (
            <option key={p.id} value={p.id}>
              {(p.kind === "database" ? t("Datenbank: ", "Database: ") : p.kind === "workflow" ? t("Workflow: ", "Workflow: ") : t("Seite: ", "Page: ")) + (p.title || t("Ohne Titel", "Untitled"))}
            </option>
          ))}
        </Select>
        <small>{t("E-Mails werden Unterseiten einer Seite oder Einträge einer Datenbank – oder starten einen Workflow (Auslöser „E-Mail empfangen“).", "E-mails become subpages of a page or records of a database – or start a workflow (trigger “E-mail received”).")}</small>
      </div>
      <div className="ws-field display-grid gap-fixed-6 min-w-0">
        <label htmlFor="inbound-label">{t("Bezeichnung (optional)", "Label (optional)")}</label>
        <input disabled={busy} id="inbound-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} />
      </div>
      <div className="ws-field display-grid gap-fixed-6 min-w-0">
        <label htmlFor="inbound-senders">{t("Erlaubte Absender", "Allowed senders")}</label>
        <input disabled={busy} id="inbound-senders" required value={senders} onChange={(e) => setSenders(e.target.value)} placeholder="firma.de, ada@example.org" aria-describedby="inbound-senders-hint" />
        <small id="inbound-senders-hint">{t("Adressen oder Domains, durch Komma getrennt.", "Addresses or domains, separated by commas.")}</small>
      </div>
      <div className="ws-field display-grid gap-fixed-6 min-w-0">
        <label htmlFor="inbound-secret">{t("Signaturschlüssel (optional)", "Signing key (optional)")}</label>
        <input disabled={busy} id="inbound-secret" value={secret} onChange={(e) => setSecret(e.target.value)} type="password" autoComplete="off" aria-describedby="inbound-secret-hint" />
        <small id="inbound-secret-hint">{t("Für die HMAC-Prüfung des Webhooks.", "For the HMAC check of the webhook.")}</small>
      </div>
      <div className="ws-form-actions">
        <button type="button" className="button" onClick={() => setAdding(false)} disabled={busy}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button className="button primary" disabled={busy || !canCreate}>
          {t("Adresse anlegen", "Create address")}
        </button>
      </div>
    </form>
  );
  return (
    <SettingGroup
      id="inbound-mail"
      title={t("E-Mail-Eingang", "Inbound e-mail")}
      description={t(
        "Weitergeleitete E-Mails werden zu Unterseiten einer Seite oder zu Einträgen einer Datenbank, mit Anhängen. Nur Absender aus der Liste werden angenommen; HTML wird bereinigt, externe Bilder entfernt. Höchstens 60 E-Mails pro Stunde und Adresse.",
        "Forwarded e-mails become subpages of a page or records of a database, attachments included. Only senders on the list are accepted; HTML is cleaned and remote images are removed. At most 60 e-mails per hour and address.",
      )}
      actions={
        !!data?.addresses.length && !adding ? (
          <button type="button" className="button" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t("Adresse anlegen", "Create address")}
          </button>
        ) : undefined
      }
    >
      {failed && <button type="button" className="button" onClick={refresh}>{t("Erneut versuchen", "Try again")}</button>}
      {adding && <div className="setting-row wide">{form}</div>}
      {data && !data.addresses.length && !adding && (
        <div className="setting-row wide">
          <EmptyState
            icon={<EnvelopeSimple size={20} />}
            title={t("Noch keine Adresse", "No address yet")}
            action={
              <button type="button" className="button primary" onClick={() => setAdding(true)}>
                <Plus aria-hidden /> {t("Adresse anlegen", "Create address")}
              </button>
            }
          >
            {t("Lege eine Adresse an, um E-Mails in eine Seite oder Datenbank zu leiten.", "Create an address to route e-mails into a page or database.")}
          </EmptyState>
        </div>
      )}
      {!!data?.addresses.length && (
        <ul className="ws-list display-grid m-0 p-0 list-none" aria-label={t("Adressen", "Addresses")}>
          {data.addresses.map((a) => {
            const address = data.imap && a.email ? a.email : a.webhookUrl;
            return (
              <li key={a.id} className="ws-item border-t border-t-border">
                <span className="ws-item-icon display-grid place-items-center rounded-fixed-10 bg-surface text-secondary-text" aria-hidden>
                  <EnvelopeSimple size={18} />
                </span>
                <div className="ws-item-text display-grid gap-fixed-3 min-w-0 text-md-plus">
                  <strong>
                    {a.label || a.target.title || t("Ohne Titel", "Untitled")}
                    {a.target.deleted && <StatusBadge tone="warn">{t("Ziel im Papierkorb", "target in the trash")}</StatusBadge>}
                    {a.lastError && <StatusBadge tone="error">{t("Fehler", "Error")}</StatusBadge>}
                  </strong>
                  <code>{address}</code>
                  {data.imap && a.email && <code>{a.webhookUrl}</code>}
                  <small>
                    {(a.target.kind === "database" ? t("Datenbank", "Database") : a.target.kind === "workflow" ? t("Workflow", "Workflow") : t("Seite", "Page")) + `: ${a.target.title || t("Ohne Titel", "Untitled")} · `}
                    {t("Absender", "Senders")}: {a.senders.join(", ")}
                    {a.signed ? ` · ${t("signiert", "signed")}` : ""}
                  </small>
                  <small>
                    {t(`${a.received} empfangen, zuletzt ${when(a.lastReceivedAt)}`, `${a.received} received, last ${when(a.lastReceivedAt)}`)}
                    {a.lastError ? ` · ${serverMessage(a.lastError)}` : ""}
                  </small>
                </div>
                <span className="ws-item-controls min-w-0">
                  <button type="button" className="icon-button" title={t("Adresse kopieren", "Copy address")} aria-label={t("Adresse kopieren", "Copy address")} disabled={busy} onClick={() => copy(address).catch(unexpectedError)}>
                    <Copy size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    title={t("Neues Token erzeugen", "Generate a new token")}
                    aria-label={t("Neues Token erzeugen", "Generate a new token")}
                    disabled={busy}
                    onClick={() => {
                      confirmDanger(t("Die bisherige Adresse funktioniert danach nicht mehr. Fortfahren?", "The current address stops working. Continue?"), t("Neu erzeugen", "Regenerate"))
                        .then((ok) => { if (ok) return act({ action: "inbound.rotate", id: a.id }); })
                        .catch(unexpectedError);
                    }}
                  >
                    <ArrowsClockwise size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-button ws-danger-icon"
                    title={t("Löschen", "Delete")}
                    aria-label={t("E-Mail-Eingang löschen", "Delete inbound address")}
                    disabled={busy}
                    onClick={() => {
                      confirmDanger(t("Diesen E-Mail-Eingang löschen?", "Delete this inbound address?"), t("Löschen", "Delete"))
                        .then((ok) => { if (ok) return act({ action: "inbound.delete", id: a.id }); })
                        .catch(unexpectedError);
                    }}
                  >
                    <Trash size={18} />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="setting-row wide">
        <p className="ws-note m-0 text-secondary-text text-md leading-normal">
          {t(
            "Workflows mit „Nur geprüfte Absender“ starten nur, wenn die Administration INBOUND_MAIL_AUTHSERV_ID setzt – die Kennung, mit der der eigene Mailserver oder Anbieter seinen Authentication-Results-Header beginnt.",
            "Workflows set to “Verified senders only” start only once the administrators set INBOUND_MAIL_AUTHSERV_ID – the id your own mail server or provider starts its Authentication-Results header with.",
          )}
        </p>
      </div>
      {data && !data.imap && (
        <div className="setting-row wide">
          <p className="ws-note m-0 text-secondary-text text-md leading-normal">
            {t(
              "Die Webhook-Adresse trägst du bei Mailgun, Postmark, SendGrid oder in einem Cloudflare Email Worker ein. Für ein eigenes Postfach per IMAP setzt die Administration INBOUND_IMAP_HOST und INBOUND_MAIL_DOMAIN.",
              "Enter the webhook address at Mailgun, Postmark, SendGrid or in a Cloudflare Email Worker. For a mailbox of your own over IMAP the administrators set INBOUND_IMAP_HOST and INBOUND_MAIL_DOMAIN.",
            )}
          </p>
        </div>
      )}
    </SettingGroup>
  );
}
