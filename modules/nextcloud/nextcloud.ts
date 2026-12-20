// Nextcloud embeds (#1274, #1095): a public share link of a Nextcloud server
// the administrators listed (instance setting nextcloudServers, Settings →
// Instance → Extensions & domains) shows a card in documents; on "Load from
// Nextcloud" this server fetches the file and the browser shows it in
// Flowplan's own viewers (PDF, picture, Office, text). No frame of
// Nextcloud, nothing contacts Nextcloud before someone loads.
//
// The fetch uses Nextcloud's public WebDAV endpoint, <server>/public.php/webdav,
// with the share token as the user name and the share's password (or none) as
// the password: it serves a shared file (the endpoint's root) and a file in a
// shared folder (its path below the root) alike, answers a password-protected
// share without a browser session, and gives name, size and type with one
// PROPFIND before the download (GET).
//
// Guards, as for every outside request (modules/platform/safe-fetch.ts): HTTPS only, the
// address resolved, checked and pinned (internal addresses only with
// NEXTCLOUD_ALLOW_PRIVATE=true, like ISSUE_SYNC_ALLOW_PRIVATE), no
// redirects at all, no cookies sent or kept, a size cap (50 MB or the
// instance's upload limit if lower) checked before and while reading, a
// timeout per pause and for the whole exchange, the type taken from the
// file's first bytes (never from Nextcloud's header), rate limits per person
// or link and per server. Only someone who may read the page the embed is on
// (or edit it: they could add it) can load; on links and publications only
// embeds on the link's pages.
//
// The password goes to Nextcloud for this one fetch and is never stored or
// logged. The file is kept in memory for a short while (FILE_TTL) under a
// random id for the person or link that loaded it, so the viewers can read
// it; never stored as a page file. Another instance of a cluster does not
// have it: the card then asks to load again.
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { isIP } from "node:net";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { all, one } from "@/modules/platform/db";
import { ct } from "@/modules/platform/content-locale";
import { allow } from "@/modules/platform/action-limits";
import { pinnedLookup } from "@/modules/platform/safe-fetch";
import { privateAddress } from "@/modules/platform/ip-address";
import { securityEvent } from "@/modules/auth/security-events";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { MAX_NEXTCLOUD_SERVERS, nextcloudServerOf, nextcloudShareOf, nextcloudViewOf, type NextcloudShare, type NextcloudView } from "./nextcloud-links";
import type { Identity } from "@/modules/shared/types";

const MB = 1024 * 1024;
export const NEXTCLOUD_MAX_BYTES = 50 * MB;
const FILE_TTL = 15 * 60_000;
const CACHE_BYTES = 256 * MB;
const CACHE_ENTRIES = 64;
const MINUTES_10 = 10 * 60_000;

export const nextcloudAllowPrivate = () => process.env.NEXTCLOUD_ALLOW_PRIVATE === "true";

// What went wrong, for the card: `code` picks its message.
export type NextcloudCode = "off" | "password" | "wrong-password" | "no-download" | "missing" | "folder" | "too-large" | "failed" | "expired";
export class NextcloudError extends HttpError {
  constructor(
    status: number,
    public code: NextcloudCode,
    message: string,
  ) {
    super(status, message);
  }
}
const failed = () => new NextcloudError(502, "failed", ct("Nextcloud hat nicht geantwortet. Versuche es später noch einmal.", "Nextcloud did not answer. Try again later."));

// ---- The administrators' list -------------------------------------------

