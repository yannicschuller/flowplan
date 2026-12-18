"use client";
// The field for a new page or record comment (#450): a plain field until
// it is used – a click, typing, dropping or pasting files – then the
// formatted composer (modules/comments/ui/page-comment-form.tsx) loads in its place
// with what was typed or dropped. So pages and records open without the
// comment editor.
import dynamic from "@/modules/ui/ui/lazy-view";
import { useState, type DragEvent } from "react";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import { takeDropped, type Dropped } from "@/modules/files/dropped-files";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

const PageCommentForm = dynamic(() => loadView(() => import("./page-comment-form")), { ssr: false });

export function PageCommentField({
  pageId,
  rowId,
  act,
  placeholder,
  submitLabel,
  extra,
}: {
  pageId: string;
  rowId?: string;
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  placeholder: string;
  submitLabel?: string;
  // More fields of the new comment (#1093: its kind).
  extra?: Record<string, JsonValue | undefined>;
}) {
  const t = useT();
  // Folders kept apart (#799): the composer zips a package, refuses a folder.
  const [start, setStart] = useState<{ text: string; files: Dropped } | null>(null);
  if (start)
    return (
      <PageCommentForm pageId={pageId} rowId={rowId} act={act} submitLabel={submitLabel} initialText={start.text} initialFiles={start.files} extra={extra} />
    );
  const files = (event: DragEvent<HTMLTextAreaElement>) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setStart({ text: "", files: takeDropped(event.dataTransfer) });
  };
  return (
    <div className="mt-3 [.comments-panel_&]:mt-5 [.page-comments-inline_&]:mt-5">
      <textarea
        aria-label={t("Kommentar", "Comment||noun")}
        placeholder={placeholder}
        className="block min-h-16 w-full resize-none"
        rows={2}
        value=""
        onPointerDown={() => setStart({ text: "", files: [] })}
        onChange={(e) => setStart({ text: e.target.value, files: [] })}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={files}
        onPaste={(e) => {
          if (!e.clipboardData.files.length) return;
          e.preventDefault();
          setStart({ text: "", files: takeDropped(e.clipboardData) });
        }}
      />
    </div>
  );
}
