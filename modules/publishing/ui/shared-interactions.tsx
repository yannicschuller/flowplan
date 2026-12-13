"use client";
import { useHydrated } from "@tanstack/react-router";
import { isFormattedText } from "@/modules/shared/inline-markdown";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useRef, useState } from "react";
import { useSharedLive } from "./shared-live";
import dynamic from "@/modules/ui/ui/lazy-view";
import { CellInput, FieldLabel, type CellFile } from "@/modules/databases/ui/cell-input";
import type { SharedComment } from "@/modules/publishing/shared-content";
import type { Field, Row } from "@/modules/shared/types";
import { compressImage } from "@/modules/files/image-compress";
const SharedEditor = dynamic(() => import("./shared-editor"), { ssr: false });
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
// A guest can type into the server-rendered form while its scripts load.
// React preserves those DOM values but does not replay their change events.
function useGuestField() {
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const readInitialValue = useCallback((field: HTMLInputElement | HTMLTextAreaElement | null) => {
    input.current = field;
    // StrictMode can reattach an empty input before the restored state commits.
    if (field?.value) setValue(field.value);
  }, []);
  return [value, setValue, readInitialValue, input] as const;
}

const DRAFT_KEY = "flowplan-share-save";
type GuestDraft = { name: string; body: string; newTitle: string };

// Only the reload of this history entry may consume the tab's pending draft.
// Keep the text out of history, which browsers can persist to disk.
function prepareReload(scope: string, draft: GuestDraft) {
  const hasDraft = !!(draft.name || draft.body || draft.newTitle);
  try {
    const id = crypto.randomUUID();
    if (hasDraft) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ id, ...draft }));
    history.replaceState({ ...history.state, shareSaved: { scope, id } }, "");
    return true;
  } catch {
    // With storage blocked, keep unsent text in the mounted form.
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {}
    return !hasDraft;
  }
}

type GuestFormProps = {
  draftScope: string;
  token: string;
  initial: Content;
  // Publications show no guest comments (#480): those stay with the links.
  guestComments?: boolean;
};

export function SharedInteractions(props: GuestFormProps) {
  return <GuestForm key={props.draftScope} {...props} />;
}