const isLocalName = (host: string) => host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal");
// Settings → Instance → Extensions & domains: the list as saved, normalised,
// or a 400 that names the entry. Internal addresses (private IP addresses,
// localhost) only with NEXTCLOUD_ALLOW_PRIVATE=true; a name that resolves
// to one is refused when it is fetched.
export function checkedNextcloudServers(input: unknown, allowPrivate = nextcloudAllowPrivate()): string[] {
  const list = z.array(z.string().max(300)).max(MAX_NEXTCLOUD_SERVERS, ct(`Höchstens ${MAX_NEXTCLOUD_SERVERS} Nextcloud-Server.`, `At most ${MAX_NEXTCLOUD_SERVERS} Nextcloud servers.`)).parse(input);
  const out: string[] = [];
  for (const raw of list.map((entry) => entry.trim()).filter(Boolean)) {
    const server = nextcloudServerOf(raw);
    if (!server) throw new HttpError(400, ct(`„${raw}“ ist keine HTTPS-Adresse eines Nextcloud-Servers (ohne Zugangsdaten).`, `“${raw}” is not the HTTPS address of a Nextcloud server (without credentials).`));
    const host = new URL(server).hostname;
    if (!allowPrivate && ((isIP(host) && privateAddress(host)) || isLocalName(host))) {
      securityEvent("blocked.ssrf", { detail: host });
      throw new HttpError(400, ct(`„${raw}“ ist eine interne Adresse. Interne Server erlaubt NEXTCLOUD_ALLOW_PRIVATE=true.`, `“${raw}” is an internal address. NEXTCLOUD_ALLOW_PRIVATE=true allows internal servers.`));
    }
    if (!out.includes(server)) out.push(server);
  }
  return out;
}

// ---- Who may load --------------------------------------------------------

// The Nextcloud embeds stored in a document's HTML.
export function embedsIn(html: string) {
  const out = new Set<string>();
  for (const m of html.matchAll(/data-nextcloud-embed="([^"]{1,3000})"/g)) out.add(m[1].replace(/&amp;/g, "&"));
  return out;
}
const notOnPage = () => new HttpError(404, ct("Diese Einbettung steht auf keiner Seite, die du lesen darfst.", "This embed is not on a page you may read."));
const canWrite = (check: () => Promise<unknown>) => check().then(
  () => true,
  () => false,
);
// Signed in: the page (or record) must be readable; its saved document must
// show the link – or the person may edit it (a link just pasted, not saved yet).
async function userMayLoad(user: Identity, pageId: string, rowId: string | undefined, url: string) {
  const { requirePage } = await import("@/modules/workspaces/permissions");
  const { requireUnlocked } = await import("@/modules/workspaces/page-lock-check");
  if (rowId) {
    const { requireRow } = await import("@/modules/record-access/require-row");
    await requireRow(user, pageId, rowId);
    if (await canWrite(() => requireRow(user, pageId, rowId, true))) return;
    const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rowId))?.html || "";
    if (!embedsIn(html).has(url)) throw notOnPage();
    return;
  }
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  if (await canWrite(() => requirePage(user, pageId, true))) return;
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))?.html || "";
  if (!embedsIn(html).has(url)) throw notOnPage();
}
// Through a link or a publication: a page of the link (its document or a
// record that is not private), or the shared record, must show it.
async function shareMayLoad(token: string, url: string) {
  const { publicTree } = await import("@/modules/publishing/publication");
  const { recordScope, recordSharePages } = await import("@/modules/publishing/record-share");
  const record = await recordScope(token);
  let pages: { id: string }[];
  if (record) {
    const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", record.row.id))?.html || "";
    if (embedsIn(html).has(url)) return;
    pages = await recordSharePages(record);
  } else pages = (await publicTree(token)).pages;
  for (const page of pages.slice(0, 500)) {
    const own = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html || "";
    if (embedsIn(own).has(url)) return;
    const rows = await all<{ html: string }>("SELECT d.html FROM row_documents d JOIN rows r ON r.id=d.row_id WHERE r.page_id=? AND r.access!='private' AND d.html LIKE ?", page.id, "%data-nextcloud-embed%");
    if (rows.some((r) => embedsIn(r.html).has(url))) return;
  }
  throw notOnPage();
}

// ---- The fetch -----------------------------------------------------------

// Only for the tests: a local mock in place of the listed server, and
// shorter timeouts.
export type NextcloudDeps = { rewrite?: (url: string) => string; allowPrivate?: boolean; timeout?: number; total?: number; maxBytes?: number };
type Answer = { status: number; headers: Record<string, string>; data: Buffer };

