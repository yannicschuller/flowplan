"use client";
// Whiteboards and notebooks on an edit link (#280): the picture the page
// shows to everyone, and – on "Bearbeiten" – the editor of the app working
// through the link (modules/publishing/share-canvas.ts), live with members and other
// guests. The editor's code loads only then, and only for these pages.
import dynamic from "@/modules/ui/ui/lazy-view";
import { useHydrated } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import { publishingError, usePublishingAction } from "./publishing-action";
import { PencilSimple } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { shareBoardUrl, shareNotebookUrl, type ShareGuest } from "./share-guest";
import type { NotebookPayload } from "@/modules/document-model/notebook-types";
import { PageCardDocument } from "@/modules/documents/ui/page-card-lazy";

const Whiteboard = dynamic(() => import("@/modules/whiteboards/ui/whiteboard"), { ssr: false, loading: () => <Loading /> });
const NotebookView = dynamic(() => import("@/modules/notebooks/ui/notebook-view"), { ssr: false, loading: () => <Loading /> });
function Loading() {
  const t = useT();
  return <p className="muted shared-canvas-loading">{t("Editor wird geladen …", "Loading the editor …")}</p>;
}
type PageRef = { id: string; title: string; kind: string; icon?: string };
type Board = { state: string; generation: string };

type CanvasProps = {
  token: string;
  pageId: string;
  kind: "whiteboard" | "notebook";
  title: string;
  // The pages of the link (cards and links only to them).
  pages: PageRef[];
  // The picture shown until editing starts.
  children: React.ReactNode;
};

export function SharedCanvas(props: CanvasProps) {
  return <Canvas key={JSON.stringify([props.token, props.pageId, props.kind])} {...props} />;
}

function Canvas({ token, pageId, kind, title, pages, children }: CanvasProps) {
  const t = useT();
  const hydrated = useHydrated();
  const guest = useMemo<ShareGuest>(() => ({ token, clientId: crypto.randomUUID() }), [token]);
  const [board, setBoard] = useState<Board | null>(null);
  const [notebook, setNotebook] = useState<NotebookPayload | null>(null);
  const { busy, begin, finish } = usePublishingAction(pageId);
  const [error, setError] = useState("");
  const load = async () => {
    const signal = begin();
    if (!signal) return;
    setError("");
    try {
      if (kind === "whiteboard") setBoard(await api<Board>(`${shareBoardUrl(guest)}?pageId=${pageId}`, undefined, {}, signal));
      else setNotebook(await api<NotebookPayload>(`${shareNotebookUrl(guest)}?pageId=${pageId}`, undefined, {}, signal));
    } catch (e) {
      if (!signal.aborted) setError(publishingError(e, token));
    } finally {
      finish(signal);
    }
  };
  const editing = !!board || !!notebook;
  const onError = useCallback((message: string) => setError(serverMessage(message)), []);
  return (
    <section className={`shared-canvas${editing ? " is-editing" : ""}`}>
      {!editing && (
        <div className="shared-canvas-start flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] mb-fixed-12">
          <button type="button" className="button primary" disabled={!hydrated || busy} onClick={load}>
            <PencilSimple size={16} aria-hidden="true" />{" "}
            {kind === "whiteboard" ? t("Whiteboard bearbeiten", "Edit whiteboard") : t("Notizbuch bearbeiten", "Edit notebook")}
          </button>
          <span className="muted">
            {t("Live mit allen, die gerade daran arbeiten – ohne Konto. Hochladen ist für Gäste nicht möglich.", "Live with everyone working on it – no account needed. Uploading is not available to guests.")}
          </span>
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      {board ? (
        <Whiteboard
          key={board.generation}
          pageId={pageId}
          state={board.state}
          generation={board.generation}
          editable
          PageCardDocument={PageCardDocument}
          pages={pages.map((p) => ({ id: p.id, title: p.title, icon: p.icon || "", kind: p.kind }))}
          onReload={load}
          onError={onError}
          onOpenPage={(id) => {
            if (pages.some((p) => p.id === id)) window.location.href = `/share/${encodeURIComponent(token)}/${id}`;
          }}
          userName={t("Gast", "Guest")}
          guest={guest}
        />
      ) : notebook ? (
        <NotebookView pageId={pageId} title={title} notebook={notebook} editable={notebook.canEdit} onError={onError} guest={guest} />
      ) : (
        children
      )}
    </section>
  );
}
