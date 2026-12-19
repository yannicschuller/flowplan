"use client";
// The field for a new page or record comment (#450): a plain field until
// it is used – a click, typing, dropping or pasting files – then the
// formatted composer (components/page-comment-form.tsx) loads in its place
// with what was typed or dropped. So pages and records open without the
// comment editor.
//
// `compact` (#1332, the page's comments above the text): one borderless
// line that becomes the compact composer; `autoStart` opens the composer at
// once with the cursor in it ("Kommentar hinzufügen" in the page's header).
import dynamic from "next/dynamic";
import { useState, type DragEvent } from "react";
import { loadView } from "@/components/view-fallback";
import { useT } from "./i18n";
import { takeDropped, type Dropped } from "@/lib/dropped-files";

const PageCommentForm = dynamic(() => loadView(() => import("./page-comment-form")), { ssr: false });

export function PageCommentField({
  pageId,
  rowId,
  act,
  placeholder,
  submitLabel,
  extra,
  compact = false,
  autoStart = false,
}: {
  pageId: string;
  rowId?: string;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  placeholder: string;
  submitLabel?: string;
  // More fields of the new comment (#1093: its kind).
  extra?: Record<string, unknown>;
  compact?: boolean;
  autoStart?: boolean;
}) {
  const t = useT();
  // Folders kept apart (#799): the composer zips a package, refuses a folder.
  const [start, setStart] = useState<{ text: string; files: Dropped } | null>(autoStart ? { text: "", files: [] } : null);
  if (start)
    return (
      <PageCommentForm
        pageId={pageId}
        rowId={rowId}
        act={act}
        submitLabel={submitLabel}
        initialText={start.text}
        initialFiles={start.files}
        extra={extra}
        compact={compact}
        placeholder={compact ? placeholder : undefined}
      />
    );
  const files = (event: DragEvent<HTMLTextAreaElement>) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setStart({ text: "", files: takeDropped(event.dataTransfer) });
  };
  return (
    <div className={`page-comment-field${compact ? " compact" : ""}`}>
      <textarea
        aria-label={t("Kommentar", "Comment||noun")}
        placeholder={placeholder}
        rows={compact ? 1 : 2}
        value=""
        onPointerDown={() => setStart({ text: "", files: [] })}
        // Compact: Enter sends, so an empty field does not start with a line.
        onKeyDown={(e) => {
          if (compact && e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
        }}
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
