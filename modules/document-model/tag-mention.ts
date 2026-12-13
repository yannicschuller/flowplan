// Tags in the text (#984): typing "#" in a document suggests the
// workspace's tags (modules/document-model/tag-suggest.ts, as in the search, #328); the chosen
// one goes into the text as a chip in the tag's colour that opens the
// tag's pages (modules/documents/ui/tag-mention-view.tsx). A name no tag has yet
// creates the tag first, with the rights of creating one elsewhere
// (tag.save). The chip does not tag the page: the page's tags stay those
// of its properties bar.
//
// Stored as <span data-tag="<tag id>" class="tag-mention">#Name</span>: the
// name as it was when it was chosen, so the text reads well anywhere (the
// search index, exports, public pages, other workspaces) – the editor shows
// the tag's current name, colour and icon. Plain Markdown writes it as
// `#Name` (`#"Two words"`, the search's syntax), Flowplan's own Markdown
// (#920) as :mention[Name]{tag=<id>}.
//
// Client-safe and free of the DOM: the node, the trigger rules and the
// choices are tested on their own (tests/tag-mention.test.ts).
import { z } from "zod";
import { Node } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { rankTags, tagFragmentAt } from "./tag-suggest";
import { cleanTagName, contextOf, MAX_TAG_NAME, tagToken, type PageTag } from "./page-properties";
import { foldName } from "@/modules/shared/fold-name";

export const TAG_MENTION = "tagMention";

const TAG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tagId = z.string().regex(TAG_ID);
export const isTagId = (value: Parameters<typeof tagId.safeParse>[0]): value is string => tagId.safeParse(value).success;

// The name a chip shows in plain text and Markdown: "#Name", or
// '#"Two words"' where the name has spaces or punctuation at its end.
export const tagMentionText = (name: string) => tagToken(cleanTagName(name) || name);

// A chip's name read from its element: without the "#" and without the
// guards of the editor on Android (#916, modules/document-model/ime-guard.ts).
export const tagNameFromText = (text: string | null | undefined) => cleanTagName((text || "").replace(/​/g, "").replace(/^#"?|"$/g, ""));

export const TagMention = Node.create({
  name: TAG_MENTION,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      id: { default: "", rendered: false },
      name: { default: "", rendered: false },
    };
  },
  parseHTML: () => [
    {
      tag: "span[data-tag]",
      getAttrs: (el) => {
        const element = el;
        const name = tagNameFromText(element.textContent);
        if (!name) return false;
        const id = element.getAttribute("data-tag") || "";
        return { id: isTagId(id) ? id : "", name };
      },
    },
  ],
  renderHTML: ({ node }) => ["span", { "data-tag": isTagId(node.attrs.id) ? node.attrs.id : "", class: "tag-mention" }, "#" + String(node.attrs.name || "")],
  renderText: ({ node }) => tagMentionText(String(node.attrs.name || "")),
  // Its text in textContent and textBetween (task lines, the AI, copying
  // as plain text), as when it was typed.
  extendNodeSchema: (extension) => (extension.name === TAG_MENTION ? { leafText: (node: PMNode) => tagMentionText(String(node.attrs.name || "")) } : {}),
});

// ---- Typing "#" ----

export type TagTrigger = { from: number; to: number; query: string };

