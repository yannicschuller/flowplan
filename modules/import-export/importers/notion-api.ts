// Import from Notion through its API, as an alternative to the export file.
// The person creates an internal integration in Notion, shares the pages
// and databases with it and pastes its token: the server lists what the
// token sees (listNotionRoots), the person picks top-level pages and
// databases, and the import (parseNotionApi) reads them with everything
// below – blocks, sub-pages, databases with their records, files – into an
// import tree that modules/import-export/importers/write.ts writes like any other.
//
// The token is used for these requests only: it is never stored, logged
// or part of a job's label or result; while a background import runs it
// lives in that job's memory (the closure that runs it) and nowhere else.
//
// Requests go to https://api.notion.com/v1 only (fixed; a test may point
// the client at a mock server, nothing a person can set), at most three per
// second as Notion asks, with Retry-After honoured on 429 and retries on
// 5xx, 409 and timeouts (#563). What Notion still does not deliver – a
// page, a database, its records, a block's children, a file – is skipped
// with what is below it and listed in the import report with the HTTP
// status and Notion's error code; only a refused token, a failed listing
// or Notion not answering at all stop the import. Files Notion hosts are
// downloaded during the import (their addresses expire after an hour),
// only from Notion's file hosts and within the person's upload limit;
// external files stay links.
import { personCell } from "@/modules/database-model/person-values";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { HttpError } from "@/modules/platform/http-error";
import { safeFetch } from "@/modules/platform/safe-fetch";
import { jobProgress, jobStopPoint } from "@/modules/platform/background-jobs";
import { ct } from "@/modules/platform/content-locale";
import { escapeInline } from "@/modules/shared/inline-markdown";
import { calloutIcon, CALLOUT_COLORS } from "@/modules/document-model/callout-types";
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from "@/modules/document-model/column-widths";
import { codeBlockHtml, esc, fileRef, pageRef } from "./html";
import { colored, notionColorName, notionOptionColor } from "./notion-html";
import { notionFormula, ROLLUP_FUNCTIONS } from "./notion-props";
import { importReport, MAX_IMPORT_ROWS, maxImportPages, type ImportFile, type ImportPage, type ImportReport, type ImportTree, type ReportKind } from "./types";
import type { Field } from "@/modules/shared/types";

export const NOTION_API = "https://api.notion.com/v1";
export const NOTION_VERSION = "2022-06-28";
const MIN_INTERVAL_MS = 340;
// Retries of one request (#563): 429 waits as long as Retry-After says (at
// most a minute); 5xx, 409 conflict_error, timeouts and network errors
// wait 1, 2, 4, 8, 16, 30 s (±20 % jitter, at most 30 s each, at most
// RETRY_BUDGET_MS in all; Retry-After on 503 is honoured as on 429).
const MAX_RETRIES = 6;
const MAX_RETRY_AFTER_S = 60;
const MAX_BACKOFF_MS = 30_000;
const RETRY_BUDGET_MS = 90_000;
// Requests that still failed for a passing reason (no answer, 5xx, 429)
// one after the other without any success in between: Notion is down, the
// import stops instead of skipping everything.
const MAX_OUTAGE = 3;
// Page sizes for database queries and the search when Notion answers 502
// or 504 (the answer took too long).
const PAGE_SIZES = [100, 50, 25];
const MAX_DEPTH = 30;

// An internal integration token: "ntn_…" (current) or "secret_…" (older).
export const NOTION_TOKEN = /^(?:ntn_|secret_)[A-Za-z0-9_-]{20,200}$/;
const notionToken = z.string().trim().regex(NOTION_TOKEN);
export function checkNotionToken(input: Parameters<typeof notionToken.safeParse>[0]): string {
  const token = notionToken.safeParse(input);
  if (!token.success)
    throw new HttpError(400, "Das sieht nicht nach einem Notion-Integrations-Token aus (es beginnt mit „ntn_“ oder „secret_“).");
  return token.data;
}

// Test hooks only: the mock server's address, no waiting. Not reachable
// through any request or setting.
export type NotionClientOptions = { base?: string; minIntervalMs?: number; sleep?: (ms: number) => Promise<void> };

type Value = z.JSONType | undefined;
type Fields = Record<string, z.JSONType>;
type NotionItem = Fields & { created_time?: string; last_edited_time?: string };
const isText = (value: Value): value is string => z.util.getParsedType(value) === "string";
const isNumber = (value: Value): value is number => z.util.getParsedType(value) === "number";
const fields = (value: Value): Fields => z.util.isObject(value) ? value : {};
function entry(value: z.JSONType) {
  if (value === null) throw new TypeError("Missing Notion item");
  return fields(value);
}
function repeated(value: Value): z.JSONType[] {
  if (!value) return [];
  if (!Array.isArray(value)) throw new TypeError("Expected a Notion array");
  return value;
}
function colorName(value: Value) {
  if (!value) return null;
  if (!isText(value)) throw new TypeError("Invalid Notion color");
  return value;
}

// 403/404: not shared with the integration (callers skip it).
export class NotionMissing extends Error {}
// A request that still failed after the retries: the HTTP status (0: no
// answer – timeout or network error) and Notion's error code
// (validation_error, service_unavailable, …), nothing else of the answer –
// its message can carry ids and content. Callers skip the item.
export class NotionRequestFailed extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`Notion request failed: ${status || "no answer"}${code ? ` ${code}` : ""}`);
  }
  // A passing failure (Notion overloaded or not reachable), not one of the item.
  get passing() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}
const notionCode = (data: Fields) => (isText(data.code) && /^[a-z_]{1,40}$/.test(data.code) ? data.code : "");
const UNREACHABLE = "Notion ist gerade nicht erreichbar. Bitte versuche es später erneut.";

// Options of one request: `shrink` gives the body with a smaller page
// size when Notion answers 502/504 (null when there is none).
type CallOptions<Body> = { shrink?: () => Body | null };

