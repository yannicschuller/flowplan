"use client";
// "Dubletten finden" of a contacts database (#1444, lib/contact-duplicates.ts):
// the groups of records that are probably one person – same e-mail, same
// phone or a similar name – side by side. Per group one record stays
// ("Behalten"); where the values differ, the value to keep is picked per
// property. Lists (relations, tags, files) are joined; comments, history
// and notes go to the kept record, the others move to the trash. Loaded
// only when opened (next/dynamic in components/contacts.tsx).
import { useEffect, useMemo, useState } from "react";
import { ArrowsMerge, CheckCircle } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api, Modal } from "./ui";
import { showToast } from "./toast";

type Field = { id: string; name: string; type: string; list: boolean };
type DuplicateRecord = { id: string; title: string; values: Record<string, string>; updatedAt: string; comments: number; ldap: boolean; icon: string };
type Group = { rows: string[]; reasons: ("email" | "phone" | "name")[]; records: DuplicateRecord[] };
type Answer = { fields: Field[]; groups: Group[]; scanned: number; truncated: boolean };

const key = (g: Group) => g.rows.join(",");

// The record that stays by default: one from the directory, else the one
// with the most values.
export function defaultKeep(records: readonly DuplicateRecord[]) {
  const ldap = records.find((r) => r.ldap);
  if (ldap) return ldap.id;
  return [...records].sort((a, b) => Object.keys(b.values).length - Object.keys(a.values).length || b.updatedAt.localeCompare(a.updatedAt))[0].id;
}

