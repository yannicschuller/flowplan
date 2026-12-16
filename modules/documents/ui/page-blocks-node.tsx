"use client";
// The knowledge-base blocks (#807) in the editor: only these small node
// views are part of the editor; the lists and their settings
// (modules/documents/ui/page-blocks-view.tsx) and the status badge's popover
// (modules/documents/ui/status-badge-popover.tsx) load when a page uses them.
// Settings and badges are the nodes' attributes, so they travel through
// Yjs and undo like every other change.
import { z } from "zod";
import { elementOf } from "@/modules/ui/dom-target";
import { useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { RecentPagesBlock, StatusBadge, SubPagesBlock, TocBlock, badgeColor, badgeText } from "@/modules/document-model/page-blocks-node";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useEditorEditable, nodeViewStopsEvent } from "@/modules/editor-kit/ui/editor-editable";
import type { Editor } from "@tiptap/core";
import type { JsonValue } from "@/modules/shared/json-value";

const PageBlockView = dynamic(() => loadView(() => import("./page-blocks-view")), { ssr: false, loading: () => <div className="page-list-loading" aria-busy="true" /> });
const StatusPopover = dynamic(() => import("./status-badge-popover"), { ssr: false });

// A block or badge inserted from the "/" menu opens its settings.
let openNext = false;
export const openNextPageBlock = () => {
  openNext = true;
};
const takeOpen = () => {
  const open = openNext;
  openNext = false;
  return open;
};
// Changes an attribute of the node at its place (nothing while reading).
function setAttrs({ editor, getPos, node }: NodeViewProps, attrs: Record<string, JsonValue | undefined>) {
  const pos = getPos();
  if (pos === undefined || !editor.isEditable) return;
  const at = editor.state.doc.nodeAt(pos);
  if (at?.type !== node.type || Object.entries(attrs).every(([k, v]) => at.attrs[k] === v)) return;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, ...attrs }));
}

function BlockView(props: NodeViewProps) {
  const { node, editor, extension } = props;
  const editable = useEditorEditable(editor);
  const [startOpen] = useState(takeOpen);
  const kind = node.type.name === "tocBlock" ? "toc" : node.type.name === "subPages" ? "sub-pages" : "recent";
  return (
    <NodeViewWrapper className={`page-list-block page-list-${kind}`} contentEditable={false} data-drag-handle="">
      <PageBlockView
        kind={kind}
        pageId={z.string().parse(extension.options.pageId)}
        config={String(node.attrs.config || "")}
        editable={editable}
        editor={editor}
        startOpen={startOpen}
        onChange={(config: string) => setAttrs(props, { config })}
      />
    </NodeViewWrapper>
  );
}
const blockView = <T extends typeof TocBlock>(node: T) =>
  node.extend<{ pageId: string }>({
    addOptions() {
      return { pageId: "" };
    },
    addNodeView() {
      return ReactNodeViewRenderer(BlockView, {
        // The block's own fields and buttons keep their events.
        stopEvent: ({ event }) => nodeViewStopsEvent(event),
      });
    },
  });

function BadgeView(props: NodeViewProps) {
  const { node, editor } = props;
  const editable = useEditorEditable(editor);
  const [open, setOpen] = useState(() => takeOpen() && editable);
  const color = badgeColor(node.attrs.color);
  const text = badgeText(node.attrs.text);
  return (
    <NodeViewWrapper as="span" className="status-badge-wrap">
      <span
        className={`status-badge tag tag-colored opt-${color}`}
        data-status-badge={color}
        role={editable ? "button" : undefined}
        tabIndex={editable ? 0 : undefined}
        onClick={() => editable && setOpen(true)}
        onKeyDown={(event) => {
          if (editable && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {text || "–"}
      </span>
      {open && editable && (
        <StatusPopover
          text={text}
          color={color}
          onChange={(next: { text: string; color: string }) => setAttrs(props, next)}
          onRemove={() => {
            setOpen(false);
            props.deleteNode();
          }}
          onClose={() => {
            setOpen(false);
            editor.commands.focus();
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

// A block or badge from the "/" menu (modules/screens/ui/editor.tsx), its settings open.
export const insertPageBlock = (editor: Editor | null | undefined, content: Record<string, JsonValue | undefined>) => {
  if (!editor) return;
  openNextPageBlock();
  if (!editor.chain().focus().insertContent(content).run()) openNext = false;
};

export const pageBlockNodes = (pageId: string) => [
  blockView(TocBlock).configure({ pageId }),
  blockView(SubPagesBlock).configure({ pageId }),
  blockView(RecentPagesBlock).configure({ pageId }),
  StatusBadge.extend({
    addNodeView() {
      return ReactNodeViewRenderer(BadgeView, { as: "span", stopEvent: ({ event }) => !!elementOf(event.target)?.closest(".status-popover") });
    },
  }),
];
