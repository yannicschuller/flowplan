"use client";
// One page or record comment (#450) – in the comment panel
// (modules/comments/ui/comment-hub.tsx) and among a record's comments
// (modules/screens/ui/database-view.tsx): its text, reactions and, for its author,
// editing in place and deleting, as text comments do
// (modules/comments/ui/inline-comment-thread.tsx): pencil and bin beside the
// reactions, "· bearbeitet" after an edit, a confirmation before deleting.
// The composer loads only when an edit starts (modules/comments/ui/page-comment-edit.tsx).
// Where comments can't be changed after sending (#1090, modules/databases/comment-lock.ts)
// a lock with a short hint replaces pencil and bin, the workspace's owners
// get "Kommentar entfernen" instead, and a removed comment shows who removed it.
// A reply sent to the requester by e-mail and the requester's answer (#1093,
// modules/capture/requester-mail.ts) carry a mark ("Per E-Mail an Anfragende" /
// "Extern · per E-Mail"); an answer whose quoted history was stripped
// offers the whole mail, as plain text, below it.
// Notes of a ticket import (#1285, modules/databases/record-import.ts): an internal one
// carries "Intern"; a system line of the other tool ("Person A closed this
// request") reads like the record's activity – muted, an icon instead of
// the avatar, its time always shown, no reactions.
import dynamic from "@/modules/ui/ui/lazy-view";
import { useState, type ReactNode } from "react";
import { ArrowBendUpLeft, EnvelopeSimple, GearSix, LockSimple, PencilSimple, Prohibit, Trash } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { COMMENT_HOVER, CommentPill } from "./comment-pill";
import { sqlTimestampToIso } from "@/modules/shared/date-values";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { formatDateTime } from "@/modules/ui/clock";
import type { Comment } from "@/modules/shared/types";
import { CommentBody } from "@/modules/editor-kit/ui/comment-body";
import { Reactions } from "@/modules/ui/ui/reactions";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar, Modal } from "@/modules/ui/ui/ui";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { cn } from "@/modules/ui/cn";
import { COMMENT, COMMENT_MAIN, COMMENT_SYSTEM } from "./comment-parts";

// The mark of a reply sent to the requester and of their answer by e-mail (#1093).
const COMMENT_KIND = "mx-0 mt-0.5 mb-1 inline-flex items-center gap-1 text-xs";
// In a system line of an import (#1285) the mark follows the name on its line.
const COMMENT_KIND_SYSTEM = "mr-0 ml-1.5 mt-0.5 mb-1 inline-flex items-center gap-1 text-xs";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

const PageCommentEdit = dynamic(() => loadView(() => import("./page-comment-edit")), { ssr: false });

