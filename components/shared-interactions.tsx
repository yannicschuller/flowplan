"use client";
import { jsonPost, readServerJson, serverJson, serverUpload } from "@/lib/server-fetch";
import { isCancelled, type Watch } from "@/lib/progress-fetch";
import { isFormattedText } from "@/lib/inline-markdown";
import { titleInField } from "@/lib/untitled";
import { useT } from "./i18n";
import { confirmDiscard } from "./confirm-dialog";
import { useRef, useState } from "react";
import { loadView } from "./load-view";
import { useSharedLive } from "./shared-live";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { CellInput, FieldLabel, type CellFile } from "./cell-input";
import type { SharedComment } from "@/lib/shared-content";
import type { Field, Row } from "@/lib/types";
import { compressImage } from "@/lib/image-compress";
import { useInlineForm } from "./focus-after";
const SharedEditor = dynamic(() => loadView(() => import("./shared-editor")), { ssr: false });
type Content = {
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
export function SharedInteractions({
  token,
  initial,
  guestComments = true,
}: {
  token: string;
  initial: Content;
  // Publications show no guest comments (#480): those stay with the links.
  guestComments?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [data, setData] = useState(initial),
    [editing, setEditing] = useState(false),
    [title, setTitle] = useState(titleInField(initial.title)),
    [html, setHtml] = useState(initial.html),
    [cells, setCells] = useState(initial.cells),
    [name, setName] = useState(""),
    [body, setBody] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    // What the message is about: it stands there, not below all comments.
    [about, setAbout] = useState("save"),
    [newTitle, setNewTitle] = useState(""),
    [uploaded, setUploaded] = useState<CellFile[]>([]);
  const inline = useInlineForm(editing);
  // Content is edited live together with members and other guests.
  const versionRef = useRef(data.version);
  versionRef.current = data.version;
  const live = useSharedLive({
    token,
    pageId: data.pageId,
    rowId: data.rowId,
    active: editing && data.canEditContent,
    onVersion: (version) => {
      versionRef.current = version;
      setData((d) => (d.version === version ? d : { ...d, version }));
    },
  });
  async function upload(original: File, watch?: Watch) {
    setAbout("save");
    setError("");
    const file = await compressImage(original);
    const form = new FormData();
    form.set("pageId", data.pageId);
    form.set("file", file);
    try {
      const file = await readServerJson<CellFile>(t, await serverUpload(t, `/api/share/${token}/files`, form, watch));
      setUploaded((list) => [...list, file]);
      return file;
    } catch (e) {
      if (isCancelled(e)) throw e;
      setError((e as Error).message);
      return null;
    }
  }
  async function send(payload: Record<string, unknown> & { action: string }) {
    setBusy(true);
    setAbout(payload.action);
    setError("");
    setStatus("");
    try {
      const result = await serverJson<Content>(t, `/api/share/${token}`, jsonPost({ ...payload, pageId: data.pageId, rowId: data.rowId }));
      setData(result);
      return result;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function startEdit() {
    setBusy(true);
    setAbout("save");
    setError("");
    setStatus("");
    try {
      const query = new URLSearchParams({
        pageId: data.pageId,
        ...(data.rowId ? { rowId: data.rowId } : {}),
      });
      const result = await serverJson<Content>(t, `/api/share/${token}?${query}`, { cache: "no-store" });
      setData(result);
      setTitle(titleInField(result.title));
      setHtml(result.html);
      setCells(result.cells);
      setEditing(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const message = (action: string) =>
    about === action && (
      <>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        {status && <p role="status">{status}</p>}
      </>
    );
  const cellsChanged = () =>
    Object.fromEntries(
      data.fields
        .filter((f) => !["created_at", "updated_at"].includes(f.type) && JSON.stringify(cells[f.id]) !== JSON.stringify(data.cells[f.id]))
        .map((f) => [f.id, cells[f.id]]),
    );
  // The content was saved while typing, so there is nothing to cancel: only
  // title and properties can still be dropped, and the page above shows what
  // is true now.
  async function close() {
    setBusy(true);
    try {
      await live.flush().catch(() => {});
      const left = title !== titleInField(data.title) || !!Object.keys(cellsChanged()).length;
      if (live.unsent() ? !(await confirmDiscard()) : left && !(await confirmDiscard(t("Änderungen an Titel und Eigenschaften verwerfen? Der Inhalt ist schon gespeichert.", "Discard the changes to the title and the properties? The content is already saved."))))
        return;
      setError("");
      setEditing(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="shared-interactions">
      {/* What this share link allows its visitor (#525): a full sentence, not "Your link: Read". */}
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
      {data.role === "editor" && !data.locked && !editing && (
        <button ref={inline.opener} className="button" disabled={busy} onClick={startEdit}>
          {data.canEditContent || data.rowId ? t("Inhalt bearbeiten", "Edit content") : t("Titel bearbeiten", "Edit title")}
        </button>
      )}
      {editing && (
        <div ref={inline.form} className="shared-edit-form">
          {!data.rowId && (
            <label>
              {t("Seitentitel", "Page title")}
              <input
                aria-label={t("Seitentitel", "Page title")}
                maxLength={500}
                placeholder={t("Ohne Titel", "Untitled")}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          )}
          {data.fields
            .filter((f) => !["created_at", "updated_at"].includes(f.type))
            .map((f) => (
              <FieldLabel key={f.id} field={f}>
                {f.name}
                <CellInput
                  field={f}
                  value={cells[f.id]}
                  members={[]}
                  related={
                    (data.related || {}) as unknown as Record<string, Row[]>
                  }
                  files={[...(data.files || []), ...uploaded]}
                  upload={async (file, watch) => {
                    const result = await upload(file, watch);
                    if (!result) throw new Error(t("Upload fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
                    return result.url;
                  }}
                  disabled={busy}
                  commit="change"
                  formatted={isFormattedText(f, data.fields)}
                  multiline
                  onChange={(value) => setCells({ ...cells, [f.id]: value })}
                />
              </FieldLabel>
            ))}
          {data.canEditContent &&
            (live.doc ? (
              <>
                <SharedEditor
                  key={live.docKey}
                  html=""
                  ydoc={live.doc}
                  presence={{ token, pageId: data.pageId, rowId: data.rowId, clientId: live.clientId }}
                  onChange={setHtml}
                  disabled={busy}
                  upload={upload}
                />
                <p className="shared-live-status" aria-live="polite">
                  {live.state === "error"
                    ? t(`Live-Bearbeitung: ${live.error}`, `Live editing: ${live.error}`)
                    : live.state === "saving"
                      ? t("Live · wird gespeichert …", "Live · saving …")
                      : t("Live · Inhalt gespeichert, Änderungen anderer erscheinen automatisch", "Live · content saved, changes by others appear automatically")}
                </p>
              </>
            ) : (
              <p className="muted">{t("Live-Bearbeitung wird verbunden …", "Connecting live editing …")}</p>
            ))}
          <div className="shared-actions">
            <button
              className="button primary"
              disabled={busy}
              onClick={async () => {
                if (data.canEditContent) {
                  try {
                    await live.flush();
                  } catch (e) {
                    setAbout("save");
                    setError((e as Error).message);
                    return;
                  }
                }
                const changedCells = cellsChanged();
                // Emptied: a page without a name (lib/untitled.ts).
                const newName = title.trim() ? title : titleInField(data.title) ? t("Ohne Titel", "Untitled") : data.title;
                // The content was saved live; only title and properties remain.
                const result =
                  data.canEditContent &&
                  newName === data.title &&
                  !Object.keys(changedCells).length
                    ? data
                    : await send({
                        action: "save",
                        version: versionRef.current,
                        title: newName,
                        ...(data.canEditContent ? {} : { html }),
                        cells: changedCells,
                      });
                if (result) {
                  setEditing(false);
                  setStatus(t("Änderungen gespeichert", "Changes saved"));
                  router.refresh();
                }
              }}
            >
              {t("Änderungen speichern", "Save changes")}
            </button>
            <button
              className="button"
              disabled={busy}
              onClick={() => {
                if (data.canEditContent) return void close();
                setError("");
                setEditing(false);
              }}
            >
              {data.canEditContent ? t("Schließen", "Close") : t("Abbrechen", "Cancel")}
            </button>
          </div>
        </div>
      )}
      {message("save")}
      {data.role === "editor" && !data.locked && data.titleField && (
        <form
          className="shared-new-record"
          onSubmit={async (e) => {
            e.preventDefault();
            const result = (await send({
              action: "create",
              cells: { [data.titleField!]: newTitle.trim() },
            })) as (Content & { createdRowId?: string }) | null;
            if (result?.createdRowId) {
              setNewTitle("");
              router.push(
                `${location.pathname}?row=${encodeURIComponent(result.createdRowId)}`,
              );
            }
          }}
        >
          <label>
            {t("Neuer Eintrag", "New record")}
            <input
              aria-label={t("Name des neuen Eintrags", "Name of the new record")}
              maxLength={500}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
          </label>
          <button
            className="button primary"
            disabled={busy || !newTitle.trim()}
          >
            {t("Eintrag erstellen", "Create record")}
          </button>
        </form>
      )}
      {message("create")}
      {guestComments && !data.commentsOff && (
        <>
          <h2>{t("Kommentare zur Freigabe", "Comments on this share")}</h2>
          {data.comments.length === 0 && (
            <p className="muted">{t("Noch keine Gastkommentare.", "No guest comments yet.")}</p>
          )}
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
      )}
      {data.role !== "viewer" && !data.locked && !data.commentsOff && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const result = await send({ action: "comment", name, body });
            if (result) {
              setBody("");
              setStatus(t("Kommentar veröffentlicht", "Comment published"));
            }
          }}
        >
          <label>
            {t("Dein Name", "Your name")}
            <input
              aria-label={t("Dein Name", "Your name")}
              autoComplete="name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            {t("Kommentar", "Comment||noun")}
            <textarea
              aria-label={t("Kommentar", "Comment||noun")}
              required
              maxLength={5000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          <button
            className="button primary"
            disabled={busy || !body.trim() || !name.trim()}
          >
            {t("Kommentar veröffentlichen", "Publish comment")}
          </button>
        </form>
      )}
      {message("comment")}
    </section>
  );
}
