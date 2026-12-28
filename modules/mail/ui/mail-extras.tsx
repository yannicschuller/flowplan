"use client";
// What the reader shows for some mails only (docs/specs/mail.md
// "Organising"), loaded when such a mail opens: "Abmelden" for a newsletter
// with a List-Unsubscribe header, and a card for a calendar invitation
// with "In Kalender übernehmen" into a database of the person's choice,
// its attendees linked to their contacts (invite-contacts.tsx).
import { useCallback, useMemo, useRef, useState } from "react";
import { CalendarPlus, Info, Prohibit } from "@phosphor-icons/react";
import type { ParsedMail } from "@/modules/mail/mime";
import type { ListedEnvelope } from "@/modules/mail/mail-app/inbox";
import { parseUnsubscribe, type Unsubscribe } from "@/modules/mail/mail-app/unsubscribe";
import { inviteCells, isInvitePart, parseInvite, type Invite } from "@/modules/mail/mail-app/invite";
import { addressedTo, ownAddresses } from "@/modules/mail/mail-app/accounts";
import { invitePeople } from "@/modules/mail/mail-app/invite-contacts";
import { datedViews } from "@/modules/calendar/calendar-sync-view";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { showToast } from "@/modules/ui/ui/toast";
import { api, Modal } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { JsonMembers } from "@/modules/shared/json-value";
import { warnFailure } from "./runtime";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import InviteContacts, { type CalendarDatabase, type ContactLink } from "./invite-contacts";

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export default function MailExtras({ mail, envelope }: { mail: ParsedMail; envelope: ListedEnvelope }) {
  const unsubscribe = useMemo(() => parseUnsubscribe(mail.headers), [mail]);
  const invite = useMemo(() => {
    const part = mail.attachments.find(isInvitePart);
    if (!part) return null;
    return parseInvite(new TextDecoder("utf-8").decode(part.content), zone());
  }, [mail]);
  if (!unsubscribe && !invite) return null;
  return (
    <>
      {invite && <InviteCard invite={invite} />}
      {unsubscribe && <UnsubscribeBar unsubscribe={unsubscribe} envelope={envelope} />}
    </>
  );
}

// ---- Abmelden ----

function UnsubscribeBar({ unsubscribe, envelope }: { unsubscribe: Unsubscribe; envelope: ListedEnvelope }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="mail-images-bar mail-unsubscribe-bar" role="note">
      <Info size={16} aria-hidden="true" />
      <span>{unsubscribe.list ? t(`Newsletter „${unsubscribe.list}“`, `Newsletter “${unsubscribe.list}”`) : t("Diese Mail kommt von einer Verteilerliste.", "This mail comes from a mailing list.")}</span>
      <Button size="sm" variant="ghost" icon={<Prohibit size={14} />} onClick={() => setOpen(true)}>
        {t("Abmelden", "Unsubscribe")}
      </Button>
      {open && <UnsubscribeDialog unsubscribe={unsubscribe} envelope={envelope} onClose={() => setOpen(false)} />}
    </div>
  );
}

