"use client";
// The drawing block of documents ("/draw", modules/document-model/draw-block-node.ts). This
// part comes with the editor and stays small; the ink engine loads with the
// first drawing block shown (draw-block-editor.tsx).
import type { DrawBlockOptions } from "@/modules/notebooks/ui/ink/draw-block-options";
export type { DrawBlockOptions } from "@/modules/notebooks/ui/ink/draw-block-options";
import { lazy, Suspense } from "react";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { DrawBlock, DRAW_BLOCK_WIDTH, drawBlockHeight } from "@/modules/document-model/draw-block-node";
import { useT } from "@/modules/i18n/ui/i18n";

const DrawBlockEditor = lazy(() => loadView(() => import("./draw-block-editor")));

function DrawBlockView(props: NodeViewProps) {
  const t = useT();
  const height = drawBlockHeight(props.node.attrs.height);
  return (
    <NodeViewWrapper className="ink-block-node" contentEditable={false} data-ink-block={String(props.node.attrs.id || "")}>
      <Suspense
        fallback={
          <div className="ink-block ink-block-loading display-grid place-items-center text-secondary-text [font-size:var(--text-md)]" style={{ aspectRatio: `${DRAW_BLOCK_WIDTH} / ${height}` }} role="status">
            {t("Zeichnung wird geladen …", "Loading drawing …")}
          </div>
        }
      >
        <DrawBlockEditor {...props} />
      </Suspense>
    </NodeViewWrapper>
  );
}

export const drawBlockNode = (options: DrawBlockOptions) =>
  DrawBlock.extend<DrawBlockOptions>({
    addOptions: () => options,
    addNodeView() {
      // Pointer and key events inside belong to the drawing, not the text.
      return ReactNodeViewRenderer(DrawBlockView, { stopEvent: () => true });
    },
  });
