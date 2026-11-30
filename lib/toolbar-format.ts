// The alignment and block style menus of the formatting toolbar (#278):
// what the text at the caret is now, the choices and their shortcuts. Pure,
// on the editor state, so the toolbar of the app and of shared pages
// (components/format-menus.tsx) and the tests read the same answer.
import type { EditorState } from "@tiptap/pm/state";

// What TextAlign is configured with (components/editor.tsx, lib/document-schema.ts):
// its default alignments on paragraphs and headings.
export const ALIGNMENTS = ["left", "center", "right", "justify"] as const;
export type Alignment = (typeof ALIGNMENTS)[number];
// TipTap's own keys; "align left" gave its ⌘⇧L to the block link (#88).
export const ALIGN_SHORTCUTS: Record<Alignment, string | undefined> = {
  left: undefined,
  center: "Mod+Shift+E",
  right: "Mod+Shift+R",
  justify: "Mod+Shift+J",
};
const ALIGNABLE = ["paragraph", "heading"];

// The alignment of the text block at the caret ("left" when none is set),
// or null where text cannot be aligned (code, a selected image).
export function alignmentAt(state: EditorState): Alignment | null {
  const block = state.selection.$from.parent;
  if (!ALIGNABLE.includes(block.type.name)) return null;
  const value = block.attrs.textAlign as string | null | undefined;
  return (ALIGNMENTS as readonly string[]).includes(value || "") ? (value as Alignment) : "left";
}

// The block styles of the menu: text and the heading levels the editor
// offers everywhere else ("/" menu, "Turn into").
export const HEADING_LEVELS = [1, 2, 3, 4] as const;
export type BlockStyle = "paragraph" | (typeof HEADING_LEVELS)[number];
export const BLOCK_STYLES: BlockStyle[] = ["paragraph", ...HEADING_LEVELS];
// StarterKit's keys (Mod+Alt+0 text, Mod+Alt+1… headings).
export const blockStyleShortcut = (style: BlockStyle) => `Mod+Alt+${style === "paragraph" ? 0 : style}`;

// The style of the text block at the caret; null for any other block
// (code, a selected image), where the button shows no level.
export function blockStyleAt(state: EditorState): BlockStyle | null {
  const block = state.selection.$from.parent;
  if (block.type.name === "paragraph") return "paragraph";
  if (block.type.name !== "heading") return null;
  const level = Number(block.attrs.level);
  return (HEADING_LEVELS as readonly number[]).includes(level) ? (level as BlockStyle) : null;
}

// The short name on the button: "Aa" for text, "H1" … "H4" – two
// characters, so the button is as wide as the toolbar's others (#293); the
// full name is its tooltip and accessible name.
export const blockStyleShort = (style: BlockStyle | null) => (style === null || style === "paragraph" ? "Aa" : `H${style}`);

// The list menu (#785): one button for the bulleted, numbered and task
// lists, showing the kind of list at the caret. The keys of the editor's
// lists (lib/keymap.ts).
export const LIST_KINDS = ["bulletList", "orderedList", "taskList"] as const;
export type ListKind = (typeof LIST_KINDS)[number];
export const LIST_SHORTCUTS: Record<ListKind, string> = {
  bulletList: "Mod+Shift+8",
  orderedList: "Mod+Shift+7",
  taskList: "Mod+Shift+9",
};
const LIST_ITEMS = ["listItem", "taskItem"] as const;
export type ListItemType = (typeof LIST_ITEMS)[number];

// The innermost list around the caret, or null outside lists.
export function listKindAt(state: EditorState): ListKind | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if ((LIST_KINDS as readonly string[]).includes(name)) return name as ListKind;
  }
  return null;
}

// The innermost list or task item around the caret, or null: where the
// toolbar shows indent and outdent (#785), and what they nest.
export function listItemAt(state: EditorState): ListItemType | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if ((LIST_ITEMS as readonly string[]).includes(name)) return name as ListItemType;
  }
  return null;
}
export const inListItem = (state: EditorState) => listItemAt(state) !== null;
