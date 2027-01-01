"use client";
// Settings → Allgemein (workspace) → "E-Mail-Eingang": addresses that turn incoming
// mail into pages or records (lib/inbound-mail.ts). Owners create them with
// a target, allowed senders and an optional signing key, copy the webhook
// URL (or the IMAP address), rotate the token and remove them. #1093: the
// allow-list takes whole domains and, explicitly, everyone (limits per
// sender, the sender check, a review list); a database target can switch
// on replies to requesters (the sender goes into the requester property,
// records answer by e-mail; only to addresses that wrote in, unless
// "Antworten auch an neu eingetragene Adressen" is on). Held-back mail waits below its address for an
// owner to approve or reject it.
import { clockOptions } from "@/lib/clock";
import { useCallback, useEffect, useState } from "react";
import { ArrowsClockwise, Check, Copy, EnvelopeSimple, PencilSimple, Plus, Trash, X } from "@phosphor-icons/react";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import type { Page } from "@/lib/types";
import { CopyButton } from "./confirm-button";
import { useInlineForm } from "./focus-after";
import { useT } from "./i18n";
import { confirmDanger } from "./confirm-dialog";
import { api } from "./ui";
import { Select } from "./select";
import { EmptyState, SettingGroup, StatusBadge } from "./settings-ui";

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
  ms ? new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "short", timeStyle: "short" })) : tr("noch nie", "never yet");

