// The browser extension (extensions/browser): it signs in with a personal
// API token of the scope "clipper" (or "write") and only talks to the two
// endpoints here – the targets it may save to and saving a clip. Answers
// carry CORS headers for browser-extension origins only, never for web
// pages, and never allow cookies: the bearer token is the only credential.
// Clipped HTML comes from the content script and is sanitised here.
import { colorOptions } from "@/modules/database-model/option-colors";
import { z } from "zod";
import { parseDocument, DomUtils } from "htmlparser2";
import { Text, isTag, isText, type ChildNode, type Element } from "domhandler";
import { and, asc, eq, inArray, like, sql } from "drizzle-orm";
import { all, audit, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { SPACE_ORDER } from "@/modules/workspaces/space-order";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { identityFromApiToken } from "@/modules/auth/api-tokens";
import { blockedRequest } from "@/modules/auth/security-events";
import { requireMember, requirePage, spaceRole } from "@/modules/workspaces/permissions";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { createPage } from "@/modules/workspaces/seed";
import { escaped, cleanHtml, storedDocument } from "@/modules/document-model/document-server";
import { captureRecord, writableCapturePage } from "./capture";
import { shallowHtml } from "@/modules/shared/html-nesting";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { addBookmarks, bookmarksDatabase } from "./web-clip";
import { addPageTags } from "@/modules/documents/page-properties-server";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { appendHtmlToPage } from "@/modules/documents/append-html";
import { ct } from "@/modules/platform/content-locale";
import { encryptedSpace, requirePlaintext, requirePlaintextSpace } from "@/modules/auth/e2ee-server";
import type { Field, Identity, Page, Row, Space } from "@/modules/shared/types";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";

// chrome-extension://<32 letters> (Chrome, Edge, Brave, Opera),
// moz-extension://<uuid> (Firefox), safari-web-extension://<uuid>.
const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension|safari-web-extension):\/\/[a-z0-9-]{16,64}$/i;
export const isExtensionOrigin = (origin: string | null) => !!origin && EXTENSION_ORIGIN.test(origin);

export function clipperCors(origin: string | null) {
  const headers: Record<string, string> = {};
  if (origin && isExtensionOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, Idempotency-Key";
    headers["Access-Control-Expose-Headers"] = "Idempotent-Replayed, Retry-After";
    headers["Access-Control-Max-Age"] = "600";
  }
  headers.Vary = "Origin";
  return headers;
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

const MAX_TARGET_PAGES = 400;

// Workspaces, spaces and pages (documents and databases) this person may
// save to, newest first.
export async function clipperTargets(user: Identity) {
  const workspaces = await orm
    .select({ id: workspacesTable.id, name: workspacesTable.name })
    .from(workspacesTable)
    .innerJoin(membersTable, eq(membersTable.workspace_id, workspacesTable.id))
    .where(and(eq(membersTable.user_id, user.id), inArray(membersTable.role, ["owner", "editor"])))
    .orderBy(asc(sql`lower(${workspacesTable.name})`));
  return {
    user: { name: user.name },
    workspaces: await mapAsync(workspaces, async (w) => {
      // End-to-end encrypted spaces are left out: the server never writes
      // plaintext into them.
      // Raw: whole rows, read as Space and Page.
      const spaces = await filterAsync(await all<Space>(`SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY ${SPACE_ORDER}`, w.id), 
        async (s) => ["editor", "owner"].includes(await spaceRole(user, s) || "") && !(await encryptedSpace(s.id)),
      );
      const names = new Map(spaces.map((s) => [s.id, s.name]));
      const locked = await lockedPageIds(user, w.id);
      const pages = await mapAsync((await filterAsync(await all<Page>(
        "SELECT * FROM pages WHERE workspace_id=? AND kind IN ('document','database') AND deleted_at IS NULL AND synced=0 AND journal_date IS NULL ORDER BY updated_at DESC LIMIT 2000",
        w.id,
      ), async (p) => names.has(p.space_id) && !locked.has(p.id) && await writableCapturePage(user, p)))
        .slice(0, MAX_TARGET_PAGES), async (p) => ({ id: p.id, title: p.title, kind: p.kind, space: p.space_id, bookmarks: p.kind === "database" && await isBookmarks(p.id) }));
      return { id: w.id, name: w.name, spaces: spaces.map((s) => ({ id: s.id, name: s.name })), pages };
    }),
  };
}
const isBookmarks = async (pageId: string) =>
  (await orm
    .select({ one: sql`1` })
    .from(databasesTable)
    .where(and(eq(databasesTable.page_id, pageId), like(databasesTable.fields, '%"id":"bm_url"%')))
    .limit(1)).length > 0;
// The stored properties (JSON) and the cells of a record; both must exist.
const storedFields = async (pageId: string) =>
  (await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]!.fields;
const storedCells = async (rowId: string) => (await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1))[0]!.cells;
const setFields = async (pageId: string, fields: Field[]) =>
  await orm.update(databasesTable).set({ fields: JSON.stringify(fields) }).where(eq(databasesTable.page_id, pageId));
