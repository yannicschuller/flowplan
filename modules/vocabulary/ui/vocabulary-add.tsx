"use client";
// "Zum Vokabular hinzufügen" from a selection (#1799): the selected words
// become a term, with an explanation written right here (into the
// vocabulary's first text property) or in the record opened beside the
// page. A term that exists already is opened, never made a second time.
// Loaded with the first use (modules/vocabulary/ui/vocabulary-host.tsx).
import { useRef, useState, type FormEvent } from "react";
import { escapeInline } from "@/modules/shared/inline-markdown";
import { VOCABULARY_LIMITS } from "@/modules/shared/vocabulary-mark";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { showToast } from "@/modules/ui/ui/toast";
import { errorMessage } from "@/modules/platform/error-message";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { addableVocabularies, knownTerm, openTerm, refreshVocabulary } from "./vocabulary-store";

const LAST = "flowplan:vocabulary-last";

export function VocabularyAdd({ term, onClose }: { term: string | null; onClose: () => void }) {
  const t = useT();
  const lists = addableVocabularies();
  const [opened, setOpened] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const explanation = useRef<HTMLTextAreaElement>(null);
  const title = useRef<HTMLInputElement>(null);
  if (opened !== term) {
    setOpened(term);
    if (term) {
      setName(term);
      setText("");
      setError("");
      setBusy(false);
      let last = "";
      try {
        last = localStorage.getItem(LAST) || "";
      } catch {}
      setChosen(lists.some((v) => v.id === last) ? last : (lists[0]?.id ?? ""));
    }
  }
  const list = lists.find((v) => v.id === chosen) ?? lists[0];
  const known = term ? knownTerm(name) : null;
  const add = async (open: boolean) => {
    if (busy || !list || name.trim().length < VOCABULARY_LIMITS.min) return;
    setBusy(true);
    setError("");
    try {
      // Someone may have added it in the meantime.
      await refreshVocabulary();
      const there = knownTerm(name);
      if (there) {
        onClose();
        openTerm(there.list.id, there.term.id);
        return;
      }
      const cells = { [list.field]: name.trim() };
      if (list.text && text.trim()) cells[list.text] = escapeInline(text.trim());
      const made = await api<{ id: string }>("/api/command", { action: "row.create", pageId: list.id, cells });
      try {
        localStorage.setItem(LAST, list.id);
      } catch {}
      onClose();
      refreshVocabulary().catch(reportError);
      if (open) openTerm(list.id, made.id);
      else
        showToast({
          text: t(`„${name.trim()}“ steht jetzt im Vokabular.`, `“${name.trim()}” is now in the vocabulary.`),
          action: { label: t("Öffnen", "Open"), run: () => openTerm(list.id, made.id) },
        });
    } catch (e) {
      setError(errorMessage(e) ?? "");
      setBusy(false);
    }
  };
  return (
    <Modal
      open={!!term}
      sheet
      onClose={onClose}
      title={t("Zum Vokabular hinzufügen", "Add to vocabulary")}
      className="above-sheet:w-[min(28.75rem,calc(100%-2rem))]"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        (explanation.current ?? title.current)?.focus();
      }}
    >
      <form
        className="display-grid gap-3.5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (known) {
            onClose();
            openTerm(known.list.id, known.term.id);
          } else add(false).catch(reportError);
        }}
      >
        <label className="m-0 display-grid gap-1.5">
          {t("Begriff", "Term")}
          <input ref={title} value={name} maxLength={VOCABULARY_LIMITS.max} onChange={(e) => setName(e.target.value)} required />
        </label>
        {known ? (
          <p className="muted m-0" role="status">
            {t(`Diesen Begriff gibt es schon in „${known.list.title}“.`, `This term is already in “${known.list.title}”.`)}
          </p>
        ) : (
          <>
            {lists.length > 1 && (
              <label className="m-0 display-grid gap-1.5">
                {t("Vokabular", "Vocabulary")}
                <Select value={list?.id} onChange={(e) => setChosen(e.target.value)}>
                  {lists.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title || t("Ohne Titel", "Untitled")}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {list?.text ? (
              <label className="m-0 display-grid gap-1.5">
                {t("Erklärung (optional)", "Explanation (optional)")}
                <textarea ref={explanation} rows={4} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
            ) : (
              <p className="muted m-0">{t("Die Erklärung schreibst du im Eintrag.", "You write the explanation in the record.")}</p>
            )}
          </>
        )}
        {error && (
          <p className="error m-0" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          {known ? (
            <>
              <button type="button" className="button" onClick={onClose}>
                {t("Abbrechen", "Cancel")}
              </button>
              <button className="button primary">{t("Begriff öffnen", "Open term")}</button>
            </>
          ) : (
            <>
              <button type="button" className="button" disabled={busy} onClick={() => { add(true).catch(reportError); }}>
                {t("Hinzufügen und öffnen", "Add and open")}
              </button>
              <button className="button primary" disabled={busy}>
                {t("Hinzufügen", "Add")}
              </button>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}
