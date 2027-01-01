"use client";
// The editor's helpers that load on first use (docs/specs/mail.md
// "Writing"): the list of text snippets after "/" and the snippet picker,
// the addresses of the contacts database, and the settings' editors for
// both. Snippets live in the encrypted vault; the contacts database is read
// from Flowplan like any page the person may open, its records turned into
// suggestions in the browser.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { MAX_SNIPPETS, SNIPPET_NAME_MAX, SNIPPET_SUBJECT_MAX, SNIPPET_TEXT_MAX, type MailSnippet } from "@/lib/mail-app/accounts";
import type { Address } from "@/lib/mail-app/addresses";
import { contactsFromRecords, matchSnippets, newSnippetId } from "@/lib/mail-app/compose";
import { recordValues, type PlaceholderContext } from "@/lib/mail-app/placeholders";
import { useT } from "../i18n";
import { concernsPages } from "@/lib/live-reload";
import { Select } from "../select";
import { showUndo } from "../toast";
import { api } from "../ui";
import { Button, IconButton } from "../ui-kit";
import { mailErrorText, useMail, useMailContext } from "./use-mail";

// ---- Contacts ----

const CONTACTS_TTL_MS = 5 * 60_000;
type ContactsData = { database?: { fields: { id: string; name: string; type: string; noTime?: boolean; decimals?: number; format?: string; unit?: string }[] }; rows?: { cells: Record<string, unknown> }[] };
const contactsCache = new Map<string, { at: number; data: Promise<ContactsData> }>();

function contactsData(databaseId: string): Promise<ContactsData> {
  const known = contactsCache.get(databaseId);
  if (known && Date.now() - known.at < CONTACTS_TTL_MS) return known.data;
  const data = api<ContactsData>(`/api/pages/${encodeURIComponent(databaseId)}`);
  contactsCache.set(databaseId, { at: Date.now(), data });
  data.catch(() => contactsCache.delete(databaseId));
  return data;
}

// Records or properties changed meanwhile: read again at the next use.
if (typeof window !== "undefined")
  window.addEventListener("flowplan:workspace-changed", (event) => {
    const pages = (event as CustomEvent<string[]>).detail;
    for (const id of [...contactsCache.keys()]) if (concernsPages(pages, [id])) contactsCache.delete(id);
  });

// The addresses of a database's records, kept five minutes.
export function loadContacts(databaseId: string): Promise<Address[]> {
  return contactsData(databaseId).then((data) => (data.database ? contactsFromRecords(data.database.fields, data.rows ?? []) : []));
}

// The placeholders' values (#1441, lib/mail-app/placeholders.ts) of the
// record an address belongs to: null when no record has it.
export type ContactValues = (address: string) => Map<string, string> | null;
export function loadContactValues(databaseId: string, ctx: PlaceholderContext): Promise<ContactValues> {
  return contactsData(databaseId).then((data) => {
    const fields = data.database?.fields ?? [];
    const byAddress = new Map<string, Record<string, unknown>>();
    for (const row of data.rows ?? []) for (const a of contactsFromRecords(fields, [row])) if (!byAddress.has(a.address)) byAddress.set(a.address, row.cells);
    return (address: string) => {
      const cells = byAddress.get(address.trim().toLowerCase());
      return cells ? recordValues(fields, cells, ctx) : null;
    };
  });
}

// ---- Snippets in the editor ----

// The snippets for "/query" below the text, chosen with the arrows and Enter.
export function SnippetSuggestions({ id, items, active, onChoose }: { id: string; items: MailSnippet[]; active: number; onChoose: (snippet: MailSnippet) => void }) {
  const t = useT();
  return (
    <ul className="mail-suggestions mail-snippet-list" role="listbox" id={id} aria-label={t("Textbausteine", "Text snippets")}>
      {items.map((s, i) => (
        <li
          key={s.id}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          onMouseDown={(e) => {
            e.preventDefault();
            onChoose(s);
          }}
        >
          <span>{s.name}</span>
          <span className="muted">{s.text.replace(/\s+/g, " ").slice(0, 80)}</span>
        </li>
      ))}
    </ul>
  );
}