// What may come before the "#": the line start, white space, an inline
// node (read as a line break), an opening bracket or quote.
const BEFORE = /[\s\p{Ps}\p{Pi}"'«‹\n￼]$/u;
// What a name typed without quotes may hold; anything else (a dot, a
// comma, a closing bracket) ends it – `#"…"` takes any name.
const PLAIN = /^[\p{L}\p{N}\p{M}_\-/&+]*$/u;
const SMART_OPEN = /^#[“”„«»‘’‚]/u;
const SMART_CLOSE = /[“”„«»‘’‚]$/u;

// The "#…" being typed at the end of `before` (the text of the block up to
// the caret): its offset in `before` and the name typed so far, or null.
// `#` alone counts, except at the start of the block, where "# " and "## "
// make headings: there the list waits for the first letter. "##" and
// "C#" are no tags.
export function tagQuery(before: string): { at: number; query: string } | null {
  const hash = before.lastIndexOf("#");
  if (hash < 0) return null;
  if (hash > 0 && !BEFORE.test(before.slice(0, hash))) return null;
  // The search's rules for the fragment (modules/document-model/tag-suggest.ts), on the text
  // from the "#" on (brackets and quotes before it are allowed here).
  // The editor's typography turns '"' into a typographic quote ("#“Kunde").
  const typed = before.slice(hash).replace(SMART_OPEN, '#"');
  const fragment = tagFragmentAt(typed, typed.length);
  if (!fragment || fragment.exclude || fragment.start !== 0) return null;
  const quoted = typed[1] === '"';
  const query = quoted ? fragment.query.replace(SMART_CLOSE, "") : fragment.query;
  if (!quoted && !PLAIN.test(query)) return null;
  if (query.length > MAX_TAG_NAME) return null;
  if (!query && hash === 0) return null;
  return { at: hash, query: quoted ? query.replace(/^\s+/, "") : query };
}

function textBefore($from: ResolvedPos) {
  return $from.parent.textBetween(0, $from.parentOffset, "\n", "￼");
}

// Code or a link at the "#" or at the caret: no suggestions there.
function inCodeOrLink(state: EditorState, $from: ResolvedPos, hash: number) {
  if ($from.parent.type.spec.code) return true;
  const marks = [...(state.storedMarks || $from.marks()), ...state.doc.resolve(hash + 1).marks()];
  return marks.some((mark) => mark.type.spec.code || mark.type.name === "link");
}

// The open trigger at the caret: from the "#" to the caret, and the name
// typed so far; null where tags cannot go (no tag chips in the schema).
export function tagTriggerAt(state: EditorState): TagTrigger | null {
  const { selection } = state;
  if (!selection.empty || !state.schema.nodes[TAG_MENTION]) return null;
  const $from = selection.$from;
  if (!$from.parent.isTextblock || !$from.parent.type.contentMatch.matchType(state.schema.nodes[TAG_MENTION])) return null;
  const before = textBefore($from);
  const found = tagQuery(before);
  if (!found) return null;
  const from = $from.pos - (before.length - found.at);
  return inCodeOrLink(state, $from, from) ? null : { from, to: $from.pos, query: found.query };
}

// ---- What the list offers ----

// The matching tags, the best first (at most `limit`), and the name a new
// tag would get – only when nothing has that name, the person may create
// tags here, and the name is more than a number ("#1", "#42" are numbers,
// ticket references and the like, never new tags).
export function tagChoices(tags: readonly PageTag[], query: string, options: { createTags: boolean; limit?: number }) {
  const matches = rankTags(tags, query).slice(0, options.limit ?? 8);
  const name = cleanTagName(query);
  const taken = !name || tags.some((tag) => foldName(tag.name) === foldName(name));
  const create = options.createTags && !taken && !/^\p{N}+$/u.test(name) ? name : null;
  return { matches, create };
}

// The tags the "#" list offers in an editor: those of the workspace and of
// the space of the page that editor shows (its own page – in the split
// view not necessarily the one open in the main view), in their order.
export const tagsForPage = <T extends { spaceId?: string | null; position: number }>(tags: readonly T[], spaceId: string | null | undefined): T[] =>
  contextOf(tags, spaceId).sort((a, b) => a.position - b.position);

// The tag a chip stands for in the given tags (null: deleted, another
// workspace, not visible to this person).
export const tagOfMention = <T extends { id: string }>(tags: readonly T[], id: Parameters<typeof isTagId>[0]): T | null => (isTagId(id) ? (tags.find((tag) => tag.id === id) ?? null) : null);
