"use client";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "./i18n";
import {
  useEffect,
  useState,
  type ReactNode,
  type HTMLAttributes,
} from "react";
import {
  ArrowSquareOut,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  CaretDown,
  CaretRight,
  ChatCircle,
  PencilSimple,
} from "@phosphor-icons/react";
import { ReadOnlyDocument } from "./read-only-document";
import { FeedCompact } from "./feed-compact";
import { defaultFeed, feedExcerpt } from "@/lib/database-feed";
import { isFeedRowFolded, withFeedAllFolded, withFeedRowFolded, type FeedViewFolds } from "@/lib/feed-folds";
import { useFeedFolds } from "./feed-folds";
import { useMasonry } from "./use-masonry";
import { cellText } from "@/lib/cell-text";
import type { Comment, Field, Row, User, View } from "@/lib/types";
import { Avatar } from "./ui";
function FeedEntry({
  databaseId,
  row,
  titleField,
  properties,
  view,
  members,
  comments,
  display,
  open,
  orderHandle,
  rowEvents,
  editing,
  onEdit,
  editor,
  onComment,
  folded,
  onFold,
}: {
  databaseId: string;
  // Folded (#981): title and properties, not the content; `onFold` toggles
  // (none when the view hides the content anyway).
  folded: boolean;
  onFold?: () => void;
  editing: boolean;
  onEdit?: (editing: boolean) => void;
  // Inline editors provided by the database view (properties and document).
  editor?: { property: (field: Field) => ReactNode; document: ReactNode };
  onComment?: (body: string) => Promise<unknown>;
  row: Row;
  titleField: Field;
  properties: Field[];
  view: View;
  members: User[];
  comments: number;
  display: (row: Row, field: Field) => ReactNode;
  open: () => void;
  orderHandle: ReactNode;
  rowEvents: HTMLAttributes<HTMLElement>;
}) {
  const t = useT();
  const config = view.feed || defaultFeed;
  const [comment, setComment] = useState(""),
    [sending, setSending] = useState(false);
  const name =
    members.find((m) => m.id === row.created_by)?.name || t("Unbekannte Person", "Unknown person");
  const title = cellText(row.cells[titleField.id]) || t("Ohne Titel", "Untitled");
  const date = new Date(
    row.created_at.includes("T")
      ? row.created_at
      : row.created_at.replace(" ", "T") + "Z",
  );
  const preview = row.preview;
  return (
    <article
      {...rowEvents}
      className={`feed-entry${folded ? " folded" : ""} ${rowEvents.className || ""}`}
      aria-label={title}
      data-row-id={row.id}
    >
      <header className="feed-entry-header">
        {config.showAuthor && <Avatar name={name} small />}
        <div className="feed-author">
          {config.showAuthor && <strong>{name}</strong>}
          {config.showDate && Number.isFinite(date.getTime()) && (
            <time dateTime={date.toISOString()}>
              {date.toLocaleString(LOCALE_TAG, clockOptions({
                day: "numeric",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }))}
            </time>
          )}
        </div>
        {onFold && !editing && (
          <button
            type="button"
            className="feed-fold"
            onClick={onFold}
            aria-expanded={!folded}
            aria-label={folded ? t(`${title} ausklappen`, `Expand ${title}`) : t(`${title} einklappen`, `Collapse ${title}`)}
            title={folded ? t("Ausklappen", "Expand") : t("Einklappen", "Collapse")}
          >
            {folded ? <CaretRight size={16} aria-hidden /> : <CaretDown size={16} aria-hidden />}
          </button>
        )}
        {orderHandle}
      </header>
      {editing && editor ? (
        <div className="feed-editor" aria-label={t(`${title} bearbeiten`, `Edit ${title}`)}>
          {[titleField, ...properties].map((field) => (
            <div className="feed-edit-property" key={field.id}>
              <span>{field.name}</span>
              {editor.property(field)}
            </div>
          ))}
          <div className="feed-edit-document">{editor.document}</div>
        </div>
      ) : (
        <h2 className="feed-entry-title">
          <button onClick={open}>{title}</button>
        </h2>
      )}
      {!editing && properties.length > 0 && (
        <dl className="feed-properties">
          {properties.map((field) => (
            <div key={field.id}>
              <dt>{field.name}</dt>
              <dd>{display(row, field)}</dd>
            </div>
          ))}
        </dl>
      )}
      {!editing &&
        !folded &&
        config.content !== "hidden" &&
        (preview?.hasContent ? (
          config.content === "compact" ? (
            // The document cut to a fixed height, drawn once the record
            // comes near the screen; the plain-text excerpt until then (#939).
            <FeedCompact
              placeholder={
                <p className="feed-excerpt">
                  {preview.text
                    ? feedExcerpt(preview.text)
                    : t("Dieser Eintrag enthält Medien.", "This record contains media.")}
                </p>
              }
            >
              <ReadOnlyDocument html={preview.html} className="feed-document" textPage={databaseId} />
            </FeedCompact>
          ) : (
            <ReadOnlyDocument html={preview.html} className="feed-document" textPage={databaseId} />
          )
        ) : (
          <p className="feed-empty muted">{t("Kein Dokumentinhalt", "No document content")}</p>
        ))}
      <footer className="feed-entry-footer">
        {config.showComments && (
          <button
            onClick={open}
            aria-label={comments === 1 ? t(`1 Kommentar zu ${title}`, `1 comment on ${title}`) : t(`${comments} Kommentare zu ${title}`, `${comments} comments on ${title}`)}
          >
            <ChatCircle size={17} />
            {comments} {comments === 1 ? t("Kommentar", "Comment||noun") : t("Kommentare", "Comments")}
          </button>
        )}
        {onEdit && (
          <button onClick={() => onEdit(!editing)} aria-pressed={editing}>
            <PencilSimple size={16} />
            {editing ? t("Fertig", "Done") : t("Bearbeiten", "Edit")}
          </button>
        )}
        <button onClick={open}>
          <ArrowSquareOut size={16} />
          {t("Eintrag öffnen", "Open record")}
        </button>
      </footer>
      {config.showComments && onComment && !folded && (
        <form
          className="feed-comment"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!comment.trim() || sending) return;
            setSending(true);
            try {
              if (await onComment(comment.trim())) setComment("");
            } finally {
              setSending(false);
            }
          }}
        >
          <input
            aria-label={t(`Kommentar zu ${title}`, `Comment on ${title}`)}
            placeholder={t("Kommentar schreiben …", "Write a comment …")}
            value={comment}
            maxLength={5000}
            onChange={(e) => setComment(e.target.value)}
          />
          <button
            className="button compact"
            disabled={!comment.trim() || sending}
          >
            {t("Senden", "Send")}
          </button>
        </form>
      )}
    </article>
  );
}
export default function DatabaseFeed({
  rows,
  fields,
  visibleFields,
  view,
  members,
  comments,
  commentsShown = true,
  display,
  onOpen,
  orderHandle,
  query,
  rowEvents,
  editor,
  onComment,
  databaseId,
  folds: storedFolds,
}: {
  databaseId: string;
  // This person's folded records in this view (#981; none: all open).
  folds?: FeedViewFolds;
  // Comments hidden (#794): no count and no comment field.
  commentsShown?: boolean;
  // None for a record this person only reads.
  editor?: (row: Row) => {
    property: (field: Field) => ReactNode;
    document: ReactNode;
  } | undefined;
  onComment?: (row: Row, body: string) => Promise<unknown>;
  rows: Row[];
  fields: Field[];
  visibleFields: Field[];
  view: View;
  members: User[];
  comments: Comment[];
  display: (row: Row, field: Field) => ReactNode;
  onOpen: (id: string) => void;
  orderHandle: (row: Row) => ReactNode;
  query: string;
  rowEvents: (row: Row) => HTMLAttributes<HTMLElement>;
}) {
  const t = useT();
  const [limit, setLimit] = useState(20),
    [editingRow, setEditingRow] = useState<string | null>(null);
  const selection = JSON.stringify([
    view.filters,
    view.filterGroup,
    view.sorts,
    query,
  ]);
  useEffect(() => setLimit(20), [selection]);
  const counts = new Map<string, number>();
  for (const comment of comments)
    if (comment.row_id)
      counts.set(comment.row_id, (counts.get(comment.row_id) || 0) + 1);
  const properties = visibleFields.filter((f) => f.id !== fields[0].id);
  const [folds, setFolds] = useFeedFolds(databaseId, view.id, storedFolds);
  // Nothing to fold when the view hides the content.
  const foldable = (view.feed || defaultFeed).content !== "hidden";
  const shownRows = rows.slice(0, limit);
  // Two columns (#2073): each record goes where there is room first.
  const twoColumns = (view.feed || defaultFeed).columns === 2;
  const masonry = useMasonry();
  // "Alle ausklappen" once every record shown is folded, else "Alle einklappen".
  const allFolded = shownRows.length > 0 && shownRows.every((row) => isFeedRowFolded(folds, row.id));
  return (
    <section className={twoColumns ? "database-feed two-columns" : "database-feed"} aria-label={t("Datenbank-Feed", "Database feed")}>
      {/* No records: the view's one empty state says so (#717). */}
      {rows.length > 0 && (
        <div className="feed-toolbar">
          <p className="feed-count muted" role="status">
            {rows.length === 1 ? t("1 Eintrag", "1 record") : <>{Math.min(limit, rows.length)} {t("von", "of")}{" "}{rows.length} {t("Einträgen", "records")}</>}
          </p>
          {foldable && (
            <button type="button" className="feed-fold-all" onClick={() => setFolds(withFeedAllFolded(!allFolded))}>
              {allFolded ? <ArrowsOutLineVertical size={15} aria-hidden /> : <ArrowsInLineVertical size={15} aria-hidden />}
              {allFolded ? t("Alle ausklappen", "Expand all") : t("Alle einklappen", "Collapse all")}
            </button>
          )}
        </div>
      )}
      <div className="feed-entries" key={twoColumns ? "two" : "one"} ref={twoColumns ? masonry : undefined}>
      {shownRows.map((row) => (
        <FeedEntry
          key={`${row.id}-${view.feed?.content || "full"}`}
          databaseId={databaseId}
          row={row}
          rowEvents={rowEvents(row)}
          titleField={fields[0]}
          properties={properties}
          view={commentsShown ? view : { ...view, feed: { ...(view.feed || defaultFeed), showComments: false } }}
          members={members}
          comments={counts.get(row.id) || 0}
          display={display}
          open={() => onOpen(row.id)}
          orderHandle={orderHandle(row)}
          editing={editingRow === row.id}
          onEdit={
            editor?.(row) ? (on) => setEditingRow(on ? row.id : null) : undefined
          }
          editor={editingRow === row.id ? editor?.(row) : undefined}
          onComment={onComment ? (body) => onComment(row, body) : undefined}
          folded={foldable && editingRow !== row.id && isFeedRowFolded(folds, row.id)}
          onFold={foldable ? () => setFolds(withFeedRowFolded(folds, row.id, !isFeedRowFolded(folds, row.id))) : undefined}
        />
      ))}
      </div>
      {rows.length > limit && (
        <button
          className="button feed-more"
          onClick={() => setLimit((n) => n + 20)}
        >
          {rows.length - limit === 1 ? t("1 weiteren Eintrag anzeigen", "Show 1 more record") : t(`Weitere ${Math.min(20, rows.length - limit)} Einträge anzeigen`, `Show ${Math.min(20, rows.length - limit)} more records`)}
        </button>
      )}
    </section>
  );
}
