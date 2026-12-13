"use client";
import { errorMessage } from "@/modules/platform/error-message";
import { serverMessage } from "@/modules/i18n/server-message";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { lazy, Suspense, useState } from "react";
import * as Y from "yjs";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { useEditorEditable } from "@/modules/editor-kit/ui/editor-editable";
import type { NodeViewProps } from "@tiptap/react";
import { ArrowSquareOut, PresentationChart } from "@phosphor-icons/react";
import { WhiteboardEmbed } from "@/modules/document-model/document-schema";
import type { PageRef } from "./render";
import { loadView } from "@/modules/ui/ui/view-fallback";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { PageIcon } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";

// The board's renderer (shapes, racks, timelines … about 55 KB) loads with
// the first embedded board, not with every document.
const loadStatic = () => import("./render").then((m) => ({ default: m.WhiteboardStatic }));
const WhiteboardStatic = lazy(() => loadView(loadStatic));
type Board = { title: string; icon: string; items: WhiteboardItem[] };
interface StoredItem extends Y.Map<unknown> {
  toJSON(): Omit<WhiteboardItem, "id">;
}
function decode(state: string): WhiteboardItem[] {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(
      doc,
      Uint8Array.from(atob(state), (c) => c.charCodeAt(0)),
    );
    const list: WhiteboardItem[] = [];
    doc.getMap<StoredItem>("items").forEach((value, key) => {
      if (value instanceof Y.Map)
        list.push({ ...value.toJSON(), id: key });
    });
    return list.sort((a, b) => (a.z || 0) - (b.z || 0));
  } finally {
    doc.destroy();
  }
}
// The board as it is now; refreshed every few seconds while shown.
export function useBoard(pageId: string) {
  const t = useT();
  const [result, setResult] = useState<{ pageId: string; board: Board | null; error: string }>();
  useSubscription(() => {
    let alive = true;
    let issued = 0, applied = 0;
    const load = async () => {
      const request = ++issued;
      try {
        const response = await fetch(`/api/pages/${pageId}`, {
          cache: "no-store",
        });
        const data = await response.json();
        if (!response.ok) {
          if (!alive || request < applied) return;
          applied = request;
          const error = response.status === 401
            ? t("Nur für angemeldete Mitglieder sichtbar.", "Only visible to signed-in members.")
            : serverMessage(data.error) || t("Nicht verfügbar", "Not available");
          setResult({ pageId, board: null, error });
          return;
        }
        if (data.page?.kind !== "whiteboard" || !data.whiteboard)
          throw new Error(t("Diese Seite ist kein Whiteboard.", "This page is not a whiteboard."));
        if (!alive || request < applied) return;
        applied = request;
        const board = { title: data.page.title, icon: data.page.icon || "", items: decode(data.whiteboard.state) };
        setResult({ pageId, board, error: "" });
      } catch (e) {
        if (!alive || request < applied) return;
        applied = request;
        const error = errorMessage(e) ?? "";
        setResult((before) => ({ pageId, board: before?.pageId === pageId ? before.board : null, error }));
      }
    };
    const refresh = () => {
      load().catch(() => console.warn("Whiteboard renderer refresh failed"));
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    if (pageId) {
      refresh();
      timer = setInterval(() => document.visibilityState === "visible" && refresh(), 5_000);
    }
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [pageId, t]);
  const current = result?.pageId === pageId ? result : null;
  return { board: current?.board ?? null, error: current?.error ?? "" };
}
export function WhiteboardEmbedView({
  pageId,
  height = 360,
  pages = [],
}: {
  pageId: string;
  height?: number;
  pages?: PageRef[];
}) {
  const t = useT();
  const { board, error } = useBoard(pageId);
  // Fetched alongside the board's data.
  useAbortableTask(loadStatic, { onError: () => console.warn("Whiteboard renderer preload failed") });
  const loading = <div className="sk whiteboard-embed-loading" style={{ height }} />;
  return (
    <div className="whiteboard-embed" data-embedded-board={pageId}>
      <div className="whiteboard-embed-head flex items-center gap-fixed-8 p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--bg)] [font-size:var(--text-base)]">
        {/* The board's own icon (#96). */}
        {board ? <PageIcon name={shownPageIcon(board.icon, "whiteboard")} size={16} /> : <PresentationChart size={16} />}
        <strong>
          {board?.title || (error ? t("Whiteboard", "Whiteboard") : t("Whiteboard wird geladen …", "Loading whiteboard …"))}
        </strong>
        <a className="text-button" href={`/#page=${pageId}`}>
          <ArrowSquareOut size={14} /> {t("Öffnen", "Open")}
        </a>
      </div>
      {error ? (
        <p className="muted whiteboard-embed-error text-center">{error}</p>
      ) : board ? (
        board.items.length ? (
          <Suspense fallback={loading}>
            <WhiteboardStatic items={board.items} pages={pages} height={height} />
          </Suspense>
        ) : (
          <p className="muted whiteboard-embed-error text-center">
            {t("Dieses Whiteboard ist noch leer.", "This whiteboard is still empty.")}
          </p>
        )
      ) : (
        loading
      )}
    </div>
  );
}
function EmbedNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const t = useT();
  const pageId = String(node.attrs.pageId || ""),
    height = Number(node.attrs.height) || 360,
    editable = useEditorEditable(editor);
  return (
    <NodeViewWrapper className="whiteboard-embed-node" contentEditable={false}>
      <WhiteboardEmbedView pageId={pageId} height={height} />
      {editable && (
        <div
          className="whiteboard-embed-size flex gap-fixed-4 m-[calc(-1*theme(--spacing-fixed-6))_0_theme(--spacing-fixed-8)] [font-size:var(--text-sm)]"
          role="group"
          aria-label={t("Höhe des Whiteboards", "Whiteboard height")}
        >
          {[
            [240, t("Klein", "Small")],
            [360, t("Mittel", "Medium")],
            [560, t("Groß", "Large")],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={height === value ? "active" : ""}
              aria-pressed={height === value}
              onClick={() => updateAttributes({ height: value })}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </NodeViewWrapper>
  );
}
export const whiteboardEmbedNode = () =>
  WhiteboardEmbed.extend({
    addNodeView() {
      return ReactNodeViewRenderer(EmbedNodeView, { stopEvent: () => true });
    },
  });