// "Textbaustein einfügen": a search over the snippets above the editor's footer.
export function SnippetPicker({ snippets, onChoose, onClose }: { snippets: MailSnippet[]; onChoose: (snippet: MailSnippet) => void; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const items = useMemo(() => matchSnippets(snippets, query, 20), [snippets, query]);
  return (
    <div className="mail-snippet-picker" role="group" aria-label={t("Textbaustein einfügen", "Insert a text snippet")}>
      {snippets.length === 0 ? (
        <p className="muted">{t("Noch keine Textbausteine. Lege sie in den Mail-Einstellungen an.", "No text snippets yet. Add them in the mail settings.")}</p>
      ) : (
        <>
          <input
            autoFocus
            type="search"
            value={query}
            placeholder={t("Textbaustein suchen", "Search text snippets")}
            aria-label={t("Textbaustein suchen", "Search text snippets")}
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={items.length ? `${id}-list-${active}` : undefined}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && items.length) {
                e.preventDefault();
                setActive((active + 1) % items.length);
              } else if (e.key === "ArrowUp" && items.length) {
                e.preventDefault();
                setActive((active - 1 + items.length) % items.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (items[active]) onChoose(items[active]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
          {items.length > 0 ? (
            <SnippetSuggestions id={`${id}-list`} items={items} active={active} onChoose={onChoose} />
          ) : (
            <p className="muted">{t("Kein Textbaustein passt.", "No text snippet matches.")}</p>
          )}
        </>
      )}
    </div>
  );
}

// ---- Settings ----

// "Textbausteine" in the mail settings: add, change, remove (in the vault).
export function SnippetsEditor() {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [editing, setEditing] = useState<MailSnippet | null>(null);
  const [error, setError] = useState("");
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) name.current?.focus();
  }, [editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (next: MailSnippet[]) =>
    runtime
      .update((c) => ({ ...c, snippets: next }))
      .then(() => setEditing(null))
      .catch((e) => setError(mailErrorText(e, t, ctx.boot)));
  const snippets = snapshot.snippets;
  const remove = async (snippet: MailSnippet) => {
    const index = snippets.findIndex((x) => x.id === snippet.id);
    try {
      await runtime.update((c) => ({ ...c, snippets: c.snippets.filter((x) => x.id !== snippet.id) }));
      if (editing?.id === snippet.id) setEditing(null);
      showUndo(t(`Textbaustein „${snippet.name}“ gelöscht.`, `Text snippet “${snippet.name}” deleted.`), () =>
        runtime.update((c) => ({ ...c, snippets: [...c.snippets.slice(0, index), snippet, ...c.snippets.slice(index)] })).catch((e) => ctx.notifyError(mailErrorText(e, t, ctx.boot))),
      );
    } catch (e) {
      setError(mailErrorText(e, t, ctx.boot));
    }
  };
  return (
    <div className="mail-snippets">
      {snippets.length > 0 && (
        <ul className="mail-snippets-list">
          {snippets.map((s) => (
            <li key={s.id}>
              <span className="mail-snippets-name">/{s.name}</span>
              {s.subject && <span className="mail-snippets-kind">{t("Vorlage", "Template")}</span>}
              <span className="muted mail-snippets-text">{s.text.replace(/\s+/g, " ").slice(0, 60)}</span>
              <IconButton size="sm" label={t(`„${s.name}“ bearbeiten`, `Edit “${s.name}”`)} icon={<PencilSimple size={14} />} onClick={() => setEditing(s)} />
              <IconButton size="sm" label={t(`„${s.name}“ löschen`, `Delete “${s.name}”`)} icon={<Trash size={14} />} onClick={() => void remove(s)} />
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <form
          className="mail-snippet-form"
          onSubmit={(e) => {
            e.preventDefault();
            const subject = (editing.subject ?? "").replace(/[\r\n]+/g, " ").trim();
            const clean: MailSnippet = { id: editing.id, text: editing.text, name: editing.name.trim().replace(/\s+/g, "-").slice(0, SNIPPET_NAME_MAX), ...(subject ? { subject } : {}) };
            if (!clean.name) return setError(t("Bitte einen Namen eingeben.", "Please enter a name."));
            const exists = snippets.some((s) => s.id === clean.id);
            void save(exists ? snippets.map((s) => (s.id === clean.id ? clean : s)) : [...snippets, clean]);
          }}
        >
          <label>
            {t("Name (nach „/“ im Text)", "Name (after “/” in the text)")}
            <input ref={name} value={editing.name} maxLength={SNIPPET_NAME_MAX} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder={t("gruss", "regards")} />
          </label>
          <label>
            {t("Betreff (macht daraus eine Vorlage)", "Subject (makes it a template)")}
            <input value={editing.subject ?? ""} maxLength={SNIPPET_SUBJECT_MAX} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} placeholder={t("optional", "optional")} />
          </label>
          <label>
            {t("Text", "Text")}
            <textarea value={editing.text} rows={4} maxLength={SNIPPET_TEXT_MAX} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
          </label>
          <p className="muted mail-setting-note">
            {t(
              "Platzhalter aus dem Datensatz des Empfängers (Kontakte aus Datenbank): {Vorname}, {Firma} oder jede Eigenschaft, mit Ersatz {Vorname|zusammen}.",
              "Placeholders from the recipient's record (contacts from a database): {First name}, {Company} or any property, with a fallback {First name|there}.",
            )}
          </p>
          <div className="mail-actions-row">
            <Button size="sm" onClick={() => setEditing(null)}>
              {t("Abbrechen", "Cancel")}
            </Button>
            <Button size="sm" variant="primary" type="submit">
              {t("Speichern", "Save")}
            </Button>
          </div>
        </form>
      ) : (
        snippets.length < MAX_SNIPPETS && (
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setEditing({ id: newSnippetId(), name: "", text: "" })}>
            {t("Textbaustein hinzufügen", "Add text snippet")}
          </Button>
        )
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// "Kontakte aus Datenbank": a database whose records suggest addresses.
export function ContactsSetting() {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState("");
  const chosen = snapshot.settings.contactsDatabase;
  useEffect(() => {
    setCount(null);
    if (!chosen) return;
    let live = true;
    loadContacts(chosen)
      .then((list) => live && setCount(list.length))
      .catch(() => live && setCount(0));
    return () => {
      live = false;
    };
  }, [chosen]);
  return (
    <>
      <label>
        {t("Kontakte aus Datenbank", "Contacts from a database")}
        <Select
          value={chosen ?? ""}
          onChange={(e) =>
            void runtime
              .updateSettings({ contactsDatabase: e.target.value || null })
              .then(() => setError(""))
              .catch((err) => setError(mailErrorText(err, t, ctx.boot)))
          }
        >
          <option value="">{t("Keine", "None")}</option>
          {ctx.databases.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </Select>
      </label>
      <p className="muted mail-setting-note">
        {chosen && count !== null
          ? t(`${count} Adressen aus den E-Mail-Eigenschaften der Datensätze.`, `${count} addresses from the records' e-mail properties.`)
          : t("Die Datensätze (Titel und E-Mail-Eigenschaften) werden beim Schreiben als Empfänger vorgeschlagen.", "The records (title and e-mail properties) are suggested as recipients while writing.")}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
