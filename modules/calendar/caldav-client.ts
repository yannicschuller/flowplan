// Every CalDAV request goes through the `send` the sync
// hands in, which adds the credentials, keeps to the connection's server and
// uses the SSRF-safe transport (modules/platform/safe-fetch.ts). This file only builds
// requests and reads answers.
import { parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";

export type DavMethod = "PROPFIND" | "REPORT" | "GET" | "PUT" | "DELETE";
export type DavRequest = { method: DavMethod; url: string; headers: Record<string, string>; body?: string };
export type DavResponse = { status: number; body: string; headers: Record<string, string> };
export type DavSend = (request: DavRequest) => Promise<DavResponse>;

// The server refused the username or app password.
export class DavAuthError extends Error {}
// The sync token is no longer valid (RFC 6578 §3.2): list everything again.
export class DavTokenInvalid extends Error {}
// The event changed on the server since it was read (412): left for the next run.
export class DavChanged extends Error {}
// Any other unexpected answer; `status` for the error message.
export class DavFailed extends Error {
  constructor(
    readonly what: string,
    readonly status: number,
  ) {
    super(`CalDAV ${what}: HTTP ${status}`);
  }
}

/* ---------- XML ---------- */

const DAV_NS = `xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"`;
const xmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const xmlBody = (root: string, inner: string) => `<?xml version="1.0" encoding="utf-8"?>\n<${root} ${DAV_NS}>${inner}</${root.split(" ")[0]}>`;

// A namespace-agnostic element: servers pick their own prefixes (d:, D:,
// none with a default namespace), and the names read here do not clash.
export type XmlNode = { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string };
function toNode(el: Element): XmlNode {
  const children: XmlNode[] = [];
  let text = "";
  const walk = (nodes: ChildNode[]) => {
    for (const n of nodes) {
      if (n.type === "tag" || n.type === "script" || n.type === "style") children.push(toNode(n));
      else if (n.type === "text" || n.type === "cdata") text += n.type === "cdata" ? n.children.map((c) => ("data" in c ? c.data : "")).join("") : n.data;
    }
  };
  walk(el.children);
  // The text of an element: its own and its children's (calendar-data, href).
  const deep = text + children.map((c) => c.text).join("");
  return { name: el.name.replace(/^.*:/, "").toLowerCase(), attrs: el.attribs || {}, children, text: deep };
}
export function parseXml(body: string): XmlNode | null {
  // No DTDs or entities beyond XML's own (htmlparser2 does not load any).
  const doc = parseDocument(body, { xmlMode: true, decodeEntities: true, recognizeCDATA: true });
  const root = doc.children.find((n): n is Element => n.type === "tag");
  return root ? toNode(root) : null;
}
export const child = (node: XmlNode | undefined, name: string) => node?.children.find((c) => c.name === name);
const children = (node: XmlNode | undefined, name: string) => node?.children.filter((c) => c.name === name) || [];
const statusCode = (text: string | undefined) => Number(/\s(\d{3})\s?/.exec(` ${text || ""} `)?.[1] || 0);

export type DavEntry = {
  href: string;
  // The status of the whole response (404 in a sync report: deleted).
  status: number;
  // The properties found (status 200).
  props: Map<string, XmlNode>;
};
type DavMultistatus = { entries: DavEntry[]; syncToken: string };
export function parseMultistatus(body: string): DavMultistatus {
  const root = parseXml(body);
  if (!root || root.name !== "multistatus") return { entries: [], syncToken: "" };
  const entries = children(root, "response").map((response) => {
    const props = new Map<string, XmlNode>();
    for (const propstat of children(response, "propstat")) {
      const status = statusCode(child(propstat, "status")?.text);
      if (status && (status < 200 || status >= 300)) continue;
      for (const prop of child(propstat, "prop")?.children || []) props.set(prop.name, prop);
    }
    return { href: (child(response, "href")?.text || "").trim(), status: statusCode(child(response, "status")?.text) || 200, props };
  });
  return { entries, syncToken: (child(root, "sync-token")?.text || "").trim() };
}

/* ---------- Paths ---------- */

// One spelling per resource: servers answer with "%40" or "@", full URLs or
// paths. Null for another origin.
export function canonicalUrl(href: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(href.trim(), base);
  } catch {
    return null;
  }
  if (url.origin !== new URL(base).origin) return null;
  const path = url.pathname
    .split("/")
    .map((segment) => {
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return segment;
      }
    })
    .join("/");
  return `${url.origin}${path}`;
}
// Event ids are their paths; the calendar's origin is added for requests.
export const pathOf = (url: string) => new URL(url).pathname;
const isCollection = (url: string) => url.endsWith("/");

