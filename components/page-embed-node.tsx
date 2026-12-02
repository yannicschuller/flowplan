"use client";
// The live embed of a page or section (#809) in the editor: only this small
// node view is part of the editor; the content and the page picker
// (components/page-embed-view.tsx) load when a page has such a block. The
// source is the node's attributes, so it travels through Yjs and undo like
// every other change. "![[Title]]" or "![[Title#Heading]]" alone in a
// paragraph – typed (on the closing "]]") or pasted – becomes an embed of
// the document of that title, when there is one.
import { useState } from "react";
import dynamic from "next/dynamic";
import { InputRule } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Fragment, Slice, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { PageEmbed } from "@/lib/page-embed-node";
import { findEmbedPage, parseEmbedSyntax, type PageEmbedAttrs } from "@/lib/page-embed";
import { loadView } from "./view-fallback";
import { useEditorEditable } from "./editor-editable";

const PageEmbedView = dynamic(() => loadView(() => import("./page-embed-view")), { ssr: false, loading: () => <div className="page-embed-loading" aria-busy="true" /> });

export type EmbedPage = { id: string; title: string; icon: string; kind: string; deleted_at?: string | null; archived_at?: string | null };
type Options = { pageId: string; pages: () => readonly EmbedPage[] };

// A block inserted from the "/" menu opens its page picker.
let openNext = false;
export const openNextPageEmbed = () => {
  openNext = true;
};

function EmbedNodeView({ node, editor, getPos, extension }: NodeViewProps) {
  const editable = useEditorEditable(editor);
  const options = extension.options as Options;
  const [startOpen] = useState(() => {
    const open = openNext;
    openNext = false;
    return open;
  });
  const save = (attrs: Partial<PageEmbedAttrs>) => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number" || !editor.isEditable) return;
    const at = editor.state.doc.nodeAt(pos);
    if (at?.type.name !== "pageEmbed") return;
    const next = { ...at.attrs, pageId: attrs.pageId ?? at.attrs.pageId, sectionId: attrs.blockId ?? at.attrs.sectionId, heading: attrs.heading ?? at.attrs.heading };
    if (next.pageId === at.attrs.pageId && next.sectionId === at.attrs.sectionId && next.heading === at.attrs.heading) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, next));
  };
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
      // The block's own fields and links keep their events; only a drag by
      // the handle reaches the editor.
      stopEvent: ({ event }) => !(event.type === "dragstart" && (event.target as HTMLElement)?.dataset?.dragHandle !== undefined),
    });
  },
  addInputRules() {
    const options = this.options;
    return [
      new InputRule({
        find: /^!\[\[[^\[\]\n]+\]\]$/,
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
