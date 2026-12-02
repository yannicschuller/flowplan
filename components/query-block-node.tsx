"use client";
// The query block (#808) in the editor: only this small node view is part of
// the editor; the results and the settings (components/query-block-view.tsx)
// load when a page has such a block. Settings are saved as the node's
// attribute, so they travel through Yjs and undo like every other change.
import { useState } from "react";
import dynamic from "next/dynamic";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { QueryBlock } from "@/lib/query-block-node";
import { loadView } from "./view-fallback";
import { useEditorEditable } from "./editor-editable";

const QueryBlockView = dynamic(() => loadView(() => import("./query-block-view")), { ssr: false, loading: () => <div className="query-block-loading" aria-busy="true" /> });

// A block inserted from the "/" menu opens its settings.
let openNext = false;
export const openNextQueryBlock = () => {
  openNext = true;
};

function QueryNodeView({ node, editor, getPos, extension }: NodeViewProps) {
  const editable = useEditorEditable(editor);
  const [startOpen] = useState(() => {
    const open = openNext;
    openNext = false;
    return open;
  });
  const save = (config: string) => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number" || !editor.isEditable) return;
    const at = editor.state.doc.nodeAt(pos);
    if (at?.type.name !== "queryBlock" || at.attrs.config === config) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, config }));
  };
  return (
    <NodeViewWrapper className="query-block" contentEditable={false}>
      <QueryBlockView pageId={(extension.options as { pageId: string }).pageId} config={String(node.attrs.config || "")} editable={editable} startOpen={startOpen} onChange={save} />
    </NodeViewWrapper>
  );
}

export const QueryBlockNodeView = QueryBlock.extend<{ pageId: string }>({
  addOptions() {
    return { pageId: "" };
  },
  addNodeView() {
    return ReactNodeViewRenderer(QueryNodeView, {
      // The block's own fields and buttons keep their events; only a drag by
      // the handle reaches the editor.
      stopEvent: ({ event }) => !(event.type === "dragstart" && (event.target as HTMLElement)?.dataset?.dragHandle !== undefined),
    });
  },
});
