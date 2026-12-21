"use client";
// The document's text as the server stored it, shown while the editor's code
// loads (perf/document-preview): the first thing on screen is the text, not
// a placeholder. It is inert – nothing in it can be clicked, typed into or
// focused – and has the editor's frame and classes (toolbar room, gutter,
// .document-editor), so the editor takes its place without the text moving.
// The editor shows it too until its view exists (components/editor.tsx).
// The HTML is the server's own rendering of the document (lib/document-server.ts
// stateHtml, through cleanHtml), as for read-only documents; encrypted pages
// have none (their editor is EncryptedPage) and keep the placeholder.
import { createContext, useContext, type ReactNode } from "react";
import { tr } from "@/lib/locale-tag";

export type DocumentPreviewInfo = { html: string; editable: boolean } | null;
export const DocumentPreviewContext = createContext<DocumentPreviewInfo>(null);

// Whether stored HTML has something to show (a new page is "<p></p>").
export function previewable(html: string | null | undefined): html is string {
  return !!html && html.replace(/<p><\/p>|<p><br\s*\/?><\/p>|\s/g, "") !== "";
}

// The text alone, where the editor's view will be.
export function DocumentPreviewText({ html }: { html: string }) {
  return (
    <div>
      <div className="tiptap ProseMirror document-editor document-preview-text" data-document-preview-text="" aria-hidden="true" inert dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

// The editor's frame with the text, while its code loads.
export function DocumentPreview({ html, editable }: { html: string; editable: boolean }) {
  return (
    <div className="editor-wrapper document-preview" data-document-preview="" role="status" aria-busy="true" inert>
      <span className="sr-only">{tr("Dokument wird geöffnet …", "Opening document …")}</span>
      <div className="document-writing-surface">
        {editable && (
          <div className="sk-toolbar" aria-hidden="true">
            <span className="sk" />
          </div>
        )}
        <div className={`block-editor-surface${editable ? " with-block-handles" : ""}`}>
          <DocumentPreviewText html={html} />
        </div>
      </div>
    </div>
  );
}

// next/dynamic's placeholder for the editor: the text when the page has
// some, else `shape` (the editor's shape, components/page-skeleton.tsx).
export function DocumentLoading({ shape }: { shape: (editable: boolean) => ReactNode }) {
  const preview = useContext(DocumentPreviewContext);
  if (preview && previewable(preview.html)) return <DocumentPreview html={preview.html} editable={preview.editable} />;
  return <>{shape(preview?.editable ?? true)}</>;
}