function UnsubscribeDialog({ unsubscribe, envelope, onClose }: { unsubscribe: Unsubscribe; envelope: ListedEnvelope; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const account = runtime.account(envelope.account);
  const sender = account ? addressedTo(account, { from: null, to: envelope.to, cc: envelope.cc ?? [] }) : "";
  const host = unsubscribe.https ? new URL(unsubscribe.https).host : "";
  const sendMail = () => {
    const mailto = unsubscribe.mailto;
    if (!mailto || !account) return;
    // Exactly what the header asks for, from the address the mail came to.
    const id = runtime.send({ accountId: account.id, message: { from: { name: account.name, address: sender }, to: [{ address: mailto.address }], subject: mailto.subject, text: mailto.body }, draft: null, answered: null });
    onClose();
    const seconds = snapshot.settings.undoSeconds;
    showToast({
      text: t("Abmelde-Mail wird gesendet …", "Sending the unsubscribe mail …"),
      tone: seconds > 0 ? "undo" : "info",
      ...(seconds > 0 && {
        duration: seconds * 1000,
        action: {
          label: t("Rückgängig", "Undo"),
          run: () => {
            runtime.sendQueue.cancel(id);
          },
        },
      }),
    });
  };
  const openPage = () => {
    if (!unsubscribe.https) return;
    // A new tab without referrer and without access to this one.
    window.open(unsubscribe.https, "_blank", "noopener,noreferrer");
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={t("Abmelden", "Unsubscribe")}>
      <div className="mail-form">
        {unsubscribe.mailto ? (
          <p>
            {t(
              `K-Note schickt von ${sender || "deinem Konto"} eine Mail an ${unsubscribe.mailto.address} mit dem Betreff „${unsubscribe.mailto.subject}“ – so, wie es der Absender verlangt, sonst nichts.`,
              `K-Note sends a mail from ${sender || "your account"} to ${unsubscribe.mailto.address} with the subject “${unsubscribe.mailto.subject}” – as the sender asks, nothing else.`,
            )}
          </p>
        ) : (
          <p>
            {t(
              `Die Abmeldeseite von ${host} öffnet sich in einem neuen Tab; dort bestätigst du die Abmeldung. K-Note schickt den Link nicht an seinen Server.`,
              `The unsubscribe page of ${host} opens in a new tab, where you confirm it. K-Note doesn't send the link to its server.`,
            )}
          </p>
        )}
        {unsubscribe.oneClick && !unsubscribe.mailto && (
          <p className="muted">
            {t(
              "Der Absender bietet Abmelden mit einem Klick an. Das geht nur ohne Umweg über eine Seite, wenn das Programm selbst die Adresse aufruft – K-Note-Seiten dürfen aber nur mit dem eigenen Server sprechen.",
              "The sender offers one-click unsubscribe. That needs the program itself to call the address – but K-Note's pages may only talk to their own server.",
            )}
          </p>
        )}
        <div className="mail-actions-row">
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          {unsubscribe.mailto && unsubscribe.https && (
            <Button variant="ghost" onClick={openPage}>
              {t("Stattdessen Seite öffnen", "Open the page instead")}
            </Button>
          )}
          {unsubscribe.mailto ? (
            <Button variant="primary" disabled={!account} onClick={sendMail}>
              {t("Abmelde-Mail senden", "Send unsubscribe mail")}
            </Button>
          ) : (
            <Button variant="primary" onClick={openPage}>
              {t("Abmeldeseite öffnen", "Open unsubscribe page")}
            </Button>
          )}
        </div>
        {!unsubscribe.mailto && ctx.phone && <p className="muted">{t("Danach kommst du hierher zurück.", "Come back here afterwards.")}</p>}
      </div>
    </Modal>
  );
}

// ---- Invitations ----

function whenText(invite: Invite) {
  const date = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString(LOCALE_TAG, { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  if (invite.allDay) return invite.end !== invite.start ? `${date(invite.start)} – ${date(invite.end)}` : date(invite.start);
  const ms = (v: string) => Date.parse(v.replace(/Z$/, ":00Z"));
  const start = new Date(ms(invite.start)),
    end = new Date(ms(invite.end));
  const day = start.toLocaleDateString(LOCALE_TAG, { weekday: "short", day: "numeric", month: "long", year: "numeric" });
  const time = (d: Date) => d.toLocaleTimeString(LOCALE_TAG, { hour: "2-digit", minute: "2-digit" });
  return end.toDateString() === start.toDateString() ? `${day}, ${time(start)} – ${time(end)}` : `${day}, ${time(start)} – ${end.toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}`;
}

function InviteCard({ invite }: { invite: Invite }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <section className="mail-invite" aria-label={t("Einladung", "Invitation")} data-cancelled={invite.cancelled ? "" : undefined}>
      <CalendarPlus size={22} aria-hidden="true" className="mail-invite-icon" />
      <div className="mail-invite-body">
        <strong>{invite.title || t("(ohne Titel)", "(no title)")}</strong>
        <span>{whenText(invite)}</span>
        {invite.location && <span className="muted">{invite.location}</span>}
        {invite.organizer && (
          <span className="muted">
            {t("Von", "From")} {invite.organizer.name || invite.organizer.email}
          </span>
        )}
        {invite.recurring && <span className="muted">{t("Ein Serientermin – übernommen wird der erste Termin.", "A recurring event – the first occurrence is added.")}</span>}
        {invite.cancelled && <span className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere">{t("Abgesagt", "Cancelled")}</span>}
      </div>
      {!invite.cancelled && (
        <Button size="sm" onClick={() => setOpen(true)}>
          {t("In Kalender übernehmen", "Add to calendar")}
        </Button>
      )}
      {open && <InviteDialog invite={invite} onClose={() => setOpen(false)} />}
    </section>
  );
}

type Database = CalendarDatabase;

function InviteDialog({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { snapshot } = useMail();
  const people = useMemo(() => invitePeople(invite, ownAddresses(snapshot.accounts)), [invite, snapshot.accounts]);
  const contactLink = useRef<ContactLink>(null);
  const [reloads, setReloads] = useState(0);
  const [pageId, setPageId] = useState(ctx.databases[0]?.id ?? "");
  const [database, setDatabase] = useState<Database | null>(null);
  const [viewId, setViewId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loadDatabase = useCallback(async () => {
    if (!pageId) return null;
    const answer = await api<{ database?: Database }>(`/api/pages/${pageId}`);
    return answer.database ?? { fields: [], views: [] };
  }, [pageId]);
  useAbortableTask(loadDatabase, {
    reload: reloads,
    onStart: () => {
      if (!pageId) return;
      if (!reloads) setDatabase(null);
      setError("");
    },
    onSuccess: (db) => {
      if (!db) return;
      setDatabase(db);
      const dated = datedViews(db.fields, db.views);
      // A reload (a property was added) keeps the view chosen.
      setViewId((chosen) => (reloads && dated.some((v) => v.id === chosen) ? chosen : (dated.find((v) => v.type === "calendar")?.id ?? dated[0]?.id ?? "")));
    },
    onError: (e) => setError(mailErrorText(e, t)),
  });
  const dated = database ? datedViews(database.fields, database.views) : [];
  const submit = async () => {
    const view = dated.find((v) => v.id === viewId);
    if (!database || !view) return;
    const { start, end, invalidEnd, computed } = scheduleFields(database.fields, view);
    if (!start || invalidEnd || computed) return setError(t("Diese Ansicht hat kein Datum, das sich setzen lässt.", "This view has no date that can be set."));
    setBusy(true);
    setError("");
    try {
      const cells: JsonMembers = inviteCells(invite, { title: database.fields[0].id, start, end: end ?? null }, zone(), t("Termin", "Event||calendar"));
      const link = contactLink.current;
      const linked = link && database.fields.some((f) => f.id === link.fieldId) ? link : null;
      if (linked) cells[linked.fieldId] = linked.ids;
      const created = await api<{ id: string }>("/api/command", { action: "row.create", pageId, cells });
      onClose();
      const n = linked?.ids.length ?? 0;
      showToast({
        text: n === 1 ? t("Termin übernommen und mit einem Kontakt verknüpft.", "Event added and linked to one contact.") : n ? t(`Termin übernommen und mit ${n} Kontakten verknüpft.`, `Event added and linked to ${n} contacts.`) : t("Termin übernommen.", "Event added."),
        action: { label: t("Öffnen", "Open"), run: () => ctx.openPage(pageId, created.id) },
      });
    } catch (e) {
      setError((e instanceof Error && e.message) || mailErrorText(e, t));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={t("In Kalender übernehmen", "Add to calendar")}>
      <form
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit().catch(warnFailure("Mail: event not added"));
        }}
      >
        <p className="mail-note">
          <Info size={16} aria-hidden="true" />
          {t(
            "Titel, Beginn und Ende werden ein Eintrag der Datenbank – sichtbar für alle mit Zugriff auf sie. Dem Absender wird nicht geantwortet.",
            "Title, start and end become a record of the database – visible to everyone with access to it. No answer goes to the sender.",
          )}
        </p>
        {!ctx.databases.length ? (
          <p className="muted">{t("Es gibt keine Datenbank, in die du schreiben darfst.", "There is no database you may write to.")}</p>
        ) : (
          <label>
            {t("Datenbank", "Database")}
            <Select
              value={pageId}
              onChange={(e) => {
                setReloads(0);
                setPageId(e.target.value);
              }}
            >
              {ctx.databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </Select>
          </label>
        )}
        {database && !dated.length && <p className="muted">{t("Diese Datenbank hat keine Eigenschaft „Datum“.", "This database has no date property.")}</p>}
        {dated.length > 1 && (
          <label>
            {t("Ansicht", "View")}
            <Select value={viewId} onChange={(e) => setViewId(e.target.value)}>
              {dated.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {database && dated.length > 0 && <InviteContacts people={people} pageId={pageId} database={database} onReload={() => setReloads((n) => n + 1)} link={contactLink} />}
        {error && (
          <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere" role="alert">
            {error}
          </p>
        )}
        <div className="mail-actions-row">
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button type="submit" variant="primary" loading={busy || (!!pageId && !database && !error)} disabled={!dated.length}>
            {t("Übernehmen", "Add")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
