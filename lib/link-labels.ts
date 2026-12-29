// What a link to a page or record shows to somebody who may not open the
// target: a neutral label, never its title. Pure, shared by the server
// (lib/link-labels-server.ts, whatever hands out a document's text) and the
// editors (components/page-link-icons-store.tsx).
//
// A stored link text is one of three things:
//   - the target's title ("Title", or "Title › start of the block"): only
//     for those who may open the target;
//   - the author's own wording: text like any other, shown to every reader;
//   - a placeholder: "…", written instead of a new title by a rename when
//     not every reader of the document may open the target
//     (lib/link-titles.ts), or the neutral label itself, when a text shown
//     to somebody without access was saved again. Whoever may open the
//     target sees its current title in its place.
import { linkLocation } from "./page-link-icons";
import { BLOCK_LINK_SEPARATOR } from "./block-find";
import type { Locale } from "./i18n";

export const TITLE_PLACEHOLDER = "…";
// "Seite ohne Zugriff" of the catalogues (tests/link-labels.test.ts holds
// them equal); here for all languages, because a stored one is recognised
// whatever the reader's language is.
export const HIDDEN_LINK_LABELS: Record<Locale, string> = {
  de: "Seite ohne Zugriff",
  en: "Page without access",
  "en-US": "Page without access",
  es: "Página sin acceso",
  fr: "Page sans accès",
  hi: "बिना पहुँच वाला पेज",
  ko: "액세스 권한이 없는 페이지",
  pl: "Strona bez dostępu",
  pt: "Página sem acesso",
  "pt-BR": "Página sem acesso",
  ru: "Страница без доступа",
  zh: "无权访问的页面",
  "zh-Hant": "無權存取的頁面",
};
const PLACEHOLDERS = new Set([TITLE_PLACEHOLDER, ...Object.values(HIDDEN_LINK_LABELS)]);
export const isLabelPlaceholder = (text: string) => PLACEHOLDERS.has(text.trim().split(BLOCK_LINK_SEPARATOR, 1)[0]);

const plain = (text: string) => text.replace(/\s+/g, " ").trim();
// Whether a link text shows this title.
export function showsTitle(text: string, title: string) {
  const label = plain(text),
    own = plain(title);
  return !!own && (label === own || label === own.slice(0, 500).trim() || label.startsWith(own + BLOCK_LINK_SEPARATOR));
}
// A placeholder with the target's current title in it.
export function labelWithTitle(text: string, title: string) {
  if (!plain(title)) return text;
  const block = text.trim().indexOf(BLOCK_LINK_SEPARATOR);
  return plain(title) + (block < 0 ? "" : text.trim().slice(block));
}

// What stands between the tags. Cut at every "<", an unclosed tag up to the
// end, so none of the markup is left; what is written back always goes
// through encode().
const withoutTags = (html: string) =>
  html
    .split("<")
    .map((part, i) => (i === 0 ? part : part.includes(">") ? part.slice(part.indexOf(">") + 1) : ""))
    .join("");
const decode = (html: string) =>
  withoutTags(html)
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);/g, "'")
    .replace(/&amp;/g, "&");
const encode = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export type LinkInHtml = { pageId: string; rowId?: string; text: string };
const LINK = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const HREF = /\bhref="([^"]*)"/i;
function linkOf(attrs: string, inner: string, origin?: string): LinkInHtml | null {
  const at = linkLocation(decode(HREF.exec(attrs)?.[1] || ""), origin);
  const text = decode(inner);
  return at && plain(text) ? { pageId: at.pageId, ...(at.rowId ? { rowId: at.rowId } : {}), text } : null;
}
// The links to pages and records in a document's stored HTML.
export function pageLinksIn(html: string, origin?: string): LinkInHtml[] {
  if (!html.includes("#page=")) return [];
  return [...html.matchAll(LINK)].flatMap((m) => linkOf(m[1], m[2], origin) ?? []);
}
// The HTML with other texts on those links; null keeps a link's text.
export function relabelLinks(html: string, label: (link: LinkInHtml) => string | null, origin?: string) {
  if (!html.includes("#page=")) return html;
  return html.replace(LINK, (all, attrs: string, inner: string) => {
    const link = linkOf(attrs, inner, origin);
    const next = link && label(link);
    return next == null || next === link!.text ? all : `<a${attrs}>${encode(next)}</a>`;
  });
}
