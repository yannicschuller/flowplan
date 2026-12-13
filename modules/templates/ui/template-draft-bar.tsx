"use client";
// The bar above a draft of a saved page template (#461,
// modules/templates/template-drafts.ts): what the page is, "Vorlage speichern" writes it
// into the template, "Verwerfen" throws it away. Only its creator ever
// sees a draft.
import { useState } from "react";
import { SquaresFour } from "@phosphor-icons/react";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal, type reportError } from "@/modules/ui/ui/ui";
import { isSpaceRefsRefusal } from "@/modules/shared/template-rules";
import { PlaceholderMenu, editorIn } from "@/modules/database-model/ui/placeholder-menu";
import type { Field } from "@/modules/shared/types";

import type { TemplateDraftInfo } from "@/modules/templates/template-drafts";

export function TemplateDraftBar({
  draft,
  pageId,
  workspaceId,
  onDone,
  onError,
  placeholders,
}: {
  draft: TemplateDraftInfo;
  // A document's draft: its page properties for "Platzhalter einfügen"
  // (#653, filled when a page is created from the template).
  placeholders?: Field[];
  pageId: string;
  workspaceId: string;
  // Saved into the template or discarded: the draft is gone (the page is
  // left before anything loads it again).
  onDone: (outcome: "saved" | "discarded") => void;
  onError: (error: Parameters<typeof reportError>[0]) => void;
}) {
  const t = useT();
  // Straight to the server: the app's own command path would reload the
  // open page – the draft, gone by then.
  const [busy, setBusy] = useState(false),
    [discarding, setDiscarding] = useState(false),
    // The server's answer when a template of the whole workspace would get
    // tags or properties of this space: saved without them on confirming.
    [spaceRefs, setSpaceRefs] = useState("");
  async function save(withoutSpaceMeta = false) {
    setBusy(true);
    try {
      // What was typed a moment ago goes in too.
      await flushOpenDocuments();
      await api("/api/command", { action: "template.content", workspaceId, templateId: draft.id, pageId, ...(withoutSpaceMeta && { spaceMeta: "remove" }) });
      setSpaceRefs("");
      onDone("saved");
    } catch (error) {
      if (!withoutSpaceMeta && isSpaceRefsRefusal(error)) setSpaceRefs(error.message);
      else onError(error);
    } finally {
      setBusy(false);
    }
  }
  async function discard() {
    setBusy(true);
    try {
      await api("/api/command", { action: "template.draft.discard", pageId });
      setDiscarding(false);
      onDone("discarded");
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-review-banner flex flex-wrap items-center gap-y-fixed-8 gap-x-fixed-10 mt-0 mx-0 mb-fixed-16 py-fixed-8 pr-fixed-10 pl-fixed-12 bg-draft text-md template-draft-bar" role="status">
        <SquaresFour aria-hidden />
        <span>
          {draft.deleted
            ? t(
                `Entwurf der Vorlage „${draft.name}“ – die Vorlage liegt im Vorlagen-Papierkorb. Stelle sie wieder her, um den Entwurf zu speichern.`,
                `Draft of the template “${draft.name}” – the template is in the template trash. Restore it to save the draft.`,
              )
            : t(
                `Entwurf der Vorlage „${draft.name}“ – nur du siehst ihn. „Vorlage speichern“ ersetzt den Inhalt der Vorlage; bereits erstellte Seiten werden nicht verändert.`,
                `Draft of the template “${draft.name}” – only you see it. “Save template” replaces the template's content; pages already created are not changed.`,
              )}
        </span>
        {placeholders && (
          <PlaceholderMenu
            fields={placeholders}
            // {{Ich}} works too, but on a new page it is its creator.
            builtins={["title", "today", "now", "creator", "space"]}
            labels={{
              title: t("Titel der neuen Seite", "Title of the new page"),
              creator: t("Wer die Seite erstellt", "Who creates the page"),
            }}
            hint={t("Platzhalter einfügen – beim Erstellen einer Seite aus der Vorlage ausgefüllt", "Insert placeholder – filled in when a page is created from the template")}
            onInsert={(text) => editorIn(document.querySelector<HTMLElement>(".page-content .editor-content-holder"))?.chain().focus().insertContent(text).run()}
          />
        )}
        <button type="button" className="button compact" disabled={busy} onClick={() => setDiscarding(true)}>
          {t("Verwerfen", "Discard")}
        </button>
        <button type="button" className="button primary compact" disabled={busy || draft.deleted} onClick={() => save()}>
          {t("Vorlage speichern", "Save template")}
        </button>
      </div>
      {spaceRefs && (
        <div className="callout mx-0 -mt-2 mb-4" role="alert">
          <p className="mx-0 mt-0 mb-2">
            {spaceRefs} {t("Beim Speichern werden sie aus der Vorlage genommen.", "Saving takes them out of the template.")}
          </p>
          <div className="modal-actions">
            <button type="button" className="button compact" disabled={busy} onClick={() => setSpaceRefs("")}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="button" className="button primary compact" disabled={busy} onClick={() => save(true)}>
              {t("Ohne sie speichern", "Save without them")}
            </button>
          </div>
        </div>
      )}
      <Modal sheet open={discarding} onClose={() => !busy && setDiscarding(false)} title={t("Entwurf verwerfen", "Discard draft")}>
        <p>
          {t(
            `Den Entwurf verwerfen? Deine Änderungen gehen verloren; die Vorlage „${draft.name}“ bleibt, wie sie ist.`,
            `Discard the draft? Your changes are lost; the template “${draft.name}” stays as it is.`,
          )}
        </p>
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={() => setDiscarding(false)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button danger" disabled={busy} onClick={discard}>
            {t("Verwerfen", "Discard")}
          </button>
        </div>
      </Modal>
    </>
  );
}