export function notionClient(token: string, options: NotionClientOptions = {}) {
  const base = (options.base || NOTION_API).replace(/\/$/, "");
  const testing = !!options.base;
  const sleep = options.sleep || ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const interval = options.minIntervalMs ?? MIN_INTERVAL_MS;
  let last = 0;
  let requests = 0;
  let outage = 0;
  const backoff = (attempt: number) => Math.min(MAX_BACKOFF_MS, Math.round(1000 * 2 ** attempt * (0.8 + 0.4 * Math.random())));
  const retryAfter = (value: string | undefined) => {
    const after = Number(value);
    return Math.min(MAX_RETRY_AFTER_S, Number.isFinite(after) && after > 0 ? after : 1) * 1000;
  };
  // A final failure: counted when passing; several in a row stop the import.
  const failed = (error: NotionRequestFailed) => {
    if (error.passing && ++outage >= MAX_OUTAGE) return new HttpError(502, UNREACHABLE, { service: "notion", host: "api.notion.com" });
    return error;
  };
  async function call<Body, Smaller>(method: "GET" | "POST" | "PATCH", path: string, initial?: Body, callOptions: CallOptions<Smaller> = {}) {
    let body: Body | Smaller | undefined = initial;
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      await jobStopPoint();
      const wait = last + interval - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      requests++;
      // Waits before the next attempt; false when the retries are used up.
      const retry = async (ms: number) => {
        if (attempt >= MAX_RETRIES || waited + ms > RETRY_BUDGET_MS) return false;
        waited += ms;
        await sleep(ms);
        return true;
      };
      let response;
      try {
        response = await safeFetch(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            "notion-version": NOTION_VERSION,
            "content-type": "application/json",
          },
          ...(body !== undefined && { body: JSON.stringify(body) }),
          accept: "application/json",
          maxBytes: 20_000_000,
          timeout: 30_000,
          allowPrivate: testing,
        });
      } catch {
        // Timeout or network error; nothing of it is kept.
        if (await retry(backoff(attempt))) continue;
        throw failed(new NotionRequestFailed(0, ""));
      }
      const status = response.status;
      if (status === 401) throw new HttpError(400, "Notion hat das Integrations-Token abgelehnt. Bitte prüfe es und versuche es erneut.");
      let data: NotionItem = {};
      try {
        data = JSON.parse(response.body || "{}");
      } catch {}
      if (status >= 200 && status < 300) {
        outage = 0;
        return data;
      }
      const code = notionCode(data);
      if (status === 403 || status === 404) throw new NotionMissing(code || String(status));
      if (status === 429 && attempt < MAX_RETRIES) {
        await sleep(retryAfter(response.headers["retry-after"]));
        continue;
      }
      // The answer took Notion too long: fewer results per page.
      if ((status === 502 || status === 504) && callOptions.shrink) {
        const smaller = callOptions.shrink();
        if (smaller !== null && smaller !== undefined) {
          body = smaller;
          if (await retry(backoff(0))) continue;
        }
      }
      if (status >= 500 || status === 409) {
        const ms = status === 503 && response.headers["retry-after"] !== undefined ? retryAfter(response.headers["retry-after"]) : backoff(attempt);
        if (await retry(ms)) continue;
      }
      throw failed(new NotionRequestFailed(status, code));
    }
  }
  // All results of a paginated list (start_cursor / next_cursor), at most `max`.
  async function* list<T extends object>(method: "GET" | "POST", path: string, body?: T, max = Infinity) {
    let cursor: string | undefined;
    const seen = new Set<string>();
    let count = 0;
    let size = 0;
    const post = () => ({ ...body, page_size: PAGE_SIZES[size], ...(!!cursor && { start_cursor: cursor }) });
    // Database queries and the search: smaller pages on 502/504.
    const shrink = () => (size + 1 < PAGE_SIZES.length ? (size++, post()) : null);
    do {
      const page =
        method === "GET"
          ? await call("GET", `${path}${path.includes("?") ? "&" : "?"}page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ""}`)
          : await call("POST", path, post(), { shrink });
      for (const item of isText(page.results) ? page.results : repeated(page.results)) {
        if (count++ >= max) return;
        yield item;
      }
      if (!page.has_more) return;
      // A cursor seen before (or none or an empty one while more is said to come) would page
      // forever and keep the person's one import slot: the list fails like a
      // request, so the caller skips what it was for and reports it.
      if (!isText(page.next_cursor) || !page.next_cursor || seen.has(page.next_cursor)) throw new NotionRequestFailed(200, "cursor_loop");
      cursor = page.next_cursor;
      seen.add(cursor);
    } while (cursor);
  }
  // A file Notion hosts (an S3 address valid for an hour): only from its
  // hosts (or the mock server), within `maxBytes`.
  async function download(url: string, maxBytes: number) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { error: "invalid" as const };
    }
    const own = testing && parsed.origin === new URL(base).origin;
    await jobStopPoint();
    if (!own && (parsed.protocol !== "https:" || !NOTION_FILE_HOSTS.test(parsed.hostname))) return { error: "host" as const };
    // Two more attempts on 5xx, timeouts and network errors.
    for (let attempt = 0; ; attempt++) {
      let status = 0;
      try {
        const file = await safeFetch(url, { maxBytes, timeout: 60_000, accept: "*/*", allowPrivate: own });
        if (file.status >= 200 && file.status < 300) return { data: file.data, mime: file.type.split(";")[0].trim().toLowerCase() };
        status = file.status;
      } catch (error) {
        if (z.util.isObject(error) && /zu groß/.test(String(error.message))) return { error: "size" as const };
      }
      if ((status === 0 || status >= 500) && attempt < 2) {
        await sleep(backoff(attempt));
        continue;
      }
      return { error: "failed" as const, status };
    }
  }
  return { call, list, download, requests: () => requests };
}
export type NotionClient = ReturnType<typeof notionClient>;
const NOTION_FILE_HOSTS = /(^|\.)(amazonaws\.com|notion\.so|notion\.site|notion-static\.com|notionusercontent\.com)$/i;

const bareId = (id: Value) => (isText(id) ? id.replaceAll("-", "").toLowerCase() : "");
const plain = (rich: Value) => (Array.isArray(rich) ? rich.map((r) => String(fields(r).plain_text ?? "")).join("") : "");
const titleOf = (object: Fields) => {
  if (object.object === "database") return plain(object.title).trim();
  for (const value of Object.values(propertiesOf(object))) {
    const prop = fields(value);
    if (prop.type === "title") return plain(prop.title).trim();
  }
  return "";
};
const emojiIcon = (object: Fields) => {
  const icon = fields(object.icon);
  return icon.type === "emoji" && isText(icon.emoji) ? icon.emoji : undefined;
};

// What the token sees, for the choice: pages and databases whose parent is
// the workspace or not shared with the integration.
export type NotionRoot = { id: string; title: string; kind: "page" | "database"; icon?: string };
export async function listNotionRoots(token: string, options: NotionClientOptions = {}): Promise<NotionRoot[]> {
  const client = notionClient(token, options);
  const found = new Map<string, { item: NotionItem; kind: NotionRoot["kind"] }>();
  try {
    for await (const result of client.list("POST", "/search", {}, 5000)) {
      const item = entry(result);
      if (item.object === "page" || item.object === "database") found.set(bareId(item.id), { item, kind: item.object });
    }
  } catch (error) {
    // Without the listing there is nothing to choose: this one stops.
    if (error instanceof NotionRequestFailed) throw notionFailure(error, "search");
    throw error;
  }
  const roots: NotionRoot[] = [];
  for (const [id, { item, kind }] of found) {
    const parent = fields(item.parent);
    const parentId = bareId(parent.page_id || parent.database_id || parent.block_id);
    if (parent.type !== "workspace" && parentId && found.has(parentId)) continue;
    // Records of a database the integration does not see stay out.
    if (parent.type === "database_id") continue;
    if (item.archived || item.in_trash) continue;
    roots.push({ id, title: titleOf(item).slice(0, 300) || ct("Ohne Titel", "Untitled"), kind, ...(!!emojiIcon(item) && { icon: emojiIcon(item) }) });
  }
  return roots.sort((a, b) => a.title.localeCompare(b.title, "de")).slice(0, 1000);
}

