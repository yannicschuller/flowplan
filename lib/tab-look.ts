// The look of one tab of a tabs block (#1954, lib/tabs-block.ts): an icon –
// an emoji or a symbol of the icon library with its colour ("icon:Rocket:
// #337ea9", as page icons store it) – and a text colour, one of the
// editor's nine by its name (lib/block-colors.ts), so the theme decides
// the shade. Stored on the tab's title:
//   <h4 class="editor-tab-title" data-tab-icon="🚀" data-block-color="blue">
import { BLOCK_COLOR_NAMES, type BlockColorName } from "./block-colors";
import { calloutIcon } from "./callout-types";
import { libraryIconValue, parseLibraryIcon } from "./icon-library";
import { textColorById } from "./text-colors";

export type TabLook = { icon?: string | null; color?: BlockColorName | null };

// A single emoji or symbol sign, or a symbol of the library; else null.
export function tabIcon(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("icon:")) return parseLibraryIcon(value) ? value : null;
  return calloutIcon(value);
}
// A text colour's name; backgrounds and anything else are none.
export const tabColor = (value: unknown): BlockColorName | null =>
  (BLOCK_COLOR_NAMES as readonly unknown[]).includes(value) ? (value as BlockColorName) : null;

// For exports as text and files: the emoji in front of the title. Symbols
// of the library are pictures of Flowplan's own and stay out.
export function tabEmoji(value: unknown): string {
  const icon = tabIcon(value);
  return icon && !icon.startsWith("icon:") ? icon : "";
}
export const withTabEmoji = (title: string, icon: unknown) => [tabEmoji(icon), title].filter(Boolean).join(" ");
// The colour as "#rrggbb", as text colours are exported.
export const tabColorHex = (value: unknown): string | null => {
  const color = tabColor(value);
  return (color && textColorById(color)) || null;
};

// In Markdown (lib/tabs-markdown.ts) a comment below the "tab:" line keeps
// the look: <!-- flowplan:tab icon=emoji color=blue -->. "icon=emoji": the
// emoji leading the title is the icon, so other tools show it too; a
// library symbol as "icon=Rocket:#337ea9". Without the comment an emoji in
// a title stays part of the title.
const TAB_COMMENT = /^\s*<!--\s*flowplan:tab((?:\s+[a-z]+=[^\s<>]+)+)\s*-->\s*$/;
export function tabComment(look: TabLook): string {
  const library = parseLibraryIcon(tabIcon(look.icon));
  const parts = [
    library ? `icon=${library.name}:${library.color}` : tabEmoji(look.icon) ? "icon=emoji" : "",
    tabColor(look.color) ? `color=${look.color}` : "",
  ].filter(Boolean);
  return parts.length ? `<!-- flowplan:tab ${parts.join(" ")} -->` : "";
}
// The title and look of a tab whose first line is `line`; null when the
// line is no such comment. Values it does not know are left out.
export function readTabComment(line: string, title: string): { title: string; icon?: string; color?: BlockColorName } | null {
  const match = TAB_COMMENT.exec(line);
  if (!match) return null;
  const values = new Map(match[1].trim().split(/\s+/).map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)]));
  const color = tabColor(values.get("color"));
  const wanted = values.get("icon");
  let icon: string | null = null;
  if (wanted === "emoji") {
    const lead = /^(\S+)(?:\s+|$)/.exec(title);
    icon = lead && calloutIcon(lead[1]);
    if (lead && icon) title = title.slice(lead[0].length);
  } else if (wanted) {
    const [name, hex] = wanted.split(":");
    icon = tabIcon(libraryIconValue(name, hex));
  }
  return { title, ...(icon ? { icon } : {}), ...(color ? { color } : {}) };
}
