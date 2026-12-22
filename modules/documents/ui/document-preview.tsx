"use client";
// The document's text as the server stored it, shown while the editor's code
// loads (perf/document-preview): the first thing on screen is the text, not
// a placeholder. It is inert – nothing in it can be clicked, typed into or
// focused – and has the editor's frame and classes (toolbar room, gutter,
// .document-editor), so the editor takes its place without the text moving.
// The editor shows it too until its view exists (modules/screens/ui/editor.tsx).
// The HTML is the server's own rendering of the document (modules/document-model/document-server.ts
// stateHtml, through cleanHtml), as for read-only documents; encrypted pages
// have none (their editor is EncryptedPage) and keep the placeholder.
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { z } from "zod";
import { lazyImages } from "@/modules/documents/lazy-html";
import { useFormattingToolbar } from "@/modules/documents/toolbar-pref-client";
import { tr } from "@/modules/i18n/locale-tag";
import { showsFormattingToolbar } from "@/modules/shared/toolbar-pref";
import { useMedia } from "@/modules/ui/ui/use-media";
import { TOUCH_PHONE_MEDIA } from "@/modules/ui/phone-media";

export type DocumentPreviewInfo = { html: string; editable: boolean } | null;
export const DocumentPreviewContext = createContext<DocumentPreviewInfo>(null);

// Whether stored HTML has something to show (a new page is "<p></p>").
export function previewable(html: string | null | undefined): html is string {
  return !!html && html.replace(/<p><\/p>|<p><br\s*\/?><\/p>|\s/g, "") !== "";
}

// Where the text starts below the editor's frame (its toolbar, the bars
// above the text), as the editor last measured it on this device for this
// kind of window: the preview keeps that room, so the text does not move
// when the editor arrives. Unknown: the placeholder toolbar's room.
const OFFSET_KEY = "flowplan:document-text-offset";
// K-Note hides the formatting toolbar unless the person shows it: its room is kept apart.
const offsetSlot = (editable: boolean, toolbar: boolean) => `${editable ? (toolbar ? "edit" : "edit-plain") : "read"}:${typeof window !== "undefined" && window.innerWidth >= 768 ? "wide" : "narrow"}`;
const storedOffsets = z.record(z.string(), z.number());
function readOffsets() {
  try {
    return storedOffsets.safeParse(JSON.parse(localStorage.getItem(OFFSET_KEY) || "{}")).data ?? {};
  } catch {
    return {};
  }
}
// Before the editor measured on this device: where its text starts in a
// wide window while editing (the formatting toolbar, its margin and what
// sits above the text; measured in the browser spec at 1280 px). Elsewhere
// (phones, reading) the placeholder toolbar's room is used.
const DEFAULT_OFFSETS = new Map([["edit:wide", 90], ["edit-plain:wide", 0], ["edit-plain:narrow", 0]]);
export function textOffset(editable: boolean, toolbar: boolean): number | null {
  const slot = offsetSlot(editable, toolbar);
  const value = readOffsets()[slot] ?? DEFAULT_OFFSETS.get(slot);
  return value !== undefined && value >= 0 && value < 400 ? value : null;
}
export function rememberTextOffset(editable: boolean, toolbar: boolean, offset: number) {
  if (!(offset >= 0 && offset < 400)) return;
  const rounded = Math.round(offset);
  const all = readOffsets();
  const slot = offsetSlot(editable, toolbar);
  if (all[slot] === rounded) return;
  try {
    localStorage.setItem(OFFSET_KEY, JSON.stringify({ ...all, [slot]: rounded }));
  } catch {}
}

// The text alone, where the editor's view will be. Neither ".ProseMirror"
// nor ".tiptap" (the view's own classes, which the app, its tests and
// print look for): nothing takes this copy for the editor, which replaces
// it. It keeps .document-editor, the class the text's look hangs on; the
// few rules of the view's classes that shape the text are its own in
// app/page-loading.css.
export function DocumentPreviewText({ html }: { html: string }) {
  const lazy = useMemo(() => lazyImages(html), [html]);
  return (
    <div>
      <div className="document-editor document-preview-text" data-document-preview-text="" aria-hidden="true" inert dangerouslySetInnerHTML={{ __html: lazy }} />
    </div>
  );
}

// The editor's frame with the text, while its code loads.
export function DocumentPreview({ html, editable }: { html: string; editable: boolean }) {
  const toolbar = showsFormattingToolbar(useFormattingToolbar(), useMedia(TOUCH_PHONE_MEDIA));
  const offset = textOffset(editable, toolbar);
  return (
    <div className="editor-wrapper document-preview" data-document-preview="" role="status" aria-busy="true" inert>
      <span className="sr-only">{tr("Dokument wird geöffnet …", "Opening document …")}</span>
      <div className="document-writing-surface">
        {offset !== null ? (
          <div className="document-preview-room" style={{ "--preview-room": `${offset}px` }} aria-hidden="true">
            {editable && toolbar && (
              <div className="sk-toolbar">
                <span className="sk" />
              </div>
            )}
          </div>
        ) : (
          editable && toolbar && (
            <div className="sk-toolbar" aria-hidden="true">
              <span className="sk" />
            </div>
          )
        )}
        <div className="editor-content-holder">
          <div className={`block-editor-surface relative min-w-[0]${editable ? " with-block-handles" : ""}`}>
            <DocumentPreviewText html={html} />
          </div>
        </div>
      </div>
    </div>
  );
}

// next/dynamic's placeholder for the editor: the text when the page has
// some, else `fallback` (the editor's skeleton, modules/app-shell/ui/page-skeleton.tsx).
export function DocumentLoading({ fallback }: { fallback: (editable: boolean) => ReactNode }) {
  const preview = useContext(DocumentPreviewContext);
  if (preview && previewable(preview.html)) return <DocumentPreview html={preview.html} editable={preview.editable} />;
  return <>{fallback(preview?.editable ?? true)}</>;
}
