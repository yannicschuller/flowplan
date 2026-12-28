"use client";
// Comments and tracked changes of a text document, beside the pages (on a
// phone over their lower half). The library keeps them in the docx, so Word
// shows the same.
import { useMemo, useRef, useState } from "react";
import { ArrowUUpLeft, Check, CheckCircle, PencilLine, Trash, X } from "@phosphor-icons/react";
import type { CommentsSlice, SelectionCapture, TrackChangesSlice } from "superdoc/ui";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Avatar } from "@/modules/ui/ui/ui";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import type { Run } from "./run";
import { replaced } from "./replaced";
import { isComment } from "./view";
import type { DocView } from "./core";

export type NewComment = { capture: SelectionCapture; text: string };
type Comment = CommentsSlice["items"][number];
type Change = TrackChangesSlice["items"][number];
const NOTE = "display-grid gap-2 rounded-(--radius-md) border border-border bg-surface p-3 text-md data-active:border-primary";
const PART = "mx-1 mt-3 mb-1 flex min-h-(--control-sm) items-center justify-between text-sm font-semibold text-secondary-text";
const LIST = "m-0 display-grid list-none gap-2 p-0";
const QUOTE = "block truncate rounded-none border-l-2 border-border p-0 pl-2 text-left text-sm text-secondary-text";