type Context = {
  client: NotionClient;
  report: ImportReport;
  files: Map<string, ImportFile>;
  member(person: { name?: Value; email?: Value }): string | undefined;
  maxFileBytes: number;
  tmp: string;
  // Pages and databases to read, and what was read.
  queue: { id: string; kind: "page" | "database"; parent: string | null }[];
  seen: Set<string>;
  // Titles of link_to_page targets and mentions, filled in at the end.
  titles: Map<string, string>;
  warnings: Set<string>;
  limit: number;
  pages: ImportPage[];
  // Inside a column: Flowplan's columns do not nest.
  inColumns?: boolean;
  // Items skipped because a request still failed (#563), the last failure.
  failures: number;
  lastFailure?: NotionRequestFailed;
};
const HEADING = /^heading_([1-4])$/;
const TITLE_MARK = (id: string) => `\u0001${id}\u0001`;
const titlePattern = new RegExp(TITLE_MARK("([0-9a-f]{32})"), "g");

// The error that stops everything when a request every item needs failed:
// it names what and the HTTP status (modules/i18n/i18n-errors.ts has the English).
function notionFailure(error: NotionRequestFailed, what: "search" | "import") {
  const upstream = { service: "notion", host: "api.notion.com" };
  if (!error.status) return new HttpError(502, UNREACHABLE, upstream);
  return what === "search"
    ? new HttpError(502, `Notion hat die Liste der geteilten Seiten nicht geliefert (HTTP ${error.status}). Bitte versuche es später erneut.`, upstream)
    : new HttpError(502, `Notion hat keine der gewählten Seiten geliefert (HTTP ${error.status}). Bitte versuche es später erneut oder nimm den Export von Notion als ZIP.`, upstream);
}
// Why Notion did not deliver: its HTTP status and error code – never the
// token, the answer's body or Notion's message.
const failureReason = (error: NotionRequestFailed) =>
  error.status ? `HTTP ${error.status}${error.code ? ` · ${error.code}` : ""}` : ct("keine Antwort (Zeitüberschreitung oder Netzwerkfehler)", "no answer (timeout or network error)");
type Skipped = "page" | "database" | "records" | "blocks";
// An item skipped after a failed request, in the report: what, its title,
// why. `at` is the imported page the entry links to (the parent for a
// page or database that is left out, the page itself for missing blocks).
function skip(ctx: Context, what: Skipped, title: string | undefined, error: NotionRequestFailed, at: string | null) {
  ctx.failures++;
  ctx.lastFailure = error;
  const name = (title || "").trim().slice(0, 120) || ct("Ohne Titel", "Untitled");
  const reason = failureReason(error);
  const detail =
    what === "page"
      ? ct(`Seite „${name}“ übersprungen: ${reason}`, `Page “${name}” skipped: ${reason}`)
      : what === "database"
        ? ct(`Datenbank „${name}“ übersprungen: ${reason}`, `Database “${name}” skipped: ${reason}`)
        : what === "records"
          ? ct(`Datenbank „${name}“ übersprungen, ihre Einträge kamen nicht: ${reason}`, `Database “${name}” skipped, its records did not come: ${reason}`)
          : ct(`Ein Teil des Inhalts fehlt (Blöcke): ${reason}`, `Part of the content is missing (blocks): ${reason}`);
  ctx.report.add("skipped", detail, at);
}

async function fileFor(ctx: Context, page: string, source: Value, fallbackName: string) {
  if (!source) return null;
  const value = fields(source);
  if (value.type === "external") return { external: String(fields(value.external).url || "") };
  const url = fields(value.file).url;
  if (value.type !== "file" || !isText(url)) return null;
  let name = fallbackName;
  try {
    name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "") || fallbackName;
  } catch {}
  name = isText(value.name) && value.name.trim() ? value.name.trim() : name;
  const got = await ctx.client.download(url, ctx.maxFileBytes);
  if ("error" in got) {
    ctx.report.add(
      "file",
      got.error === "size"
        ? ct(`„${name}“ ist größer als ${Math.round(ctx.maxFileBytes / 1048576)} MB`, `“${name}” is larger than ${Math.round(ctx.maxFileBytes / 1048576)} MB`)
        : got.status
          ? ct(`„${name}“ konnte nicht geladen werden (HTTP ${got.status})`, `“${name}” could not be downloaded (HTTP ${got.status})`)
          : ct(`„${name}“ konnte nicht geladen werden`, `“${name}” could not be downloaded`),
      page,
    );
    return null;
  }
  const key = `notion-file-${ctx.files.size + 1}`;
  const path = resolve(ctx.tmp, key);
  mkdirSync(ctx.tmp, { recursive: true, mode: 0o700 });
  writeFileSync(path, got.data, { mode: 0o600 });
  ctx.files.set(key, { key, name: name.slice(0, 200), mime: got.mime || "application/octet-stream", size: got.data.length, read: () => readFileSync(path) });
  return { key, name };
}