/* ---------- Discovery ---------- */

export type DavCalendar = { url: string; name: string; color: string; writable: boolean; ctag: string; syncToken: string };
const PROPFIND_PRINCIPAL = xmlBody("d:propfind", "<d:prop><d:current-user-principal/><c:calendar-home-set/><d:resourcetype/></d:prop>");
const PROPFIND_CALENDARS = xmlBody(
  "d:propfind",
  "<d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/><cs:getctag/><d:sync-token/></d:prop>",
);
// RFC 6638: the addresses the server knows the account by (ORGANIZER, #1035).
const PROPFIND_ADDRESSES = xmlBody("d:propfind", "<d:prop><c:calendar-user-address-set/></d:prop>");
const PROPFIND_STATE = xmlBody("d:propfind", "<d:prop><d:resourcetype/><cs:getctag/><d:sync-token/><d:displayname/></d:prop>");

const TIME_PROPERTIES = ["UID", "DTSTART", "DTEND", "DURATION", "RRULE", "RDATE", "EXDATE", "EXRULE", "RECURRENCE-ID", "STATUS", "TRANSP", "X-MICROSOFT-CDO-BUSYSTATUS", "ATTENDEE"];
const hrefIn = (prop: XmlNode | undefined) => (child(prop, "href")?.text || "").trim();

export class CalDavClient {
  constructor(
    private readonly send: DavSend,
    // Asked for every address a redirect points to during discovery.
    private readonly allowed: (url: URL) => Promise<void> = async () => {},
  ) {}

  private async request(method: DavMethod, url: string, body: string, headers: Record<string, string> = {}) {
    return this.send({
      method,
      url,
      headers: { ...(!!body && { "content-type": method === "PUT" ? "text/calendar; charset=utf-8" : "application/xml; charset=utf-8" }), ...headers },
      body,
    });
  }
  private async multistatus(what: string, method: DavMethod, url: string, body: string, depth: "0" | "1") {
    const answer = await this.request(method, url, body, { depth, accept: "application/xml, text/xml" });
    if (answer.status === 401) throw new DavAuthError();
    if (answer.status !== 207) throw new DavFailed(what, answer.status);
    return parseMultistatus(answer.body);
  }

  // PROPFIND that follows redirects (/.well-known/caldav answers with one),
  // at most five, each target checked by `allowed`.
  private async propfindFollowing(start: URL, body: string) {
    let url = start;
    for (let hop = 0; hop <= 5; hop++) {
      const answer = await this.request("PROPFIND", url.toString(), body, { depth: "0", accept: "application/xml, text/xml" });
      if (answer.status === 401) throw new DavAuthError();
      if (answer.status >= 300 && answer.status < 400 && answer.headers.location) {
        url = new URL(answer.headers.location, url);
        await this.allowed(url);
        continue;
      }
      return { url, status: answer.status, result: answer.status === 207 ? parseMultistatus(answer.body) : null };
    }
    return { url, status: 310, result: null };
  }

  // The calendar home of the account behind the credentials, from the
  // address the person typed: the server, a principal or the home itself.
  async discover(input: URL): Promise<{ principal: string; home: string }> {
    const wellKnown = new URL("/.well-known/caldav", input);
    const candidates = input.pathname === "/" || input.pathname === "" ? [wellKnown, new URL("/", input)] : [input, wellKnown];
    let principal: string | null = null,
      home: string | null = null;
    for (const candidate of candidates) {
      const found = await this.propfindFollowing(candidate, PROPFIND_PRINCIPAL);
      const props = found.result?.entries[0]?.props;
      if (!props) continue;
      const homeHref = hrefIn(props.get("calendar-home-set"));
      const principalHref = hrefIn(props.get("current-user-principal"));
      if (homeHref) home = canonicalUrl(homeHref, found.url.toString());
      if (principalHref) principal = canonicalUrl(principalHref, found.url.toString());
      if (home || principal) break;
    }
    if (!home && principal) {
      const found = await this.propfindFollowing(new URL(principal), PROPFIND_PRINCIPAL);
      const homeHref = hrefIn(found.result?.entries[0]?.props.get("calendar-home-set"));
      if (homeHref) home = canonicalUrl(homeHref, found.url.toString());
    }
    if (!home) throw new DavFailed("discovery", 404);
    if (!isCollection(home)) home += "/";
    return { principal: principal || home, home };
  }

