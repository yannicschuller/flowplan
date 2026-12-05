// The browser extension (extensions/browser): it signs in with a personal
// API token of the scope "clipper" (or "write") and only talks to the two
// endpoints here – the targets it may save to and saving a clip. Answers
// carry CORS headers for browser-extension origins only, never for web
// pages, and never allow cookies: the bearer token is the only credential.
// Clipped HTML comes from the content script and is sanitised here.
import { colorOptions } from "./option-colors";
import { z } from "zod";
import { parseDocument, DomUtils } from "htmlparser2";
import { Text, isTag, isText, type ChildNode } from "domhandler";
import { all, audit, one, run, transaction } from "./db";
import { SPACE_ORDER } from "./space-order";
import { HttpError, appUrl } from "./auth";
import { identityFromApiToken } from "./api-tokens";
import { blockedRequest } from "./security-events";
import { pageRole, requireMember, requirePage, spaceRole } from "./permissions";
import { journalLocked, lockedPageIds } from "./journal-extras";
import { createPage } from "./seed";
import { cleanHtml, htmlState } from "./document-server";
import { captureRecord } from "./capture";
import { unwritableFieldIds } from "./field-access";
import { addBookmarks, bookmarksDatabase } from "./web-clip";
import { hiddenRowIds } from "./row-access";
import { appendHtmlToPage } from "./mcp";
import { ct } from "./content-locale";
import { encryptedSpace, requirePlaintext, requirePlaintextSpace } from "./e2ee-server";
import type { Field, Identity, Page, Space } from "./types";
import { filterAsync, mapAsync } from "./each-async";

// chrome-extension://<32 letters> (Chrome, Edge, Brave, Opera),
// moz-extension://<uuid> (Firefox), safari-web-extension://<uuid>.
const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension|safari-web-extension):\/\/[a-z0-9-]{16,64}$/i;
export const isExtensionOrigin = (origin: string | null) => !!origin && EXTENSION_ORIGIN.test(origin);

