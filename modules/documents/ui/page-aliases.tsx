"use client";
// Aliases of a page: other names by which @ mentions, the search and
// unlinked mentions find it ("PAC" for "Chauffage"). The page menu opens
// the dialog with the event "flowplan:page-aliases".
import { documentFailed, useDocumentScope } from "./document-action";
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Tag, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { aliasList, MAX_ALIAS_LENGTH, MAX_ALIASES, pageAliases } from "@/modules/shared/aliases";
import type { Page } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

type Act = (b: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
export const AliasIcon = Tag;
export const openPageAliases = (pageId: string) => window.dispatchEvent(new CustomEvent("flowplan:page-aliases", { detail: pageId }));

export function PageAliases({ page, editable, act }: { page: Page; editable: boolean; act: Act }) {
  const [open, setOpen] = useState(false);
  useSubscription(() => {
    const listen = (e: Event) => (e instanceof CustomEvent ? e.detail : undefined) === page.id && setOpen(true);
    window.addEventListener("flowplan:page-aliases", listen);
    return () => window.removeEventListener("flowplan:page-aliases", listen);
  }, [page.id]);
  return open ? <PageAliasesDialog key={page.id} page={page} editable={editable} act={act} onClose={() => setOpen(false)} /> : null;
}

function PageAliasesDialog({ page, editable, act, onClose }: { page: Page; editable: boolean; act: Act; onClose: () => void }) {
  const t = useT();
  const [aliases, setAliases] = useState(() => pageAliases(page));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const full = aliases.length >= MAX_ALIASES;
  const add = () => {
    if (!draft.trim()) return;
    setAliases((list) => aliasList([...list, ...draft.split(",")]));
    setDraft("");
  };
  const current = useDocumentScope(page.id);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const list = aliasList([...aliases, ...draft.split(",")]);
      if (await act({ action: "page.aliases", pageId: page.id, aliases: list }) && current()) onClose();
    } catch (error) {
      documentFailed(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open sheet title={t("Aliasse", "Aliases")} onClose={onClose}>
      <form
        className="page-aliases-form display-grid gap-fixed-12"
        onSubmit={(e) => {
          e.preventDefault();
          save().catch(documentFailed);
        }}
      >
        <p className="muted">
          {t(
            "Andere Namen dieser Seite, z. B. Abkürzungen. @-Erwähnungen, die Suche und nicht verlinkte Erwähnungen finden die Seite auch darüber.",
            "Other names of this page, such as abbreviations. @ mentions, search and unlinked mentions find the page by them too.",
          )}
        </p>
        {aliases.length > 0 && (
          <ul className="page-aliases-list flex flex-wrap gap-fixed-6 m-[0] p-[0] [list-style:none]">
            {aliases.map((alias) => (
              <li key={alias} className="chip">
                {alias}
                {editable && (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t(`„${alias}“ entfernen`, `Remove “${alias}”`)}
                    disabled={busy}
                    onClick={() => setAliases((list) => list.filter((a) => a !== alias))}
                  >
                    <X size={12} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <label>
            <span>{t("Alias hinzufügen", "Add an alias")}</span>
            <input
              value={draft}
              maxLength={MAX_ALIAS_LENGTH * 3}
              disabled={full || busy}
              placeholder={full ? t("Höchstens 10 Aliasse", "At most 10 aliases") : t("z. B. PAC, dann Enter", "e.g. PAC, then Enter")}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && draft.trim()) {
                  e.preventDefault();
                  add();
                }
              }}
            />
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {editable ? t("Abbrechen", "Cancel") : t("Schließen", "Close")}
          </button>
          {editable && (
            <button className="button primary" disabled={busy}>
              {t("Speichern", "Save")}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
