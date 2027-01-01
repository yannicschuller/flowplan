// The start of a page's text for the document list (#1010,
// components/document-list.tsx): one line of plain text per document,
// asked for in batches (GET /api/page-excerpts?ids=<page>,<page>,…) once
// the list shows the pages. Titles, icons and dates come from the
// bootstrap's page list the tree already has.
//
// Only what the person may read (pageRole, not in the trash, no content of
// a synced block) and only documents. Nothing for pages of an end-to-end
// encrypted space (the server has no plaintext to give), nor for pages
// behind a PIN journal or a protected page (#950) – locked or not, as the
// search shows no snippet for them. Anything else is left out of the
// answer: no text, not even whether the page exists.
import { all } from "./db";
import { pageRole } from "./permissions";
import { pageShielded } from "./journal-extras";
import { encryptedSpace } from "./e2ee-server";
import { excerptText } from "./search-index";
import type { Identity, Page } from "./types";
import { labelsFor } from "./link-labels-server";
import { withRecordValues } from "./record-values-server";

export const EXCERPTS_LIMIT = 100;
// Characters of text per page; the row shows one line.
export const EXCERPT_LENGTH = 160;
// The start of the stored HTML read per page: plenty for EXCERPT_LENGTH
// characters of text, never a whole long document.
const HTML_PREFIX = 6000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The text's start, whitespace folded, cut at a word near the limit.
export function excerptOf(text: string, length = EXCERPT_LENGTH): string {
  const plain = text.replace(/\s+/g, " ").trim();
  const chars = [...plain];
  if (chars.length <= length) return plain;
  const cut = chars.slice(0, length).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > length * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export async function pageExcerpts(user: Identity, ids: readonly string[]): Promise<Record<string, string>> {
  const wanted = [...new Set(ids)].filter((x) => ID.test(x)).slice(0, EXCERPTS_LIMIT);
  if (!wanted.length) return {};
  const marks = wanted.map(() => "?").join(",");
  const pages = await all<Page>(`SELECT * FROM pages WHERE id IN (${marks})`, ...wanted);
  const readable: string[] = [];
  for (const page of pages) {
    if (page.kind !== "document" || page.deleted_at || page.synced || page.template_draft) continue;
    if (!(await pageRole(user, page))) continue;
    if (await encryptedSpace(page.space_id)) continue;
    if (await pageShielded(page.id)) continue;
    readable.push(page.id);
  }
  if (!readable.length) return {};
  const rows = await all<{ page_id: string; html: string | null }>(
    `SELECT page_id,substr(html,1,${HTML_PREFIX}) html FROM documents WHERE page_id IN (${readable.map(() => "?").join(",")})`,
    ...readable,
  );
  const out: Record<string, string> = {};
  for (const row of rows) {
    // The prefix may end inside a tag: that half tag is no text.
    const text = excerptOf(excerptText(await withRecordValues(user, await labelsFor(user, (row.html || "").replace(/<a\b(?:(?!<\/a>)[\s\S])*$|<[^>]*$/, "")))));
    if (text) out[row.page_id] = text;
  }
  return out;
}