export function clipperCors(origin: string | null): Record<string, string> {
  if (!isExtensionOrigin(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin!,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key",
    "Access-Control-Expose-Headers": "Idempotent-Replayed, Retry-After",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

// Only a bearer token counts here; a browser session cookie is ignored, so
// another site can never use someone's session through these endpoints.
// Given the request's headers, a blocked address (Administration →
// Sicherheit) counts as signed out, as everywhere else.
export async function clipperUser(request: Headers | string | null): Promise<Identity> {
  const authorization = request instanceof Headers ? request.get("authorization") : request;
  if (request instanceof Headers && await blockedRequest(request)) throw new HttpError(401, "Das API-Token ist ungültig oder abgelaufen.");
  if (!authorization?.startsWith("Bearer ")) throw new HttpError(401, "Bitte melde dich mit einem API-Token an.");
  const user = await identityFromApiToken(authorization, { clipper: true });
  if (!user) throw new HttpError(401, "Das API-Token ist ungültig oder abgelaufen.");
  if (user.apiScope !== "clipper" && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  return user;
}

const rank: Record<string, number> = { viewer: 1, commenter: 1, editor: 2, owner: 3 };
const writable = async (user: Identity, page: Page) =>
  !page.deleted_at && !page.locked && ["document", "database"].includes(page.kind) && rank[await pageRole(user, page) || ""] >= 2 && !(await journalLocked(user, page));
const MAX_TARGET_PAGES = 400;

// Workspaces, spaces and pages (documents and databases) this person may
// save to, newest first.
export async function clipperTargets(user: Identity) {
  const workspaces = await all<{ id: string; name: string }>(
    "SELECT w.id,w.name FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=? AND m.role IN ('owner','editor') ORDER BY lower(w.name)",
    user.id,
  );
  return {
    user: { name: user.name },
    workspaces: await mapAsync(workspaces, async (w) => {
      // End-to-end encrypted spaces are left out: the server never writes
      // plaintext into them.
      const spaces = await filterAsync(await all<Space>(`SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY ${SPACE_ORDER}`, w.id), 
        async (s) => ["editor", "owner"].includes(await spaceRole(user, s) || "") && !(await encryptedSpace(s.id)),
      );
      const names = new Map(spaces.map((s) => [s.id, s.name]));
      const locked = await lockedPageIds(user, w.id);
      const pages = await mapAsync((await filterAsync(await all<Page>(
        "SELECT * FROM pages WHERE workspace_id=? AND kind IN ('document','database') AND deleted_at IS NULL AND synced=0 AND journal_date IS NULL ORDER BY updated_at DESC LIMIT 2000",
        w.id,
      ), async (p) => names.has(p.space_id) && !locked.has(p.id) && await writable(user, p)))
        .slice(0, MAX_TARGET_PAGES), async (p) => ({ id: p.id, title: p.title, kind: p.kind, space: p.space_id, bookmarks: p.kind === "database" && await isBookmarks(p.id) }));
      return { id: w.id, name: w.name, spaces: spaces.map((s) => ({ id: s.id, name: s.name })), pages };
    }),
  };
}
const isBookmarks = async (pageId: string) => !!(await one("SELECT 1 FROM databases WHERE page_id=? AND fields LIKE '%\"id\":\"bm_url\"%'", pageId));

// ---- Sanitising ----

// How much of a clip is kept (#913): up to 2,000,000 characters of the
// page's HTML are read, and up to 500,000 characters of it after cleaning
// (about a long Wikipedia article with its references) are stored. A longer
// clip is cut after the last whole block that fits and ends with a note –
// it is never refused for its size.
export const MAX_CLIP_SOURCE = 2_000_000;
export const MAX_CLIP_HTML = 500_000;
// The plain text is only a fallback for clips without HTML.
const MAX_CLIP_TEXT = 20_000;

// Clipped HTML: addresses made absolute against the page, lazy images
// resolved, page styling dropped, then the editor's usual cleaning.
export function clipHtml(html: string, baseUrl: string) {
  return clipContent(html, baseUrl).html;
}
export function clipContent(html: string, baseUrl: string) {
  const doc = parseDocument(html.slice(0, MAX_CLIP_SOURCE), { decodeEntities: true });
  const absolute = (value: string, schemes: RegExp) => {
    try {
      const url = new URL(value.trim(), baseUrl);
      return schemes.test(url.protocol) ? url.toString() : null;
    } catch {
      return null;
    }
  };
  for (const el of DomUtils.findAll(() => true, doc.children)) {
    const attribs = el.attribs;
    if (el.name === "a") {
      // A link without an address (an anchor within the page, removed by
      // the extension) stays without one – not a link to the page itself.
      const href = attribs.href?.trim() ? absolute(attribs.href, /^(https?|mailto):$/) : null;
      if (href) attribs.href = href;
      else delete attribs.href;
    }
    if (el.name === "img") {
      const lazy = attribs["data-src"] || attribs["data-original"] || (attribs.srcset || attribs["data-srcset"] || "").split(",")[0]?.trim().split(/\s+/)[0] || "";
      const src = absolute(!attribs.src || attribs.src.startsWith("data:") ? lazy || attribs.src || "" : attribs.src, /^https?:$/);
      if (src) attribs.src = src;
      else delete attribs.src;
    }
    for (const name of Object.keys(attribs)) if (/^(style|class|id|on.*|data-.*|srcset|width|height)$/i.test(name)) delete attribs[name];
  }
  const clean = cleanHtml(DomUtils.getOuterHTML(doc.children))
    .replace(/<img(?![^>]*\ssrc=)[^>]*>/g, "")
    .trim();
  if (clean.length <= MAX_CLIP_HTML) return { html: clean, truncated: false };
  return { html: truncateHtml(clean, MAX_CLIP_HTML), truncated: true };
}

// The start of cleaned HTML, at most `max` characters: whole elements as
// long as they fit, then into the first one that does not (a long article
// is often one big container), so the cut falls after a paragraph, a list
// item or a table row – a text node is cut after a word.
function truncateHtml(clean: string, max: number) {
  const doc = parseDocument(clean, { decodeEntities: true });
  let budget = max;
  const keep = (nodes: ChildNode[]): string => {
    let out = "";
    for (const node of nodes) {
      const html = DomUtils.getOuterHTML(node);
      if (html.length <= budget) {
        out += html;
        budget -= html.length;
        continue;
      }
      if (isTag(node) && node.children.length) {
        const shell = DomUtils.getOuterHTML(node.cloneNode(false));
        const open = shell.slice(0, shell.lastIndexOf("</"));
        budget -= shell.length;
        const inner = budget > 0 ? keep(node.children) : "";
        if (inner) out += open + inner + shell.slice(open.length);
      } else if (isText(node) && budget > 40) {
        const cut = node.data.slice(0, budget).replace(/\s+\S*$/, "");
        out += DomUtils.getOuterHTML(new Text(`${cut} …`));
      }
      budget = 0;
      break;
    }
    return out;
  };
  return keep(doc.children);
}

// ---- Saving ----

// Lenient where the page decides (#913): a long title, description or text
// is shortened, an odd favicon or tag dropped – only what Flowplan cannot
// save is refused, each with its own message (clipInputError).
const shortened = (max: number) => z.string().max(MAX_CLIP_SOURCE).transform((v) => v.slice(0, max));
const httpUrl = z
  .string()
  .max(2000, "Die Adresse der Seite ist zu lang (höchstens 2000 Zeichen).")
  .refine((v) => /^https?:\/\//i.test(v), "Nur Webseiten (http:// oder https://) lassen sich speichern.");
const clipSchema = z.object({
  mode: z.enum(["page", "selection", "bookmark", "highlight"]),
  target: z.object({ workspaceId: z.uuid(), spaceId: z.uuid().optional(), pageId: z.uuid().optional() }),
  url: httpUrl,
  title: shortened(300).nullish(),
  description: shortened(2000).nullish(),
  favicon: z.string().max(MAX_CLIP_SOURCE).nullish().transform((v) => (v && v.length <= 2000 ? v : "")),
  html: z.string().max(MAX_CLIP_SOURCE * 2).nullish(),
  text: shortened(MAX_CLIP_TEXT).nullish(),
  tags: z
    .array(z.string().max(1000))
    .max(200)
    .nullish()
    .transform((tags) => (tags || []).map((t) => t.trim().replace(/^#/, "").slice(0, 60).trim()).filter(Boolean).slice(0, 20)),
});

// What the extension shows for a refused clip: which field and why,
// instead of only "Ungültige Eingabe." (#913).
export function clipInputError(error: z.ZodError) {
  const issue = error.issues[0];
  if (!issue) return new HttpError(400, "Ungültige Eingabe.");
  const field = issue.path.join(".") || "–";
  if (issue.code === "custom" || (issue.path[0] === "url" && issue.code === "too_big")) return new HttpError(400, issue.message);
  if (issue.path[0] === "target") return new HttpError(400, "Das Ziel ist ungültig. Wähle im Popup der Erweiterung neu, wohin gespeichert wird.");
  if (issue.code === "too_big") return new HttpError(413, `Das Feld „${field}“ ist zu groß.`);
  return new HttpError(400, `Das Feld „${field}“ ist ungültig.`);
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const link = (url: string, title?: string) => `<a href="${esc(url)}">${esc(title?.trim() || url)}</a>`;
const openUrl = (pageId: string, rowId?: string) => `${appUrl().replace(/\/$/, "")}/#page=${pageId}${rowId ? `&row=${rowId}` : ""}`;

// A space the person may create pages in.
async function writableSpace(user: Identity, workspaceId: string, spaceId: string) {
  await requireMember(user, workspaceId, "editor");
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", spaceId, workspaceId);
  if (!space || !["editor", "owner"].includes(await spaceRole(user, space) || "")) throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  await requirePlaintextSpace(space);
  return space;
}
async function targetPage(user: Identity, workspaceId: string, pageId: string) {
  const page = await requirePage(user, pageId, true);
  if (page.workspace_id !== workspaceId) throw new HttpError(400, "Nur innerhalb eines Arbeitsbereichs.");
  if (!(await writable(user, page))) throw new HttpError(403, "In diese Seite kann nicht gespeichert werden.");
  await requirePlaintext(page);
  return page;
}

// Tags into a multi-select (or select) property named "Tags" or
// "Schlagwörter"; for bookmarks a "Tags" property is added on first use.
// A tag property the person may not change (lib/field-access.ts) keeps its
// value and its options; the tags are then only in the text, if anywhere.
async function tagRecord(user: Identity, page: Page, rowId: string, tags: string[], create = false) {
  if (!tags.length) return;
  const stored = (await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))!.fields;
  const fields = JSON.parse(stored) as Field[];
  let field = fields.find((f) => ["multiselect", "select"].includes(f.type) && /^(tags?|schlagw(ö|oe)rter|stichw(ö|oe)rter|labels?)$/i.test(f.name.trim()));
  if (field && (await unwritableFieldIds(user, page, fields)).has(field.id)) return;
  if (!field && create) {
    field = { id: "bm_tags", name: ct("Tags", "Tags"), type: "multiselect", options: [] };
    fields.push(field);
  }
  if (!field) return;
  const options = field.options || [];
  for (const tag of tags) if (!options.some((o) => o.toLowerCase() === tag.toLowerCase()) && options.length < 300) options.push(tag);
  field.options = options;
  const chosen = tags.map((tag) => options.find((o) => o.toLowerCase() === tag.toLowerCase())).filter((t): t is string => !!t);
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells) as Record<string, unknown>;
  cells[field.id] = field.type === "select" ? chosen[0] : [...new Set(chosen)];
  // New tags get colours in turn (#242).
  colorOptions(fields, JSON.parse(stored) as Field[]);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), page.id);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(cells), rowId);
}

export async function saveClip(user: Identity, raw: unknown) {
  const input = clipSchema.parse(raw);
  const { workspaceId } = input.target;
  const title = (input.title?.trim() || new URL(input.url).hostname).slice(0, 200);
  const tags = [...new Set(input.tags || [])];
  const tagLine = tags.length ? `<p>${tags.map((t) => `#${esc(t)}`).join(" ")}</p>` : "";
  const target = input.target.pageId ? (await targetPage(user, workspaceId, input.target.pageId)) : null;
  const space = target ? null : (await writableSpace(user, workspaceId, z.uuid().parse(input.target.spaceId)));
  const result = await transaction(async () => {
    if (input.mode === "bookmark") {
      // The space's bookmarks database, or the chosen one if it is one.
      const chosen = target?.kind === "database" && await isBookmarks(target.id);
      // Otherwise the space's bookmarks database, which may be created
      // there: the rights of page.create in the space, as for page.fromShare.
      if (target && !chosen) await writableSpace(user, workspaceId, target.space_id);
      const db = chosen ? target.id : (await bookmarksDatabase(workspaceId, target?.space_id || space!.id, user.id));
      // A resolved database passes the same check as a chosen one: not
      // locked and not behind a journal PIN the person has not entered.
      const dbPage = await requirePage(user, db, true);
      if (!(await writable(user, dbPage))) throw new HttpError(403, "In diese Seite kann nicht gespeichert werden.");
      const saved = await addBookmarks(db, user.id, [{ title, url: input.url, note: input.description?.slice(0, 2000) }], await hiddenRowIds(user, dbPage));
      if (!saved.added) throw new HttpError(409, "Dieser Link ist schon unter den Lesezeichen.");
      const rowId = saved.ids[0];
      const favicon = input.favicon && /^https:\/\//i.test(input.favicon) ? input.favicon : "";
      if (favicon) {
        // The site's icon as a link property (added on first use).
        const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields) as Field[];
        if (!fields.some((f) => f.id === "bm_favicon")) {
          fields.push({ id: "bm_favicon", name: ct("Favicon", "Favicon"), type: "url" });
          await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
        }
        // Only when the person may change that property.
        if (!(await unwritableFieldIds(user, dbPage, fields)).has("bm_favicon")) {
          const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells);
          await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, bm_favicon: favicon }), rowId);
        }
      }
      await tagRecord(user, dbPage, rowId, tags, true);
      return { pageId: db, rowId };
    }
    if (input.mode === "highlight") {
      const picked = input.html ? clipContent(input.html, input.url) : { html: "", truncated: false };
      const text = input.text?.trim() || "";
      if (!picked.html && !text) throw new HttpError(400, "Kein Text markiert.");
      const quote = picked.html || `<p>${esc(text).replace(/\n/g, "<br>")}</p>`;
      const body = `<blockquote>${quote}<p>— ${link(input.url, title)}</p></blockquote>`;
      if (target?.kind === "database") {
        // The same passage of the same source is not recorded twice (#913).
        if (await highlightedInRecords(user, target, input.url, quote)) return { pageId: target.id, duplicate: true };
        const saved = await captureRecord(user, { pageId: target.id, title, url: input.url, article: body });
        await tagRecord(user, target, saved.rowId, tags);
        return { pageId: target.id, rowId: saved.rowId, truncated: picked.truncated };
      }
      if (target) {
        // Appended to the page of this source (or the chosen page) – unless
        // the passage is there already; tags only those the page lacks
        // (#913).
        const page = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", target.id))?.html || "";
        if (highlighted(page, input.url, quote)) return { pageId: target.id, duplicate: true };
        const missing = tags.filter((tag) => !hasTag(page, tag));
        const tagsAfter = missing.length ? `<p>${missing.map((t) => `#${esc(t)}`).join(" ")}</p>` : "";
        return { pageId: target.id, append: body + tagsAfter, truncated: picked.truncated };
      }
      // A space: a new page for the source with the tags, later highlights
      // are appended.
      const pageId = await createPage(workspaceId, space!.id, user.id, title, "document");
      const intro = cleanHtml(`<p>${link(input.url, input.url)}</p>${tagLine}`);
      await run("UPDATE documents SET html=?,state=? WHERE page_id=?", intro, htmlState(intro), pageId);
      return { pageId, append: body, truncated: picked.truncated };
    }
    // The whole page or the selection.
    const picked = input.html ? clipContent(input.html, input.url) : { html: "", truncated: false };
    // The number is MAX_CLIP_HTML.
    const shortenedNote = picked.truncated
      ? `<p><em>${esc(
          ct(
            "Gekürzt: Flowplan speichert höchstens 500.000 Zeichen einer Seite. Den vollständigen Text findest du unter dem Link oben.",
            "Shortened: Flowplan keeps at most 500,000 characters of a page. The full text is at the link above.",
          ),
        )}</em></p>`
      : "";
    const content = picked.html ? picked.html + shortenedNote : input.text ? `<p>${esc(input.text).replace(/\n/g, "<br>")}</p>` : "";
    if (!content) throw new HttpError(400, "Kein Inhalt zum Speichern.");
    if (target?.kind === "database") {
      const saved = await captureRecord(user, { pageId: target.id, title, url: input.url, article: content });
      await tagRecord(user, target, saved.rowId, tags);
      return { pageId: target.id, rowId: saved.rowId, truncated: picked.truncated };
    }
    // A new page below the target needs the rights of page.create: full
    // membership as editor and editor rights in the space. Guests only
    // append to pages shared with them (highlights) or capture records.
    if (target) await writableSpace(user, workspaceId, target.space_id);
    const pageId = await createPage(workspaceId, target?.space_id || space!.id, user.id, title, "document", target?.id || null);
    const html = cleanHtml(`<p>${link(input.url, input.url)}</p>${tagLine}<hr>${content}`);
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
    await audit(user.id, "page.clip", pageId, input.url.slice(0, 200));
    return { pageId, truncated: picked.truncated };
  }, user);
  const saved: { pageId: string; rowId?: string; append?: string; truncated?: boolean; duplicate?: boolean } = result;
  // Appending goes through the document's normal sync (versions, live
  // editors), outside the transaction above.
  if (saved.append) await appendHtmlToPage(user, { pageId: saved.pageId, html: saved.append });
  return {
    pageId: saved.pageId,
    ...(saved.rowId ? { rowId: saved.rowId } : {}),
    url: openUrl(saved.pageId, saved.rowId),
    // The extension says so: "already highlighted", "shortened" (#913).
    ...(saved.duplicate ? { duplicate: true } : {}),
    ...(saved.truncated ? { truncated: true } : {}),
  };
}

