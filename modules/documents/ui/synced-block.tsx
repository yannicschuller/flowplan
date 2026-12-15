"use client";
import { documentError, documentFailed } from "./document-action";
import { ApiError } from "@/modules/ui/ui/ui";
import { serverMessage } from "@/modules/i18n/server-message";
// A synced block inside a document: the content of its synced page, edited
// right here with its own live editor. Changes show up on every page that
// shows the block.
import { useT } from "@/modules/i18n/ui/i18n";
import { useEffect, useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { loadHost } from "@/modules/ui/host-slots";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEditorEditable } from "@/modules/editor-kit/ui/editor-editable";
import { ArrowsClockwise, ArrowSquareOut, Trash } from "@phosphor-icons/react";
import { SyncedBlock } from "@/modules/document-model/document-schema";
import type { Page, MemberProfile } from "@/modules/shared/types";

const DocumentEditor = dynamic(() => loadView(() => loadHost("editor")), { ssr: false });

export type SyncedContext = {
  userId: string;
  pages: Page[];
  members: MemberProfile[];
  editable: boolean;
  onError: (message: string) => void;
};
type Loaded = {
  page: Page;
  role: string;
  state: string | null;
  html: string;
  generation: string;
  syncedUsage?: {
    count: number;
    hosts: { id: string; title: string }[];
    origin: { id: string; title: string } | null;
  };
};

function SyncedView({ node, deleteNode, extension, editor, selected }: NodeViewProps) {
  const t = useT();
  const context = (extension.options as { context: () => SyncedContext }).context();
  const pageId = String(node.attrs.pageId || "");
  const [loaded, setData] = useState<{ value: Loaded; userId: string } | null>(null);
  const data = loaded?.userId === context.userId && loaded.value.page.id === pageId ? loaded.value : null;
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const response = await fetch(`/api/pages/${pageId}`, { cache: "no-store" });
        const body = await response.json();
        if (!response.ok)
          throw new ApiError(
            response.status === 404
              ? t("Dieser synchronisierte Block wurde gelöscht.", "This synced block was deleted.")
              : response.status === 403
                ? t("Du hast keinen Zugriff auf diesen synchronisierten Block.", "You have no access to this synced block.")
                : serverMessage(body.error) || t("Nicht verfügbar", "Not available"),
            response.status,
          );
        if (alive) {
          setData({ value: body, userId: context.userId });
          setError("");
        }
      } catch (e) {
        if (alive) setError(documentError(e));
      }
    };
    load().catch(documentFailed);
    return () => {
      alive = false;
    };
  }, [pageId, context.userId, t]);
  const others = Math.max(0, (data?.syncedUsage?.count || 1) - 1);
  // Live: reading mode switches the host editor without drawing this again.
  const hostEditable = useEditorEditable(editor);
  const canEdit = hostEditable && context.editable && data?.role !== "viewer" && !data?.page.locked;
  return (
    <NodeViewWrapper className={`synced-block${selected ? " selected" : ""}`} data-drag-handle="">
      <div className="synced-block-bar" contentEditable={false}>
        <ArrowsClockwise size={13} />
        <span>
          {t("Synchronisiert", "Synced")}
          {others > 0 && t(` · auf ${others + 1} Seiten`, ` · on ${others + 1} pages`)}
        </span>
        {data?.syncedUsage?.origin && (
          <a href={`/#page=${data.syncedUsage.origin.id}`} title={t("Seite, auf der der Block entstanden ist", "Page where the block was created")}>
            <ArrowSquareOut size={13} /> {data.syncedUsage.origin.title || t("Ohne Titel", "Untitled")}
          </a>
        )}
        {hostEditable && (
          <button
            type="button"
            className="icon-button"
            aria-label={t("Synchronisierten Block hier entfernen", "Remove synced block here")}
            title={t("Nur hier entfernen – der Inhalt bleibt an den anderen Stellen", "Remove only here – the content stays in the other places")}
            onClick={() => deleteNode()}
          >
            <Trash size={13} />
          </button>
        )}
      </div>
      {error ? (
        <p className="synced-block-error">{error}</p>
      ) : !data ? (
        <p className="muted synced-block-loading">{t("Wird geladen …", "Loading …")}</p>
      ) : (
        <DocumentEditor
          key={`${pageId}-${data.generation}`}
          embedded
          pageId={pageId}
          userId={context.userId}
          pages={context.pages}
          members={context.members}
          state={data.state}
          html={data.html}
          generation={data.generation}
          editable={!!canEdit}
          onStatus={() => {}}
          onError={context.onError}
          onHtml={() => {}}
        />
      )}
    </NodeViewWrapper>
  );
}

export const syncedBlockNode = (context: () => SyncedContext) =>
  SyncedBlock.extend({
    addOptions() {
      return { context };
    },
    addNodeView() {
      return ReactNodeViewRenderer(SyncedView, {
        // The inner editor handles its own keys, clicks and changes.
        stopEvent: ({ event }) => !(event.target as HTMLElement)?.closest?.(".synced-block-bar"),
        ignoreMutation: () => true,
      });
    },
  });