  // The mailto: addresses of a principal (calendar-user-address-set of RFC
  // 6638), lower-case; empty when the server names none.
  async addresses(principal: string): Promise<string[]> {
    const { entries } = await this.multistatus("principal addresses", "PROPFIND", principal, PROPFIND_ADDRESSES, "0");
    const set = entries.find((e) => e.props.has("calendar-user-address-set"))?.props.get("calendar-user-address-set");
    return [
      ...new Set(
        children(set, "href")
          .map((h) => h.text.trim())
          .filter((h) => /^mailto:/i.test(h))
          .map((h) => h.slice(7).trim().toLowerCase())
          .filter(Boolean),
      ),
    ].slice(0, 20);
  }

  // The event calendars of a calendar home (VEVENT among the components,
  // not subscriptions, inboxes or task lists).
  async calendars(home: string): Promise<DavCalendar[]> {
    const { entries } = await this.multistatus("calendar list", "PROPFIND", home, PROPFIND_CALENDARS, "1");
    const out: DavCalendar[] = [];
    for (const entry of entries) {
      const url = canonicalUrl(entry.href, home);
      const type = entry.props.get("resourcetype");
      if (!url || !child(type, "calendar")) continue;
      const components = entry.props.get("supported-calendar-component-set");
      if (components && components.children.length && !children(components, "comp").some((c) => (c.attrs.name || "").toUpperCase() === "VEVENT")) continue;
      const privileges = entry.props.get("current-user-privilege-set");
      const granted = new Set(children(privileges, "privilege").flatMap((p) => p.children.map((c) => c.name)));
      const writable = !privileges || granted.has("write") || granted.has("write-content") || granted.has("all");
      const color = (entry.props.get("calendar-color")?.text || "").trim();
      out.push({
        url: isCollection(url) ? url : `${url}/`,
        name: (entry.props.get("displayname")?.text || "").trim() || decodeURIComponent(url.replace(/\/$/, "").split("/").pop() || url),
        color: /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color.slice(0, 7) : "",
        writable,
        ctag: (entry.props.get("getctag")?.text || "").trim(),
        syncToken: (entry.props.get("sync-token")?.text || "").trim(),
      });
    }
    return out;
  }

  // ctag and sync token of one calendar.
  async state(calendar: string) {
    const { entries } = await this.multistatus("calendar state", "PROPFIND", calendar, PROPFIND_STATE, "0");
    const props = entries[0]?.props;
    return { ctag: (props?.get("getctag")?.text || "").trim(), syncToken: (props?.get("sync-token")?.text || "").trim() };
  }

  // The events of a time range (UTC, "20260101T000000Z"): href → etag, with
  // their iCalendar when `data`.
  async query(calendar: string, start: string, end: string, data: boolean) {
    const body = xmlBody(
      "c:calendar-query",
      `<d:prop><d:getetag/>${data ? "<c:calendar-data/>" : ""}</d:prop>` +
        `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter></c:filter>`,
    );
    const { entries } = await this.multistatus("event list", "REPORT", calendar, body, "1");
    return this.resources(calendar, entries);
  }

  // The events of a time range for free/busy (#1666): only what says when
  // they are and whether they take up time – no title, place or text. A
  // server that does not know partial data is asked for whole events, one
  // that ignores the wish sends them; nothing but the times is read either way.
  async queryTimes(calendar: string, start: string, end: string) {
    const props = TIME_PROPERTIES.map((name) => `<c:prop name="${name}"/>`).join("");
    const body = xmlBody(
      "c:calendar-query",
      `<d:prop><d:getetag/><c:calendar-data><c:comp name="VCALENDAR"><c:prop name="VERSION"/><c:comp name="VEVENT">${props}</c:comp><c:comp name="VTIMEZONE"><c:allprop/><c:allcomp/></c:comp></c:comp></c:calendar-data></d:prop>` +
        `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter></c:filter>`,
    );
    try {
      return this.resources(calendar, (await this.multistatus("event times", "REPORT", calendar, body, "1")).entries);
    } catch (error) {
      if (!(error instanceof DavFailed) || ![400, 403, 415, 422, 500, 501].includes(error.status)) throw error;
      return await this.query(calendar, start, end, true);
    }
  }

