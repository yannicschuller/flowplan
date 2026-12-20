"use client";
// Settings → Allgemein (workspace) → "E-Mail-Eingang": addresses that turn incoming
// mail into pages or records (modules/capture/inbound-mail.ts). Owners create them with
// a target, allowed senders and an optional signing key, copy the webhook
// URL (or the IMAP address), rotate the token and remove them. #1093: the
// allow-list takes whole domains and, explicitly, everyone (limits per
// sender, the sender check, a review list); a database target can switch
// on replies to requesters (the sender goes into the requester property,
// records answer by e-mail; only to addresses that wrote in, unless
// "Antworten auch an neu eingetragene Adressen" is on). Held-back mail waits below its address for an
// owner to approve or reject it.
import { displayDateTime } from "@/modules/shared/display-date";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { ArrowsClockwise, Check, Copy, EnvelopeSimple, PencilSimple, Plus, Trash, X } from "@phosphor-icons/react";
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
  everyone?: boolean;
  replies?: boolean;
  requesterField?: string | null;
  requesterFieldId?: string | null;
  repliesUnknown?: boolean;
  emailFields?: { id: string; name: string }[];
  review?: { id: string; kind: "new" | "answer"; reason: "auth" | "requester"; sender: string; subject: string; receivedAt: number }[];
};
type Listing = { imap: boolean; domain: string; replyMail?: boolean; addresses: Address[] };

const when = (ms: number | null) =>
  ms ? displayDateTime(new Date(ms)) : tr("noch nie", "never yet");

