"use client";
// "Mail" on a record with e-mail properties (CRM, #1439): the mails with
// the record's addresses, searched live in the person's unlocked mailboxes
// (components/record-mail-live.ts) – nothing of them is stored – and the
// mails attached to the record on purpose (lib/record-entries.ts), which
// everyone who may read the record sees as a mail card. "Öffnen" opens a
// mail in the mail client, "Anhängen" stores its card with the record after
// saying so, "Schreiben" starts a mail to the record's address.
import { useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, EnvelopeSimple, Info, LockSimple, Paperclip, PencilSimple, Trash } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { showUndo } from "./toast";
import { Modal, reportError, showNotice } from "./ui";
import { Button, IconButton } from "./ui-kit";
import { formatDateTime } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { mailHash } from "@/lib/mail-app/route";
import { mailAvailable, requestMailCardOpen, requestMailCompose } from "@/lib/mail-known";
import { mailDirection } from "@/lib/record-mail";
import type { ListedEnvelope } from "@/lib/mail-app/inbox";
import type { MailCardAttrs } from "@/lib/mail-card";
import type { RecordEntry } from "@/lib/record-entries";
import { changeRecordEntries, useRecordHistory } from "./record-entries-store";
import { useLiveMails } from "./record-mail-live";
import "@/app/record-crm.css";

type T = (de: string, en: string) => string;
const SHOWN = 8;

