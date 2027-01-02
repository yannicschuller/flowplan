"use client";
// The embedded whiteboard as the editor's block: the board and its height.
import { useT } from "../i18n";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { useEditorEditable } from "../editor-editable";
import type { NodeViewProps } from "@tiptap/react";
import { WhiteboardEmbed } from "@/lib/document-schema";
import { WhiteboardEmbedView } from "./embed-view";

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
          className="whiteboard-embed-size"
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