class TooLarge extends Error {}
// One request to the Nextcloud server: pinned address, no redirects, no
// cookies, at most `maxBytes`, `timeout` per pause and `total` for all.
export function davRequest(raw: string, method: "PROPFIND" | "GET", headers: Record<string, string>, body: string, { maxBytes, allowPrivate, timeout, total }: { maxBytes: number; allowPrivate: boolean; timeout: number; total: number }) {
  return new Promise<Answer>((resolve, reject) => {
    const url = new URL(raw);
    if (url.protocol !== "https:" && !(allowPrivate && url.protocol === "http:")) return reject(new Error("https only"));
    if (url.username || url.password) return reject(new Error("no credentials in the address"));
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!allowPrivate && isIP(host) && privateAddress(host)) {
      securityEvent("blocked.ssrf", { detail: host });
      return reject(new Error("internal address"));
    }
    const request = url.protocol === "http:" ? httpRequest : httpsRequest;
    const req = request(
      url,
      {
        method,
        timeout,
        headers: { "user-agent": "Flowplan-Nextcloud/1.0", ...headers, "content-length": String(Buffer.byteLength(body)) },
        lookup: pinnedLookup(allowPrivate) as never,
        agent: false,
      },
      (res) => {
        const status = res.statusCode || 0;
        const flat = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v ?? "")]));
        // A redirect is not followed (another host, a sign-in page).
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, headers: flat, data: Buffer.alloc(0) });
        }
        // Too large: refused at once, the connection dropped.
        const over = () => {
          reject(new TooLarge());
          req.destroy();
        };
        const declared = Number(flat["content-length"]);
        if (status < 300 && Number.isFinite(declared) && declared > maxBytes) return over();
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) return over();
          chunks.push(chunk);
        });
        res.on("end", () => (size > maxBytes ? over() : resolve({ status, headers: flat, data: Buffer.concat(chunks) })));
        res.on("error", reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("timeout")), total);
    timer.unref?.();
    req.on("close", () => clearTimeout(timer));
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(body);
  });
}

const segments = (path: string) =>
  path
    .split("/")
    .filter(Boolean)
    .map((p) => encodeURIComponent(p))
    .join("/");
// The address of the shared file in the public WebDAV endpoint.
export function davUrl(share: Pick<NextcloudShare, "server" | "path" | "file">) {
  const inside = share.file ? `/${[segments(share.path), encodeURIComponent(share.file)].filter(Boolean).join("/")}` : "/";
  return `${share.server}/public.php/webdav${inside}`;
}
const PROPFIND = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:getcontentlength/><d:getcontenttype/><d:resourcetype/></d:prop></d:propfind>`;
// The first response of a PROPFIND answer: name, size, folder or file.
export function davInfo(xml: string) {
  const first = /<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/.exec(xml)?.[0] ?? xml;
  const value = (tag: string) => new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([^<]*)<`).exec(first)?.[1]?.trim() ?? "";
  const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, "&");
  const size = Number(value("getcontentlength"));
  return {
    name: decode(value("displayname")).slice(0, 255),
    size: Number.isFinite(size) && value("getcontentlength") !== "" ? size : null,
    folder: /<(?:[\w-]+:)?collection\s*\/?>/.test(/<(?:[\w-]+:)?resourcetype\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?resourcetype>/.exec(first)?.[1] ?? ""),
  };
}

// The type by the first bytes; Nextcloud's own header is not trusted.
export function sniffType(data: Buffer): string {
  const start = (text: string) => data.subarray(0, text.length).toString("latin1") === text;
  if (start("%PDF-")) return "application/pdf";
  if (data[0] === 0x89 && start("\x89PNG")) return "image/png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (start("GIF8")) return "image/gif";
  if (start("RIFF") && data.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (start("PK\x03\x04")) return "application/zip";
  const head = data.subarray(0, 64 * 1024);
  if (!head.includes(0)) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(data.length > head.length ? head.subarray(0, head.length - 4) : head);
      return "text/plain";
    } catch {}
  }
  return "application/octet-stream";
}