// ---- Highlights already there (#913) ----

// Text without any white space: the editor may store a passage with other
// markup or line breaks than the page it came from.
const bare = (nodes: ChildNode[]) => DomUtils.textContent(nodes).replace(/\s+/g, "");
// Whether `html` holds a quote of `quote` with a link to `url`, as
// highlights are written: <blockquote>passage<p>— <a href=url>…</a></p>.
function highlighted(html: string, url: string, quote: string) {
  if (!html.includes("<blockquote")) return false;
  const wanted = bare(parseDocument(quote, { decodeEntities: true }).children);
  if (!wanted) return false;
  for (const block of DomUtils.getElementsByTagName("blockquote", parseDocument(html, { decodeEntities: true }).children)) {
    const parts = block.children.filter((node) => !isText(node) || node.data.trim());
    const source = parts.at(-1);
    if (!source || !isTag(source)) continue;
    if (!DomUtils.getElementsByTagName("a", [source]).some((a) => a.attribs.href === url)) continue;
    if (bare(parts.slice(0, -1)) === wanted) return true;
  }
  return false;
}
// Records of a database the person sees that already quote this passage of
// this source (private records of others neither count nor tell).
async function highlightedInRecords(user: Identity, page: Page, url: string, quote: string) {
  const parsed = new URL(url);
  const like = `%${(parsed.host + parsed.pathname).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const hidden = await hiddenRowIds(user, page);
  const rows = await all<{ id: string; html: string }>(
    "SELECT r.id,d.html FROM rows r JOIN row_documents d ON d.row_id=r.id WHERE r.page_id=? AND d.html LIKE ? ESCAPE '\\' LIMIT 500",
    page.id,
    like,
  );
  return rows.some((row) => !hidden.has(row.id) && highlighted(row.html, url, quote));
}
// Whether the page's text has the tag as #tag already (any case).
function hasTag(html: string, tag: string) {
  // Text nodes apart, so "…/zitate" and "#tag" in the next paragraph do not
  // run together.
  const text = DomUtils.filter(isText, parseDocument(html, { decodeEntities: true }).children)
    .map((node) => (node as Text).data)
    .join(" ");
  const literal = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}_#])#${literal}(?![\\p{L}\\p{N}_-])`, "iu").test(text);
}
