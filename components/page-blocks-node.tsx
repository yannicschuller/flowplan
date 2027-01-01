"use client";
// The knowledge-base blocks (#807) in the editor: only these small node
// views are part of the editor; the lists and their settings
// (components/page-blocks-view.tsx) and the status badge's popover
// (components/status-badge-popover.tsx) load when a page uses them.
// Settings and badges are the nodes' attributes, so they travel through
// Yjs and undo like every other change.
import { useState } from "react";
import dynamic from "next/dynamic";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { LibraryNavBlock, RecentPagesBlock, StatusBadge, SubPagesBlock, TocBlock, badgeColor, badgeText, discoveryBlockOf } from "@/lib/page-blocks-node";
import { loadView } from "./load-view";
import { useEditorEditable } from "./editor-editable";
import type { Editor } from "@tiptap/core";

const PageBlockView = dynamic(() => loadView(() => import("./page-blocks-view")), { ssr: false, loading: () => <div className="page-list-loading" aria-busy="true" /> });
const StatusPopover = dynamic(() => loadView(() => import("./status-badge-popover")), { ssr: false });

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
function setAttrs({ editor, getPos, node }: NodeViewProps, attrs: Record<string, unknown>) {
  const pos = typeof getPos === "function" ? getPos() : undefined;
  if (typeof pos !== "number" || !editor.isEditable) return;
  const at = editor.state.doc.nodeAt(pos);
  if (at?.type !== node.type || Object.entries(attrs).every(([k, v]) => at.attrs[k] === v)) return;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, ...attrs }));
}

function BlockView(props: NodeViewProps) {
  const { node, editor, extension } = props;
  const editable = useEditorEditable(editor);
  const [startOpen] = useState(takeOpen);
  const kind = node.type.name === "tocBlock" ? "toc" : node.type.name === "subPages" ? "sub-pages" : node.type.name === "libraryNav" ? "library" : (discoveryBlockOf(node.attrs.config) ?? "recent");
  return (
    <NodeViewWrapper className={`page-list-block page-list-${kind}`} contentEditable={false} data-drag-handle="">
      <PageBlockView
        kind={kind}
        pageId={(extension.options as BlockOptions).pageId}
        rowId={(extension.options as BlockOptions).rowId}
        config={String(node.attrs.config || "")}
        editable={editable}
        editor={editor}
        startOpen={startOpen}
        onChange={(config: string) => setAttrs(props, { config })}
      />
    </NodeViewWrapper>
  );
}
// The page or the record (of the database `pageId`) whose text it is.
type BlockOptions = { pageId: string; rowId?: string };
const blockView = <T extends typeof TocBlock>(node: T) =>
  node.extend<BlockOptions>({
    addOptions() {
      return { pageId: "" };
    },
    addNodeView() {
      return ReactNodeViewRenderer(BlockView, {
        // The block's own fields and buttons keep their events.
        stopEvent: ({ event }) => !(event.type === "dragstart" && (event.target as HTMLElement)?.dataset?.dragHandle !== undefined),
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

// A block or badge from the "/" menu (components/editor.tsx), its settings open.
export const insertPageBlock = (editor: Editor | null | undefined, content: Record<string, unknown>) => {
  if (!editor) return;
  openNextPageBlock();
  if (!editor.chain().focus().insertContent(content).run()) openNext = false;
};

export const pageBlockNodes = (pageId: string, rowId?: string) => [
  blockView(TocBlock).configure({ pageId }),
  blockView(SubPagesBlock).configure({ pageId }),
  blockView(RecentPagesBlock).configure({ pageId, rowId }),
  blockView(LibraryNavBlock).configure({ pageId }),
  StatusBadge.extend({
    addNodeView() {
      return ReactNodeViewRenderer(BadgeView, { as: "span", stopEvent: ({ event }) => !!(event.target as HTMLElement)?.closest?.(".status-popover") });
    },
  }),
];