// A share's password is never answered with 401: the app reads a 401 from
// /api/ as an ended session and goes to the sign-in page (modules/ui/ui/ui.tsx
// endedSession); `code` tells the card what to ask.
function answerFailure(status: number, withPassword: boolean): never {
  if (status === 401)
    throw withPassword
      ? new NextcloudError(403, "wrong-password", ct("Das Passwort stimmt nicht.", "The password is wrong."))
      : new NextcloudError(403, "password", ct("Diese Freigabe ist mit einem Passwort geschützt.", "This share is protected by a password."));
  if (status === 403) throw new NextcloudError(403, "no-download", ct("Diese Freigabe erlaubt kein Herunterladen.", "This share does not allow downloads."));
  if (status === 404 || status === 410) throw new NextcloudError(404, "missing", ct("Die Freigabe gibt es nicht mehr: abgelaufen oder entfernt.", "The share no longer exists: it expired or was removed."));
  throw failed();
}
const tooLarge = (max: number) => new NextcloudError(413, "too-large", ct(`Die Datei ist zu groß (höchstens ${Math.round(max / MB)} MB).`, `The file is too large (at most ${Math.round(max / MB)} MB).`));

export type LoadedNextcloud = { name: string; size: number; mime: string; view: NextcloudView; data: Buffer };
// Name, size and content of the shared file.
export async function fetchShareFile(share: NextcloudShare, password: string, deps: NextcloudDeps = {}): Promise<LoadedNextcloud> {
  const settings = await instanceSettings();
  const max = Math.min(deps.maxBytes ?? NEXTCLOUD_MAX_BYTES, settings.maxUploadMb * MB);
  const options = { allowPrivate: deps.allowPrivate ?? nextcloudAllowPrivate(), timeout: deps.timeout ?? 10_000, total: deps.total ?? 30_000 };
  const address = (deps.rewrite ?? ((u: string) => u))(davUrl(share));
  const auth = { authorization: `Basic ${Buffer.from(`${share.token}:${password}`).toString("base64")}`, "x-requested-with": "XMLHttpRequest" };
  const ask = async (method: "PROPFIND" | "GET", headers: Record<string, string>, body: string, maxBytes: number) => {
    try {
      return await davRequest(address, method, { ...auth, ...headers }, body, { ...options, maxBytes });
    } catch (error) {
      if (error instanceof TooLarge) throw tooLarge(max);
      throw failed();
    }
  };
  const found = await ask("PROPFIND", { depth: "0", "content-type": "application/xml; charset=utf-8", accept: "application/xml" }, PROPFIND, 256 * 1024);
  if (found.status !== 207) answerFailure(found.status, !!password);
  const info = davInfo(found.data.toString("utf8"));
  if (info.folder) throw new NextcloudError(415, "folder", ct("Das ist ein Ordner. Flowplan zeigt einzelne Dateien; verlinke eine Datei daraus.", "This is a folder. Flowplan shows single files; link a file inside it."));
  if (info.size !== null && info.size > max) throw tooLarge(max);
  const got = await ask("GET", { accept: "*/*" }, "", max);
  if (got.status !== 200) answerFailure(got.status, !!password);
  const name = (share.file || info.name || "Nextcloud").slice(0, 255);
  const mime = sniffType(got.data);
  return { name, size: got.data.length, mime, view: nextcloudViewOf(name, mime), data: got.data };
}

// ---- Kept for the viewers ------------------------------------------------

type Kept = { owner: string; name: string; mime: string; data: Buffer; at: number };
const holder = globalThis as { flowplanNextcloudFiles?: Map<string, Kept> };
const kept = (holder.flowplanNextcloudFiles ??= new Map());
function keep(entry: Kept) {
  const now = Date.now();
  for (const [key, value] of kept) if (now - value.at > FILE_TTL) kept.delete(key);
  const id = randomBytes(16).toString("hex");
  kept.set(id, entry);
  let bytes = 0;
  for (const value of kept.values()) bytes += value.data.length;
  for (const [key, value] of kept) {
    if (kept.size <= CACHE_ENTRIES && bytes <= CACHE_BYTES) break;
    if (key === id) continue;
    kept.delete(key);
    bytes -= value.data.length;
  }
  return id;
}
// The kept file for `owner` (the person or link that loaded it), or a 410
// that asks to load it again.
export function keptNextcloudFile(owner: string, id: string) {
  const entry = /^[0-9a-f]{32}$/.test(id) ? kept.get(id) : undefined;
  if (!entry || entry.owner !== owner || Date.now() - entry.at > FILE_TTL)
    throw new NextcloudError(410, "expired", ct("Die geladene Datei ist abgelaufen. Lade sie noch einmal.", "The loaded file has expired. Load it again."));
  return entry;
}
// For tests: what is kept (never the password).
export const keptNextcloudEntries = () => [...kept.values()];