function GuestForm({ draftScope, token, initial, guestComments = true }: GuestFormProps) {
  const t = useT();
  const hydrated = useHydrated();
  const section = useRef<HTMLElement | null>(null);
  const [data, setData] = useState(initial),
    [editing, setEditing] = useState(false),
    [title, setTitle] = useState(initial.title),
    [html, setHtml] = useState(initial.html),
    [cells, setCells] = useState(initial.cells),
    [name, setName, nameRef, nameInput] = useGuestField(),
    [body, setBody, bodyRef, bodyInput] = useGuestField(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [newTitle, setNewTitle, newTitleRef, newTitleInput] = useGuestField(),
    [uploaded, setUploaded] = useState<CellFile[]>([]);
  // The surrounding document and record fields are rendered on the server.
  // Keep the save acknowledgement for just the reload of this history entry.
  const restoreSave = useCallback((root: HTMLElement | null) => {
    section.current = root;
    if (!root) return;
    const { shareSaved, ...state } = history.state ?? {};
    if (!shareSaved) return;
    try {
      history.replaceState(state, "");
    } catch {
      return;
    }
    if (shareSaved.scope === draftScope) setStatus(t("Änderungen gespeichert", "Changes saved"));
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      sessionStorage.removeItem(DRAFT_KEY);
      const draft = JSON.parse(raw);
      if (shareSaved.scope !== draftScope || !shareSaved.id || draft?.id !== shareSaved.id) return;
      // A field can be absent after a permission change, or already filled
      // by the guest before hydration.
      if (nameInput.current && !nameInput.current.value && typeof draft.name === "string") setName(draft.name);
      if (bodyInput.current && !bodyInput.current.value && typeof draft.body === "string") setBody(draft.body);
      if (newTitleInput.current && !newTitleInput.current.value && typeof draft.newTitle === "string") setNewTitle(draft.newTitle);
    } catch {
      // Unavailable or invalid session data must not block the saved page.
    }
  }, [draftScope, t, nameInput, bodyInput, newTitleInput, setName, setBody, setNewTitle]);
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
  async function upload(original: File) {
    setError("");
    const file = await compressImage(original);
    const form = new FormData();
    form.set("pageId", data.pageId);
    form.set("file", file);
    try {
      const response = await fetch(`/api/share/${token}/files`, {
        method: "POST",
        body: form,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(serverMessage(result.error));
      const file = result as CellFile;
      setUploaded((list) => [...list, file]);
      return file;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }
  async function send(payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const response = await fetch(`/api/share/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          pageId: data.pageId,
          rowId: data.rowId,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(serverMessage(result.error));
      setData(result);
      return result as Content;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function startEdit() {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const query = new URLSearchParams({
        pageId: data.pageId,
        ...(data.rowId ? { rowId: data.rowId } : {}),
      });
      const response = await fetch(`/api/share/${token}?${query}`, {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(serverMessage(result.error));
      setData(result);
      setTitle(result.title);
      setHtml(result.html);
      setCells(result.cells);
      setEditing(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="shared-interactions" ref={restoreSave}>
      {/* What this share link allows its visitor (#525): a full sentence, not "Your link: Read". */}
      <p className="shared-permission text-secondary-text [font-size:var(--text-md)]">
        {data.role === "viewer"
          ? t("Mit diesem Link kannst du die Seite lesen.", "With this link you can read this page.")
          : data.role === "commenter"
            ? t("Mit diesem Link kannst du die Seite lesen und kommentieren.", "With this link you can read and comment on this page.")
            : data.commentsOff
              ? t("Mit diesem Link kannst du die Seite lesen und bearbeiten.", "With this link you can read and edit this page.")
              : t("Mit diesem Link kannst du die Seite lesen, kommentieren und bearbeiten.", "With this link you can read, comment on and edit this page.")}
        {data.locked && t(" Die Seite ist gesperrt.", " The page is locked.")}
      </p>
      {data.role === "editor" && !data.locked && !editing && (
        <button className="button" disabled={!hydrated || busy} onClick={startEdit}>
          {data.canEditContent || data.rowId ? t("Inhalt bearbeiten", "Edit content") : t("Titel bearbeiten", "Edit title")}
        </button>
      )}
      {editing && (
        <div className="shared-edit-form">
          {!data.rowId && (
            <label>
              {t("Seitentitel", "Page title")}
              <input
                aria-label={t("Seitentitel", "Page title")}
                maxLength={500}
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
                  upload={async (file) => {
                    const result = await upload(file);
                    if (!result) throw new Error(t("Upload fehlgeschlagen.", "Upload failed."));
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
                <p className="shared-live-status m-[theme(--spacing-fixed-8)_0_0] text-secondary-text [font-size:var(--text-md)]" aria-live="polite">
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
          <div className="shared-actions flex flex-wrap gap-fixed-8 m-[theme(--spacing-fixed-12)_0]">
            <button
              className="button primary"
              disabled={busy || !title.trim()}
              onClick={async () => {
                if (data.canEditContent) {
                  setBusy(true);
                  try {
                    await live.flush();
                  } catch (e) {
                    setError((e as Error).message);
                    return;
                  } finally {
                    setBusy(false);
                  }
                }
                const changedCells = Object.fromEntries(
                  data.fields
                    .filter(
                      (f) =>
                        !["created_at", "updated_at"].includes(f.type) &&
                        JSON.stringify(cells[f.id]) !==
                          JSON.stringify(data.cells[f.id]),
                    )
                    .map((f) => [f.id, cells[f.id]]),
                );
                // The content was saved live; only title and properties remain.
                const result =
                  data.canEditContent &&
                  title === data.title &&
                  !Object.keys(changedCells).length
                    ? data
                    : await send({
                        action: "save",
                        version: versionRef.current,
                        title,
                        ...(data.canEditContent ? {} : { html }),
                        cells: changedCells,
                      });
                if (result && section.current) {
                  // The guest can keep typing while the save is in flight.
                  const reload = prepareReload(draftScope, {
                    name: nameInput.current?.value ?? "",
                    body: bodyInput.current?.value ?? "",
                    newTitle: newTitleInput.current?.value ?? "",
                  });
                  if (reload) {
                    setEditing(false);
                    location.reload();
                  } else {
                    setStatus(t("Änderungen gespeichert", "Changes saved"));
                  }
                }
              }}
            >
              {t("Änderungen speichern", "Save changes")}
            </button>
            <button
              className="button"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              {t("Abbrechen", "Cancel")}
            </button>
          </div>
        </div>
      )}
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
              location.assign(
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
              ref={newTitleRef}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
          </label>
          <button
            className="button primary"
            disabled={busy || !newTitle.trim()}
          >
            {t("Eintrag anlegen", "Create record")}
          </button>
        </form>
      )}
      {guestComments && !data.commentsOff && (
        <>
          <h2>{t("Kommentare zur Freigabe", "Comments on this share")}</h2>
          {data.comments.length === 0 && (
            <p className="muted">{t("Noch keine Gastkommentare.", "No guest comments yet.")}</p>
          )}
          {data.comments.map((c) => (
            <article className="shared-comment [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] p-[theme(--spacing-fixed-14)_0] wrap-anywhere" key={c.id}>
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
              required
              maxLength={80}
              ref={nameRef}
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
              ref={bodyRef}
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
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
