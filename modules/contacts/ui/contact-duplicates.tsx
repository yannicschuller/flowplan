"use client";
// "Dubletten finden" of a contacts database (#1444, modules/contacts/contact-duplicates.ts):
// the groups of records that are probably one person – same e-mail, same
// phone or a similar name – side by side. Per group one record stays
// ("Behalten"); where the values differ, the value to keep is picked per
// property. Lists (relations, tags, files) are joined; comments, history
// and notes go to the kept record, the others move to the trash. Loaded
// only when opened (next/dynamic in modules/contacts/ui/contacts.tsx).
import { useCallback, useMemo, useState } from "react";
import { ArrowsMerge, CheckCircle } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorText } from "@/modules/platform/error-message";

type Field = { id: string; name: string; type: string; list: boolean };
type DuplicateRecord = { id: string; title: string; values: Record<string, string>; updatedAt: string; comments: number; ldap: boolean; icon: string };
type Group = { rows: string[]; reasons: ("email" | "phone" | "name")[]; records: DuplicateRecord[] };
type Answer = { fields: Field[]; groups: Group[]; scanned: number; truncated: boolean };

const ROW = "display-grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] [align-items:start] gap-x-fixed-12 gap-y-fixed-8 at-sheet:grid-cols-[minmax(0,1fr)] at-sheet:gap-fixed-4";
const LABEL = "pt-fixed-8 text-md font-medium text-secondary-text at-sheet:pt-0";
// One option per record, all of equal width; a phone stacks them.
const OPTIONS = "display-grid auto-cols-fr grid-flow-col gap-fixed-8 at-sheet:auto-cols-auto at-sheet:grid-flow-row";
const VALUE = "m-0 flex min-w-0 flex-row items-start gap-fixed-8 rounded-(--radius-md) border bg-background p-fixed-8 text-md wrap-break-word";
const option = (chosen: boolean) => `${VALUE} cursor-pointer ${chosen ? "border-primary" : "border-border"}`;
// The radio at its own size, not the width and padding of text fields.
const RADIO = "mx-0 mt-fixed-2 mb-0 h-auto w-auto flex-none p-0 accent-primary";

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
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mt-fixed-12 display-grid gap-fixed-8 rounded-(--radius-lg) border border-border bg-surface p-fixed-12" aria-label={group.records.map((r) => r.title).join(" · ")}>
      <p className="m-0 flex flex-wrap gap-fixed-4">
        {group.reasons.map((r) => (
          <span key={r} className="rounded-full bg-hover px-fixed-8 py-fixed-2 text-xs text-secondary-text">
            {reason[r]}
          </span>
        ))}
      </p>
      <div className="display-grid gap-fixed-8" role="group" aria-label={t("Werte wählen", "Choose values")}>
        <div className={`${ROW} border-b border-border pb-fixed-8`}>
          <span className={LABEL}>{t("Behalten", "Keep")}</span>
          <div className={OPTIONS}>
            {group.records.map((r) => (
              <label key={r.id} className={option(keep === r.id)}>
                <input className={RADIO} type="radio" name={`keep-${key(group)}`} checked={keep === r.id} disabled={!editable || busy} onChange={() => setKeep(r.id)} />
                <span className="display-grid min-w-0 flex-1 wrap-anywhere">
                  <strong>{r.title || t("Ohne Titel", "Untitled")}</strong>
                  <small className="text-xs text-muted-foreground">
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
            <div key={f.id} className={ROW}>
              <span className={LABEL}>{f.name}</span>
              <div className={OPTIONS}>
                {!differs(f) ? (
                  // The same everywhere: once, across the records.
                  <span className={`${VALUE} col-span-full border-dashed border-border text-secondary-text`}>{shownValue(group.records[0])}</span>
                ) : f.list ? (
                  group.records.map((r) => (
                    <span key={r.id} className={`${VALUE} cursor-default border-border`}>
                      {shownValue(r)}
                    </span>
                  ))
                ) : (
                  group.records.map((r) => (
                    <label key={r.id} className={option(source(f) === r.id)}>
                      <input className={RADIO} type="radio" name={`${key(group)}-${f.id}`} checked={source(f) === r.id} disabled={!editable || busy} onChange={() => setChoose((c) => ({ ...c, [f.id]: r.id }))} />
                      <span className="min-w-0 flex-1 wrap-anywhere">{r.values[f.id] || t("(leer)", "(empty)")}</span>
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
        <div className="flex flex-wrap justify-end gap-fixed-8">
          <button className="button" disabled={busy} onClick={onSkip}>
            {t("Überspringen", "Skip")}
          </button>
          <button className="button primary" disabled={busy} onClick={merge}>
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

export default function ContactDuplicatesDialog({ pageId, editable, onClose, onChanged }: { pageId: string; editable: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
  const t = useT();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const load = useCallback(() => api<Answer>(`/api/contacts?view=duplicates&page=${pageId}`), [pageId]);
  const failed = (cause: unknown) => setError(errorText(cause));
  useAbortableTask(load, { onSuccess: setAnswer, onError: failed });
  const groups = answer?.groups.filter((g) => !skipped.has(key(g))) ?? [];
  return (
    <Modal open wide title={t("Dubletten finden", "Find duplicates")} onClose={onClose}>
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
        <p className="flex items-center gap-fixed-8">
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
              await load().then(setAnswer, failed);
            }}
          />
        ))}
    </Modal>
  );
}
