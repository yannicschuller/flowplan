"use client";
// The people of an invitation in "In Kalender übernehmen" (#1445,
// modules/mail/mail-app/invite-contacts.ts): the contacts database chosen once (kept
// in the mail settings), the organizer and attendees matched with its
// records by e-mail and ticked to be linked, "Als Kontakt anlegen" for an
// unknown person, and the calendar database's relation property to the
// contacts – offered as a new property "Kontakte" when there is none.
import { useCallback, useImperativeHandle, useMemo, useState, type Ref } from "react";
import { UserPlus } from "@phosphor-icons/react";
import { contactCells, contactsRelationField, matchPeople, relationsTo, type Person } from "@/modules/mail/mail-app/invite-contacts";
import type { JsonMembers } from "@/modules/shared/json-value";
import type { Field, View } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { api } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { warnFailure } from "./runtime";
import { mailErrorText, useMail, useMailContext } from "./use-mail";

type Contacts = { fields: Field[]; rows: { id: string; cells: JsonMembers }[] };
export type CalendarDatabase = { fields: Field[]; views: View[]; version?: number };
export type ContactLink = { fieldId: string; ids: string[] } | null;

export default function InviteContacts({
  people,
  pageId,
  database,
  onReload,
  link,
}: {
  people: Person[];
  pageId: string;
  database: CalendarDatabase;
  onReload: () => void;
  // Holds the contacts ticked and the relation that links them, for the dialog's submit.
  link: Ref<ContactLink>;
}) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const saved = snapshot.settings.contactsDatabase;
  const contactsId = saved && ctx.databases.some((d) => d.id === saved) ? saved : "";
  const contactsTitle = ctx.databases.find((d) => d.id === contactsId)?.title ?? "";
  const [contacts, setContacts] = useState<Contacts | null>(null);
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [fieldId, setFieldId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const loadContacts = useCallback(async (): Promise<Contacts | null> => {
    if (!contactsId) return null;
    const answer = await api<{ database?: { fields: Field[] }; rows?: Contacts["rows"] }>(`/api/pages/${encodeURIComponent(contactsId)}`);
    return { fields: answer.database?.fields ?? [], rows: answer.rows ?? [] };
  }, [contactsId]);
  useAbortableTask(loadContacts, {
    onStart: () => {
      setContacts(null);
      setError("");
    },
    onSuccess: setContacts,
    onError: (e) => setError(mailErrorText(e, t)),
  });

  const matches = useMemo(() => (contacts ? matchPeople(contacts.fields, contacts.rows, people) : []), [contacts, people]);
  const relations = contactsId ? relationsTo(database.fields, contactsId) : [];
  const relation = relations.find((f) => f.id === fieldId) ?? relations[0];
  const ids = [...new Set(matches.flatMap((m) => (m.contact && !unticked.has(m.contact.id) ? [m.contact.id] : [])))];
  const idsKey = ids.join(",");
  const linkFieldId = relation?.id ?? "";
  useImperativeHandle<ContactLink, ContactLink>(link, () => (linkFieldId && idsKey ? { fieldId: linkFieldId, ids: idsKey.split(",") } : null), [linkFieldId, idsKey]);

  const choose = (id: string) => {
    setUnticked(new Set());
    runtime.updateSettings({ contactsDatabase: id || null }).catch((e) => setError(mailErrorText(e, t)));
  };
  const addContact = async (person: Person) => {
    if (!contacts) return;
    const cells = contactCells(contacts.fields, person);
    if (!cells) return;
    setBusy(person.email);
    setError("");
    try {
      const created = await api<{ id: string }>("/api/command", { action: "row.create", pageId: contactsId, cells });
      setContacts((c) => (c ? { ...c, rows: [...c.rows, { id: created.id, cells }] } : c));
    } catch (e) {
      setError((e instanceof Error && e.message) || mailErrorText(e, t));
    } finally {
      setBusy("");
    }
  };
  const addRelation = async () => {
    if (database.version === undefined) return;
    setBusy("relation");
    setError("");
    try {
      const field = contactsRelationField(database.fields, contactsId, crypto.randomUUID(), t("Kontakte", "Contacts"));
      await api("/api/command", { action: "database.update", pageId, version: database.version, fields: [...database.fields, field], views: database.views });
      setFieldId(field.id);
      onReload();
    } catch (e) {
      setError((e instanceof Error && e.message) || mailErrorText(e, t));
    } finally {
      setBusy("");
    }
  };

  if (!people.length) return null;
  const canCreate = !!contacts && !!contactCells(contacts.fields, people[0]);
  return (
    <fieldset className="mail-servers mail-invite-people">
      <legend>{t("Kontakte verknüpfen", "Link contacts")}</legend>
      <label>
        {t("Kontakte-Datenbank", "Contacts database")}
        <Select value={contactsId} onChange={(e) => choose(e.target.value)}>
          <option value="">{t("Keine", "None")}</option>
          {ctx.databases
            .filter((d) => d.id !== pageId)
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
        </Select>
      </label>
      {!contactsId && <p className="muted">{t("Wähle die Datenbank mit deinen Kontakten, um die Teilnehmer mit dem Termin zu verknüpfen.", "Pick the database with your contacts to link the attendees to the event.")}</p>}
      {contactsId && contacts && (
        <>
          {relations.length > 1 && (
            <label>
              {t("Verknüpfen über", "Link through")}
              <Select value={relation?.id ?? ""} onChange={(e) => setFieldId(e.target.value)}>
                {relations.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {!relations.length && (
            <div className="mail-invite-relation">
              <p className="muted">
                {t(
                  `Der Termin lässt sich erst verknüpfen, wenn seine Datenbank eine Relation zu „${contactsTitle}“ hat.`,
                  `The event can be linked once its database has a relation to “${contactsTitle}”.`,
                )}
              </p>
              <Button size="sm" loading={busy === "relation"} disabled={database.version === undefined} onClick={() => {
                addRelation().catch(warnFailure("Mail: relation not added"));
              }}>
                {t("Eigenschaft „Kontakte“ anlegen", "Add a “Contacts” property")}
              </Button>
            </div>
          )}
          <ul className="mail-invite-people-list" aria-label={t("Teilnehmende", "Attendees")}>
            {matches.map(({ person, contact }) => {
              const label = person.name ? `${person.name} <${person.email}>` : person.email;
              return (
                <li key={person.email}>
                  {contact ? (
                    <label className="checkbox-label mail-check">
                      <input
                        type="checkbox"
                        checked={!unticked.has(contact.id)}
                        disabled={!relation}
                        onChange={(e) =>
                          setUnticked((s) => {
                            const next = new Set(s);
                            if (e.target.checked) next.delete(contact.id);
                            else next.add(contact.id);
                            return next;
                          })
                        }
                      />
                      <span>
                        {contact.title}
                        <span className="muted"> · {person.email}</span>
                      </span>
                    </label>
                  ) : (
                    <>
                      <span className="mail-invite-unknown">
                        {label}
                        <span className="muted"> · {t("kein Kontakt", "no contact")}</span>
                      </span>
                      {canCreate && (
                        <Button size="sm" variant="ghost" icon={<UserPlus size={14} />} loading={busy === person.email} onClick={() => {
                          addContact(person).catch(warnFailure("Mail: contact not added"));
                        }}>
                          {t("Als Kontakt anlegen", "Add as contact")}
                        </Button>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {!canCreate && <p className="muted">{t("Neue Kontakte brauchen eine Eigenschaft vom Typ E-Mail in der Datenbank.", "New contacts need an e-mail property in the database.")}</p>}
        </>
      )}
      {error && (
        <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