const dateText = (ms: number | string) => formatDateTime(new Date(ms), LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" });
const person = (a: { name?: string; address: string }) => a.name || a.address;

// Opens a mail of my mailboxes in the mail client.
export function openLiveMail(e: Pick<ListedEnvelope, "account" | "folder" | "uid">) {
  location.hash = `#${mailHash({ account: e.account, folder: e.folder, uid: e.uid })}`;
}
// Opens an attached mail: the mail client finds it by its card.
export function openAttachedMail(card: MailCardAttrs) {
  requestMailCardOpen({ account: card.account, folder: card.folder, message: card.message, uid: card.uid, date: card.date, subject: card.subject, from: card.from });
  location.hash = "#mail";
}
export function writeMailTo(addresses: readonly string[]) {
  requestMailCompose({ to: addresses.slice(0, 1) });
  location.hash = "#mail";
}

export function LiveMailLine({ envelope, addresses, t }: { envelope: ListedEnvelope; addresses: readonly string[]; t: T }) {
  const out = mailDirection(envelope, addresses) === "out";
  const who = out ? envelope.to.map(person).join(", ") : envelope.from.map(person).join(", ");
  return (
    <>
      <span className="record-mail-dir" title={out ? t("Gesendet", "Sent") : t("Empfangen", "Received")}>
        {out ? <ArrowUpRight size={14} aria-hidden /> : <ArrowDownLeft size={14} aria-hidden />}
      </span>
      <span className="record-mail-text">
        <strong>{envelope.subject || t("(ohne Betreff)", "(no subject)")}</strong>
        <span>{[out ? t(`an ${who}`, `to ${who}`) : who, dateText(envelope.date)].filter(Boolean).join(" · ")}</span>
      </span>
    </>
  );
}

export function RecordMail({ pageId, rowId, refreshKey, addresses, editable }: { pageId: string; rowId: string; refreshKey: string | number; addresses: string[]; editable: boolean }) {
  const t = useT();
  const [refresh, setRefresh] = useState(0);
  const live = useLiveMails(addresses, refresh);
  const entries = useRecordHistory(pageId, rowId, refreshKey).data?.entries;
  const [attach, setAttach] = useState<ListedEnvelope | null>(null);
  const [all, setAll] = useState(false);
  const attached = useMemo(() => (entries ?? []).filter((e): e is RecordEntry & { mail: MailCardAttrs } => e.kind === "mail" && !!e.mail), [entries]);
  const attachedKeys = useMemo(() => new Set(attached.map((e) => `${e.mail.account}:${e.mail.uid}:${e.mail.subject}`)), [attached]);
  const liveList = live.state === "ready" ? live.envelopes : [];
  const shown = all ? liveList : liveList.slice(0, SHOWN);
  const remove = async (entry: RecordEntry & { mail: MailCardAttrs }) => {
    try {
      await changeRecordEntries({ action: "delete", pageId, rowId, entryId: entry.id });
      showUndo(t(`„${entry.mail.subject || t("(ohne Betreff)", "(no subject)")}“ vom Eintrag gelöst.`, `“${entry.mail.subject || t("(ohne Betreff)", "(no subject)")}” detached from the record.`), () =>
        changeRecordEntries({ action: "attachMail", pageId, rowId, card: entry.mail }).catch(reportError),
      );
    } catch (e) {
      reportError(e);
    }
  };
  return (
    <section className="settings-section record-mail" aria-label={t("Mail", "Mail")}>
      <div className="record-mail-head">
        <h3>
          <EnvelopeSimple size={16} aria-hidden /> {t("Mail", "Mail")}
        </h3>
        {live.state !== "off" && (
          <Button size="sm" icon={<PencilSimple aria-hidden />} onClick={() => writeMailTo(addresses)}>
            {t("Schreiben", "Write")}
          </Button>
        )}
      </div>
      {live.state === "locked" && (
        <div className="record-mail-locked">
          <LockSimple size={16} aria-hidden />
          <span>{t("Mail ist gesperrt. Entsperre sie, um die Mails mit diesem Eintrag zu sehen.", "Mail is locked. Unlock it to see the mails with this record.")}</span>
          <Button size="sm" onClick={() => (location.hash = "#mail")}>
            {t("Entsperren", "Unlock")}
          </Button>
        </div>
      )}
      {live.state === "none" && <p className="muted">{t("Richte in Mail ein Postfach ein, um die Mails mit diesem Eintrag hier zu sehen.", "Set up a mailbox in Mail to see the mails with this record here.")}</p>}
      {live.state === "loading" && <p className="muted">{t("Sucht in deinen Postfächern …", "Searching your mailboxes …")}</p>}
      {live.state === "error" && <p className="muted">{t("Die Postfächer ließen sich nicht durchsuchen.", "The mailboxes could not be searched.")}</p>}
      {live.state === "ready" && (
        <>
          {!liveList.length && <p className="muted">{t(`Keine Mails mit ${addresses.join(", ")} in deinen Postfächern.`, `No mails with ${addresses.join(", ")} in your mailboxes.`)}</p>}
          {live.failed > 0 && <p className="muted">{t("Nicht jedes Postfach ließ sich durchsuchen.", "Not every mailbox could be searched.")}</p>}
          {shown.length > 0 && (
            <ul className="record-mail-list">
              {shown.map((e) => (
                <li key={`${e.account}:${e.folder}:${e.uid}`} className="record-mail-row">
                  <button type="button" className="record-mail-open" onClick={() => openLiveMail(e)} title={t("In Mail öffnen", "Open in Mail")}>
                    <LiveMailLine envelope={e} addresses={addresses} t={t} />
                  </button>
                  {editable && !attachedKeys.has(`${e.account}:${e.uid}:${e.subject}`) && (
                    <Button size="sm" variant="ghost" icon={<Paperclip aria-hidden />} aria-label={`${t("Anhängen", "Attach||mail")}: ${e.subject || t("(ohne Betreff)", "(no subject)")}`} onClick={() => setAttach(e)}>
                      {t("Anhängen", "Attach||mail")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="record-mail-foot">
            {liveList.length > SHOWN && (
              <button type="button" className="button compact" onClick={() => setAll((v) => !v)}>
                {all ? t("Weniger anzeigen", "Show less") : t(`Alle ${liveList.length} anzeigen`, `Show all ${liveList.length}`)}
              </button>
            )}
            <span className="record-mail-hint">
              <Info size={14} aria-hidden /> {t("Nur in deinem Browser gesucht, nichts davon wird gespeichert.", "Searched in your browser only; none of it is stored.")}
            </span>
            <button type="button" className="button compact" onClick={() => setRefresh((n) => n + 1)}>
              {t("Neu suchen", "Search again")}
            </button>
          </div>
        </>
      )}
      {attached.length > 0 && (
        <>
          <h4 className="record-mail-sub">{t("Angehängt", "Attached")}</h4>
          <ul className="record-mail-list">
            {attached.map((e) => (
              <li key={e.id} className="record-mail-row">
                <AttachedMail entry={e} t={t} />
                {editable && (
                  <IconButton size="sm" icon={<Trash aria-hidden />} label={`${t("Vom Eintrag lösen", "Detach from the record")}: ${e.mail.subject || t("(ohne Betreff)", "(no subject)")}`} onClick={() => void remove(e)} />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {attach && <AttachMailDialog envelope={attach} pageId={pageId} rowId={rowId} onClose={() => setAttach(null)} />}
    </section>
  );
}

// An attached mail: its card, "Öffnen" for people with that mailbox.
export function AttachedMail({ entry, t }: { entry: RecordEntry & { mail: MailCardAttrs }; t: T }) {
  const card = entry.mail;
  const content = (
    <>
      <span className="record-mail-dir">
        <Paperclip size={14} aria-hidden />
      </span>
      <span className="record-mail-text">
        <strong>{card.subject || t("(ohne Betreff)", "(no subject)")}</strong>
        <span>{[card.from, card.date ? dateText(card.date) : "", entry.by.name ? t(`angehängt von ${entry.by.name}`, `attached by ${entry.by.name}`) : ""].filter(Boolean).join(" · ")}</span>
        {card.excerpt && <span className="record-mail-excerpt">{card.excerpt}</span>}
      </span>
    </>
  );
  // Without the mail client there is nothing to open: only the card.
  if (!mailAvailable()) return <div className="record-mail-open">{content}</div>;
  return (
    <button type="button" className="record-mail-open" onClick={() => openAttachedMail(card)} title={t("In Mail öffnen (wer dieses Postfach hat)", "Open in Mail (for people with this mailbox)")}>
      {content}
    </button>
  );
}

// "Anhängen": what is stored, the excerpt only when ticked.
function AttachMailDialog({ envelope, pageId, rowId, onClose }: { envelope: ListedEnvelope; pageId: string; rowId: string; onClose: () => void }) {
  const t = useT();
  const [withExcerpt, setWithExcerpt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const from = envelope.from[0] ? (envelope.from[0].name ? `${envelope.from[0].name} <${envelope.from[0].address}>` : envelope.from[0].address) : "";
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const [{ currentMailRuntime }, { mailCardFor, mailExcerpt }] = await Promise.all([import("./mail/runtime"), import("@/lib/mail-card")]);
      let excerpt: string | null = null;
      if (withExcerpt) {
        const runtime = currentMailRuntime();
        if (!runtime) throw new Error(t("Mail ist gesperrt.", "Mail is locked."));
        const [mail, { mailPlainText }] = await Promise.all([runtime.message(envelope.account, envelope.folder, envelope.uid), import("./mail/mail-actions")]);
        excerpt = mailExcerpt(mailPlainText(mail)) || null;
      }
      const card = await mailCardFor({
        account: envelope.account,
        folder: envelope.folder,
        uid: envelope.uid,
        messageId: envelope.messageId ?? null,
        subject: envelope.subject || "",
        from,
        date: new Date(envelope.date),
        excerpt,
      });
      await changeRecordEntries({ action: "attachMail", pageId, rowId, card });
      showNotice(t("Mail an den Eintrag angehängt.", "Mail attached to the record."));
      onClose();
    } catch (e) {
      setError((e as Error).message || t("Das hat nicht geklappt. Bitte erneut versuchen.", "That didn't work. Please try again."));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Mail an Eintrag anhängen", "Attach mail to the record")}>
      <form
        className="record-mail-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="record-mail-note">
          <Info size={16} aria-hidden="true" />
          {t(
            "Was die Karte zeigt – Betreff, Absender, Datum und, wenn du es wählst, ein Auszug – wird unverschlüsselt mit dem Eintrag gespeichert, sichtbar für alle mit Zugriff auf den Eintrag. Die ganze Mail öffnet nur, wer dieses Postfach hat.",
            "What the card shows – subject, sender, date and, if you choose, an excerpt – is stored unencrypted with the record, visible to everyone with access to the record. Only people who have this mailbox open the whole mail.",
          )}
        </p>
        <div className="mail-card" aria-label={t("Vorschau", "Preview")}>
          <strong>{envelope.subject || t("(ohne Betreff)", "(no subject)")}</strong>
          <span>{[from, dateText(envelope.date)].filter(Boolean).join(" · ")}</span>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={withExcerpt} onChange={(e) => setWithExcerpt(e.target.checked)} />
          {t("Kurzen Auszug des Textes speichern", "Store a short excerpt of the text")}
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button type="submit" variant="primary" loading={busy}>
            {t("Anhängen", "Attach||mail")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
