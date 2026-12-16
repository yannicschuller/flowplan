"use client";
// The query block (#808) in the editor: only this small node view is part of
// the editor; the results and the settings (modules/documents/ui/query-block-view.tsx)
// load when a page has such a block. Settings are saved as the node's
// attribute, so they travel through Yjs and undo like every other change.
import { z } from "zod";
import { useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { QueryBlock } from "@/modules/document-model/query-block-node";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useEditorEditable, nodeViewStopsEvent } from "@/modules/editor-kit/ui/editor-editable";

const QueryBlockView = dynamic(() => loadView(() => import("./query-block-view")), { ssr: false, loading: () => <div className="query-block-loading min-h-fixed-64" aria-busy="true" /> });

// A block inserted from the "/" menu opens its settings.
let openNext = false;
export const openNextQueryBlock = () => {
  openNext = true;
};
// Read and cleared outside the component: the React Compiler (oxc-transform-react
// 0.156) turns `const open = openNext; openNext = false; return open;` inside a
// component into `openNext = false; return openNext;` (tests/react-compiler-module-let.test.ts).
const takeOpenNext = () => {
  const open = openNext;
  openNext = false;
  return open;
};

function QueryNodeView({ node, editor, getPos, extension }: NodeViewProps) {
  const editable = useEditorEditable(editor);
  const [startOpen] = useState(takeOpenNext);
  const save = (config: string) => {
    const pos = getPos();
    if (pos === undefined || !editor.isEditable) return;
    const at = editor.state.doc.nodeAt(pos);
    if (at?.type.name !== "queryBlock" || at.attrs.config === config) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, config }));
  };
  return (
    <NodeViewWrapper className="query-block" contentEditable={false}>
      <QueryBlockView pageId={z.string().parse(extension.options.pageId)} config={String(node.attrs.config || "")} editable={editable} startOpen={startOpen} onChange={save} />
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
      stopEvent: ({ event }) => nodeViewStopsEvent(event),
    });
  },
});
