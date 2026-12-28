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
import type { Run } from "./menu";
import { replaced } from "./replaced";
import { isComment } from "./view";
import type { DocView } from "./core";

export type NewComment = { capture: SelectionCapture; text: string };
type Comment = CommentsSlice["items"][number];
type Change = TrackChangesSlice["items"][number];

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
    <span className="office-doc-by">
      <Avatar name={name || "?"} small />
      <b>{name?.replace(/ \[sd-[\da-f-]+\]$/, "") || t("Unbekannt", "Unknown")}</b>
      <time>{when(time)}</time>
    </span>
  );
  // A space alone would look like nothing.
  const said = (text: string) => (text.trim() ? text : t("Leerzeichen", "a space"));
  const show = (id: string, kind: "comments" | "trackChanges") => {
    Promise.resolve(view.ui[kind].scrollTo(id)).catch((error) => console.warn("The place in the text was not found", error));
  };
  const thread = ({ root, replies }: (typeof threads)[number]) => (
    <li key={root.id} className="office-doc-note" data-active={active.includes(root.id) || undefined}>
      <button type="button" className="office-doc-quote" onClick={() => show(root.id, "comments")}>
        {root.anchoredText || t("Kommentar", "Comment||noun")}
      </button>
      {[root, ...replies].map((c) => (
        <div key={c.id} className="office-doc-comment">
          {by(c.creatorName, c.createdTime)}
          <p>{c.text}</p>
          {!readOnly && c.creatorName === me.name && !c.imported && (
            <IconButton size="sm" className="office-doc-comment-remove" icon={<Trash />} label={t("Kommentar löschen", "Delete comment")} onClick={() => run((v) => v.removeComment(c.id), false)} />
          )}
        </div>
      ))}
      {!readOnly && (
        <div className="office-doc-note-tools">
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
    <aside className="office-doc-review" aria-label={t("Kommentare und Änderungen", "Comments and changes")}>
      <header>
        <h2>{t("Kommentare und Änderungen", "Comments and changes")}</h2>
        <IconButton size="sm" icon={<X />} label={t("Schließen", "Close")} onClick={close} />
      </header>
      <div className="office-doc-review-list">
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
          <p className="office-doc-review-empty">
            {readOnly
              ? t("In diesem Dokument gibt es keine Kommentare und keine verfolgten Änderungen.", "This document has no comments and no tracked changes.")
              : t("Wähle Text aus, um ihn zu kommentieren. Mit „Änderungen verfolgen“ erscheinen deine Änderungen hier zum Annehmen oder Ablehnen.", "Select text to comment on it. With “Track changes” on, your changes show here to accept or reject.")}
          </p>
        )}
        {threads.length > 0 && (
          <section>
            <h3>{t("Kommentare", "Comments")}</h3>
            <ul>{threads.map(thread)}</ul>
          </section>
        )}
        {changes.length > 0 && (
          <section>
            <h3>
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
            <ul>
              {changes.map(({ id, change }) => (
                <li key={id} className="office-doc-note" data-active={active.includes(id) || undefined}>
                  {by(change.author, change.date)}
                  <button type="button" className="office-doc-change" data-type={change.type} onClick={() => show(id, "trackChanges")}>
                    <PencilLine aria-hidden />
                    <span>
                      {kind(change)}
                      {change.deletedText && change.type !== "insert" && <del>{said(change.deletedText)}</del>}
                      {(change.insertedText || (!change.deletedText && change.excerpt)) && <ins>{said(change.insertedText || change.excerpt || "")}</ins>}
                    </span>
                  </button>
                  {!readOnly && (
                    <div className="office-doc-note-tools">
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
            {resolved && <ul>{done.map(thread)}</ul>}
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
      className="office-doc-note office-doc-compose"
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
      {quote && <span className="office-doc-quote">{quote}</span>}
      <textarea ref={area} rows={2} value={text} onChange={(event) => setText(event.target.value)} placeholder={quote ? t("Kommentar schreiben …", "Write a comment …") : t("Antwort schreiben …", "Write a reply …")} aria-label={quote ? t("Kommentar", "Comment||noun") : t("Antwort", "Reply||noun")} />
      <div className="office-doc-note-tools">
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