type InboundProps = { workspaceId: string; pages: Page[]; onError: (message: string) => void };
type InboundAction =
  | {
      action: "inbound.save";
      id?: string;
      pageId: string;
      label: string;
      senders: string[];
      secret?: string;
      replies: boolean;
      requesterField?: string | null;
      repliesUnknown?: boolean;
    }
  | { action: "inbound.rotate" | "inbound.delete"; id: string }
  | { action: "inbound.review"; id: string; review: string; decision: "approve" | "reject" };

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
  const [everyone, setEveryone] = useState(false);
  const [replies, setReplies] = useState(false);
  const [requesterField, setRequesterField] = useState("");
  const [repliesUnknown, setRepliesUnknown] = useState(false);
  // The address being changed (null: a new one).
  const [editing, setEditing] = useState<Address | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const liveErrorRef = useLiveRef(onError);
  const targets = pages.filter((p) => p.workspace_id === workspaceId && !p.deleted_at && !p.synced && !p.journal_date && (p.kind === "document" || p.kind === "database" || p.kind === "workflow"));
  const canCreate = !!data && targets.some((p) => p.id === pageId) && (!!senders.trim() || everyone);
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
      if (body.action === "inbound.save") reset();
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
  const reset = () => {
    setLabel("");
    setSenders("");
    setSecret("");
    setEveryone(false);
    setReplies(false);
    setRequesterField("");
    setRepliesUnknown(false);
    setEditing(null);
    setAdding(false);
  };
  const edit = (a: Address) => {
    setEditing(a);
    setPageId(a.pageId);
    setLabel(a.label);
    setSenders(a.senders.filter((x) => x !== "*").join(", "));
    setSecret("");
    setEveryone(!!a.everyone);
    setReplies(!!a.replies);
    setRequesterField(a.requesterFieldId || "");
    setRepliesUnknown(!!a.repliesUnknown);
    setAdding(true);
  };
  const targetKind = targets.find((p) => p.id === pageId)?.kind;
  const emailFields = editing && editing.pageId === pageId ? editing.emailFields || [] : [];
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
          ...(!!editing && { id: editing.id }),
          pageId,
          label: label.trim(),
          senders: [...(everyone ? ["*"] : []), ...senders.split(/[\s,;]+/).filter(Boolean)],
          ...(!!secret.trim() && { secret: secret.trim() }),
          replies: targetKind === "database" && replies,
          ...(targetKind === "database" && replies && { requesterField: requesterField || null, repliesUnknown }),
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
        <small>{t("E-Mails werden Unterseiten einer Seite oder Einträge einer Datenbank – oder starten einen Workflow (Auslöser „E-Mail empfangen“).", "E-mails become sub-pages of a page or records of a database – or start a workflow (trigger “E-mail received”).")}</small>
      </div>
      <div className="ws-field display-grid gap-fixed-6 min-w-0">
        <label htmlFor="inbound-label">{t("Bezeichnung (optional)", "Label (optional)")}</label>
        <input disabled={busy} id="inbound-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} />
      </div>
      <div className="ws-field display-grid gap-fixed-6 min-w-0">
        <label htmlFor="inbound-senders">{t("Erlaubte Absender", "Allowed senders")}</label>
        <input disabled={busy} id="inbound-senders" required={!everyone} value={senders} onChange={(e) => setSenders(e.target.value)} placeholder="@firma.de, ada@example.org" aria-describedby="inbound-senders-hint" />
        <small id="inbound-senders-hint">{t("Adressen oder ganze Domains (@firma.de), durch Komma getrennt.", "Addresses or whole domains (@company.com), separated by commas.")}</small>
      </div>
      <label className="ws-check">
        <input type="checkbox" disabled={busy} checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />
        <span>
          {t("Alle Absender annehmen", "Accept every sender")}
          <small>
          {t(
            "Für eine öffentliche Support-Adresse. Jeder Absender hat eigene Limits; E-Mails ohne bestandene Absenderprüfung (SPF/DKIM) landen zur Prüfung unten bei der Adresse. Absender aus der Liste kommen ohne Prüfung durch.",
            "For a public support address. Each sender has its own limits; e-mails without a passed sender check (SPF/DKIM) wait for review below the address. Senders on the list get in without review.",
          )}
          </small>
        </span>
      </label>
      {targetKind === "database" && (
        <>
          <label className="ws-check">
            <input type="checkbox" disabled={busy} checked={replies} onChange={(e) => setReplies(e.target.checked)} />
            <span>
            {t("Antworten an Anfragende", "Replies to requesters")}
            <small>
            {t(
              "Die Absenderadresse kommt in eine E-Mail-Eigenschaft. Wer einen Eintrag bearbeiten darf, kann im Kommentarfeld „Antwort an Anfragende“ wählen: Der Kommentar geht per E-Mail an diese Adresse, die Antwort kommt als Kommentar zurück.",
              "The sender's address goes into an e-mail property. Whoever may edit a record can choose “Reply to requester” in the comment box: the comment goes by e-mail to that address, the answer comes back as a comment.",
            )}
            {data && !data.replyMail && ` ${t("Dafür braucht die Instanz den E-Mail-Versand (SMTP) und INBOUND_MAIL_DOMAIN.", "This needs outgoing mail (SMTP) and INBOUND_MAIL_DOMAIN on the instance.")}`}
            </small>
            </span>
          </label>
          {replies && (
            <div className="ws-field display-grid gap-fixed-6 min-w-0">
              <label htmlFor="inbound-requester">{t("Eigenschaft für die anfragende Person", "Property for the requester")}</label>
              <Select id="inbound-requester" disabled={busy} value={requesterField} onChange={(e) => setRequesterField(e.target.value)}>
                <option value="">{t("„Anfragende Person“ (wird erstellt, falls nötig)", "“Requester” (created if needed)")}</option>
                {emailFields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {replies && (
            <label className="ws-check">
              <input type="checkbox" disabled={busy} checked={repliesUnknown} onChange={(e) => setRepliesUnknown(e.target.checked)} />
              <span>
                {t("Antworten auch an neu eingetragene Adressen", "Replies also to newly entered addresses")}
                <small>
                  {t(
                    "Sonst gehen Antworten nur an Adressen, die schon an diese Adresse geschrieben oder ein Formular der Datenbank abgeschickt haben. Die erste Antwort an jede neu eingetragene Adresse steht im Audit-Log.",
                    "Otherwise replies only go to addresses that already wrote to this address or sent a form of the database. The first reply to each newly entered address is noted in the audit log.",
                  )}
                </small>
              </span>
            </label>
          )}
        </>
      )}
      <div className="ws-field display-grid gap-fixed-6 min-w-0">
        <label htmlFor="inbound-secret">{t("Signaturschlüssel (optional)", "Signing key (optional)")}</label>
        <input disabled={busy} id="inbound-secret" value={secret} onChange={(e) => setSecret(e.target.value)} type="password" autoComplete="off" aria-describedby="inbound-secret-hint" />
        <small id="inbound-secret-hint">{t("Für die HMAC-Prüfung des Webhooks.", "For the HMAC check of the webhook.")}</small>
      </div>
      <div className="ws-form-actions">
        <button type="button" className="button" onClick={reset} disabled={busy}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button className="button primary" disabled={busy || !canCreate}>
          {editing ? t("Speichern", "Save") : t("Adresse erstellen", "Create address")}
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
        "Forwarded e-mails become sub-pages of a page or records of a database, attachments included. Only senders on the list are accepted; HTML is cleaned and remote images are removed. At most 60 e-mails per hour and address.",
      )}
      actions={
        !!data?.addresses.length && !adding ? (
          <button type="button" className="button" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t("Adresse erstellen", "Create address")}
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
                <Plus aria-hidden /> {t("Adresse erstellen", "Create address")}
              </button>
            }
          >
            {t("Erstelle eine Adresse, um E-Mails in eine Seite oder Datenbank zu leiten.", "Create an address to route e-mails into a page or database.")}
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
                    {t("Absender", "Senders")}: {[...(a.everyone ? [t("alle", "everyone")] : []), ...a.senders.filter((x) => x !== "*")].join(", ")}
                    {a.signed ? ` · ${t("signiert", "signed")}` : ""}
                    {a.replies ? ` · ${t("Antworten an Anfragende", "Replies to requesters")}${a.requesterField ? ` (${a.requesterField})` : ""}` : ""}
                    {a.repliesUnknown ? ` · ${t("auch an neu eingetragene Adressen", "also to newly entered addresses")}` : ""}
                  </small>
                  <small>
                    {t(`${a.received} empfangen, zuletzt ${when(a.lastReceivedAt)}`, `${a.received} received, last ${when(a.lastReceivedAt)}`)}
                    {a.lastError ? ` · ${serverMessage(a.lastError)}` : ""}
                  </small>
                </div>
                <span className="ws-item-controls min-w-0">
                  <button type="button" className="icon-button" title={t("Bearbeiten", "Edit")} aria-label={t("E-Mail-Eingang bearbeiten", "Edit inbound address")} disabled={busy} onClick={() => edit(a)}>
                    <PencilSimple size={18} />
                  </button>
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
                {!!a.review?.length && (
                  <div className="inbound-review col-start-2 -col-end-1 display-grid gap-1 text-sm [&>small]:text-secondary-text">
                    <strong>{t(`Zur Prüfung (${a.review.length})`, `For review (${a.review.length})`)}</strong>
                    <small>{t("Zurückgehaltene E-Mails, 14 Tage lang. Annehmen legt sie ab, als wären sie durchgekommen; Ablehnen verwirft sie.", "Held-back e-mails, for 14 days. Approving files them as if they had passed; rejecting drops them.")}</small>
                    <ul className="mx-0 mt-1 mb-0 list-none p-0" aria-label={t("Zur Prüfung", "For review")}>
                      {a.review.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border px-0 py-1.5">
                          <span className="display-grid min-w-0 shrink grow basis-55 wrap-anywhere [&_small]:text-secondary-text">
                            <span>{r.sender}</span>
                            <small>
                              {r.subject || t("(ohne Betreff)", "(no subject)")} · {when(r.receivedAt)} ·{" "}
                              {r.reason === "requester"
                                ? t("Antwort von jemand anderem als der anfragenden Person", "Answer from someone other than the requester")
                                : r.kind === "answer"
                                  ? t("Antwort, Absenderprüfung fehlgeschlagen", "Answer, sender check failed")
                                  : t("Absenderprüfung nicht bestanden", "Sender check not passed")}
                            </small>
                          </span>
                          <button type="button" className="button compact" disabled={busy} onClick={() => act({ action: "inbound.review", id: a.id, review: r.id, decision: "approve" }).catch(unexpectedError)}>
                            <Check aria-hidden /> {t("Annehmen", "Approve")}
                          </button>
                          <button type="button" className="button compact" disabled={busy} onClick={() => act({ action: "inbound.review", id: a.id, review: r.id, decision: "reject" }).catch(unexpectedError)}>
                            <X aria-hidden /> {t("Ablehnen", "Reject")}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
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