const setCells = async (rowId: string, cells: Row["cells"]) => await orm.update(rowsTable).set({ cells: JSON.stringify(cells) }).where(eq(rowsTable.id, rowId));
const setDocument = async (pageId: string, html: string) =>
  await orm.update(documentsTable).set(storedDocument(html)).where(eq(documentsTable.page_id, pageId));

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
  const doc = parseDocument(shallowHtml(html.slice(0, MAX_CLIP_SOURCE)), { decodeEntities: true });
  const absolute = (value: string, schemes: RegExp) => {
    try {
      const url = new URL(value.trim(), baseUrl);
      return schemes.test(url.protocol) ? url.toString() : null;
    } catch {
      return null;
    }
  };
  const elements = DomUtils.findAll(() => true, doc.children);
  for (const el of elements) {
    // Wikipedia's mobile pages: a placeholder until the picture loads.
    if (el.name === "span" && /(^|\s)lazy-image-placeholder(\s|$)/.test(el.attribs.class || "") && el.attribs["data-src"]) {
      el.name = "img";
      el.attribs = { src: el.attribs["data-src"], alt: el.attribs["data-alt"] || "", ...(!!el.attribs["data-srcset"] && { srcset: el.attribs["data-srcset"] }) };
      el.children = [];
    }
  }
  for (const el of elements) {
    // A picture only in a <noscript> (a lazy loader's fallback) is kept
    // when no other picture next to it has a real address.
    if (el.name === "noscript" && DomUtils.findOne((n) => n.name === "img", el.children)) {
      const around = el.parent && isTag(el.parent) ? el.parent.children : [];
      const shown = DomUtils.findAll((n) => n.name === "img", around.filter((n) => n !== el));
      if (!shown.some((img) => imageSource(img.attribs) && !PLACEHOLDER.test(imageSource(img.attribs)))) {
        el.name = "span";
        for (const img of shown) DomUtils.removeElement(img);
      } else DomUtils.removeElement(el);
    }
  }
  // Images, while the lazy loaders' attributes are still there.
  for (const el of DomUtils.findAll((n) => n.name === "img", doc.children)) {
    const attribs = el.attribs;
    // The <source> elements of a <picture> around it.
    const sources =
      el.parent && isTag(el.parent) && el.parent.name === "picture"
        ? el.parent.children.filter(isTag).filter((n) => n.name === "source").map((n) => n.attribs.srcset || n.attribs["data-srcset"] || "")
        : [];
    // Tracking pixels go.
    const tiny = Number(attribs.width) > 0 && Number(attribs.width) <= 2 && Number(attribs.height || 0) <= 2;
    const chosen = tiny ? "" : imageSource(attribs, sources);
    const src = chosen ? absolute(chosen, /^https?:$/) : null;
    if (src) attribs.src = src;
    else delete attribs.src;
  }
  for (const el of elements) {
    const attribs = el.attribs;
    if (el.name === "a") {
      // A link without an address (an anchor within the page, removed by
      // the extension) stays without one – not a link to the page itself.
      const href = attribs.href?.trim() ? absolute(attribs.href, /^(https?|mailto):$/) : null;
      if (href) attribs.href = href;
      else delete attribs.href;
    }
    for (const name of Object.keys(attribs)) if (/^(style|class|id|on.*|data-.*|srcset|width|height)$/i.test(name)) delete attribs[name];
  }
  const clean = cleanHtml(DomUtils.getOuterHTML(doc.children))
    .replace(/<img(?![^<>]*\ssrc=)[^<>]*>/g, "")
    .trim();
  if (clean.length <= MAX_CLIP_HTML) return { html: clean, truncated: false };
  return { html: truncateHtml(clean, MAX_CLIP_HTML), truncated: true };
}