function GroupCard({ pageId, group, fields, editable, onMerged, onSkip }: { pageId: string; group: Group; fields: Field[]; editable: boolean; onMerged: () => Promise<void>; onSkip: () => void }) {
  const t = useT();
  const [keep, setKeep] = useState(() => defaultKeep(group.records));
  const [choose, setChoose] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only properties some record has a value of.
  const shown = useMemo(() => fields.filter((f) => group.records.some((r) => r.values[f.id])), [fields, group.records]);
  const differs = (f: Field) => new Set(group.records.map((r) => r.values[f.id] || "")).size > 1;
  // The value a property gets: the chosen record's, else the kept one's,
  // else the first filled one (as the server does).
  const source = (f: Field) => {
    if (choose[f.id]) return choose[f.id];
    const kept = group.records.find((r) => r.id === keep)!;
    return kept.values[f.id] ? keep : group.records.find((r) => r.values[f.id])?.id || keep;
  };
  const reason = { email: t("gleiche E-Mail", "same e-mail"), phone: t("gleiche Telefonnummer", "same phone number"), name: t("ähnlicher Name", "similar name") };
  const merge = async () => {
    setBusy(true);
    setError("");
    try {
      // Only choices that differ from what the server does anyway.
      const picked = Object.fromEntries(shown.filter((f) => !f.list && differs(f)).map((f) => [f.id, source(f)]));
      await api("/api/contacts", { action: "contacts.merge", pageId, ...mergeBody(group, keep, picked) });
      await onMerged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="contact-duplicate" aria-label={group.records.map((r) => r.title).join(" · ")}>
      <p className="contact-duplicate-reasons">
        {group.reasons.map((r) => (
          <span key={r} className="contact-duplicate-reason">
            {reason[r]}
          </span>
        ))}
      </p>
      <div className="contact-duplicate-rows" role="group" aria-label={t("Werte wählen", "Choose values")}>
        <div className="contact-duplicate-row contact-duplicate-head">
          <span className="contact-duplicate-label">{t("Behalten", "Keep")}</span>
          <div className="contact-duplicate-options" role="radiogroup" aria-label={t("Behalten", "Keep")}>
            {group.records.map((r) => (
              <label key={r.id} className={`contact-duplicate-option${keep === r.id ? " chosen" : ""}`}>
                <input type="radio" name={`keep-${key(group)}`} checked={keep === r.id} disabled={!editable || busy} onChange={() => setKeep(r.id)} />
                <span className="contact-duplicate-record">
                  <strong>{r.title || t("Ohne Titel", "Untitled")}</strong>
                  <small>
                    {keep === r.id ? t("bleibt", "stays") : t("wird zusammengeführt", "is merged")}
                    {r.comments ? ` · ${r.comments === 1 ? t("1 Kommentar", "1 comment") : t(`${r.comments} Kommentare`, `${r.comments} comments`)}` : ""}
                    {r.ldap ? ` · ${t("aus LDAP", "from LDAP")}` : ""}
                  </small>
                </span>
              </label>
            ))}
          </div>
        </div>
        {shown.map((f) => {
          const shownValue = (r: DuplicateRecord) => (f.type === "relation" && r.values[f.id] ? t(`${r.values[f.id]} verknüpft`, `${r.values[f.id]} linked`) : r.values[f.id] || t("(leer)", "(empty)"));
          return (
            <div key={f.id} className="contact-duplicate-row">
              <span className="contact-duplicate-label">{f.name}</span>
              <div className="contact-duplicate-options" {...(differs(f) && !f.list ? { role: "radiogroup", "aria-label": f.name } : {})}>
                {!differs(f) ? (
                  // The same everywhere: once, across the records.
                  <span className="contact-duplicate-same">{shownValue(group.records[0])}</span>
                ) : f.list ? (
                  group.records.map((r) => (
                    <span key={r.id} className="contact-duplicate-option static">
                      {shownValue(r)}
                    </span>
                  ))
                ) : (
                  group.records.map((r) => (
                    <label key={r.id} className={`contact-duplicate-option${source(f) === r.id ? " chosen" : ""}`}>
                      <input type="radio" name={`${key(group)}-${f.id}`} checked={source(f) === r.id} disabled={!editable || busy} onChange={() => setChoose((c) => ({ ...c, [f.id]: r.id }))} />
                      <span>{r.values[f.id] || t("(leer)", "(empty)")}</span>
                    </label>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
      {shown.some((f) => f.list && differs(f)) && (
        <p className="muted small">{t("Verknüpfungen, Tags und Dateien werden zusammengelegt.", "Links, tags and files are combined.")}</p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {editable && (
        <div className="contact-duplicate-actions">
          <button className="button" disabled={busy} onClick={onSkip}>
            {t("Überspringen", "Skip")}
          </button>
          <button className="button primary" disabled={busy} onClick={() => void merge()}>
            <ArrowsMerge size={16} aria-hidden="true" /> {t("Zusammenführen", "Merge")}
          </button>
        </div>
      )}
    </section>
  );
}

// The request body of a merge.
export function mergeBody(group: Pick<Group, "rows">, keep: string, choose: Record<string, string>) {
  return { keep, merge: group.rows.filter((r) => r !== keep), choose };
}

export default function ContactDuplicatesDialog({ pageId, editable, onClose, onChanged }: { pageId: string; editable: boolean; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const t = useT();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const load = () =>
    api<Answer>(`/api/contacts?view=duplicates&page=${pageId}`)
      .then(setAnswer)
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);
  const groups = answer?.groups.filter((g) => !skipped.has(key(g))) ?? [];
  return (
    <Modal open wide title={t("Dubletten finden", "Find duplicates")} onClose={onClose} className="contact-duplicates">
      <p className="muted small">
        {t(
          "Kontakte mit gleicher E-Mail-Adresse, gleicher Telefonnummer oder ähnlichem Namen. Beim Zusammenführen bleibt ein Eintrag; Kommentare, Verlauf, Notizen und Verknüpfungen der anderen kommen zu ihm, sie selbst landen im Papierkorb.",
          "Contacts with the same e-mail address, the same phone number or a similar name. Merging keeps one record; the others' comments, history, notes and links move to it, and they go to the trash.",
        )}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!answer && !error && <p className="muted">{t("Suche Dubletten …", "Looking for duplicates …")}</p>}
      {answer && !groups.length && (
        <p className="contact-duplicates-none">
          <CheckCircle size={18} aria-hidden="true" /> {t("Keine (weiteren) Dubletten gefunden.", "No (more) duplicates found.")}
        </p>
      )}
      {answer?.truncated && (
        <p className="muted small">{t(`Nur die ersten ${answer.scanned} Kontakte wurden geprüft.`, `Only the first ${answer.scanned} contacts were checked.`)}</p>
      )}
      {answer &&
        groups.map((g) => (
          <GroupCard
            key={key(g)}
            pageId={pageId}
            group={g}
            fields={answer.fields}
            editable={editable}
            onSkip={() => setSkipped((s) => new Set([...s, key(g)]))}
            onMerged={async () => {
              showToast({ text: t(`${g.rows.length} Kontakte zusammengeführt`, `${g.rows.length} contacts merged`), tone: "info" });
              await onChanged();
              await load();
            }}
          />
        ))}
    </Modal>
  );
}
