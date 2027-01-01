"use client";
// What a share link shows below its page without anything to type: what the
// visitor may do, and the comments of guests. A link to read needs no more;
// one to comment on or edit adds its forms (components/shared-interactions.tsx).
import type { SharedComment } from "@/lib/shared-content";
import type { Field } from "@/lib/types";
import type { CellFile } from "./cell-input";
import { useT } from "./i18n";

export type SharedView = {
  pageId: string;
  rowId?: string;
  role: "viewer" | "commenter" | "editor";
  locked: boolean;
  title: string;
  html: string;
  version: string;
  canEditContent: boolean;
  titleField?: string;
  fields: Field[];
  related?: Record<string, { id: string; cells: { title: string } }[]>;
  files?: CellFile[];
  cells: Record<string, unknown>;
  comments: SharedComment[];
  // Comments switched off for the instance (#794): none shown or taken.
  commentsOff?: boolean;
};

// What this share link allows its visitor (#525): a full sentence, not "Your link: Read".
export function SharedPermission({ data }: { data: SharedView }) {
  const t = useT();
  return (
    <p className="shared-permission">
      {data.role === "viewer"
        ? t("Mit diesem Link kannst du die Seite lesen.", "With this link you can read this page.")
        : data.role === "commenter"
          ? t("Mit diesem Link kannst du die Seite lesen und kommentieren.", "With this link you can read and comment on this page.")
          : data.commentsOff
            ? t("Mit diesem Link kannst du die Seite lesen und bearbeiten.", "With this link you can read and edit this page.")
            : t("Mit diesem Link kannst du die Seite lesen, kommentieren und bearbeiten.", "With this link you can read, comment on and edit this page.")}
      {data.locked && t(" Die Seite ist schreibgeschützt.", " The page is read-only.")}
    </p>
  );
}

export function SharedComments({ data }: { data: SharedView }) {
  const t = useT();
  if (data.commentsOff) return null;
  return (
    <>
      <h2>{t("Kommentare zur Freigabe", "Comments on this share")}</h2>
      {data.comments.length === 0 && <p className="muted">{t("Noch keine Gastkommentare.", "No guest comments yet.")}</p>}
      {data.comments.map((c) => (
        <article className="shared-comment" key={c.id}>
          <strong>
            {c.name} <small>{t("(Gast)", "(guest)")}</small>
          </strong>
          {!!c.resolved && <span>{t(" · Erledigt", " · Resolved")}</span>}
          <p>{c.body}</p>
        </article>
      ))}
    </>
  );
}

export function SharedReading({ initial, guestComments = true }: { initial: SharedView; guestComments?: boolean }) {
  return (
    <section className="shared-interactions">
      <SharedPermission data={initial} />
      {guestComments && <SharedComments data={initial} />}
    </section>
  );
}