  // Changes since a sync token (RFC 6578): changed hrefs with their etag,
  // deleted ones with an empty etag, and the next token.
  async changes(calendar: string, token: string) {
    const changed = new Map<string, string>();
    for (let round = 0; round < 20; round++) {
      const body = xmlBody("d:sync-collection", `<d:sync-token>${xmlText(token)}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop>`);
      const answer = await this.request("REPORT", calendar, body, { depth: "0", accept: "application/xml, text/xml" });
      if (answer.status === 401) throw new DavAuthError();
      // An expired or unknown token: 403/409 (valid-sync-token), some servers 400 or 412.
      if ([400, 403, 409, 410, 412].includes(answer.status)) throw new DavTokenInvalid();
      if (answer.status !== 207) throw new DavFailed("sync report", answer.status);
      const result = parseMultistatus(answer.body);
      let truncated = false;
      for (const entry of result.entries) {
        const url = canonicalUrl(entry.href, calendar);
        if (!url) continue;
        // 507 on the collection itself: more changes follow with the new token.
        if (url === calendar || `${url}/` === calendar) {
          if (entry.status === 507) truncated = true;
          continue;
        }
        changed.set(url, entry.status === 404 ? "" : (entry.props.get("getetag")?.text || "").trim() || "?");
      }
      if (!result.syncToken) throw new DavTokenInvalid();
      token = result.syncToken;
      if (!truncated) return { changed, token };
    }
    return { changed, token };
  }

  // Events by their address (calendar-multiget), 100 per request; missing
  // ones come back with an empty etag.
  async multiget(calendar: string, urls: string[], data: boolean) {
    const out = new Map<string, { etag: string; ics: string }>();
    for (let i = 0; i < urls.length; i += 100) {
      const batch = urls.slice(i, i + 100);
      const body = xmlBody(
        "c:calendar-multiget",
        `<d:prop><d:getetag/>${data ? "<c:calendar-data/>" : ""}</d:prop>${batch.map((u) => `<d:href>${xmlText(pathOf(u))}</d:href>`).join("")}`,
      );
      const { entries } = await this.multistatus("event fetch", "REPORT", calendar, body, "1");
      for (const [url, value] of this.resources(calendar, entries)) out.set(url, value);
      for (const url of batch) if (!out.has(url)) out.set(url, { etag: "", ics: "" });
    }
    return out;
  }
  private resources(calendar: string, entries: DavEntry[]) {
    const out = new Map<string, { etag: string; ics: string }>();
    for (const entry of entries) {
      const url = canonicalUrl(entry.href, calendar);
      if (!url || isCollection(url) || `${url}/` === calendar) continue;
      if (entry.status === 404 || !entry.props.size) {
        out.set(url, { etag: "", ics: "" });
        continue;
      }
      out.set(url, { etag: (entry.props.get("getetag")?.text || "").trim(), ics: entry.props.get("calendar-data")?.text || "" });
    }
    return out;
  }

  async get(url: string) {
    const answer = await this.request("GET", url, "", { accept: "text/calendar" });
    if (answer.status === 401) throw new DavAuthError();
    if (answer.status === 404 || answer.status === 410) return null;
    if (answer.status !== 200) throw new DavFailed("event read", answer.status);
    return { ics: answer.body, etag: answer.headers.etag || "" };
  }
  private async etagOf(url: string) {
    const { entries } = await this.multistatus("etag", "PROPFIND", url, xmlBody("d:propfind", "<d:prop><d:getetag/></d:prop>"), "0");
    return (entries[0]?.props.get("getetag")?.text || "").trim();
  }
  // A new event (If-None-Match: *) or a change of one (If-Match). Returns
  // the new etag; DavChanged when the server has another version.
  async put(url: string, ics: string, match: { etag?: string; create?: boolean }) {
    const headers: Record<string, string> = match.create ? { "if-none-match": "*" } : match.etag ? { "if-match": match.etag } : {};
    const answer = await this.request("PUT", url, ics, headers);
    if (answer.status === 401) throw new DavAuthError();
    if (answer.status === 412) throw new DavChanged();
    if (answer.status === 404 || answer.status === 410) return null;
    if (![200, 201, 204].includes(answer.status)) throw new DavFailed("event write", answer.status);
    // Servers that change what they store send no etag (RFC 4791 §5.3.4).
    const location = answer.headers.location ? canonicalUrl(answer.headers.location, url) : null;
    const saved = location && !isCollection(location) ? location : url;
    return { url: saved, etag: answer.headers.etag || (await this.etagOf(saved).catch(() => "")) };
  }
  async remove(url: string, etag?: string) {
    const answer = await this.request("DELETE", url, "", etag ? { "if-match": etag } : {});
    if (answer.status === 401) throw new DavAuthError();
    if (answer.status === 412) throw new DavChanged();
    if (![200, 202, 204, 404, 410].includes(answer.status)) throw new DavFailed("event delete", answer.status);
  }
}

// Moved to ical-event.ts with the rest of the iCalendar reader; re-exported for upstream callers.
export { icsShow, type EventShow } from "./ical-event";
