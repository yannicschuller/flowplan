"use client";
// The field for a new page or record comment (#450): a plain field until
// it is used – a click, typing, dropping or pasting files – then the
// formatted composer (modules/comments/ui/page-comment-form.tsx) loads and
// takes its place with what was typed or dropped. So pages and records open
// without the comment editor. The plain field keeps taking keys until the
// composer has loaded, no IME composition is running and the caret is at
// the end of the text (the composer starts with its caret there).
import dynamic from "@/modules/ui/ui/lazy-view";
import { useRef, useState, type DragEvent } from "react";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { Avatar, reportError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { takeDropped, type Dropped } from "@/modules/files/dropped-files";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

const loadForm = () => loadView(() => import("./page-comment-form"));
const PageCommentForm = dynamic(loadForm, { ssr: false });
let formLoaded: Promise<unknown> | null = null;

export function PageCommentField({
  pageId,
  rowId,
  act,
  placeholder,
  submitLabel,
  extra,
  author,
}: {
  pageId: string;
  rowId?: string;
  // The signed-in person: their avatar stands before the field.
  author?: { id: string; name: string };
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  placeholder: string;
  submitLabel?: string;
  // More fields of the new comment (#1093: its kind).
  extra?: Record<string, JsonValue | undefined>;
}) {
  const t = useT();
  // Folders kept apart (#799): the composer zips a package, refuses a folder.
  const [start, setStart] = useState<{ text: string; files: Dropped } | null>(null);
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const loaded = useRef(false);
  const pressed = useRef(false);
  // The composer takes over once it can keep what was typed and where the
  // caret is; focus alone (Tab) only loads it.
  const handOver = () => {
    const el = field.current;
    if (!loaded.current || composing.current || !el || (!el.value && !pressed.current)) return;
    if (document.activeElement !== el || el.selectionStart !== el.value.length || el.selectionEnd !== el.value.length) return;
    setStart({ text: el.value, files: [] });
  };
  const use = () => {
    formLoaded ??= loadForm();
    formLoaded
      .then(() => {
        loaded.current = true;
        handOver();
      })
      // Not loaded (offline): the plain field keeps what is typed.
      .catch((error) => {
        formLoaded = null;
        reportError(error, { background: true });
      });
  };
  if (start)
    return (
      <PageCommentForm pageId={pageId} rowId={rowId} act={act} submitLabel={submitLabel} initialText={start.text} initialFiles={start.files} extra={extra} author={author} placeholder={placeholder} />
    );
  const files = (event: DragEvent<HTMLTextAreaElement>) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setStart({ text: draft, files: takeDropped(event.dataTransfer) });
  };
  return (
    <div data-new-comment="" className={`mt-3 [.comments-panel_&]:mt-4 [.page-comments-inline_&]:mt-5${extra ? "" : " flex items-start gap-2"}`}>
      {!extra && author && (
        <span className="mt-1 flex-none [&_.avatar]:size-6 [&_.avatar]:text-[0.625rem]">
          <Avatar name={author.name} userId={author.id} small />
        </span>
      )}
      <textarea
        aria-label={t("Kommentar", "Comment||noun")}
        placeholder={placeholder}
        className={extra ? "block min-h-16 w-full resize-none" : "block min-h-8 w-full resize-none rounded-control py-1.5"}
        rows={extra ? 2 : 1}
        ref={field}
        value={draft}
        onPointerDown={() => {
          pressed.current = true;
          use();
        }}
        onFocus={use}
        onChange={(e) => {
          setDraft(e.target.value);
          use();
        }}
        onSelect={handOver}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
          handOver();
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={files}
        onPaste={(e) => {
          if (!e.clipboardData.files.length) return;
          e.preventDefault();
          setStart({ text: draft, files: takeDropped(e.clipboardData) });
        }}
      />
    </div>
  );
}