const asciiName = (name: string) => name.replace(/[^\x20-\x7e]|["\\]/g, "_");
// GET …/nextcloud/<id>: the bytes, never run by the browser.
export function nextcloudFileResponse(entry: Kept, method = "GET") {
  return new Response(method === "HEAD" ? null : new Uint8Array(entry.data), {
    headers: {
      "Content-Type": entry.mime === "text/plain" ? "text/plain; charset=utf-8" : entry.mime,
      "Content-Length": String(entry.data.length),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": `${entry.mime.startsWith("image/") || entry.mime === "application/pdf" || entry.mime === "text/plain" ? "inline" : "attachment"}; filename="${asciiName(entry.name)}"; filename*=UTF-8''${encodeURIComponent(entry.name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

// ---- Loading -------------------------------------------------------------

const inputSchema = z.object({
  url: z.string().min(10).max(3000),
  // Sent to Nextcloud for this fetch only; never stored.
  password: z.string().max(200).optional(),
  pageId: z.uuid().optional(),
  rowId: z.uuid().optional(),
});
export type NextcloudOpened = { src: string | null; name: string; size: number; mime: string; view: NextcloudView };

async function load(owner: string, url: string, password: string, srcOf: (id: string) => string, deps: NextcloudDeps): Promise<NextcloudOpened> {
  const share = nextcloudShareOf(url, (await instanceSettings()).nextcloudServers);
  if (!share || share.url !== url)
    throw new NextcloudError(400, "off", ct("Nextcloud-Einbettungen von diesem Server sind hier nicht freigegeben.", "Nextcloud embeds from this server are not allowed here."));
  if (!allow(`nextcloud-server:${share.server}`, 300, MINUTES_10)) throw new HttpError(429, ct("Zu viele Abrufe bei diesem Nextcloud-Server. Bitte warte ein paar Minuten.", "Too many requests to this Nextcloud server. Please wait a few minutes."));
  const file = await fetchShareFile(share, password, deps);
  const info = { name: file.name, size: file.size, mime: file.mime, view: file.view };
  // A type no viewer shows: only its name, size and type.
  if (file.view === "other") return { src: null, ...info };
  return { src: srcOf(keep({ owner, name: file.name, mime: file.mime, data: file.data, at: Date.now() })), ...info };
}
const tooMany = () => new HttpError(429, ct("Zu viele Abrufe von Nextcloud in kurzer Zeit. Bitte warte ein paar Minuten.", "Too many Nextcloud loads in a short time. Please wait a few minutes."));

// POST /api/nextcloud { pageId, rowId?, url, password? }.
export async function openNextcloudForUser(user: Identity, input: unknown, deps: NextcloudDeps = {}) {
  if (user.demo) throw new HttpError(403, ct("In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.", "Not available in the demo. Sign up to use it."));
  const { url, password = "", pageId, rowId } = inputSchema.parse(input);
  if (!pageId) throw notOnPage();
  await userMayLoad(user, pageId, rowId, url);
  if (!allow(`nextcloud-user:${user.id}`, 40, MINUTES_10)) throw tooMany();
  return await load(`user:${user.id}`, url, password, (id) => `/api/nextcloud/${id}`, deps);
}
// POST /api/share/<token>/nextcloud { url, password? } – inside
// withShareRequest (a link's password, modules/publishing/share-access.ts).
export async function openNextcloudForShare(token: string, input: unknown, deps: NextcloudDeps = {}) {
  const { url, password = "" } = inputSchema.parse(input);
  await shareMayLoad(token, url);
  if (!allow(`nextcloud-share:${token}`, 60, MINUTES_10)) throw tooMany();
  return await load(`share:${token}`, url, password, (id) => `/api/share/${token}/nextcloud/${id}`, deps);
}
