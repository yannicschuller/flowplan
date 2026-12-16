"use client";
// The live embed of a page or section (#809) in the editor: only this small
// node view is part of the editor; the content and the page picker
// (modules/documents/ui/page-embed-view.tsx) load when a page has such a block. The
// source is the node's attributes, so it travels through Yjs and undo like
// every other change. "![[Title]]" or "![[Title#Heading]]" alone in a
// paragraph – typed (on the closing "]]") or pasted – becomes an embed of
// the document of that title, when there is one.
import type { EmbedPage } from "@/modules/documents/ui/embed-page";
import type { EmbedSection } from "@/modules/documents/ui/page-embed-view";
export type { EmbedPage } from "@/modules/documents/ui/embed-page";
import { useEffectEvent, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { InputRule } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Fragment, Slice, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { PageEmbed } from "@/modules/document-model/page-embed-node";
import { findEmbedPage, parseEmbedSyntax, type PageEmbedAttrs } from "@/modules/document-model/page-embed";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { onEditableChange as subscribeEditableChange, useEditorEditable, nodeViewStopsEvent } from "@/modules/editor-kit/ui/editor-editable";

const PageEmbedView = dynamic(() => loadView(() => import("./page-embed-view")), { ssr: false, loading: () => <div className="page-embed-loading min-h-fixed-56" aria-busy="true" /> });
// The document the embed is drawn with, loaded with the embed's content.
const ReadOnlyDocumentView = dynamic(() => loadView(() => import("./read-only-document").then((m) => ({ default: m.ReadOnlyDocument }))), { ssr: false, loading: () => <div className="page-embed-loading min-h-fixed-56" aria-busy="true" /> });

type Options = { pageId: string; pages: () => readonly EmbedPage[] };

// A block inserted from the "/" menu opens its page picker.
let openNext = false;
export const openNextPageEmbed = () => {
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

function EmbedNodeView({ node, editor, getPos, extension }: NodeViewProps) {
  const editable = useEditorEditable(editor);
  const options: Options = extension.options;
  const [startOpen] = useState(takeOpenNext);
  const save = (attrs: Partial<PageEmbedAttrs>) => {
    const pos = getPos();
    if (pos === undefined || !editor.isEditable) return;
    const at = editor.state.doc.nodeAt(pos);
    if (at?.type.name !== "pageEmbed") return;
    const next = { ...at.attrs, pageId: attrs.pageId ?? at.attrs.pageId, sectionId: attrs.blockId ?? at.attrs.sectionId, heading: attrs.heading ?? at.attrs.heading };
    if (next.pageId === at.attrs.pageId && next.sectionId === at.attrs.sectionId && next.heading === at.attrs.heading) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, next));
  };
  // The section found for a block without one, kept only while the block
  // asks for the same page and heading without a change in between; while
  // the editor is read-only it waits for the editor to turn editable.
  const unsaved = useRef<EmbedSection | null>(null);
  const asksFor = (found: EmbedSection) => {
    const pos = getPos();
    const at = pos === undefined ? null : editor.state.doc.nodeAt(pos);
    if (pos === undefined || at?.type.name !== "pageEmbed") return null;
    return String(at.attrs.pageId || "") === found.pageId && String(at.attrs.heading || "") === found.heading ? { pos, at } : null;
  };
  const keepSection = (found: EmbedSection) => {
    const target = asksFor(found);
    if (!target) return;
    const { pos, at } = target;
    unsaved.current = null;
    if (at.attrs.sectionId || !found.blockId) return;
    if (!editor.isEditable) {
      unsaved.current = found;
      return;
    }
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, sectionId: found.blockId }));
  };
  const keepUnsaved = useEffectEvent((editable: boolean) => {
    const waiting = unsaved.current;
    if (editable && waiting) keepSection(waiting);
  });
  useSubscription(() => subscribeEditableChange(editor, keepUnsaved), [editor]);
  const dropChanged = useEffectEvent(() => {
    if (unsaved.current && !asksFor(unsaved.current)) unsaved.current = null;
  });
  useSubscription(() => {
    editor.on("transaction", dropChanged);
    return () => {
      editor.off("transaction", dropChanged);
    };
  }, [editor]);
  return (
    <NodeViewWrapper className="page-embed" contentEditable={false}>
      <PageEmbedView
        hostId={options.pageId}
        source={String(node.attrs.pageId || "")}
        blockId={String(node.attrs.sectionId || "")}
        heading={String(node.attrs.heading || "")}
        editable={editable}
        startOpen={startOpen}
        pages={options.pages}
        onChange={save}
        onSection={keepSection}
        renderDocument={ReadOnlyDocumentView}
      />
    </NodeViewWrapper>
  );
}

// The embed "![[…]]" names, or null.
function embedFor(schema: Schema, text: string, options: Options): PMNode | null {
  const parsed = parseEmbedSyntax(text);
  const page = parsed && findEmbedPage(options.pages(), parsed.title, options.pageId);
  return page ? schema.nodes.pageEmbed.create({ pageId: page.id, sectionId: "", heading: parsed!.heading }) : null;
}

export const PageEmbedNodeView = PageEmbed.extend<Options>({
  addOptions() {
    return { pageId: "", pages: () => [] };
  },
  addNodeView() {
    return ReactNodeViewRenderer(EmbedNodeView, {
      stopEvent: ({ event }) => nodeViewStopsEvent(event),
    });
  },
  addInputRules() {
    const options = this.options;
    return [
      new InputRule({
        find: /^!\[\[[^[\]\n]+\]\]$/,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          const paragraph = $from.parent;
          // Alone in its paragraph: nothing after the cursor.
          if (paragraph.type.name !== "paragraph" || $from.parentOffset !== 0 || paragraph.content.size !== range.to - range.from) return null;
          const embed = embedFor(state.schema, match[0], options);
          const parent = $from.node(-1);
          const index = $from.index(-1);
          if (!embed || !parent.canReplaceWith(index, index + 1, embed.type)) return null;
          const { tr } = state;
          const start = $from.before(),
            end = $from.after();
          tr.replaceWith(start, end, embed);
          // Writing goes on below the embed.
          const after = start + embed.nodeSize;
          if (!tr.doc.resolve(after).nodeAfter && parent.canReplaceWith(index + 1, index + 1, state.schema.nodes.paragraph))
            tr.insert(after, state.schema.nodes.paragraph.create());
        },
      }),
    ];
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin({
        key: new PluginKey("pageEmbedPaste"),
        props: {
          // Pasted lines that are only "![[Title]]" become embeds.
          transformPasted: (slice, view) => {
            if (!slice.content.textBetween(0, slice.content.size, "\n").includes("![[")) return slice;
            let changed = false;
            const nodes: PMNode[] = [];
            slice.content.forEach((child) => {
              const embed = child.type.name === "paragraph" && child.childCount === 1 && child.firstChild!.isText ? embedFor(view.state.schema, child.textContent, options) : null;
              if (embed) changed = true;
              nodes.push(embed || child);
            });
            if (!changed) return slice;
            return new Slice(Fragment.fromArray(nodes), 0, 0);
          },
        },
      }),
    ];
  },
});