// ---- Images (#990) ----

// Attributes lazy loaders keep the real address in.
const LAZY_SRC = ["data-src", "data-lazy-src", "data-original", "data-lazy", "data-url", "data-hi-res-src", "data-full-src", "data-actualsrc", "data-echo", "data-img-src", "data-orig-src"];
const LAZY_SRCSET = ["data-srcset", "data-lazy-srcset", "srcset"];
// A stand-in shown until the real picture loads.
const PLACEHOLDER = /^(data|blob|about):|(^|[/_.-])(blank|spacer|placeholder|transparent|pixel|lazy|loading|loader|1x1|empty)([/_.-]|$)[^/]*$/i;
const NOT_LOADABLE = /^(data|blob|about):/i;

// The candidates of a srcset: the address ends at white space (it may hold
// commas, as on image CDNs), the descriptor at the next comma.
export function srcsetCandidates(value: string | undefined) {
  const s = String(value || "");
  const out: { url: string; size: number; unit: "w" | "x" }[] = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    let j = i;
    while (j < s.length && !/\s/.test(s[j])) j++;
    let url = s.slice(i, j);
    i = j;
    let descriptor = "";
    if (/,+$/.test(url)) url = url.replace(/,+$/, "");
    else {
      let k = i;
      while (k < s.length && s[k] !== ",") k++;
      descriptor = s.slice(i, k).trim();
      i = k;
    }
    if (url) out.push({ url, size: parseFloat(descriptor) || 1, unit: /w$/i.test(descriptor) ? "w" : "x" });
  }
  return out;
}
// The largest picture of a srcset up to 2000 pixels wide (or 3x).
function fromSrcset(value: string | undefined) {
  const list = srcsetCandidates(value).filter((c) => !NOT_LOADABLE.test(c.url));
  if (!list.length) return "";
  const fitting = list.filter((c) => (c.unit === "w" ? c.size <= 2000 : c.size <= 3));
  return (fitting.length ? fitting : list).reduce((a, b) => (b.size > a.size ? b : a)).url;
}
// Where an image really comes from: lazy loaders keep the address in
// data-src and the like, with a placeholder or nothing in src; responsive
// pictures in srcset or a <picture>'s <source>. The extension sends the
// address it chose in src; older versions send the raw attributes.
export function imageSource(attribs: Record<string, string>, sources: string[] = []) {
  const src = (attribs.src || "").trim();
  const lazy = LAZY_SRC.map((name) => (attribs[name] || "").trim()).find((v) => v && !NOT_LOADABLE.test(v));
  const set = LAZY_SRCSET.map((name) => fromSrcset(attribs[name])).find(Boolean);
  const picture = sources.map(fromSrcset).find(Boolean);
  const real = src && !PLACEHOLDER.test(src) ? src : "";
  return [lazy, real, set, picture, NOT_LOADABLE.test(src) ? "" : src].find(Boolean) || "";
}

// ---- Addresses (#990) ----

// Query parameters that only say where a visit came from: left out of the
// saved address and of comparing addresses.
const TRACKING =
  /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|twclid|ttclid|li_fat_id|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|igshid|igsh|vero_id|oly_anon_id|oly_enc_id|rb_clickid|s_cid|wt_mc|ref_src|cmpid|ocid|ncid|srsltid|_ga|_gl)$/i;
