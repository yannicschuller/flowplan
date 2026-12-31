"use client";
// The field for a new page or record comment (#450): a plain field until
// it is used – a click, typing, dropping or pasting files – then the
// formatted composer (components/page-comment-form.tsx) loads in its place
// with what was typed or dropped. So pages and records open without the
// comment editor.
//
// The plain field stays, with the cursor and every key typed, until the
// composer is there: on a slow connection the first letters were lost
// between the two. The composer loads beside it unseen, takes the text as
// it is then, and the cursor.
//
// `compact` (#1332, the page's comments above the text): one borderless
// line that becomes the compact composer; `autoStart` opens the composer at
// once with the cursor in it ("Kommentar hinzufügen" in the page's header).
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import type { Editor } from "@tiptap/react";
import { loadView } from "@/components/load-view";
import { useT } from "./i18n";
import { commentKeySends } from "@/lib/comment-keys";
import { plainCommentContent } from "@/lib/comment-content";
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
  const [text, setText] = useState("");
  // Folders kept apart (#799): the composer zips a package, refuses a folder.
  const [files, setFiles] = useState<Dropped>([]);
  const [form, setForm] = useState<"off" | "loading" | "waiting" | "shown">("off");
  const plain = useRef<HTMLTextAreaElement>(null);
  // Sent before the composer was there: it goes out with it.
  const send = useRef(false);
  const start = useCallback(() => {
    setForm((now) => {
      if (now !== "off") return now;
      // Not loadable (no connection): the form's own message and "Erneut
      // versuchen" (loadView), which keep the text.
      import("./page-comment-form").then(
        () => setForm("waiting"),
        () => setForm("shown"),
      );
      return "loading";
    });
  }, []);
  useEffect(() => {
    if (!autoStart) return;
    plain.current?.focus();
    start();
  }, [autoStart, start]);
  const take = (editor: Editor) => {
    const field = plain.current;
    if (!field) return;
    // Not in the middle of a letter still being composed.
    if (composing.current) return void field.addEventListener("compositionend", () => setTimeout(() => !editor.isDestroyed && take(editor)), { once: true });
    if (editor.getText() !== field.value) editor.commands.setContent(plainCommentContent(field.value), { emitUpdate: true });
    if (document.activeElement === field) {
      editor.commands.setTextSelection(editor.state.doc.content.size);
      editor.view.focus();
    }
    setForm("shown");
    if (send.current) setTimeout(() => editor.isDestroyed || editor.view.dom.closest("form")?.requestSubmit());
  };
  const composing = useRef(false);
  const drop = (event: DragEvent<HTMLTextAreaElement>) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setFiles(takeDropped(event.dataTransfer));
    start();
  };
  return (
    <>
      {form !== "shown" && (
        <div className={`page-comment-field${compact ? " compact" : ""}`}>
          <textarea
            ref={plain}
            aria-label={t("Kommentar", "Comment||noun")}
            placeholder={placeholder}
            rows={compact ? 1 : 2}
            value={text}
            onPointerDown={start}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onKeyDown={(e) => {
              if (!commentKeySends(e.nativeEvent, compact)) return;
              // Compact: Enter sends, so an empty field does not start with a line.
              e.preventDefault();
              if (text.trim()) send.current = true;
            }}
            onChange={(e) => {
              setText(e.target.value);
              start();
            }}
            data-takes-files
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("Files")) e.preventDefault();
            }}
            onDrop={drop}
            onPaste={(e) => {
              if (!e.clipboardData.files.length) return;
              e.preventDefault();
              setFiles(takeDropped(e.clipboardData));
              start();
            }}
          />
        </div>
      )}
      {(form === "waiting" || form === "shown") && (
        <PageCommentForm
          pageId={pageId}
          rowId={rowId}
          act={act}
          submitLabel={submitLabel}
          // Waiting: empty, `take` puts the text in as a step of its own. As
          // the composer's first content no undo could take it back.
          initialText={form === "waiting" ? "" : text}
          initialFiles={files}
          extra={extra}
          compact={compact}
          placeholder={compact ? placeholder : undefined}
          unseen={form === "waiting"}
          onReady={take}
        />
      )}
    </>
  );
}
