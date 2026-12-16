import { z } from "zod";
import { Extension, type Editor, type NodeViewRenderer } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { commentColorOf } from "@/modules/document-model/comment-colors";
import { ySyncPluginKey, isStructuralTransaction } from "@tiptap/y-tiptap";
import type { InlineThread } from "@/modules/document-model/inline-comment-types";
import {
  BLOCK_MOVE_META,
  commentRange,
  commentAnchor,
  commentQuote,
  movedCommentRange,
  type CommentBinding,
} from "@/modules/document-model/comment-positions";
// Send positions with the exact Yjs update that created them. A later
// move of the same passage must survive an earlier save's acknowledgement.
export function pendingCommentMoves() {
  type Positions = InlineThread["anchor"]["positions"];
  const pending = new Map<string, Positions>();
  return {
    add(id: string, anchor: InlineThread["anchor"]) {
      pending.set(id, anchor.positions);
    },
    snapshot: () => pending.size ? Object.fromEntries(pending) : undefined,
    acknowledge(sent?: Record<string, Positions>) {
      if (!sent) return;
      for (const [id, positions] of Object.entries(sent))
        if (pending.get(id) === positions) pending.delete(id);
    },
  };
}
// Passages of threads that moved with blocks (see movedCommentRange), in
// the document after `source` and the transactions appended to it.
type RelocatedComments = {
  source: Transaction;
  ranges: { id: string; from: number; to: number; quote: string }[];
};
type CommentState = {
  threads: InlineThread[];
  active: string | null;
  marks: DecorationSet;
  relocated: RelocatedComments | null;
  // The highlights were dropped by a structural change and wait for Yjs
  // to hold it (redrawn right after, see the plugin's view).
  stale?: boolean;
};
const key = new PluginKey<CommentState>("inlineComments");
// The editor asks the text comments (modules/comments/ui/inline-comments.tsx)
// for a new comment (⌘⌥M) or to open a thread (a click on a highlight,
// detail: the thread id), as DOM events on its view.
export const COMMENT_CREATE_EVENT = "comment-create";
export const COMMENT_OPEN_EVENT = "comment-open";
// The highlight of a thread's passage (its pieces, or the marked block).
export const commentMarkSelector = (id: string) => `[data-comment-thread="${CSS.escape(id)}"]`;
// Yjs and the ProseMirror document `content`, once Yjs maps them.
function syncBinding(sync: ReturnType<typeof ySyncPluginKey.getState>, content: ProseMirrorNode): CommentBinding | null {
  return sync?.binding?.mapping.size ? { doc: sync.doc, type: sync.type, mapping: sync.binding.mapping, content } : null;
}
export function editorCommentBinding(editor: Editor): CommentBinding | null {
  return syncBinding(ySyncPluginKey.getState(editor.state), editor.state.doc);
}
export function selectedCommentAnchor(editor: Editor, generation: string) {
  const binding = editorCommentBinding(editor);
  if (!binding) throw new Error("Das Dokument wird noch geladen.");
  let { from, to, $from } = editor.state.selection;
  if (from === to && $from.depth > 0) {
    from = $from.start();
    to = $from.end();
  }
  return commentAnchor(binding, from, to, generation);
}
// The threads whose passage moved in `tr` (a block moved up, down or
// dragged), with fresh anchors now that Yjs holds the move – to store on
// the server with the document. Call it from the editor's transaction event.
export function relocatedCommentAnchors(
  editor: Editor,
  tr: Transaction,
  generation: string,
) {
  const relocated = key.getState(editor.state)?.relocated;
  if (!relocated || relocated.source !== tr) return [];
  const binding = editorCommentBinding(editor);
  if (!binding) return [];
  const result: { id: string; anchor: ReturnType<typeof commentAnchor> }[] = [];
  for (const r of relocated.ranges) {
    try {
      if (commentQuote(binding.content, r.from, r.to) !== r.quote) continue;
      const anchor = commentAnchor(binding, r.from, r.to, generation),
        back = commentRange(binding, anchor, generation);
      if (back?.from === r.from && back.to === r.to)
        result.push({ id: r.id, anchor });
    } catch (error) {
      // The thread keeps its old anchor; the server's copy shows on the next refresh.
      console.warn(`Text comment ${r.id}: no anchor for its moved passage.`, error);
    }
  }
  return result;
}
export function setCommentHighlights(
  editor: Editor,
  threads: InlineThread[],
  active: string | null,
) {
  if (!editor.isDestroyed)
    editor.view.dispatch(editor.state.tr.setMeta(key, { threads, active }));
}
const commentAttrs = z.object({
  class: z.string(), "data-comment-thread": z.string(), "data-comment-color": z.string(), "data-comment-count": z.string().optional(),
});
type CommentAttrs = z.infer<typeof commentAttrs>;
const blockMove = z.object({ from: z.number(), to: z.number(), start: z.number().optional(), end: z.number().optional() });
// The number shown after a passage (#450): every message of the thread, the
// first one included – a new comment's own highlight (no messages yet)
// shows none.
export function commentCount(thread: Pick<InlineThread, "messageCount">): string {
  const n = Number(thread.messageCount) || 0;
  return n > 0 ? (n > 99 ? "99+" : String(n)) : "";
}
function countWidget(id: string, color: string, count: string) {
  const el = document.createElement("span");
  el.className = "inline-comment-count";
  el.contentEditable = "false";
  el.dataset.commentThread = id;
  el.dataset.commentColor = color;
  el.dataset.commentCount = count;
  el.setAttribute("aria-hidden", "true");
  return el;
}
// The end of the last text inside from…to: where the count goes (a passage
// may end in an empty paragraph or after a hard break).
export function lastTextPosition(doc: ProseMirrorNode, from: number, to: number): number | null {
  let last: number | null = null;
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText) {
      const end = Math.min(to, pos + node.nodeSize);
      if (end > Math.max(from, pos)) last = end;
    }
  });
  return last;
}
// Wrapping node views (resizable images) render the node inside a container,
// which receives the node decoration; the mark belongs on the inner element.
export function commentMarkedNodeView(
  render: NodeViewRenderer,
  selector: string,
): NodeViewRenderer {
  return (props) => {
    const nodeView = render(props),
      target =
        nodeView.dom instanceof HTMLElement
          ? nodeView.dom.querySelector<HTMLElement>(selector)
          : null;
    if (!target) return nodeView;
    const mark = (decos: readonly Decoration[]) => {
      const attrs = commentAttrs.safeParse(decos.find((d) => d.spec.comment)?.spec.comment).data;
      target.classList.toggle("inline-comment-mark", !!attrs);
      target.classList.toggle(
        "inline-comment-active",
        !!attrs?.class.includes("inline-comment-active"),
      );
      if (attrs) {
        target.dataset.commentThread = attrs["data-comment-thread"];
        target.dataset.commentColor = attrs["data-comment-color"];
      } else {
        delete target.dataset.commentThread;
        delete target.dataset.commentColor;
      }
      // The count (#450) at the corner of the box around the image (an
      // image draws no ::after of its own; the container is as wide as the
      // text, app/comment-margin.css).
      const box = target.closest<HTMLElement>("[data-resize-wrapper]");
      if (box && attrs?.["data-comment-count"]) {
        box.dataset.commentCount = attrs["data-comment-count"];
        box.dataset.commentColor = attrs["data-comment-color"];
      } else if (box) {
        delete box.dataset.commentCount;
        delete box.dataset.commentColor;
      }
    };
    mark(props.decorations);
    const update = nodeView.update?.bind(nodeView);
    if (update)
      nodeView.update = (n, decos, innerDecos) => {
        const ok = update(n, decos, innerDecos);
        if (ok) mark(decos);
        return ok;
      };
    return nodeView;
  };
}
export function inlineCommentExtension(generation: string) {
  return Extension.create({
    name: "inlineComments",
    addKeyboardShortcuts() {
      return {
        "Mod-Alt-m": () => {
          this.editor.view.dom.dispatchEvent(new CustomEvent(COMMENT_CREATE_EVENT));
          return true;
        },
      };
    },
    addProseMirrorPlugins() {
      return [
        new Plugin<CommentState>({
          key,
          state: {
            init: () => ({
              threads: [],
              active: null,
              marks: DecorationSet.empty,
              relocated: null,
            }),
            apply(tr, prev, old, state) {
              const meta = tr.getMeta(key),
                threads: InlineThread[] = meta?.threads || prev.threads,
                active = meta ? meta.active : prev.active;
              const sync = ySyncPluginKey.getState(state),
                remote = sync?.isChangeOrigin;
              const move = blockMove.safeParse(tr.getMeta(BLOCK_MOVE_META)).data;
              // Yjs and its mapping still describe the document before
              // this transaction: where the passages were.
              const before = move && !remote ? syncBinding(sync, old.doc) : null;
              let relocated: RelocatedComments | null = null;
              if (move && before) {
                const ranges: RelocatedComments["ranges"] = [];
                for (const t of threads) {
                  const range = commentRange(before, t.anchor, generation),
                    next =
                      range &&
                      movedCommentRange(old.doc, tr.doc, tr.mapping, move, range);
                  if (range && next)
                    ranges.push({
                      id: t.id,
                      ...next,
                      quote: commentQuote(old.doc, range.from, range.to),
                    });
                }
                relocated = { source: tr, ranges };
              } else if (
                prev.relocated &&
                tr.getMeta("appendedTransaction") === prev.relocated.source
              )
                // Transactions appended to the move (block ids …).
                relocated = {
                  source: prev.relocated.source,
                  ranges: prev.relocated.ranges.map((r) => ({
                    ...r,
                    from: tr.mapping.map(r.from, 1),
                    to: tr.mapping.map(r.to, -1),
                  })),
                };
              if (
                tr.docChanged &&
                !remote &&
                isStructuralTransaction(tr, old.doc)
              )
                return { threads, active, marks: DecorationSet.empty, relocated, stale: true };
              if (!meta && !remote)
                return {
                  ...prev,
                  marks: prev.marks.map(tr.mapping, tr.doc),
                  relocated,
                };
              const marks: Decoration[] = [];
              const binding = syncBinding(sync, state.doc);
              if (binding)
                for (const t of threads) {
                  if (t.resolved && t.id !== active) continue;
                  const range = commentRange(binding, t.anchor, generation);
                  if (range) {
                    const node = state.doc.nodeAt(range.from);
                    const count = commentCount(t);
                    const attrs: CommentAttrs = {
                      class: `inline-comment-mark${t.id === active ? " inline-comment-active" : ""}`,
                      "data-comment-thread": t.id,
                      "data-comment-color": commentColorOf(t.color),
                    };
                    if (node?.isBlock && range.to === range.from + node.nodeSize) {
                      const block = count ? { ...attrs, "data-comment-count": count } : attrs;
                      marks.push(
                        Decoration.node(range.from, range.to, block, {
                          comment: block,
                        }),
                      );
                    } else {
                      marks.push(
                        Decoration.inline(range.from, range.to, attrs, {
                          inclusiveStart: false,
                          inclusiveEnd: true,
                        }),
                      );
                      // The number of comments, raised after the passage
                      // (#450): an empty widget at its last letter that CSS
                      // draws (::after) from its data attribute – never text
                      // in the document, so copying, exports and the
                      // collaboration never see it, and the highlight stays
                      // one piece.
                      const last = count ? lastTextPosition(state.doc, range.from, range.to) : null;
                      if (last !== null)
                        marks.push(
                          Decoration.widget(last, () => countWidget(t.id, attrs["data-comment-color"], count), {
                            side: -1,
                            ignoreSelection: true,
                            key: `comment-count:${t.id}:${count}:${attrs["data-comment-color"]}`,
                          }),
                        );
                    }
                  }
                }
              return {
                threads,
                active,
                marks: DecorationSet.create(state.doc, marks),
                relocated,
                stale: false,
              };
            },
          },
          // A structural change of this editor (a resized or aligned image is
          // replaced in ProseMirror, a block added …) drops the highlights:
          // the positions come from Yjs, which takes the change over only
          // after the transaction. Until #883 they came back only with the
          // next change of the threads – an image lost its border and
          // number after a resize. Now they are drawn again right after.
          view() {
            let timer: ReturnType<typeof setTimeout> | null = null;
            return {
              update(view) {
                if (timer || !key.getState(view.state)?.stale) return;
                timer = setTimeout(() => {
                  timer = null;
                  const now = key.getState(view.state);
                  if (!now?.stale || view.isDestroyed) return;
                  view.dispatch(
                    view.state.tr.setMeta(key, {
                      threads: now.threads,
                      active: now.active,
                    }),
                  );
                }, 0);
              },
              destroy() {
                if (timer) clearTimeout(timer);
              },
            };
          },
          props: {
            decorations: (state) => key.getState(state)?.marks,
            handleClick(view, _pos, event) {
              if (!(event.target instanceof Element)) return false;
              const target = event.target.closest<HTMLElement>(
                "[data-comment-thread]",
              );
              if (!target) return false;
              view.dom.dispatchEvent(
                new CustomEvent(COMMENT_OPEN_EVENT, {
                  detail: target.dataset.commentThread,
                }),
              );
              return false;
            },
          },
        }),
      ];
    },
  });
}