// The address a clip is saved under: without tracking parameters and
// without a fragment (#section, #:~:text=…) – except a hash route of a web
// app (#/…, #!/…), which names the page.
export function clipUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return raw;
  }
  if (url.search) {
    const kept = url.search
      .slice(1)
      .split("&")
      .filter((part) => {
        if (!part) return false;
        let name = part.split("=")[0];
        try {
          name = decodeURIComponent(name.replace(/\+/g, " "));
        } catch {
          // Kept as it is.
        }
        return !TRACKING.test(name);
      });
    url.search = kept.length ? `?${kept.join("&")}` : "";
  }
  if (!/^#!?\//.test(url.hash)) url.hash = "";
  return url.toString();
}
// Two addresses of the same page compare equal: http or https, with or
// without www., a trailing slash, tracking parameters or a fragment.
export function clipUrlKey(raw: string) {
  let url: URL;
  try {
    url = new URL(clipUrl(raw));
  } catch {
    return raw.trim();
  }
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
  return `${url.host.replace(/^www\./, "")}${path}${url.search}${url.hash}`;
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

const link = (url: string, title?: string) => `<a href="${escaped(url)}">${escaped(title?.trim() || url)}</a>`;
const openUrl = (pageId: string, rowId?: string) => `${appUrl().replace(/\/$/, "")}/#page=${pageId}${rowId ? `&row=${rowId}` : ""}`;

// A space the person may create pages in.
async function writableSpace(user: Identity, workspaceId: string, spaceId: string) {
  await requireMember(user, workspaceId, "editor");
  // Raw: the whole row, read as a Space.
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", spaceId, workspaceId);
  if (!space || !["editor", "owner"].includes(await spaceRole(user, space) || "")) throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  await requirePlaintextSpace(space);
  return space;
}
async function targetPage(user: Identity, workspaceId: string, pageId: string) {
  const page = await requirePage(user, pageId, true);
  if (page.workspace_id !== workspaceId) throw new HttpError(400, "Nur innerhalb eines Arbeitsbereichs.");
  if (!(await writableCapturePage(user, page))) throw new HttpError(403, "In diese Seite kann nicht gespeichert werden.");
  await requirePlaintext(page);
  return page;
}

// Tags into a multi-select (or select) property named "Tags" or
// "Schlagwörter"; for bookmarks a "Tags" property is added on first use.
// A tag property the person may not change (modules/record-access/field-access.ts) keeps its
// value and its options; the tags are then only in the text, if anywhere.
async function tagRecord(user: Identity, page: Page, rowId: string, tags: string[], create = false) {
  if (!tags.length) return;
  const stored = await storedFields(page.id);
  const fields: Field[] = JSON.parse(stored);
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
  const cells: Row["cells"] = JSON.parse(await storedCells(rowId));
  cells[field.id] = field.type === "select" ? chosen[0] : [...new Set(chosen)];
  // New tags get colours in turn (#242).
  colorOptions(fields, JSON.parse(stored));
  await setFields(page.id, fields);
  await setCells(rowId, cells);
}

function sourceUrlPattern(url: string) {
  const parsed = new URL(url);
  const literal = (parsed.host.replace(/^www\./, "") + parsed.pathname.replace(/\/+$/, "")).replace(/[\\%_]/g, (c) => `\\${c}`);
  return `%${literal}%`;
}

// The page saved for a web page in a space (#990): a page whose first block
// is the link to it, as the extension writes it – a whole page, a selection
// or the page of earlier highlights; the latest one the person may write to.
// Addresses compare without tracking parameters, fragment, www. and a
// trailing slash (clipUrlKey).
async function sourcePage(user: Identity, workspaceId: string, spaceId: string, url: string) {
  const key = clipUrlKey(url);
  // Raw: whole rows, read as a Page.
  const candidates = await all<Page & { head: string }>(
    `SELECT p.*,substr(d.html,1,4000) head FROM pages p JOIN documents d ON d.page_id=p.id
     WHERE p.workspace_id=? AND p.space_id=? AND p.kind='document' AND p.deleted_at IS NULL AND p.synced=0 AND p.journal_date IS NULL
       AND substr(d.html,1,4000) LIKE ? ESCAPE '\\' ORDER BY p.updated_at DESC LIMIT 50`,
    workspaceId,
    spaceId,
    sourceUrlPattern(url),
  );
  for (const page of candidates) if (sourceLink(page.head) === key && (await writableCapturePage(user, page))) return page;
  return null;
}
// The address in the first block of a page, when that is a paragraph with a
// link (empty paragraphs before it do not count).
function sourceLink(html: string) {
  const first = parseDocument(html, { decodeEntities: true }).children.find(
    (node): node is Element => isTag(node) && (node.name !== "p" || !!DomUtils.textContent(node).trim() || !!DomUtils.findOne((n) => n.name === "a", node.children)),
  );
  if (!first || first.name !== "p") return null;
  const a = DomUtils.findOne((n) => n.name === "a" && !!n.attribs.href, first.children);
  return a ? clipUrlKey(a.attribs.href) : null;
}

export async function saveClip(user: Identity, raw: Parameters<typeof clipSchema.parse>[0]) {
  const input = clipSchema.parse(raw);
  const { workspaceId } = input.target;
  // Without tracking parameters and fragment (#990).
  const url = clipUrl(input.url);
  const title = (input.title?.trim() || new URL(url).hostname).slice(0, 200);
  const tags = [...new Set(input.tags || [])];
  // Tags go to the page's tags (#990); only those that cannot be set there
  // (no right to create them, the limits) stay in the text.
  const tagText = (names: string[]) => (names.length ? `<p>${names.map((t) => `#${escaped(t)}`).join(" ")}</p>` : "");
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
      if (!(await writableCapturePage(user, dbPage))) throw new HttpError(403, "In diese Seite kann nicht gespeichert werden.");
      const saved = await addBookmarks(db, user.id, [{ title, url: url, note: input.description?.slice(0, 2000) }], await hiddenRowIds(user, dbPage));
      if (!saved.added) throw new HttpError(409, "Dieser Link ist schon unter den Lesezeichen.");
      const rowId = saved.ids[0];
      const favicon = input.favicon && /^https:\/\//i.test(input.favicon) ? input.favicon : "";
      if (favicon) {
        // The site's icon as a link property (added on first use).
        const fields: Field[] = JSON.parse(await storedFields(db));
        if (!fields.some((f) => f.id === "bm_favicon")) {
          fields.push({ id: "bm_favicon", name: ct("Favicon", "Favicon"), type: "url" });
          await setFields(db, fields);
        }
        // Only when the person may change that property.
        if (!(await unwritableFieldIds(user, dbPage, fields)).has("bm_favicon")) {
          const cells = JSON.parse(await storedCells(rowId));
          await setCells(rowId, { ...cells, bm_favicon: favicon });
        }
      }
      await tagRecord(user, dbPage, rowId, tags, true);
      return { pageId: db, rowId };
    }
    if (input.mode === "highlight") {
      const picked = input.html ? clipContent(input.html, url) : { html: "", truncated: false };
      const text = input.text?.trim() || "";
      if (!picked.html && !text) throw new HttpError(400, "Kein Text markiert.");
      const quote = picked.html || `<p>${escaped(text).replace(/\n/g, "<br>")}</p>`;
      const body = `<blockquote>${quote}<p>— ${link(url, title)}</p></blockquote>`;
      if (target?.kind === "database") {
        // The same passage of the same source is not recorded twice (#913).
        if (await highlightedInRecords(user, target, url, quote)) return { pageId: target.id, duplicate: true };
        const saved = await captureRecord(user, { pageId: target.id, title, url: url, article: body });
        await tagRecord(user, target, saved.rowId, tags);
        return { pageId: target.id, rowId: saved.rowId, truncated: picked.truncated };
      }
      // The chosen page, or in a space the page already saved for this web
      // page – the whole page or earlier highlights (#990).
      const into = target ?? (await sourcePage(user, workspaceId, space!.id, url));
      if (into) {
        // Appended – unless the passage is there already (#913); the tags
        // go to the page's tags, those that cannot only if the text lacks
        // them.
        const [doc] = await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, into.id)).limit(1);
        const page = doc?.html || "";
        if (highlighted(page, url, quote)) return { pageId: into.id, duplicate: true };
        const left = await addPageTags(user, into, tags);
        return { pageId: into.id, append: body + tagText(left.filter((tag) => !hasTag(page, tag))), truncated: picked.truncated };
      }
      // A space without a page for the source: a new one with the tags,
      // later highlights are appended.
      const pageId = await createPage(workspaceId, space!.id, user.id, title, "document");
      const left = await addPageTags(user, { id: pageId, workspace_id: workspaceId, space_id: space!.id }, tags);
      const intro = cleanHtml(`<p>${link(url, url)}</p>${tagText(left)}`);
      await setDocument(pageId, intro);
      return { pageId, append: body, truncated: picked.truncated };
    }
    // The whole page or the selection.
    const picked = input.html ? clipContent(input.html, url) : { html: "", truncated: false };
    // The number is MAX_CLIP_HTML.
    const shortenedNote = picked.truncated
      ? `<p><em>${escaped(
          ct(
            "Gekürzt: K-Note speichert höchstens 500.000 Zeichen einer Seite. Den vollständigen Text findest du unter dem Link oben.",
            "Shortened: K-Note keeps at most 500,000 characters of a page. The full text is at the link above.",
          ),
        )}</em></p>`
      : "";
    const content = picked.html ? picked.html + shortenedNote : input.text ? `<p>${escaped(input.text).replace(/\n/g, "<br>")}</p>` : "";
    if (!content) throw new HttpError(400, "Kein Inhalt zum Speichern.");
    if (target?.kind === "database") {
      const saved = await captureRecord(user, { pageId: target.id, title, url: url, article: content });
      await tagRecord(user, target, saved.rowId, tags);
      return { pageId: target.id, rowId: saved.rowId, truncated: picked.truncated };
    }
    // A new page below the target needs the rights of page.create: full
    // membership as editor and editor rights in the space. Guests only
    // append to pages shared with them (highlights) or capture records.
    if (target) await writableSpace(user, workspaceId, target.space_id);
    const spaceId = target?.space_id || space!.id;
    const pageId = await createPage(workspaceId, spaceId, user.id, title, "document", target?.id || null);
    const left = await addPageTags(user, { id: pageId, workspace_id: workspaceId, space_id: spaceId }, tags);
    const html = cleanHtml(`<p>${link(url, url)}</p>${tagText(left)}<hr>${content}`);
    await setDocument(pageId, html);
    await audit(user.id, "page.clip", pageId, url.slice(0, 200));
    return { pageId, truncated: picked.truncated };
  }, user);
  const saved: { pageId: string; rowId?: string; append?: string; truncated?: boolean; duplicate?: boolean } = result;
  // Appending goes through the document's normal sync (versions, live
  // editors), outside the transaction above.
  if (saved.append) await appendHtmlToPage(user, { pageId: saved.pageId, html: saved.append });
  return {
    pageId: saved.pageId,
    ...(!!saved.rowId && { rowId: saved.rowId }),
    url: openUrl(saved.pageId, saved.rowId),
    // The extension says so: "already highlighted", "shortened" (#913).
    ...(!!saved.duplicate && { duplicate: true }),
    ...(!!saved.truncated && { truncated: true }),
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
    if (!DomUtils.getElementsByTagName("a", [source]).some((a) => !!a.attribs.href && clipUrlKey(a.attribs.href) === clipUrlKey(url))) continue;
    if (bare(parts.slice(0, -1)) === wanted) return true;
  }
  return false;
}
// Records of a database the person sees that already quote this passage of
// this source (private records of others neither count nor tell).
async function highlightedInRecords(user: Identity, page: Page, url: string, quote: string) {
  const pattern = sourceUrlPattern(url);
  const hidden = await hiddenRowIds(user, page);
  const rows = await orm
    .select({ id: rowsTable.id, html: rowDocumentsTable.html })
    .from(rowsTable)
    .innerJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, rowsTable.id))
    .where(and(eq(rowsTable.page_id, page.id), sql`${rowDocumentsTable.html} like ${pattern} escape '\\'`))
    .limit(500);
  return rows.some((row) => !hidden.has(row.id) && highlighted(row.html, url, quote));
}
// Whether the page's text has the tag as #tag already (any case).
export function hasTag(html: string, tag: string) {
  // Text nodes apart, so "…/zitate" and "#tag" in the next paragraph do not
  // run together.
  const text = DomUtils.filter(isText, parseDocument(html, { decodeEntities: true }).children)
    .map((node) => DomUtils.textContent(node))
    .join(" ");
  const literal = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}_#])#${literal}(?![\\p{L}\\p{M}\\p{N}_-])`, "iu").test(text);
}
