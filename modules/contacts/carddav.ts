// CardDAV (RFC 6352) for contacts databases, read-only: a contacts
// database becomes an address book in Apple Contacts, Thunderbird or DAVx⁵.
// Like CalDAV (modules/calendar/caldav.ts) each person creates an access per database;
// the password is shown once (or only exists inside the iOS configuration
// profile) and only its hash is stored. Every request checks again that the
// person may read the database; records and properties follow their
// permissions (record access, field-level read rules).
//
// Discovery: /.well-known/carddav → /api/carddav/ (current-user-principal),
// /api/carddav/principal/ (addressbook-home-set), /api/carddav/addressbooks/
// and the address book /api/carddav/addressbooks/<access>/ with one
// <record>.vcf per contact (vCard 3.0, which every client reads).
//
// Served from proxy.ts, because route handlers do not accept PROPFIND and
// REPORT. Writing (PUT, DELETE) answers 403: changes are made in Flowplan.
import { z } from "zod";
import { serverError } from "@/modules/platform/request-context";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, lte, sql } from "drizzle-orm";
import { id, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { carddavAccessesTable } from "@/modules/platform/db-schema/carddav-accesses";
import { carddavProfileLinksTable } from "@/modules/platform/db-schema/carddav-profile-links";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { isContactsDatabase, requireContactsPage } from "./contacts";
import { contactsAsVCards, readableContactRows } from "./contacts-io";
import { serializeVCard } from "./vcard";
import { translate } from "@/modules/i18n/i18n";
import { userLocale } from "@/modules/platform/user-locale";
import type { Identity, Page, Row } from "@/modules/shared/types";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const BASE = "/api/carddav";
const LINK_MS = 10 * 60_000;

/* ---------- Accesses ---------- */

function refuse(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
}
const ofPerson = (userId: string, pageId: string) => and(eq(carddavAccessesTable.user_id, userId), eq(carddavAccessesTable.page_id, pageId));
async function newAccess(userId: string, pageId: string) {
  const password = randomBytes(18).toString("base64url");
  const access = id();
  await orm.insert(carddavAccessesTable).values({ id: access, user_id: userId, page_id: pageId, token_hash: hash(password), created_at: Date.now() });
  return { access, password };
}
// A new access (earlier ones of this person for this database end).
export async function createCardDavAccess(user: Identity, pageId: string) {
  refuse(user);
  const page = await requireContactsPage(user, pageId);
  await orm.delete(carddavAccessesTable).where(ofPerson(user.id, page.id));
  const { access, password } = await newAccess(user.id, page.id);
  return {
    server: `${appUrl()}${BASE}/`,
    addressBook: `${appUrl()}${BASE}/addressbooks/${access}/`,
    username: user.email || user.name,
    password,
  };
}
export async function revokeCardDavAccess(user: Identity, pageId: string) {
  await orm.delete(carddavAccessesTable).where(ofPerson(user.id, pageId));
}
export async function hasCardDavAccess(user: Identity, pageId: string) {
  return !!(await orm.select({ one: sql`1` }).from(carddavAccessesTable).where(ofPerson(user.id, pageId)).limit(1)).length;
}

/* ---------- iPhone, iPad and Mac: a configuration profile ---------- */

// A link that downloads the profile once, within ten minutes (Safari has no
// session); the access is only made when the profile is downloaded.
export async function createCardDavProfileLink(user: Identity, pageId: string, now = Date.now()) {
  refuse(user);
  const page = await requireContactsPage(user, pageId);
  await orm.delete(carddavProfileLinksTable).where(lte(carddavProfileLinksTable.expires, now));
  const token = randomBytes(24).toString("base64url");
  await orm.insert(carddavProfileLinksTable).values({ token_hash: hash(token), user_id: user.id, page_id: page.id, expires: now + LINK_MS });
  return { url: `${appUrl()}/api/contacts?profile=${token}`, expires: now + LINK_MS };
}
const plist = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isPlistNumber = (value: string | number): value is number => z.util.getParsedType(value) === "number" || Number.isNaN(value);
function entry(key: string, value: string | number | boolean) {
  const tag = `<key>${key}</key>`;
  if (value === true || value === false) return tag + (value ? "<true/>" : "<false/>");
  return tag + (isPlistNumber(value) ? `<integer>${value}</integer>` : `<string>${plist(value)}</string>`);
}
export async function redeemCardDavProfileLink(token: string, now = Date.now()) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const [link] = await orm.select().from(carddavProfileLinksTable).where(eq(carddavProfileLinksTable.token_hash, hash(token))).limit(1);
  if (!link || !(await changes(orm.delete(carddavProfileLinksTable).where(eq(carddavProfileLinksTable.token_hash, link.token_hash)))) || link.expires <= now) return null;
  const owner = await account(link.user_id, link.page_id);
  if (!owner) return null;
  const { user, page } = owner;
  const say = translate(await userLocale(user.id));
  const base = new URL(appUrl());
  const ssl = base.protocol === "https:";
  const { access, password } = await newAccess(user.id, page.id);
  const name = page.title || say("Kontakte", "Contacts");
  const account_ = `<dict>${[
    entry("CardDAVAccountDescription", `K-Note – ${name}`),
    entry("CardDAVHostName", base.hostname),
    entry("CardDAVPort", Number(base.port) || (ssl ? 443 : 80)),
    entry("CardDAVPrincipalURL", `${base.origin}${BASE}/principal/`),
    entry("CardDAVUseSSL", ssl),
    entry("CardDAVUsername", user.email || user.name),
    entry("CardDAVPassword", password),
    entry("PayloadDescription", say("Richtet ein K-Note-Adressbuch mit CardDAV ein.", "Sets up a K-Note address book with CardDAV.")),
    entry("PayloadDisplayName", name),
    entry("PayloadIdentifier", `org.flowplan.carddav.${base.hostname}.${access}`),
    entry("PayloadType", "com.apple.carddav.account"),
    entry("PayloadUUID", randomUUID().toUpperCase()),
    entry("PayloadVersion", 1),
  ].join("")}</dict>`;
  const body = [
    `<key>PayloadContent</key><array>${account_}</array>`,
    entry("PayloadDescription", say("Deine K-Note-Kontakte in Apple Kontakte (nur lesen).", "Your K-Note contacts in Apple Contacts (read-only).")),
    entry("PayloadDisplayName", say(`K-Note-Kontakte (${name})`, `K-Note contacts (${name})`)),
    entry("PayloadIdentifier", `org.flowplan.carddav.${base.hostname}.${hash(`${user.id}|${page.id}`).slice(0, 16)}`),
    entry("PayloadOrganization", "K-Note"),
    entry("PayloadRemovalDisallowed", false),
    entry("PayloadType", "Configuration"),
    entry("PayloadUUID", randomUUID().toUpperCase()),
    entry("PayloadVersion", 1),
  ].join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${body}</dict></plist>
`;
}

/* ---------- Context of a request ---------- */

type Context = { access: string; user: Identity; page: Page };

// The person and the contacts database behind an access or a profile link,
// while they still may read it: an enabled account outside the demo, the
// page there, readable and not behind a journal PIN. Raw: SELECT * read as
// an Identity and a Page.
async function account(userId: string, pageId: string): Promise<{ user: Identity; page: Page } | null> {
  const person = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", userId);
  if (!person) return null;
  const user: Identity = { ...person, groups: [], isAdmin: false };
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
  if (!page || page.kind !== "database" || !(await pageRole(user, page)) || (await journalLocked(user, page)) || !(await isContactsDatabase(page.id))) return null;
  return { user, page };
}

async function authenticate(request: Request): Promise<Context | null> {
  const basic = /^Basic\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  if (!basic) return null;
  const decoded = Buffer.from(basic[1], "base64").toString("utf8");
  const password = decoded.slice(decoded.indexOf(":") + 1);
  if (!password || password.length > 200) return null;
  const [access] = await orm.select().from(carddavAccessesTable).where(eq(carddavAccessesTable.token_hash, hash(password))).limit(1);
  if (!access) return null;
  // Access may have ended since the access was made.
  const owner = await account(access.user_id, access.page_id);
  return owner && { access: access.id, ...owner };
}
const etag = (r: Pick<Row, "id" | "version">) => `"${r.version}-${r.id.slice(0, 8)}"`;
const databaseVersion = async (pageId: string) =>
  (await orm.select({ version: databasesTable.version }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.version || 0;
const ctag = async (rows: Row[]) => hash(`${rows.map((r) => etag(r)).join(",")}|${await databaseVersion(rows[0]?.page_id || "")}`).slice(0, 24);

/* ---------- WebDAV ---------- */

const NS = 'xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/"';
const DAV_HEADER = "1, 3, addressbook";
// Read-only address book: changes are made in Flowplan.
const WRITES = ["PUT", "DELETE", "MKCOL", "PROPPATCH", "MOVE", "COPY"];
const xml = (body: string) =>
  new Response(`<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus ${NS}>${body}</d:multistatus>`, {
    status: 207,
    headers: { "Content-Type": "application/xml; charset=utf-8", DAV: DAV_HEADER },
  });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const response = (href: string, props: string) =>
  `<d:response><d:href>${esc(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const principalProps = () =>
  `<d:current-user-principal><d:href>${BASE}/principal/</d:href></d:current-user-principal>` +
  `<card:addressbook-home-set><d:href>${BASE}/addressbooks/</d:href></card:addressbook-home-set>` +
  `<d:principal-URL><d:href>${BASE}/principal/</d:href></d:principal-URL>` +
  `<d:resourcetype><d:collection/><d:principal/></d:resourcetype>`;
async function bookProps(ctx: Context, rows: Row[]) {
  return (
    `<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>` +
    `<d:displayname>${esc(ctx.page.title || "K-Note")}</d:displayname>` +
    `<card:supported-address-data><card:address-data-type content-type="text/vcard" version="3.0"/></card:supported-address-data>` +
    `<cs:getctag>${await ctag(rows)}</cs:getctag><d:sync-token>${await ctag(rows)}</d:sync-token>` +
    `<d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>` +
    `<d:owner><d:href>${BASE}/principal/</d:href></d:owner>`
  );
}
function hrefsOf(body: string) {
  return [...body.matchAll(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/g)].map((m) => {
    try {
      return decodeURIComponent(m[1].trim());
    } catch {
      return m[1].trim();
    }
  });
}

export async function handleCardDav(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/.well-known/carddav")) return Response.redirect(`${url.origin}${BASE}/`, 301);
  const allow = "OPTIONS, GET, HEAD, PROPFIND, REPORT";
  if (request.method === "OPTIONS") return new Response(null, { headers: { Allow: allow, DAV: DAV_HEADER } });
  const ctx = await authenticate(request);
  if (!ctx)
    return new Response("Anmeldung erforderlich", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Flowplan CardDAV", charset="UTF-8"', DAV: DAV_HEADER },
    });
  const parts = url.pathname.slice(BASE.length).split("/").filter(Boolean);
  const body = ["PROPFIND", "REPORT"].includes(request.method) ? (await request.text()).slice(0, 1_000_000) : "";
  const depth = request.headers.get("depth") || "0";
  const home = `${BASE}/addressbooks/`;
  const collection = `${home}${ctx.access}/`;
  try {
    if (request.method === "PROPFIND" && (parts.length === 0 || parts[0] === "principal"))
      return xml(response(parts.length ? `${BASE}/principal/` : `${BASE}/`, principalProps()));
    if (request.method === "PROPFIND" && parts[0] === "addressbooks" && parts.length === 1) {
      let out = response(home, `<d:resourcetype><d:collection/></d:resourcetype><d:current-user-principal><d:href>${BASE}/principal/</d:href></d:current-user-principal>`);
      if (depth !== "0") out += response(collection, await bookProps(ctx, await readableContactRows(ctx.user, ctx.page)));
      return xml(out);
    }
    if (parts[0] !== "addressbooks" || parts[1] !== ctx.access || parts.length > 3) return new Response("Nicht gefunden", { status: 404 });
    const rowId = parts[2]?.replace(/\.vcf$/, "");
    if (!rowId) {
      if (request.method === "PROPFIND") {
        const rows = await readableContactRows(ctx.user, ctx.page);
        let out = response(collection, await bookProps(ctx, rows));
        if (depth !== "0")
          for (const r of rows) out += response(`${collection}${r.id}.vcf`, `<d:getetag>${esc(etag(r))}</d:getetag><d:getcontenttype>text/vcard; charset=utf-8</d:getcontenttype><d:resourcetype/>`);
        return xml(out);
      }
      if (request.method === "REPORT") {
        const rows = await readableContactRows(ctx.user, ctx.page);
        const wanted = /addressbook-multiget/.test(body) ? new Set(hrefsOf(body).map((h) => h.split("/").pop()!.replace(/\.vcf$/, ""))) : null;
        const withData = /address-data/.test(body) || !!wanted;
        const chosen = rows.filter((r) => !wanted || wanted.has(r.id));
        // All cards at once (one read of the notes and photos).
        const cards = withData ? (await contactsAsVCards(ctx.user, ctx.page, chosen)).map((c) => serializeVCard(c, "3.0")) : [];
        return xml(
          chosen
            .map((r, i) => response(`${collection}${r.id}.vcf`, `<d:getetag>${esc(etag(r))}</d:getetag>${withData ? `<card:address-data>${esc(cards[i])}</card:address-data>` : ""}`))
            .join(""),
        );
      }
      if (request.method === "GET" || request.method === "HEAD")
        return new Response(request.method === "HEAD" ? null : `K-Note: ${ctx.page.title}`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
      if (WRITES.includes(request.method)) return new Response("Nur lesen", { status: 403, headers: { DAV: DAV_HEADER } });
      return new Response(null, { status: 405, headers: { Allow: allow } });
    }
    const row = (await readableContactRows(ctx.user, ctx.page)).find((r) => r.id === rowId);
    if (request.method === "GET" || request.method === "HEAD" || request.method === "PROPFIND") {
      if (!row) return new Response("Nicht gefunden", { status: 404 });
      if (request.method === "PROPFIND") return xml(response(`${collection}${row.id}.vcf`, `<d:getetag>${esc(etag(row))}</d:getetag><d:getcontenttype>text/vcard; charset=utf-8</d:getcontenttype>`));
      return new Response(request.method === "HEAD" ? null : serializeVCard((await contactsAsVCards(ctx.user, ctx.page, [row]))[0], "3.0"), { headers: { "Content-Type": "text/vcard; charset=utf-8", ETag: etag(row) } });
    }
    if (WRITES.includes(request.method)) return new Response("Nur lesen", { status: 403, headers: { DAV: DAV_HEADER } });
    return new Response(null, { status: 405, headers: { Allow: allow } });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : serverError(e);
    if (status === 500) console.error("CardDAV", e);
    return new Response(e instanceof HttpError ? e.message : "Fehler", { status });
  }
}
