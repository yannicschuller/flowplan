"use client";
// One page or record comment (#450) – in the comment panel
// (components/comment-hub.tsx) and among a record's comments
// (components/database-view.tsx): its text, reactions and, for its author,
// editing in place and deleting, as text comments do
// (components/inline-comment-thread.tsx): pencil and bin beside the
// reactions, "· bearbeitet" after an edit, a confirmation before deleting.
// The composer loads only when an edit starts (components/page-comment-edit.tsx).
// Where comments can't be changed after sending (#1090, lib/comment-lock.ts)
// a lock with a short hint replaces pencil and bin, the workspace's owners
// get "Kommentar entfernen" instead, and a removed comment shows who removed it.
// A reply sent to the requester by e-mail and the requester's answer (#1093,
// lib/requester-mail.ts) carry a mark ("Per E-Mail an Anfragende" /
// "Extern · per E-Mail"); an answer whose quoted history was stripped
// offers the whole mail, as plain text, below it.
// Notes of a ticket import (#1285, lib/record-import.ts): an internal one
// carries "Intern"; a system line of the other tool ("Person A closed this
// request") reads like the record's activity – muted, an icon instead of
// the avatar, its time always shown, no reactions.
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { ArrowBendUpLeft, EnvelopeSimple, GearSix, LockSimple, PencilSimple, Prohibit, Trash } from "@phosphor-icons/react";
import { sqlTimestampToIso } from "@/lib/date-values";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { Comment } from "@/lib/types";
import { CommentBody } from "./comment-body";
import { Reactions } from "./reactions";
import { useT } from "./i18n";
import { Avatar, Modal } from "./ui";
import { loadView } from "./view-fallback";

const PageCommentEdit = dynamic(() => loadView(() => import("./page-comment-edit")), { ssr: false });

export function PageComment({
  comment,
  pageId,
  userId,
  act,
  time,
  children,
}: {
  comment: Comment;
  pageId: string;
  // The signed-in person: their own comments can be edited and deleted.
  userId?: string;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  // When it was written, as the list shows it (the record's list shows none).
  time?: string;
  // More actions after the reactions (the panel's "Als erledigt markieren").
  children?: ReactNode;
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
  const mark =
    comment.kind === "external_reply" ? (
      <span className="comment-kind comment-kind-reply">
        <EnvelopeSimple aria-hidden /> {t("Per E-Mail an Anfragende", "Sent to requester by e-mail")}
      </span>
    ) : external ? (
      <span className="comment-kind comment-kind-answer">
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
    <span className="comment-kind comment-kind-internal">
      <LockSimple aria-hidden /> {t("Intern", "Internal")}
    </span>
  ) : null;
  const system = !!comment.system;
  // A system line shows its time also where the list shows none.
  const at = Date.parse(sqlTimestampToIso(comment.created_at || ""));
  const when = time || (system && Number.isFinite(at) ? new Date(at).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" }) : undefined);
  if (removed)
    return (
      <div className={`comment comment-removed ${comment.resolved ? "resolved" : ""}`}>
        <Avatar name={name} small />
        <div>
          <strong>{name}</strong>
          {time && <small>{time}</small>}
          {mark}
          {internal}
          <p className="comment-removed-note">{t(`Kommentar entfernt von ${removed.by}`, `Comment removed by ${removed.by}`)}</p>
          {children}
        </div>
      </div>
    );
  return (
    <div
      className={`comment ${comment.resolved ? "resolved" : ""}${comment.kind ? ` comment-${comment.kind.replace("_", "-")}` : ""}${system ? " comment-system" : ""}${comment.internal ? " comment-internal" : ""}`}
    >
      {system ? (
        <span className="comment-system-icon">
          <GearSix size={14} aria-hidden />
        </span>
      ) : (
        <Avatar name={imported || name} small />
      )}
      <div>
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
          <details className="comment-mail-original">
            <summary>{t("Ganze E-Mail anzeigen", "Show full e-mail")}</summary>
            <pre>{comment.external.original}</pre>
          </details>
        )}
        {!editing && ((!system && (comment.author_id || external)) || mine || comment.removable) && (
          <div className="page-comment-actions">
            {(comment.author_id || external) && !system && (
              <Reactions
                reactions={comment.reactions || []}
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
              <span className="page-comment-locked" role="img" title={lockedHint} aria-label={lockedHint}>
                <LockSimple aria-hidden="true" />
              </span>
            )}
            {comment.removable && (
              <button
                type="button"
                className="icon-button"
                title={t("Kommentar entfernen", "Remove comment")}
                aria-label={t("Kommentar entfernen", "Remove comment")}
                disabled={busy}
                onClick={() => setRemoving(true)}
              >
                <Prohibit />
              </button>
            )}
            {mine && !comment.locked && (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("Kommentar bearbeiten", "Edit comment")}
                  disabled={busy}
                  onClick={() => setEditing(true)}
                >
                  <PencilSimple />
                </button>
                <button
                  type="button"
                  className="icon-button"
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
        {children}
      </div>
      <Modal sheet open={deleting} onClose={() => setDeleting(false)} title={t("Kommentar löschen", "Delete comment")}>
        <p>
          {t(
            "Der Kommentar wird mit seinen Reaktionen entfernt. Angehängte Dateien, die sonst nirgends verwendet werden, kommen in den Papierkorb.",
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