// Rich text with its annotations, colours, links and mentions.
function richText(ctx: Context, rich: Value): string {
  if (!Array.isArray(rich)) return "";
  return rich
    .map((part) => {
      const item = entry(part);
      let html: string;
      let href: Value = null;
      if (item.type === "equation") html = `<code>${esc(String(fields(item.equation).expression ?? item.plain_text ?? ""))}</code>`;
      else if (item.type === "mention") {
        const m = fields(item.mention);
        if (m.type === "page" || m.type === "database") {
          const id = bareId(fields(m.page).id || fields(m.database).id);
          href = id ? pageRef(id) : null;
          html = esc(String(item.plain_text || ""));
          if (id && item.plain_text) ctx.titles.set(id, ctx.titles.get(id) || String(item.plain_text));
        } else if (m.type === "link_preview" || m.type === "link_mention") {
          href = String(fields(m.link_preview).url || fields(m.link_mention).href || item.href || "");
          html = esc(String(item.plain_text || href));
        } else if (m.type === "user") html = esc(`@${String(fields(m.user).name || item.plain_text || "").replace(/^@/, "")}`);
        else html = esc(String(item.plain_text || ""));
      } else {
        html = esc(String(fields(item.text).content ?? item.plain_text ?? ""));
        href = fields(fields(item.text).link).url || item.href || null;
      }
      const a = fields(item.annotations);
      if (a.code && item.type !== "equation") html = `<code>${html}</code>`;
      if (a.strikethrough) html = `<s>${html}</s>`;
      if (a.underline) html = `<u>${html}</u>`;
      if (a.italic) html = `<em>${html}</em>`;
      if (a.bold) html = `<strong>${html}</strong>`;
      html = colored(html, notionColorName(colorName(a.color)));
      const target = href ? linkTarget(String(href)) : null;
      return target ? `<a href="${esc(target)}">${html}</a>` : html;
    })
    .join("")
    .replace(/\n/g, "<br>");
}
// Links to Notion pages (/<id>, notion.so/…-<id>) name the page of the
// import; other web addresses stay.
function linkTarget(href: string) {
  const internal = /^(?:https?:\/\/(?:www\.)?notion\.(?:so|site)\/(?:[^?#]*?[-/])?|\/)([0-9a-f]{32})(?:[?#].*)?$/i.exec(href);
  if (internal) return pageRef(internal[1].toLowerCase());
  return /^(https?:|mailto:)/i.test(href) ? href : null;
}

// A block's children. With `page` (a block within a page or record) a
// failed request leaves out these children only and goes into the report;
// without (a page's own blocks) the caller skips the page.
async function blockChildren(ctx: Context, id: Value, page?: string) {
  const blocks: z.JSONType[] = [];
  try {
    for await (const block of ctx.client.list("GET", `/blocks/${String(id)}/children`)) blocks.push(block);
  } catch (error) {
    if (error instanceof NotionRequestFailed && page !== undefined) {
      skip(ctx, "blocks", undefined, error, page);
      return [];
    }
    if (!(error instanceof NotionMissing)) throw error;
  }
  return blocks;
}

// A page's (or record's) blocks as editor HTML. `page` is the key the
// report names.
async function renderBlocks(ctx: Context, blocks: z.JSONType[], page: string, depth = 0): Promise<string> {
  const out: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = entry(blocks[i]);
    const type = block.type;
    // Neighbouring list items form one list.
    if (type === "bulleted_list_item" || type === "numbered_list_item" || type === "to_do") {
      const items: string[] = [];
      let j = i;
      while (j < blocks.length && entry(blocks[j]).type === type) {
        const item = entry(blocks[j]);
        const data = fields(item[type]);
        const body = `<p>${colorBlock(richText(ctx, data.rich_text), data.color)}</p>${item.has_children && depth < MAX_DEPTH ? await renderBlocks(ctx, await blockChildren(ctx, item.id, page), page, depth + 1) : ""}`;
        items.push(type === "to_do" ? `<li data-type="taskItem" data-checked="${!!data.checked}">${body}</li>` : `<li>${body}</li>`);
        j++;
      }
      out.push(type === "to_do" ? `<ul data-type="taskList">${items.join("")}</ul>` : type === "numbered_list_item" ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      i = j - 1;
      continue;
    }
    // Toggle headings stay toggle headings of their level (#1834), with
    // their content inside – as with the export (notion-html.ts).
    const heading = HEADING.exec(String(type));
    const headingData = heading ? fields(block[String(type)]) : {};
    if (heading && headingData.is_toggleable) {
      const level = Number(heading[1]);
      const inner = block.has_children && depth < MAX_DEPTH ? await blockChildren(ctx, block.id, page) : [];
      const content = await renderBlocks(ctx, inner, page, depth + 1);
      out.push(`<details data-heading="${level}"><summary>${esc(plain(headingData.rich_text))}</summary><div>${content || "<p></p>"}</div></details>`);
      continue;
    }
    out.push(await renderBlock(ctx, block, page, depth));
  }
  return out.join("");
}
// Notion's columns side by side (#1831). Flowplan has two or three in a row:
// more go into several rows, in their order (four: two and two).
function columnRows<T>(columns: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < columns.length; ) {
    const left = columns.length - i;
    const size = left === 4 || left === 2 ? 2 : Math.min(3, left);
    rows.push(columns.slice(i, i + size));
    i += size;
  }
  return rows;
}
/** A row's widths in whole percent within Flowplan's limits; null: equal. */
export function columnWidths(ratios: Value[]): number[] | null {
  const given = ratios.filter(isNumber).filter((r) => Number.isFinite(r) && r > 0);
  if (given.length < 2 || given.length < ratios.length) return null;
  const sum = given.reduce((a, b) => a + b, 0);
  const widths = given.map((r) => Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round((r * 100) / sum))));
  if (Math.max(...widths) - Math.min(...widths) <= 1) return null;
  // Rounded or raised to the minimum: the widest (or narrowest) gives.
  for (let rest = 100 - widths.reduce((a, b) => a + b, 0); rest !== 0; rest -= Math.sign(rest)) {
    const at = widths.indexOf(rest < 0 ? Math.max(...widths) : Math.min(...widths));
    widths[at] += Math.sign(rest);
  }
  return widths;
}
async function columnList(ctx: Context, block: Fields, page: string, depth: number) {
  const columns = (await blockChildren(ctx, block.id, page)).map(entry).filter((c) => c.type === "column");
  const parts: { html: string; ratio: Value }[] = [];
  ctx.inColumns = true;
  try {
    for (const column of columns)
      parts.push({
        html: column.has_children && depth + 1 < MAX_DEPTH ? await renderBlocks(ctx, await blockChildren(ctx, column.id, page), page, depth + 2) : "",
        ratio: fields(column.column).width_ratio,
      });
  } finally {
    ctx.inColumns = false;
  }
  return columnRows(parts)
    .map((row) => {
      if (row.length < 2) return row[0].html;
      const widths = columnWidths(row.map((c) => c.ratio));
      return `<div data-columns="true">${row.map((c, i) => `<div data-column="true"${widths ? ` data-width="${widths[i]}"` : ""}>${c.html || "<p></p>"}</div>`).join("")}</div>`;
    })
    .join("");
}
const colorBlock = (html: string, color: Value) => colored(html, notionColorName(isText(color) ? color : null));