export function InboundMailSettings({ workspaceId, pages, onError }: { workspaceId: string; pages: Page[]; onError: (message: string) => void }) {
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
  const targets = pages.filter((p) => !p.deleted_at && !p.synced && !p.journal_date && (p.kind === "document" || p.kind === "database" || p.kind === "workflow"));
  const load = useCallback(async () => {
    setData(await api<Listing>(`/api/inbound-mail?workspace=${workspaceId}`));
  }, [workspaceId]);
  useEffect(() => {
    void load().catch((e) => onError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  const act = async (body: Record<string, unknown>) => {
    try {
      await api("/api/command", { workspaceId, ...body });
      await load();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    }
  };
  const [adding, setAdding] = useState(false);
  const inline = useInlineForm<HTMLFormElement>(adding && (editing?.id ?? "new"));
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
      ref={inline.form}
      method="post"
      action="/api/auth/no-script"
      className="ws-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await act({
          action: "inbound.save",
          ...(editing ? { id: editing.id } : {}),
          pageId,
          label: label.trim(),
          senders: [...(everyone ? ["*"] : []), ...senders.split(/[\s,;]+/).filter(Boolean)],
          ...(secret.trim() ? { secret: secret.trim() } : {}),
          ...(targetKind === "database" ? { replies, ...(replies ? { requesterField: requesterField || null, repliesUnknown } : {}) } : { replies: false }),
        });
        setBusy(false);
        if (ok) reset();
      }}
    >
      <div className="ws-field">
        <label htmlFor="inbound-target">{t("Ziel der E-Mails", "Target of the e-mails")}</label>
        <Select id="inbound-target" required value={pageId} onChange={(e) => setPageId(e.target.value)}>
          <option value="">{t("Ziel wählen …", "Choose a target …")}</option>
          {targets.map((p) => (
            <option key={p.id} value={p.id}>
              {(p.kind === "database" ? t("Datenbank: ", "Database: ") : p.kind === "workflow" ? t("Workflow: ", "Workflow: ") : t("Seite: ", "Page: ")) + (p.title || t("Ohne Titel", "Untitled"))}
            </option>
          ))}
        </Select>
        <small>{t("E-Mails werden Unterseiten einer Seite oder Einträge einer Datenbank – oder starten einen Workflow (Auslöser „E-Mail empfangen“).", "E-mails become sub-pages of a page or records of a database – or start a workflow (trigger “E-mail received”).")}</small>
      </div>
      <div className="ws-field">
        <label htmlFor="inbound-label">{t("Bezeichnung (optional)", "Label (optional)")}</label>
        <input id="inbound-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} />
      </div>
      <div className="ws-field">
        <label htmlFor="inbound-senders">{t("Erlaubte Absender", "Allowed senders")}</label>
        <input id="inbound-senders" required={!everyone} value={senders} onChange={(e) => setSenders(e.target.value)} placeholder={t("@firma.de, ada@example.org", "@company.com, ada@example.org")} aria-describedby="inbound-senders-hint" />
        <small id="inbound-senders-hint">{t("Adressen oder ganze Domains (@firma.de), durch Komma getrennt.", "Addresses or whole domains (@company.com), separated by commas.")}</small>
      </div>
      <label className="ws-check">
        <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />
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
            <input type="checkbox" checked={replies} onChange={(e) => setReplies(e.target.checked)} />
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
            <div className="ws-field">
              <label htmlFor="inbound-requester">{t("Eigenschaft für die anfragende Person", "Property for the requester")}</label>
              <Select id="inbound-requester" value={requesterField} onChange={(e) => setRequesterField(e.target.value)}>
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
              <input type="checkbox" checked={repliesUnknown} onChange={(e) => setRepliesUnknown(e.target.checked)} />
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
      <div className="ws-field">
        <label htmlFor="inbound-secret">{t("Signaturschlüssel (optional)", "Signing key (optional)")}</label>
        <input id="inbound-secret" value={secret} onChange={(e) => setSecret(e.target.value)} type="password" autoComplete="off" aria-describedby="inbound-secret-hint" />
        <small id="inbound-secret-hint">{t("Für die HMAC-Prüfung des Webhooks.", "For the HMAC check of the webhook.")}</small>
      </div>
      <div className="ws-form-actions">
        <button type="button" className="button" onClick={reset} disabled={busy}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button className="button primary" disabled={busy || !pageId || (!senders.trim() && !everyone)}>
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
        <ul className="ws-list" aria-label={t("Adressen", "Addresses")}>
          {data.addresses.map((a) => {
            const address = data.imap && a.email ? a.email : a.webhookUrl;
            const name = a.label || a.target.title || t("Ohne Titel", "Untitled");
            return (
              <li key={a.id} className="ws-item">
                <span className="ws-item-icon" aria-hidden>
                  <EnvelopeSimple size={18} />
                </span>
                <div className="ws-item-text">
                  <strong>
                    {name}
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
                <span className="ws-item-controls">
                  <button type="button" className="icon-button" title={t("Bearbeiten", "Edit")} aria-label={`${t("E-Mail-Eingang bearbeiten", "Edit inbound address")}: ${name}`} onClick={() => edit(a)}>
                    <PencilSimple size={18} />
                  </button>
                  <CopyButton className="icon-button" aria-label={`${t("Adresse kopieren", "Copy address")}: ${name}`} label={t("Adresse kopieren", "Copy address")} icon={<Copy size={18} />} value={address} />
                  <button
                    type="button"
                    className="icon-button"
                    title={t("Neues Token erzeugen", "Generate a new token")}
                    aria-label={`${t("Neues Token erzeugen", "Generate a new token")}: ${name}`}
                    onClick={async () => {
                      if (await confirmDanger(t(`Neues Token für „${name}“ erzeugen? Die bisherige Adresse funktioniert danach nicht mehr.`, `Generate a new token for “${name}”? The current address stops working.`), t("Neu erzeugen", "Regenerate")))
                        void act({ action: "inbound.rotate", id: a.id });
                    }}
                  >
                    <ArrowsClockwise size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-button ws-danger-icon"
                    title={t("Löschen", "Delete")}
                    aria-label={`${t("E-Mail-Eingang löschen", "Delete inbound address")}: ${name}`}
                    onClick={async () => {
                      if (await confirmDanger(t(`Den E-Mail-Eingang „${name}“ löschen?`, `Delete the inbound address “${name}”?`), t("Löschen", "Delete"))) void act({ action: "inbound.delete", id: a.id });
                    }}
                  >
                    <Trash size={18} />
                  </button>
                </span>
                {!!a.review?.length && (
                  <div className="inbound-review">
                    <strong>{t(`Zur Prüfung (${a.review.length})`, `For review (${a.review.length})`)}</strong>
                    <small>{t("Zurückgehaltene E-Mails, 14 Tage lang. Annehmen legt sie ab, als wären sie durchgekommen; Ablehnen verwirft sie.", "Held-back e-mails, for 14 days. Approving files them as if they had passed; rejecting drops them.")}</small>
                    <ul aria-label={t("Zur Prüfung", "For review")}>
                      {a.review.map((r) => (
                        <li key={r.id}>
                          <span className="inbound-review-text">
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
                          <button type="button" className="button compact" aria-label={`${t("Annehmen", "Approve")}: ${r.subject || r.sender}`} onClick={() => void act({ action: "inbound.review", id: a.id, review: r.id, decision: "approve" })}>
                            <Check aria-hidden /> {t("Annehmen", "Approve")}
                          </button>
                          <button type="button" className="button compact" aria-label={`${t("Ablehnen", "Reject")}: ${r.subject || r.sender}`} onClick={async () => {
                            if (await confirmDanger(t(`E-Mail von ${r.sender} ablehnen? Sie wird verworfen.`, `Reject the e-mail from ${r.sender}? It is dropped.`), t("Ablehnen", "Reject"))) void act({ action: "inbound.review", id: a.id, review: r.id, decision: "reject" });
                          }}>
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
        <p className="ws-note">
          {t(
            "Workflows mit „Nur geprüfte Absender“ starten nur, wenn die Administration INBOUND_MAIL_AUTHSERV_ID setzt – die Kennung, mit der der eigene Mailserver oder Anbieter seinen Authentication-Results-Header beginnt.",
            "Workflows set to “Verified senders only” start only once the administrators set INBOUND_MAIL_AUTHSERV_ID – the id your own mail server or provider starts its Authentication-Results header with.",
          )}
        </p>
      </div>
      {data && !data.imap && (
        <div className="setting-row wide">
          <p className="ws-note">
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
