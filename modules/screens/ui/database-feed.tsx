"use client";
import { displayDateTime } from "@/modules/shared/display-date";
import { useT } from "@/modules/i18n/ui/i18n";
import {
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
import { ReadOnlyDocument } from "@/modules/documents/ui/read-only-document";
import { FeedCompact } from "@/modules/databases/ui/feed-compact";
import { defaultFeed, feedExcerpt } from "@/modules/database-model/database-feed";
import { isFeedRowFolded, withFeedAllFolded, withFeedRowFolded, type FeedViewFolds } from "@/modules/database-model/feed-folds";
import { useFeedFolds } from "@/modules/databases/ui/feed-folds";
import { cellText } from "@/modules/shared/cell-text";
import type { Comment, Field, Row, MemberProfile, View } from "@/modules/shared/types";
import { Avatar } from "@/modules/ui/ui/ui";
function FeedEntry<CommentResult>({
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
  // Folded (#981): title and properties, not the content; `onFold` toggles
  // (none when the view hides the content anyway).
  folded: boolean;
  onFold?: () => void;
  editing: boolean;
  onEdit?: (editing: boolean) => void;
  // Inline editors provided by the database view (properties and document).
  editor?: { property: (field: Field) => ReactNode; document: ReactNode };
  onComment?: (body: string) => Promise<CommentResult>;
  row: Row;
  titleField: Field;
  properties: Field[];
  view: View;
  members: MemberProfile[];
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
      className={`feed-entry [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] min-w-[0]${folded ? " folded" : ""} ${rowEvents.className || ""}`}
      aria-label={title}
      data-row-id={row.id}
    >
      <header className="feed-entry-header flex items-center gap-fixed-10 min-h-fixed-28">
        {config.showAuthor && <Avatar name={name} small />}
        <div className="feed-author flex gap-fixed-2 min-w-[0] [font-size:var(--text-sm)]">
          {config.showAuthor && <strong>{name}</strong>}
          {config.showDate && Number.isFinite(date.getTime()) && (
            <time dateTime={date.toISOString()}>
              {displayDateTime(date)}
            </time>
          )}
        </div>
        {onFold && !editing && (
          <button
            type="button"
            className="feed-fold size-fixed-28 p-[0] justify-center flex-none"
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
        <div className="feed-editor display-grid gap-fixed-8 m-[theme(--spacing-fixed-8)_0]" aria-label={t(`${title} bearbeiten`, `Edit ${title}`)}>
          {[titleField, ...properties].map((field) => (
            <div className="feed-edit-property display-grid items-center [font-size:var(--text-md)]" key={field.id}>
              <span>{field.name}</span>
              {editor.property(field)}
            </div>
          ))}
          <div className="feed-edit-document [border-top:theme(--spacing-fixed-1)_solid_var(--border)] pt-fixed-8">{editor.document}</div>
        </div>
      ) : (
        <h3 className="feed-entry-title [line-height:1.4] m-[theme(--spacing-fixed-14)_0_theme(--spacing-fixed-12)]">
          <button onClick={open}>{title}</button>
        </h3>
      )}
      {!editing && properties.length > 0 && (
        <dl className="feed-properties flex flex-wrap">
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
                <p className="feed-excerpt text-[length:theme(--spacing-fixed-14)] [line-height:1.8] wrap-anywhere whitespace-pre-wrap">
                  {preview.text
                    ? feedExcerpt(preview.text)
                    : t("Dieser Eintrag enthält Medien.", "This record contains media.")}
                </p>
              }
            >
              <ReadOnlyDocument html={preview.html} className="feed-document" />
            </FeedCompact>
          ) : (
            <ReadOnlyDocument html={preview.html} className="feed-document" />
          )
        ) : (
          <p className="feed-empty muted">{t("Kein Dokumentinhalt", "No document content")}</p>
        ))}
      <footer className="feed-entry-footer flex items-center justify-between gap-fixed-10 flex-wrap">
        {config.showComments && (
          <button
            onClick={open}
            aria-label={t(`${comments} Kommentare zu ${title}`, `${comments} comments on ${title}`)}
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
          className="feed-comment flex gap-fixed-8 mt-fixed-8"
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
export default function DatabaseFeed<CommentResult>({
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
  onComment?: (row: Row, body: string) => Promise<CommentResult>;
  rows: Row[];
  fields: Field[];
  visibleFields: Field[];
  view: View;
  members: MemberProfile[];
  comments: Comment[];
  display: (row: Row, field: Field) => ReactNode;
  onOpen: (id: string) => void;
  orderHandle: (row: Row) => ReactNode;
  query: string;
  rowEvents: (row: Row) => HTMLAttributes<HTMLElement>;
}) {
  const t = useT();
  const [editingRow, setEditingRow] = useState<string | null>(null);
  const selection = JSON.stringify([
    view.filters,
    view.filterGroup,
    view.sorts,
    query,
  ]);
  const [page, setPage] = useState({ selection, limit: 20 });
  if (page.selection !== selection) setPage({ selection, limit: 20 });
  const { limit } = page;
  const counts = new Map<string, number>();
  for (const comment of comments)
    if (comment.row_id)
      counts.set(comment.row_id, (counts.get(comment.row_id) || 0) + 1);
  const properties = visibleFields.filter((f) => f.id !== fields[0].id);
  const [folds, setFolds] = useFeedFolds(databaseId, view.id, storedFolds);
  // Nothing to fold when the view hides the content.
  const foldable = (view.feed || defaultFeed).content !== "hidden";
  const shownRows = rows.slice(0, limit);
  // "Alle ausklappen" once every record shown is folded, else "Alle einklappen".
  const allFolded = shownRows.length > 0 && shownRows.every((row) => isFeedRowFolded(folds, row.id));
  return (
    <section className="database-feed" aria-label={t("Datenbank-Feed", "Database feed")}>
      {/* No records: the view's one empty state says so (#717). */}
      {rows.length > 0 && (
        <div className="feed-toolbar flex items-center justify-between gap-fixed-12 flex-wrap m-[0_0_theme(--spacing-fixed-16)]">
          <p className="feed-count muted" role="status">
            {Math.min(limit, rows.length)} {t("von", "of")}{" "}{rows.length} {t("Einträgen", "records")}
          </p>
          {foldable && (
            <button type="button" className="feed-fold-all gap-fixed-6 p-[theme(--spacing-fixed-4)_0]" onClick={() => setFolds(withFeedAllFolded(!allFolded))}>
              {allFolded ? <ArrowsOutLineVertical size={15} aria-hidden /> : <ArrowsInLineVertical size={15} aria-hidden />}
              {allFolded ? t("Alle ausklappen", "Expand all") : t("Alle einklappen", "Collapse all")}
            </button>
          )}
        </div>
      )}
      {shownRows.map((row) => (
        <FeedEntry
          key={`${row.id}-${view.feed?.content || "full"}`}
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
      {rows.length > limit && (
        <button
          className="button feed-more"
          onClick={() => setPage((p) => ({ ...p, limit: p.limit + 20 }))}
        >
          {rows.length - limit === 1 ? t("1 weiteren Eintrag anzeigen", "Show 1 more record") : t(`Weitere ${Math.min(20, rows.length - limit)} Einträge anzeigen`, `Show ${Math.min(20, rows.length - limit)} more records`)}
        </button>
      )}
    </section>
  );
}