export function Review({ view, me, readOnly, run, draft, endDraft, close }: { view: DocView; me: { name: string }; readOnly: boolean; run: Run; draft: NewComment | null; endDraft: () => void; close: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [comments, setComments] = useState<Comment[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [active, setActive] = useState<string[]>([]);
  const [resolved, setResolved] = useState(false);
  useSubscription(() => {
    const { ui } = view;
    const stops = [
      ui.comments.observe((slice) => setComments(slice.items)),
      ui.trackChanges.observe(({ items }) => {
        const doc = view.core().state.doc;
        setChanges(items.map((item) => (item.change.type === "replacement" && !item.change.deletedText ? { ...item, change: { ...item.change, ...replaced(doc, item.change.id) } } : item)));
      }),
      ui.selection.observe((slice) => setActive([...slice.activeCommentIds, ...slice.activeChangeIds])),
    ];
    return () => stops.forEach((stop) => stop());
  }, [view]);
  const { threads, done } = useMemo(() => {
    const own = comments.filter(isComment);
    const roots = own.filter((c) => !c.parentCommentId || !own.some((p) => p.id === c.parentCommentId || p.importedId === c.parentCommentId));
    const all = roots.map((root) => ({ root, replies: own.filter((c) => c !== root && c.parentCommentId && (c.parentCommentId === root.id || c.parentCommentId === root.importedId)).sort((a, b) => (a.createdTime ?? 0) - (b.createdTime ?? 0)) }));
    return { threads: all.filter((thread) => thread.root.status !== "resolved"), done: all.filter((thread) => thread.root.status === "resolved") };
  }, [comments]);
  const when = (time: number | string | undefined) => {
    const date = time ? new Date(time) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(locale, { day: "numeric", month: "short", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) : "";
  };
  // Two people of one name get a code behind it in the file.
  const by = (name: string | undefined, time: number | string | undefined) => (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={name || "?"} small />
      <b className="truncate font-semibold">{name?.replace(/ \[sd-[\da-f-]+\]$/, "") || t("Unbekannt", "Unknown")}</b>
      <time className="flex-none text-sm text-muted-foreground">{when(time)}</time>
    </span>
  );
  // A space alone would look like nothing.
  const said = (text: string) => (text.trim() ? text : t("Leerzeichen", "a space"));
  const show = (id: string, kind: "comments" | "trackChanges") => {
    Promise.resolve(view.ui[kind].scrollTo(id)).catch((error) => console.warn("The place in the text was not found", error));
  };
  const thread = ({ root, replies }: (typeof threads)[number]) => (
    <li key={root.id} className={NOTE} data-active={active.includes(root.id) || undefined}>
      <button type="button" className={QUOTE} onClick={() => show(root.id, "comments")}>
        {root.anchoredText || t("Kommentar", "Comment||noun")}
      </button>
      {[root, ...replies].map((c) => (
        <div key={c.id} className="relative display-grid gap-1">
          {by(c.creatorName, c.createdTime)}
          <p className="m-0 leading-normal wrap-anywhere whitespace-pre-wrap">{c.text}</p>
          {!readOnly && c.creatorName === me.name && !c.imported && (
            <IconButton size="sm" className="absolute top-0 right-0 pointer-coarse:-top-2.5 pointer-coarse:-right-2" icon={<Trash />} label={t("Kommentar löschen", "Delete comment")} onClick={() => run((v) => v.removeComment(c.id), false)} />
          )}
        </div>
      ))}
      {!readOnly && (
        <div className="flex flex-wrap gap-1">
          {root.status === "resolved" ? (
            <Button size="sm" variant="ghost" icon={<ArrowUUpLeft />} onClick={() => run((v) => v.settleComment(root.id, false), false)}>
              {t("Wieder öffnen", "Reopen")}
            </Button>
          ) : (
            <>
              <Reply send={(text) => run((v) => v.ui.comments.reply(root.id, { text }), false)} />
              <Button size="sm" variant="ghost" icon={<CheckCircle />} onClick={() => run((v) => v.settleComment(root.id, true), false)}>
                {t("Erledigt", "Resolve")}
              </Button>
            </>
          )}
        </div>
      )}
    </li>
  );
  const kind = (change: Change["change"]) =>
    change.type === "insert" ? t("Eingefügt", "Inserted") : change.type === "delete" ? t("Gelöscht", "Deleted") : change.type === "format" ? t("Formatiert", "Formatted") : t("Ersetzt", "Replaced");
  const empty = !draft && !threads.length && !changes.length && !done.length;
  return (
    <aside className="office-doc-review flex min-h-0 w-80 flex-none flex-col border-l border-border bg-background max-phone:absolute max-phone:inset-x-0 max-phone:bottom-0 max-phone:z-3 max-phone:max-h-3/5 max-phone:w-auto max-phone:rounded-t-(--radius-lg) max-phone:border-t max-phone:border-l-0 max-phone:shadow-md pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11" aria-label={t("Kommentare und Änderungen", "Comments and changes")}>
      <header className="flex flex-none items-center justify-between gap-2 py-2 pr-2 pl-4">
        <h2 className="m-0 text-base font-semibold">{t("Kommentare und Änderungen", "Comments and changes")}</h2>
        <IconButton size="sm" icon={<X />} label={t("Schließen", "Close")} onClick={close} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
        {draft && !readOnly && (
          <Compose
            quote={draft.text}
            cancel={endDraft}
            send={(text) => {
              run((v) => v.ui.comments.createFromCapture(draft.capture, { text }), false);
              endDraft();
            }}
          />
        )}
        {empty && (
          <p className="mx-1 my-2 text-md leading-normal text-secondary-text">
            {readOnly
              ? t("In diesem Dokument gibt es keine Kommentare und keine verfolgten Änderungen.", "This document has no comments and no tracked changes.")
              : t("Wähle Text aus, um ihn zu kommentieren. Mit „Änderungen verfolgen“ erscheinen deine Änderungen hier zum Annehmen oder Ablehnen.", "Select text to comment on it. With “Track changes” on, your changes show here to accept or reject.")}
          </p>
        )}
        {threads.length > 0 && (
          <section>
            <h3 className={PART}>{t("Kommentare", "Comments")}</h3>
            <ul className={LIST}>{threads.map(thread)}</ul>
          </section>
        )}
        {changes.length > 0 && (
          <section>
            <h3 className={PART}>
              {t("Änderungen", "Changes")}
              {!readOnly && changes.length > 1 && (
                <span>
                  <Button size="sm" variant="ghost" onClick={() => run((v) => v.ui.trackChanges.acceptAll(), false)}>
                    {t("Alle annehmen", "Accept all")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => run((v) => v.ui.trackChanges.rejectAll(), false)}>
                    {t("Alle ablehnen", "Reject all")}
                  </Button>
                </span>
              )}
            </h3>
            <ul className={LIST}>
              {changes.map(({ id, change }) => (
                <li key={id} className={NOTE} data-active={active.includes(id) || undefined}>
                  {by(change.author, change.date)}
                  <button type="button" className="flex justify-start gap-2 p-0 text-left leading-normal text-secondary-text" data-type={change.type} onClick={() => show(id, "trackChanges")}>
                    <PencilLine className="mt-0.5 size-4 flex-none" aria-hidden />
                    <span className="min-w-0 wrap-anywhere">
                      {kind(change)}
                      {change.deletedText && change.type !== "insert" && <del className="ml-1 text-muted-foreground">{said(change.deletedText)}</del>}
                      {(change.insertedText || (!change.deletedText && change.excerpt)) && <ins className="ml-1 text-foreground no-underline">{change.deletedText && change.type !== "insert" && "→ "}{said(change.insertedText || change.excerpt || "")}</ins>}
                    </span>
                  </button>
                  {!readOnly && (
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="ghost" icon={<Check />} onClick={() => run((v) => v.ui.trackChanges.accept(id), false)}>
                        {t("Annehmen", "Accept")}
                      </Button>
                      <Button size="sm" variant="ghost" icon={<X />} onClick={() => run((v) => v.ui.trackChanges.reject(id), false)}>
                        {t("Ablehnen", "Reject")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {done.length > 0 && (
          <section>
            <Button size="sm" variant="ghost" aria-expanded={resolved} onClick={() => setResolved((on) => !on)}>
              {resolved ? t("Erledigte ausblenden", "Hide resolved") : t(`Erledigte zeigen (${done.length})`, `Show resolved (${done.length})`)}
            </Button>
            {resolved && <ul className={LIST}>{done.map(thread)}</ul>}
          </section>
        )}
      </div>
    </aside>
  );
}

function Compose({ quote, send, cancel }: { quote?: string; send: (text: string) => void; cancel: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutSync(() => area.current?.focus(), []);
  const submit = () => {
    if (text.trim()) send(text.trim());
  };
  return (
    <form
      className={quote === undefined ? "display-grid flex-1 gap-2" : NOTE}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          cancel();
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          submit();
        }
      }}
    >
      {quote && <span className={QUOTE}>{quote}</span>}
      <textarea ref={area} className="min-h-15 w-full text-md max-phone:text-field pointer-coarse:text-field" rows={2} value={text} onChange={(event) => setText(event.target.value)} placeholder={quote ? t("Kommentar schreiben …", "Write a comment …") : t("Antwort schreiben …", "Write a reply …")} aria-label={quote ? t("Kommentar", "Comment||noun") : t("Antwort", "Reply||noun")} />
      <div className="flex flex-wrap justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={cancel}>
          {t("Abbrechen", "Cancel")}
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!text.trim()}>
          {quote ? t("Kommentieren", "Comment") : t("Antworten", "Reply")}
        </Button>
      </div>
    </form>
  );
}
function Reply({ send }: { send: (text: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        {t("Antworten", "Reply")}
      </Button>
    );
  return (
    <Compose
      cancel={() => setOpen(false)}
      send={(text) => {
        send(text);
        setOpen(false);
      }}
    />
  );
}