async function renderBlock(ctx: Context, block: Fields, page: string, depth: number): Promise<string> {
  const type = block.type;
  const data = fields(block[String(type)]);
  const kids = async () => (block.has_children && depth < MAX_DEPTH ? await renderBlocks(ctx, await blockChildren(ctx, block.id, page), page, depth + 1) : "");
  const caption = (value: Fields) => plain(value?.caption).trim();
  const note = (kind: ReportKind, detail: string) => ctx.report.add(kind, detail, page);
  switch (type) {
    case "paragraph": {
      const text = richText(ctx, data.rich_text);
      return `<p>${colorBlock(text, data.color)}</p>${await kids()}`;
    }
    case "heading_1":
    case "heading_2":
    case "heading_3":
    case "heading_4": {
      const level = type.slice(-1);
      return `<h${level}>${colorBlock(richText(ctx, data.rich_text), data.color)}</h${level}>${await kids()}`;
    }
    case "toggle":
      return `<details><summary>${esc(plain(data.rich_text))}</summary><div>${(await kids()) || "<p></p>"}</div></details>`;
    case "quote":
      return `<blockquote><p>${richText(ctx, data.rich_text)}</p>${await kids()}</blockquote>`;
    case "callout": {
      const blockIcon = fields(data.icon);
      const icon = blockIcon.type === "emoji" ? calloutIcon(blockIcon.emoji) : null;
      const color = notionColorName(colorName(data.color));
      const own = (icon ? ` data-callout-icon="${esc(icon)}"` : "") + (color && color.color in CALLOUT_COLORS ? ` data-callout-color="${color.color}"` : "");
      return `<aside data-callout="note"${own}><p>${richText(ctx, data.rich_text)}</p>${await kids()}</aside>`;
    }
    case "code":
      return codeBlockHtml(plain(data.rich_text), isText(data.language) ? data.language.replace(/\s+/g, "") : null);
    case "equation":
      return `<div data-math="${esc(String(data.expression || ""))}"></div>`;
    case "divider":
      return "<hr>";
    case "table": {
      const rows = await blockChildren(ctx, block.id, page);
      const header = !!data.has_column_header,
        rowHeader = !!data.has_row_header;
      const body = rows
        .map(entry)
        .filter((r) => r.type === "table_row")
        .map((r, ri) => {
          const cells = repeated(fields(r.table_row).cells).map((cell, ci) => {
            const tag = (header && ri === 0) || (rowHeader && ci === 0) ? "th" : "td";
            return `<${tag}><p>${richText(ctx, cell)}</p></${tag}>`;
          });
          return `<tr>${cells.join("")}</tr>`;
        });
      return body.length ? `<table><tbody>${body.join("")}</tbody></table>` : "";
    }
    case "image": {
      const text = caption(data);
      if (data.type === "external") {
        const url = String(fields(data.external).url || "");
        return /^https:\/\//i.test(url) ? (text ? `<figure><img src="${esc(url)}" alt="${esc(text)}"><figcaption>${esc(text)}</figcaption></figure>` : `<img src="${esc(url)}">`) : "";
      }
      const file = await fileFor(ctx, page, data, ct("Bild", "Image"));
      if (!file || "external" in file) return text ? `<p>${esc(text)}</p>` : "";
      const image = `<img src="${fileRef(file.key)}" alt="${esc(text || file.name)}">`;
      return text ? `<figure>${image}<figcaption>${esc(text)}</figcaption></figure>` : image;
    }
    case "file":
    case "pdf":
    case "audio":
    case "video": {
      const file = await fileFor(ctx, page, data, ct("Datei", "File"));
      if (file && "external" in file) {
        const url = String(file.external || "");
        if (!/^https?:\/\//i.test(url)) return "";
        note("embed", `${type}: ${url.slice(0, 200)}`);
        return `<p><a href="${esc(url)}">${esc(caption(data) || url)}</a></p>`;
      }
      if (!file) return "";
      return `<div data-import-file="${fileRef(file.key)}" data-title="${esc(caption(data) || file.name)}"></div>`;
    }
    case "bookmark":
    case "embed":
    case "link_preview": {
      const url = String(data.url || "");
      if (!/^https?:\/\//i.test(url)) return "";
      note("embed", `${type}: ${url.slice(0, 200)}`);
      return `<p><a href="${esc(url)}">${esc(caption(data) || url)}</a></p>`;
    }
    case "child_page": {
      const id = bareId(block.id);
      const title = String(data.title || "").trim();
      ctx.titles.set(id, title);
      enqueue(ctx, id, "page", page);
      return `<p><a href="${pageRef(id)}">${esc(title || ct("Ohne Titel", "Untitled"))}</a></p>`;
    }
    case "child_database": {
      const id = bareId(block.id);
      ctx.titles.set(id, String(data.title || "").trim());
      enqueue(ctx, id, "database", page);
      const views = JSON.stringify([{ id: randomUUID(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] }]);
      return `<div data-linked-database="${randomUUID()}" data-linked-source="${esc(pageRef(id))}" data-linked-views="${esc(views)}" data-linked-version="1"></div>`;
    }
    case "link_to_page": {
      const id = bareId(data.page_id || data.database_id);
      if (!id) return "";
      return `<p><a href="${pageRef(id)}">${TITLE_MARK(id)}</a></p>`;
    }
    case "synced_block": {
      // The original shows its children; a copy those of the original.
      const original = bareId(fields(data.synced_from).block_id);
      if (!original) return await kids();
      if (depth >= MAX_DEPTH) return "";
      const blocks = await blockChildren(ctx, original, page);
      if (!blocks.length) {
        note("block", ct("Synchronisierter Block, dessen Original nicht geteilt ist", "Synced block whose original is not shared"));
        return "";
      }
      note("synced", ct("Inhalt des synchronisierten Blocks kopiert (er synchronisiert nicht mehr)", "Content of the synced block copied (it no longer syncs)"));
      return await renderBlocks(ctx, blocks, page, depth + 1);
    }
    case "column_list":
      // Flowplan has no columns inside columns: those one after the other.
      return ctx.inColumns || !block.has_children || depth >= MAX_DEPTH ? await kids() : await columnList(ctx, block, page, depth);
    case "column":
      return await kids();
    case "table_of_contents":
    case "breadcrumb":
      note("block", type === "breadcrumb" ? ct("Brotkrumen-Navigation", "Breadcrumb") : ct("Inhaltsverzeichnis", "Table of contents"));
      return "";
    default: {
      // A kind Flowplan does not know: its text stays as a paragraph (#1832).
      if (!type) note("block", "unsupported");
      else if (isText(type)) note("block", type);
      else throw new TypeError("Invalid Notion block type");
      const text = Array.isArray(data.rich_text) ? richText(ctx, data.rich_text) : "";
      return `${text ? `<p>${text}</p>` : ""}${await kids()}`;
    }
  }
}

function enqueue(ctx: Context, id: string, kind: "page" | "database", parent: string | null) {
  if (!id || ctx.seen.has(id)) return;
  if (ctx.seen.size >= ctx.limit) {
    ctx.warnings.add(`Mehr als ${ctx.limit} Seiten: weitere Seiten werden nicht übernommen (FLOWPLAN_IMPORT_MAX_DOCS).`);
    ctx.report.add("other", ct(`Mehr als ${ctx.limit} Seiten: weitere Seiten nicht übernommen`, `More than ${ctx.limit} pages: further pages not imported`), parent);
    return;
  }
  ctx.seen.add(id);
  ctx.queue.push({ id, kind, parent });
}

// A record's (or page's) properties: Flowplan's cells, by the database's
// field map.
type FieldPlan = { field: Field; notionId: string; notionName: string; notionType: Value; convert: (value: Fields) => Value; relation?: string; rollup?: Fields };
type DatabasePlan = { key: string; plans: FieldPlan[]; byNotionId: Map<string, FieldPlan> };

async function propertyItems(ctx: Context, page: Value, prop: Fields, propId: string) {
  // More than 25 relations: the property's own list.
  if (prop.type === "relation" && prop.has_more) {
    const items: z.JSONType[] = [];
    try {
      for await (const item of ctx.client.list("GET", `/pages/${String(page)}/properties/${encodeURIComponent(propId)}`)) items.push(item);
    } catch (error) {
      // The first 25 the record brought stay.
      if (!(error instanceof NotionRequestFailed) && !(error instanceof NotionMissing)) throw error;
      if (error instanceof NotionRequestFailed) {
        ctx.failures++;
        ctx.report.add("skipped", ct(`Verknüpfungen nur teilweise (die ersten 25): ${failureReason(error)}`, `Relations only in part (the first 25): ${failureReason(error)}`), bareId(page));
      }
      return prop;
    }
    return { ...prop, relation: items.map((i) => entry(i).relation).filter(Boolean) };
  }
  return prop;
}

function propertiesOf(item: Fields): Fields {
  const properties = item.properties;
  return Array.isArray(properties) || isText(properties) ? Object.fromEntries(Object.entries(properties)) : fields(properties);
}

function planDatabase(ctx: Context, key: string, database: Fields): DatabasePlan {
  const props = Object.entries(propertiesOf(database)).map(([name, value]): [string, Fields] => [name, entry(value)]);
  const names = new Map(props.map(([name, p]) => [String(p.id), name]));
  // The title first, then Notion's order.
  props.sort(([, a], [, b]) => (a.type === "title" ? -1 : b.type === "title" ? 1 : 0));
  const plans: FieldPlan[] = [];
  let n = 0;
  for (const [rawName, prop] of props) {
    const name = rawName.slice(0, 200);
    const fid = prop.type === "title" ? "title" : `n${++n}`;
    const plan = (field: Omit<Field, "id" | "name">, convert: FieldPlan["convert"], relation?: string): FieldPlan => ({
      field: { id: fid, name, ...field },
      notionId: String(prop.id),
      notionName: rawName,
      notionType: prop.type,
      convert,
      ...(!!relation && { relation }),
    });
    const options = (value: Value) => {
      const list = repeated(value).map(entry);
      const opts = list.map((o) => String(o.name || "").slice(0, 500)).filter(Boolean);
      const colors = Object.fromEntries(list.flatMap((o) => {
        const color = notionOptionColor(colorName(o.color));
        return color && o.name ? [[String(o.name).slice(0, 500), color]] : [];
      }));
      return { options: [...new Set(opts)], ...(Object.keys(colors).length > 0 && { optionColors: colors }) };
    };
    const approximate = (kind: "formula" | "rollup" | "property", detail: string) => {
      ctx.report.add(kind, detail, key);
      return plan({ type: "text" }, textCell);
    };
    switch (prop.type) {
      case "title":
        plans.push(plan({ type: "text" }, (v) => plain(v.title).slice(0, 1000)));
        break;
      case "rich_text":
        plans.push(plan({ type: "text" }, (v) => escapeInline(plain(v.rich_text).slice(0, 10000)) || null));
        break;
      case "number":
        plans.push(plan({ type: "number" }, (v) => (isNumber(v.number) ? v.number : null)));
        break;
      case "select":
      case "status": {
        const type = prop.type;
        plans.push(plan({ type: "select", ...options(fields(prop[type]).options) }, (v) => {
          const label = fields(v[type]).name;
          if (label == null) return null;
          if (!isText(label) && !Array.isArray(label)) throw new TypeError("Invalid Notion option name");
          return label.slice(0, 500) || null;
        }));
        break;
      }
      case "multi_select":
        plans.push(plan({ type: "multiselect", ...options(fields(prop.multi_select).options) }, (v) => repeated(v.multi_select).map((o) => String(entry(o).name).slice(0, 500))));
        break;
      case "date":
        plans.push(plan({ type: "date" }, (v) => notionApiDate(fields(v.date).start)));
        break;
      case "checkbox":
        plans.push(plan({ type: "checkbox" }, (v) => !!v.checkbox));
        break;
      case "url":
        plans.push(plan({ type: "url" }, (v) => (isText(v.url) ? v.url.slice(0, 2000) : null)));
        break;
      case "email":
        plans.push(plan({ type: "email" }, (v) => (isText(v.email) ? v.email.slice(0, 500) : null)));
        break;
      case "phone_number":
        plans.push(plan({ type: "phone" }, (v) => (isText(v.phone_number) ? v.phone_number.slice(0, 100) : null)));
        break;
      case "created_time":
        plans.push(plan({ type: "created_at" }, () => undefined));
        break;
      case "last_edited_time":
        plans.push(plan({ type: "updated_at" }, () => undefined));
        break;
      case "people":
      case "created_by":
      case "last_edited_by":
        // Decided once the records are read: person when all are members.
        plans.push(plan({ type: "person" }, () => undefined));
        break;
      case "relation": {
        const target = bareId(fields(prop.relation).database_id);
        plans.push(plan({ type: "relation", relationPage: pageRef(target) }, relationIds, target));
        break;
      }
      case "rollup":
        // Checked once every database is read (rollupPlan).
        plans.push(plan({ type: "rollup" }, (v) => propertyText(v)));
        break;
      case "formula": {
        const formula = notionFormula(String(fields(prop.formula).expression || ""), names);
        if (formula) plans.push(plan({ type: "formula", formula }, () => undefined));
        else plans.push(approximate("formula", ct(`Formel „${name}“: Werte als Text übernommen`, `Formula “${name}”: values kept as text`)));
        break;
      }
      case "files":
        plans.push(approximate("property", ct(`Dateien-Eigenschaft „${name}“: Dateinamen als Text`, `Files property “${name}”: file names as text`)));
        break;
      case "unique_id":
        plans.push(plan({ type: "text" }, (v) => propertyText(v) || null));
        break;
      default:
        plans.push(approximate("property", ct(`Eigenschaft „${name}“ (${String(prop.type).slice(0, 40)}) als Text`, `Property “${name}” (${String(prop.type).slice(0, 40)}) as text`)));
    }
  }
  // Rollup configuration kept for the check after reading.
  for (const p of plans) {
    const prop = props.find(([, v]) => String(v.id) === p.notionId)?.[1];
    if (p.notionType === "rollup" && prop) p.rollup = fields(prop.rollup);
  }
  return { key, plans, byNotionId: new Map(plans.map((p) => [p.notionId, p])) };
}

const notionApiDate = (value: Value) => {
  if (!isText(value)) return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(value);
  return m ? (m[2] && !/T00:00:00(\.000)?(Z|[+-]00:00)?$/.test(value) ? `${m[1]}T${m[2]}` : m[1]) : null;
};
function relationIds(value: Fields) {
  return repeated(value.relation).map((r) => bareId(entry(r).id));
}

function notionPeople(value: Fields, type: Value) {
  const people = type === "people" ? repeated(value.people) : [value[String(type)]];
  return people.filter(Boolean).map((person) => {
    const { name, person: details } = fields(person);
    const email = fields(details).email;
    return { name, email };
  });
}

function textCell(value: Fields) {
  const text = propertyText(value);
  if (!isText(text)) throw new TypeError("Invalid Notion property text");
  return escapeInline(text.slice(0, 10000)) || null;
}

// Any property value as text (formulas, rollups, files, unique ids).
function propertyText(value: Fields | undefined): z.JSONType {
  if (!value) return "";
  switch (value.type) {
    case "title":
    case "rich_text":
      return plain(value[value.type]);
    case "number":
      return isNumber(value.number) ? String(value.number) : "";
    case "select":
    case "status":
      return fields(value[value.type]).name || "";
    case "multi_select":
      return repeated(value.multi_select).map((o) => entry(o).name).join(", ");
    case "date": {
      const date = fields(value.date);
      return date.start ? [date.start, date.end].filter(Boolean).join(" → ") : "";
    }
    case "checkbox":
      return value.checkbox ? "✓" : "";
    case "url":
    case "email":
    case "phone_number":
      return value[value.type] || "";
    case "files":
      return repeated(value.files).map(entry).map((f) => f.name || fields(f.external).url || "").filter(Boolean).join(", ");
    case "people":
      return repeated(value.people).map(entry).map((p) => p.name || fields(p.person).email || "").filter(Boolean).join(", ");
    case "created_by":
    case "last_edited_by":
      return fields(value[value.type]).name || "";
    case "created_time":
    case "last_edited_time":
      return value[value.type] || "";
    case "unique_id": {
      const id = fields(value.unique_id);
      return id.number != null ? `${id.prefix ? `${String(id.prefix)}-` : ""}${String(id.number)}` : "";
    }
    case "formula": {
      const f = fields(value.formula);
      return f.type === "boolean" ? (f.boolean ? "✓" : "") : f.type === "date" ? fields(f.date).start || "" : f[String(f.type)] != null ? String(f[String(f.type)]) : "";
    }
    case "rollup": {
      const r = fields(value.rollup);
      if (r.type === "array") return repeated(r.array).map((item) => propertyText(fields(item))).filter(Boolean).join(", ");
      return r.type === "date" ? fields(r.date).start || "" : r[String(r.type)] != null ? String(r[String(r.type)]) : "";
    }
    case "relation":
      return relationIds(value).join(", ");
  }
  return "";
}

export type NotionImportOptions = NotionClientOptions & {
  member?: (person: { name?: string; email?: string }) => string | undefined;
  maxFileBytes?: number;
  tmpDir?: string;
};

// Reads the chosen pages and databases (ids from listNotionRoots) with
// everything below them into an import tree.
export async function parseNotionApi(token: string, chosen: { id: string; kind: "page" | "database" }[], options: NotionImportOptions = {}): Promise<ImportTree> {
  const tmp = options.tmpDir || resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "tmp", "imports", `notion-${randomUUID()}`);
  const ctx: Context = {
    client: notionClient(token, options),
    report: importReport(),
    files: new Map(),
    member: options.member || (() => undefined),
    maxFileBytes: options.maxFileBytes || 100 * 1048576,
    tmp,
    queue: [],
    seen: new Set(),
    titles: new Map(),
    warnings: new Set(),
    limit: maxImportPages(),
    pages: [],
    failures: 0,
  };
  try {
    for (const item of chosen) enqueue(ctx, bareId(item.id), item.kind, null);
    const databases: (DatabasePlan & { page: ImportPage; raw: NotionRow[] })[] = [];
    let done = 0;
    while (ctx.queue.length) {
      const item = ctx.queue.shift()!;
      done++;
      await jobProgress((0.85 * done) / (done + ctx.queue.length + 1));
      try {
        if (item.kind === "page") await readPage(ctx, item.id, item.parent);
        else {
          const db = await readDatabase(ctx, item.id, item.parent);
          if (db) databases.push(db);
        }
      } catch (error) {
        // readPage and readDatabase skip what Notion does not deliver; this
        // catches what may still come through.
        if (error instanceof NotionRequestFailed) {
          skip(ctx, item.kind, ctx.titles.get(item.id), error, item.parent);
          continue;
        }
        if (!(error instanceof NotionMissing)) throw error;
        ctx.report.add("other", ct("Eine Seite oder Datenbank ist nicht (mehr) mit der Integration geteilt", "A page or database is not (or no longer) shared with the integration"), item.parent);
      }
    }
    // Nothing came, and not because it is not shared: as good as Notion
    // not answering at all.
    if (!ctx.pages.length && ctx.lastFailure) throw notionFailure(ctx.lastFailure, "import");
    finishDatabases(ctx, databases);
    // Titles of link_to_page targets; links to what the import does not
    // bring keep their Notion address.
    const imported = new Set(ctx.pages.map((p) => p.key));
    const rows = new Set(ctx.pages.flatMap((p) => (p.database?.rows || []).map((r) => r.key!)));
    for (const p of ctx.pages) for (const r of p.database?.rows || []) ctx.titles.set(r.key!, String(r.cells.title || ""));
    for (const p of ctx.pages) ctx.titles.set(p.key, p.title);
    const fix = (html: string) =>
      html
        .replace(titlePattern, (_, id: string) => esc(ctx.titles.get(id) || ct("Seite in Notion", "Page in Notion")))
        .replace(/fp-import:\/\/page\/([0-9a-f]{32})/g, (all, id: string) => (imported.has(id) || rows.has(id) ? all : `https://www.notion.so/${id}`));
    for (const p of ctx.pages) {
      p.html = fix(p.html);
      for (const r of p.database?.rows || []) r.html = fix(r.html);
    }
    return {
      source: "notion",
      title: chosen.length === 1 ? ctx.pages[0]?.title || "Notion" : "Notion",
      pages: ctx.pages,
      files: ctx.files,
      warnings: [...ctx.warnings],
      report: ctx.report,
      close: () => rmSync(tmp, { recursive: true, force: true }),
    };
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}

// A page with its blocks; when Notion does not deliver the page or its
// blocks, it is left out (with what is below it) and reported.
async function readPage(ctx: Context, id: string, parent: string | null) {
  let page: NotionItem;
  let blocks: z.JSONType[];
  try {
    page = await ctx.client.call("GET", `/pages/${id}`);
  } catch (error) {
    if (error instanceof NotionRequestFailed) return skip(ctx, "page", ctx.titles.get(id), error, parent);
    throw error;
  }
  if (page.archived || page.in_trash) return;
  const key = bareId(page.id) || id;
  const title = titleOf(page).slice(0, 500) || ct("Ohne Titel", "Untitled");
  try {
    blocks = await blockChildren(ctx, id);
  } catch (error) {
    if (error instanceof NotionRequestFailed) return skip(ctx, "page", title, error, parent);
    throw error;
  }
  const entry: ImportPage = { key, parent, title, html: "", created: page.created_time, updated: page.last_edited_time };
  ctx.pages.push(entry);
  const icon = emojiIcon(page);
  if (icon) entry.icon = icon;
  if (page.cover) {
    const cover = await fileFor(ctx, key, page.cover, ct("Titelbild", "Cover"));
    if (cover && !("external" in cover)) entry.cover = cover.key;
  }
  entry.html = await renderBlocks(ctx, blocks, key);
}

// A database with its records; when Notion does not deliver its schema or
// its records, it is left out (with what is below it) and reported. A
// record whose text does not come stays without it.
async function readDatabase(ctx: Context, id: string, parent: string | null) {
  let database: NotionItem;
  try {
    database = await ctx.client.call("GET", `/databases/${id}`);
  } catch (error) {
    if (error instanceof NotionRequestFailed) {
      skip(ctx, "database", ctx.titles.get(id), error, parent);
      return null;
    }
    throw error;
  }
  if (database.archived || database.in_trash) return null;
  const key = bareId(database.id) || id;
  const title = titleOf(database).slice(0, 500) || ctx.titles.get(key) || ct("Ohne Titel", "Untitled");
  const plan = planDatabase(ctx, key, database);
  const page: ImportPage = { key, parent, title, html: "", kind: "database", database: { fields: [], views: [], rows: [] } };
  const icon = emojiIcon(database);
  if (icon) page.icon = icon;
  ctx.pages.push(page);
  const raw: NotionRow[] = [];
  let skipped = 0;
  try {
    await readRecords(ctx, id, key, raw, () => skipped++);
  } catch (error) {
    if (!(error instanceof NotionRequestFailed)) throw error;
    // Without its records: the database and what was found below them go.
    ctx.pages.splice(ctx.pages.indexOf(page), 1);
    const below = new Set([key, ...raw.map((r) => bareId(r.id))]);
    ctx.queue = ctx.queue.filter((q) => !below.has(q.parent || ""));
    skip(ctx, "records", title, error, parent);
    return null;
  }
  if (skipped) ctx.warnings.add(`Maximal ${MAX_IMPORT_ROWS} Einträge je Tabelle.`);
  return { ...plan, page, raw };
}

type NotionRow = NotionItem & { __html: string };

async function readRecords(ctx: Context, id: string, key: string, raw: NotionRow[], skipped: () => void) {
  for await (const result of ctx.client.list("POST", `/databases/${id}/query`, {})) {
    if (raw.length >= MAX_IMPORT_ROWS) {
      skipped();
      continue;
    }
    const row = entry(result);
    if (row.archived || row.in_trash) continue;
    const rowKey = bareId(row.id);
    // Properties with more than 25 relations come in full from their own list.
    const properties = propertiesOf(row);
    for (const [name, item] of Object.entries(properties)) {
      const value = fields(item);
      if (value.type === "relation" && value.has_more) properties[name] = await propertyItems(ctx, row.id, value, String(value.id));
    }
    // The record's text; sub-pages of a record go below the database.
    const html = await renderBlocks(ctx, await blockChildren(ctx, row.id, rowKey), rowKey);
    raw.push({ ...row, properties, __html: html });
    for (const p of ctx.pages) if (p.parent === rowKey) p.parent = key;
    for (const q of ctx.queue) if (q.parent === rowKey) q.parent = key;
  }
}

// Once every database is read: relations to imported databases, rollups
// whose relation and property came along, people who are members; then
// the records' cells.
function finishDatabases(ctx: Context, databases: (DatabasePlan & { page: ImportPage; raw: NotionRow[] })[]) {
  const byKey = new Map(databases.map((d) => [d.key, d]));
  const rowsOf = new Map(databases.map((d) => [d.key, new Set(d.raw.map((r) => bareId(r.id)))]));
  for (const db of databases) {
    const importedFields: Field[] = [];
    const convertors: { plan: FieldPlan; to: (value: Fields, row: NotionRow) => Value }[] = [];
    for (const plan of db.plans) {
      const name = plan.field.name;
      const textPlan = (kind: ReportKind, detail: string) => {
        ctx.report.add(kind, detail, db.key);
        importedFields.push({ ...plan.field, type: "text", relationPage: undefined });
        convertors.push({ plan, to: textCell });
      };
      if (plan.field.type === "relation") {
        const target = plan.relation || "";
        if (!byKey.has(target)) {
          // Its database is not part of the import: the records' ids as Notion links.
          ctx.report.add("relation", ct(`„${name}“ verknüpft eine Datenbank, die nicht importiert wird`, `“${name}” relates to a database that is not imported`), db.key);
          importedFields.push({ id: plan.field.id, name, type: "text" });
          convertors.push({ plan, to: (value) => relationIds(value).map((id) => `https://www.notion.so/${id}`).join(", ") || null });
          continue;
        }
        importedFields.push(plan.field);
        convertors.push({
          plan,
          to: (value, row) => {
            const ids = relationIds(value);
            const known = ids.filter((rid) => rowsOf.get(target)!.has(rid));
            if (known.length < ids.length)
              ctx.report.add("relation", ct(`„${name}“: ${ids.length - known.length} verknüpfte Einträge sind nicht Teil des Imports`, `“${name}”: ${ids.length - known.length} related records are not part of the import`), bareId(row.id));
            return known.map((rid) => pageRef(rid));
          },
        });
        continue;
      }
      if (plan.field.type === "rollup") {
        const config = plan.rollup || {};
        const relation = db.plans.find((p) => p.field.type === "relation" && (p.notionId === String(config.relation_property_id) || p.notionName === config.relation_property_name));
        const targetDb = relation?.relation ? byKey.get(relation.relation) : undefined;
        const targetField = targetDb?.plans.find((p) => p.notionId === String(config.rollup_property_id) || p.notionName === config.rollup_property_name);
        const aggregate = ROLLUP_FUNCTIONS[String(config.function)];
        if (relation && targetDb && targetField && aggregate) {
          importedFields.push({ id: plan.field.id, name, type: "rollup", relationField: relation.field.id, rollupField: targetField.field.id, aggregate });
          convertors.push({ plan, to: () => undefined });
        } else textPlan("rollup", ct(`Rollup „${name}“: Werte als Text übernommen`, `Rollup “${name}”: values kept as text`));
        continue;
      }
      if (plan.field.type === "person") {
        const people = (value: Fields) => notionPeople(value, plan.notionType);
        const all = db.raw.flatMap((row) => people(fields(propertiesOf(row)[plan.notionName])));
        if (all.every((p) => ctx.member(p))) {
          const ids = (value: Fields) => [...new Set(people(value).map((p) => ctx.member(p)!))];
          // Several people in a record: "Mehrere Personen" on (#535); else one id.
          const field: Field = db.raw.some((row) => ids(fields(propertiesOf(row)[plan.notionName])).length > 1) ? { ...plan.field, multiPerson: true } : plan.field;
          importedFields.push(field);
          convertors.push({ plan, to: (value) => personCell(field, ids(value)) });
        } else textPlan("property", ct(`Personen in „${name}“ sind keine Mitglieder des Arbeitsbereichs: als Text`, `People in “${name}” are no members of the workspace: as text`));
        continue;
      }
      importedFields.push(plan.field);
      convertors.push({ plan, to: (value) => plan.convert(value) });
    }
    db.page.database = {
      fields: importedFields,
      views: [{ id: randomUUID(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] }],
      rows: db.raw.map((row) => {
        const cells: Record<string, z.JSONType> = {};
        const properties = propertiesOf(row);
        for (const { plan, to } of convertors) {
          const value = properties[plan.notionName] ?? Object.values(properties).find((v) => String(fields(v).id) === plan.notionId);
          const cell = to(fields(value), row);
          if (cell !== undefined) cells[plan.field.id] = cell;
        }
        if (!isText(cells.title)) cells.title = "";
        return {
          cells,
          html: row.__html || "",
          key: bareId(row.id),
          created: row.created_time,
          updated: row.last_edited_time,
          ...(!!emojiIcon(row) && { icon: emojiIcon(row) }),
        };
      }),
    };
  }
}
