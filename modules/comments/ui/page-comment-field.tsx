"use client";
// The field for a new page or record comment (#450): a plain field until
// it is used – a click, typing, dropping or pasting files – then the
// formatted composer (modules/comments/ui/page-comment-form.tsx) loads and
// takes its place with what was typed or dropped. So pages and records open
// without the comment editor. The plain field keeps taking keys until the
// composer's editor exists; then the editor takes the latest text and the
// focus in one task (not during an IME composition or with the caret
// before the text's end: then at the next chance). The send key pressed
// before that sends the comment once the composer has it.
import dynamic from "@/modules/ui/ui/lazy-view";
import { useRef, useState, type DragEvent } from "react";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { Avatar, reportError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { commentKeySends } from "@/modules/editor-kit/comment-keys";
import { takeDropped, type Dropped } from "@/modules/files/dropped-files";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { FieldTakeOver } from "@/modules/editor-kit/ui/comment-composer";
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
  autoStart = false,
}: {
  pageId: string;
  rowId?: string;
  // The signed-in person: their avatar stands before the field.
  author?: { id: string; name: string };
  autoStart?: boolean;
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
  // The composer, mounted out of sight once the field is used and loaded,
  // takes the field over when its editor exists (FieldTakeOver).
  const [formShown, setFormShown] = useState(false);
  const [taken, setTaken] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const pressed = useRef(false);
  const attempt = useRef<() => void>(() => {});
  // Sent before the composer was there: it goes out with it.
  const send = useRef(false);
  // Inert until the takeover, so nothing types into the hidden composer.
  const hidden = useRef<HTMLDivElement>(null);
  const [takeOver] = useState<FieldTakeOver>(() => ({
    field,
    composing,
    done: () => {
      if (hidden.current) hidden.current.inert = false;
      setTaken(true);
      if (send.current) setTimeout(() => hidden.current?.querySelector("form")?.requestSubmit());
    },
    bind: (run) => {
      attempt.current = run;
    },
  }));
  const use = () => {
    formLoaded ??= loadForm();
    formLoaded
      .then(() => {
        if (autoStart || field.current?.value || pressed.current) setFormShown(true);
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
  const form = formShown && (
    <div ref={hidden} inert={!taken} className={taken ? "contents" : "pointer-events-none absolute size-px overflow-hidden opacity-0"}>
      <PageCommentForm pageId={pageId} rowId={rowId} act={act} submitLabel={submitLabel} extra={extra} author={author} placeholder={placeholder} takeOver={takeOver} />
    </div>
  );
  if (taken) return form;
  return (
    <>
    {form}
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
        autoFocus={autoStart}
        value={draft}
        onPointerDown={() => {
          pressed.current = true;
          use();
        }}
        onFocus={use}
        onChange={(e) => {
          setDraft(e.target.value);
          use();
          attempt.current();
        }}
        onSelect={() => attempt.current()}
        onKeyDown={(e) => {
          if (!commentKeySends(e.nativeEvent, !extra)) return;
          // Enter sends in the compact field, so an empty one does not start with a line.
          e.preventDefault();
          if (!draft.trim()) return;
          send.current = true;
          e.currentTarget.setSelectionRange(draft.length, draft.length);
          use();
          attempt.current();
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
          attempt.current();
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
    </>
  );
}