export function PageComment({
  comment,
  pageId,
  userId,
  act,
  time,
  children,
  hub,
}: {
  comment: Comment;
  pageId: string;
  // The signed-in person: their own comments can be edited and deleted.
  userId?: string;
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  // When it was written, as the list shows it (the record's list shows none).
  time?: string;
  // More actions after the reactions (the panel's "Als erledigt markieren").
  children?: ReactNode;
  // In the comments panel: the tools are a pill at the comment's corner
  // (comment-pill.tsx) – reply, resolve – and the ⋯ menu holds edit and delete.
  hub?: { onReply: () => void; onResolve?: () => void };
}) {
  const t = useT();
  const [editing, setEditing] = useState(false),
    [deleting, setDeleting] = useState(false),
    [busy, setBusy] = useState(false);
  // Guests' comments have no author; a comment still being sent has no id yet.
  const mine = !!userId && comment.author_id === userId && !comment.id.startsWith("pending-");
  const edited = !!comment.edited_at;
  const removed = comment.removed;
  // Locked (#1090): the author sees why pencil and bin are gone.
  const lockedHint = t(
    "Nicht mehr änderbar: Dieser Kommentar bleibt, wie er gesendet wurde. Für eine Korrektur schreib einen neuen Kommentar.",
    "Can't be changed: this comment stays as it was sent. For a correction, write a new comment.",
  );
  const [removing, setRemoving] = useState(false);
  const external = comment.kind === "external_answer";
  const system = !!comment.system;
  const kindClass = system ? COMMENT_KIND_SYSTEM : COMMENT_KIND;
  const mark =
    comment.kind === "external_reply" ? (
      <span className={`${kindClass} text-primary`}>
        <EnvelopeSimple aria-hidden /> {t("Per E-Mail an Anfragende", "Sent to requester by e-mail")}
      </span>
    ) : external ? (
      <span className={`${kindClass} text-secondary-text`}>
        <ArrowBendUpLeft aria-hidden /> {t("Extern · per E-Mail", "External · by e-mail")}
      </span>
    ) : null;
  // A cleared sender (retention) or none: "Anfragende Person".
  // Imported through the API (#1263): the original author, marked, never
  // taken for a member; who imported it shows on hover.
  const imported = comment.importedAuthor;
  const name = imported
    ? t(`${imported} (importiert)`, `${imported} (imported)`)
    : external && !comment.author_id && !comment.name
      ? t("Anfragende Person", "Requester")
      : comment.name;
  const importedBy = imported ? t(`Importiert von ${comment.name}`, `Imported by ${comment.name}`) : undefined;
  const internal = comment.internal ? (
    <span className={`${kindClass} text-warn`}>
      <LockSimple aria-hidden /> {t("Intern", "Internal")}
    </span>
  ) : null;
  // A system line shows its time also where the list shows none.
  const at = Date.parse(sqlTimestampToIso(comment.created_at || ""));
  const when = time || (system && Number.isFinite(at) ? formatDateTime(at, LOCALE_TAG) : undefined);
  if (removed)
    return (
      <div className={cn(COMMENT, hub?.onResolve && COMMENT_HOVER, "comment-removed", comment.resolved && "opacity-55")}>
        <Avatar name={name} small />
        <div className={COMMENT_MAIN}>
          <strong>{name}</strong>
          {time && <small>{time}</small>}
          {mark}
          {internal}
          <p className="mx-0 mt-0.5 mb-1 text-muted-foreground italic">{t(`Kommentar entfernt von ${removed.by}`, `Comment removed by ${removed.by}`)}</p>
          {hub?.onResolve && <CommentPill resolve={{ resolved: !!comment.resolved, run: hub.onResolve }} />}
          {children}
        </div>
      </div>
    );
  return (
    <div
      className={cn(
        system ? COMMENT_SYSTEM : COMMENT,
        hub && !system && COMMENT_HOVER,
        comment.resolved && "opacity-55",
        comment.kind && "border-l-3 border-l-blue-light pl-2",
        comment.internal && "border-l-3 border-l-border pl-2",
        external && "[&>div>strong]:wrap-anywhere",
      )}
    >
      {system ? (
        <span className="inline-flex flex-none justify-center w-5 pt-0.75 text-muted-foreground">
          <GearSix size={14} aria-hidden />
        </span>
      ) : (
        <Avatar name={imported || name} small />
      )}
      <div className={COMMENT_MAIN}>
        {system ? (
          editing ? (
            <PageCommentEdit pageId={pageId} comment={comment} act={act} onDone={() => setEditing(false)} />
          ) : (
            <CommentBody content={comment.content} body={comment.body} />
          )
        ) : null}
        <strong title={importedBy}>{system ? t(`System · ${name}`, `System · ${name}`) : name}</strong>
        {(when || edited) && (
          <small>
            {when}
            {edited ? (when ? t(" · bearbeitet", " · edited") : t("bearbeitet", "edited")) : ""}
          </small>
        )}
        {system ? null : editing ? (
          <PageCommentEdit pageId={pageId} comment={comment} act={act} onDone={() => setEditing(false)} />
        ) : (
          <CommentBody content={comment.content} body={comment.body} />
        )}
        {mark}
        {internal}
        {comment.external?.original && (
          <details className="comment-mail-original mx-0 mt-0.5 mb-1.5 text-sm">
            <summary className="cursor-pointer text-secondary-text">{t("Ganze E-Mail anzeigen", "Show full e-mail")}</summary>
            <pre className="mx-0 mt-1.5 mb-0 max-h-80 overflow-auto rounded-[0.375rem] border border-border bg-background p-2 font-inherit whitespace-pre-wrap text-foreground wrap-anywhere">{comment.external.original}</pre>
          </details>
        )}
        {!editing && ((!system && (comment.author_id || external)) || mine || comment.removable) && (
          <div className="page-comment-actions flex flex-wrap items-center gap-x-1 gap-y-0.5">
            {(comment.author_id || external) && !system && (
              <Reactions
                reactions={comment.reactions || []}
                add={!hub}
                onToggle={(emoji, active) =>
                  act({
                    action: "comment.react",
                    pageId,
                    commentId: comment.id,
                    emoji,
                    active,
                  })
                }
              />
            )}
            {mine && comment.locked && (
              <span className="inline-flex size-6.5 cursor-help items-center justify-center text-muted-foreground" role="img" title={lockedHint} aria-label={lockedHint}>
                <LockSimple aria-hidden="true" />
              </span>
            )}
            {!hub && comment.removable && (
              <button
                type="button"
                className="icon-button size-6.5 text-muted-foreground"
                title={t("Kommentar entfernen", "Remove comment")}
                aria-label={t("Kommentar entfernen", "Remove comment")}
                disabled={busy}
                onClick={() => setRemoving(true)}
              >
                <Prohibit />
              </button>
            )}
            {!hub && mine && !comment.locked && (
              <>
                <button
                  type="button"
                  className="icon-button size-6.5 text-muted-foreground"
                  aria-label={t("Kommentar bearbeiten", "Edit comment")}
                  disabled={busy}
                  onClick={() => setEditing(true)}
                >
                  <PencilSimple />
                </button>
                <button
                  type="button"
                  className="icon-button size-6.5 text-muted-foreground"
                  aria-label={t("Kommentar löschen", "Delete comment")}
                  disabled={busy}
                  onClick={() => setDeleting(true)}
                >
                  <Trash />
                </button>
              </>
            )}
          </div>
        )}
        {hub && !editing && (
          <CommentPill
            onReply={hub.onReply}
            reactions={!system && (comment.author_id || external) ? { list: comment.reactions || [], onToggle: (emoji, active) => act({ action: "comment.react", pageId, commentId: comment.id, emoji, active }) } : undefined}
            resolve={hub.onResolve ? { resolved: !!comment.resolved, run: hub.onResolve } : undefined}
            more={
              (comment.removable || (mine && !comment.locked)) ? (
                <>
                  {mine && !comment.locked && (
                    <>
                      <Dropdown.Item className="dropdown-item" disabled={busy} onSelect={() => setEditing(true)}>
                        <PencilSimple aria-hidden /> {t("Kommentar bearbeiten", "Edit comment")}
                      </Dropdown.Item>
                      <Dropdown.Item className="dropdown-item danger" disabled={busy} onSelect={() => setDeleting(true)}>
                        <Trash aria-hidden /> {t("Kommentar löschen", "Delete comment")}
                      </Dropdown.Item>
                    </>
                  )}
                  {comment.removable && (
                    <Dropdown.Item className="dropdown-item danger" disabled={busy} onSelect={() => setRemoving(true)}>
                      <Prohibit aria-hidden /> {t("Kommentar entfernen", "Remove comment")}
                    </Dropdown.Item>
                  )}
                </>
              ) : undefined
            }
          />
        )}
        {children}
      </div>
      <Modal sheet open={deleting} onClose={() => setDeleting(false)} title={t("Kommentar löschen", "Delete comment")}>
        <p>
          {t(
            "Der Kommentar wird mit seinen Reaktionen gelöscht. Angehängte Dateien, die sonst nirgends verwendet werden, kommen in den Papierkorb.",
            "The comment is removed with its reactions. Attached files that are not used anywhere else go to the trash.",
          )}
        </p>
        <button
          className="button danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const result = await act({ action: "comment.delete", pageId, commentId: comment.id, version: comment.version ?? 1 });
            setBusy(false);
            if (result) setDeleting(false);
          }}
        >
          {t("Kommentar endgültig löschen", "Delete comment permanently")}
        </button>
      </Modal>
      {comment.removable && (
        <Modal sheet open={removing} onClose={() => setRemoving(false)} title={t("Kommentar entfernen", "Remove comment")}>
          <p>
            {t(
              "Dieser Kommentar lässt sich nach dem Absenden nicht mehr ändern. Als Eigentümer des Arbeitsbereichs kannst du diesen trotzdem entfernen, etwa aus rechtlichen Gründen: Text, Anhänge und Reaktionen verschwinden, an seiner Stelle steht „Kommentar entfernt von“ mit deinem Namen. Das Entfernen wird im Protokoll vermerkt.",
              "This comment can't be changed after sending. As an owner of the workspace you can still remove this one, for example for legal reasons: its text, attachments and reactions go, and “Comment removed by” with your name takes its place. The removal is recorded in the audit log.",
            )}
          </p>
          <button
            className="button danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const result = await act({ action: "comment.remove", pageId, commentId: comment.id });
              setBusy(false);
              if (result) setRemoving(false);
            }}
          >
            {t("Kommentar entfernen", "Remove comment")}
          </button>
        </Modal>
      )}
    </div>
  );
}
