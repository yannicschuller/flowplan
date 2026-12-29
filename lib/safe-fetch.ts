import { lookup as dnsLookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { isIP } from "node:net";
import { HttpError } from "./auth";
import { securityEvent } from "./security-events";

// Fetches public HTTPS resources (link previews, embeds, profile pictures)
// without reaching internal services: every hop is resolved, private and
// special addresses are refused, and the connection uses exactly the
// checked address. `allowPrivate` exists only for local test setups.
// No request reuses a kept-alive connection (`agent: false`): the address
// check runs in the lookup, i.e. only for new connections, and a socket
// that a trusted call opened to an internal host must not carry an
// untrusted one.
const MAX_REDIRECTS = 3;
function ipv4Private(ip: string) {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}
// The eight 16-bit groups of an IPv6 address ("::" expanded, a trailing
// dotted IPv4 part converted), or null.
function ipv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase().replace(/%.*$/, "");
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    if (isIP(dotted[1]) !== 4) return null;
    const [a, b, c, d] = dotted[1].split(".").map(Number);
    text = text.slice(0, -dotted[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const part = (s: string) => (s ? s.split(":") : []);
  const head = part(halves[0]),
    tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}
const embeddedV4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
export function privateAddress(ip: string) {
  if (isIP(ip) === 4) return ipv4Private(ip);
  const g = ipv6Groups(ip);
  if (!g) return true;
  const zeroUpTo = (n: number) => g.slice(0, n).every((x) => x === 0);
  // ::, ::1, IPv4-compatible (::a.b.c.d) and IPv4-mapped (::ffff:a.b.c.d),
  // in any spelling: judged by the IPv4 address inside.
  if (zeroUpTo(6)) return g[6] === 0 && g[7] <= 1 ? true : ipv4Private(embeddedV4(g[6], g[7]));
  if (zeroUpTo(5) && g[5] === 0xffff) return ipv4Private(embeddedV4(g[6], g[7]));
  // 6to4 carries an IPv4 address too.
  if (g[0] === 0x2002) return ipv4Private(embeddedV4(g[1], g[2]));
  return (
    (g[0] & 0xfe00) === 0xfc00 || // unique local
    (g[0] & 0xffc0) === 0xfe80 || // link local
    (g[0] & 0xffc0) === 0xfec0 || // site local (deprecated)
    (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) || // discard
    (g[0] === 0x2001 && ((g[1] & 0xfff0) === 0x10 || (g[1] & 0xfff0) === 0x20)) || // ORCHID
    (g[0] & 0xff00) === 0xff00 || // multicast
    (g[0] === 0x64 && g[1] === 0xff9b) || // NAT64
    (g[0] === 0x2001 && g[1] === 0xdb8) || // documentation
    (g[0] === 0x2001 && g[1] === 0) // Teredo
  );
}
type Fetched = { url: string; status: number; type: string; body: string; data: Buffer; headers: Record<string, string> };
type Options = {
  maxBytes?: number;
  timeout?: number;
  accept?: string;
  allowPrivate?: boolean;
  // API calls (issue sync): another method, extra headers and a body.
  // Requests with own headers (credentials) or another method than GET
  // follow no redirects; the 3xx answer is returned as it is.
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  // Ends the whole exchange, redirects included (`timeout` is per pause).
  signal?: AbortSignal;
};
// Why an address is not asked at all; safeFetch turns it into its messages,
// safeStatus's callers (the link check) read the reason.
export type RefusedReason = "scheme" | "credentials" | "port" | "internal";
const REFUSED_TEXT: Record<RefusedReason, string> = {
  scheme: "Nur öffentliche HTTPS-Adressen sind erlaubt.",
  credentials: "Nur öffentliche HTTPS-Adressen sind erlaubt.",
  port: "Dieser Port ist nicht erlaubt.",
  internal: "Interne Adressen sind nicht erlaubt.",
};
export class RefusedAddress extends Error {
  constructor(readonly reason: RefusedReason) {
    super(REFUSED_TEXT[reason]);
  }
}
// The check of an address before each hop: scheme, credentials, port (only
// where `ports` lists some) and an IP address written out (a name is
// checked when it is resolved, pinnedLookup).
// `quiet`: refused without a line in the security log, which would name the
// host (safeGet).
function assertPublicAddress(url: URL, { http, allowPrivate, ports, quiet }: { http: boolean; allowPrivate: boolean; ports?: ReadonlySet<string>; quiet?: boolean }) {
  if (url.protocol !== "https:" && !(http && url.protocol === "http:")) throw new RefusedAddress("scheme");
  if (url.username || url.password) throw new RefusedAddress("credentials");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate && isIP(host) && privateAddress(host)) {
    if (!quiet) securityEvent("blocked.ssrf", { detail: url.hostname });
    throw new RefusedAddress("internal");
  }
  if (ports && !allowPrivate && url.port && !ports.has(url.port)) throw new RefusedAddress("port");
}
const flatHeaders = (headers: Record<string, string | string[] | undefined>) =>
  Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value ?? "")]));
// DNS lookup that refuses internal addresses and hands the request the very
// addresses it checked (no second lookup that could point elsewhere). When
// the connection asks for all of them (Node's default "happy eyeballs",
// autoSelectFamily), it gets every checked address, so a name with an IPv6
// and an IPv4 address still connects when the server answers on one family
// only (e.g. "localhost" → ::1 first, 127.0.0.1 second on GitHub's runners;
// a host whose AAAA record is not reachable from here).
export function pinnedLookup(allowPrivate: boolean, quiet = false) {
  return (host: string, options: object, callback: (...args: never[]) => void) =>
    dnsLookup(host, { all: true }, (error, addresses) => {
      const done = callback as unknown as (e: Error | null, a: string | { address: string; family: number }[], f?: number) => void;
      if (error) return done(error, "", 4);
      const list = addresses as { address: string; family: number }[];
      if (!list.length || (!allowPrivate && list.some((a) => privateAddress(a.address)))) {
        if (list.length && !quiet) securityEvent("blocked.ssrf", { detail: `${host} → ${list[0].address}` });
        return done(new RefusedAddress("internal"), "", 4);
      }
      if ((options as { all?: boolean }).all) return done(null, list);
      done(null, list[0].address, list[0].family);
    });
}
// A request to an outside address with the same pinned lookup and no
// redirects, with any method (PUT for Matrix; GET, PATCH and DELETE for
// calendar APIs; PROPFIND, REPORT and PUT for CalDAV) and the start of
// the answer (Slack's message ID), at most `maxBytes` of it, with the
// answer's headers (Retry-After of chat apps; ETag of CalDAV).
export function safeSend(
  raw: string,
  body: string,
  headers: Record<string, string>,
  {
    method = "POST",
    allowPrivate = false,
    timeout = 10_000,
    maxBytes = 0,
    totalTimeout = 0,
  }: {
    // PROPFIND and REPORT: the CalDAV client of the calendar sync.
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "PROPFIND" | "REPORT";
    allowPrivate?: boolean;
    timeout?: number;
    maxBytes?: number;
    // The whole exchange at most this long (`timeout` is per pause): a
    // server trickling an endless answer cannot hold the caller (workflows).
    totalTimeout?: number;
  } = {},
) {
  return new Promise<{ status: number; body: string; headers: Record<string, string> }>((resolve, reject) => {
    const url = new URL(raw);
    if (url.protocol !== "https:" && !(allowPrivate && url.protocol === "http:")) return reject(new Error("Nur https-Adressen sind erlaubt."));
    // IP addresses skip the lookup and its check.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!allowPrivate && isIP(host) && privateAddress(host)) {
      securityEvent("blocked.ssrf", { detail: host });
      return reject(new Error("Interne Adressen sind nicht erlaubt."));
    }
    const request = url.protocol === "http:" ? httpRequest : httpsRequest;
    const req = request(
      url,
      { method, timeout, headers: { ...headers, "content-length": String(Buffer.byteLength(body)) }, lookup: pinnedLookup(allowPrivate) as never, agent: false },
      (res) => {
        const status = res.statusCode || 0;
        const headers = flatHeaders(res.headers);
        if (!maxBytes) {
          res.resume();
          return resolve({ status, body: "", headers });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          if (size < maxBytes) chunks.push(chunk.subarray(0, maxBytes - size));
          size += chunk.length;
        });
        res.on("end", () => resolve({ status, body: Buffer.concat(chunks).toString("utf8"), headers }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("Zeitüberschreitung.")));
    req.on("error", reject);
    if (totalTimeout) {
      const timer = setTimeout(() => req.destroy(new Error("Zeitüberschreitung.")), totalTimeout);
      timer.unref?.();
      req.on("close", () => clearTimeout(timer));
    }
    req.end(body);
  });
}
function once(
  url: URL,
  maxBytes: number,
  timeout: number,
  accept: string,
  allowPrivate: boolean,
  // `statusOnly` (safeStatus): the answer's status and headers, its body
  // never read; `timeout` is then the most the whole exchange may take, name
  // lookup included.
  // `cut`: a longer answer ends after `maxBytes` instead of failing.
  extra: Pick<Options, "method" | "headers" | "body"> & { statusOnly?: boolean; signal?: AbortSignal; quiet?: boolean; cut?: boolean; userAgent?: string } = {},
) {
  return new Promise<Fetched & { location?: string }>((resolve, reject) => {
    const request = url.protocol === "http:" ? httpRequest : httpsRequest;
    const method = extra.method || "GET";
    const req = request(
      url,
      {
        method,
        timeout,
        headers: {
          "user-agent": extra.userAgent || "Flowplan-LinkPreview/1.0",
          accept,
          ...extra.headers,
          ...(extra.body !== undefined ? { "content-length": String(Buffer.byteLength(extra.body)) } : {}),
        },
        // Resolve, check and pin the address that is used, on a connection
        // of its own.
        lookup: pinnedLookup(allowPrivate, extra.quiet),
        agent: false,
        signal: extra.signal,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (extra.statusOnly) {
          const headers = flatHeaders(res.headers);
          resolve({ url: url.href, status, type: "", body: "", data: Buffer.alloc(0), headers, location: status >= 300 && status < 400 ? res.headers.location : undefined });
          res.on("error", () => {});
          req.destroy();
          return;
        }
        if (status >= 300 && status < 400 && res.headers.location && method === "GET" && !extra.headers) {
          // With a deadline (safeGet) the redirect's own body is not read:
          // nothing would end one that never ends.
          if (extra.signal) {
            res.on("error", () => {});
            req.destroy();
          } else res.resume();
          return resolve({
            url: url.href,
            status,
            type: "",
            body: "",
            data: Buffer.alloc(0),
            headers: flatHeaders(res.headers),
            location: res.headers.location,
          });
        }
        let size = 0;
        const chunks: Buffer[] = [];
        const finish = () => {
          const data = Buffer.concat(chunks);
          resolve({
            url: url.href,
            status,
            type: String(res.headers["content-type"] || ""),
            body: data.toString("utf8"),
            data,
            headers: flatHeaders(res.headers),
          });
        };
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            if (extra.cut) {
              chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)));
              finish();
              req.destroy();
              return;
            }
            req.destroy(new Error("Antwort zu groß."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", finish);
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("Zeitüberschreitung.")));
    req.on("error", reject);
    if (extra.statusOnly) {
      const timer = setTimeout(() => req.destroy(timedOut()), timeout);
      req.on("close", () => clearTimeout(timer));
    }
    req.end(extra.body);
  });
}
const timedOut = () => Object.assign(new Error("Zeitüberschreitung."), { code: "ETIMEDOUT" });
// How an address answers, without its content (the link check,
// lib/link-check.ts): public http and https addresses, every hop checked
// like safeFetch's (scheme, credentials, port, resolved address), no
// cookies or credentials, the body never read. `hops` are the addresses the
// redirects led to, with the status that sent there; `status` is the last
// answer's. Throws a RefusedAddress for an address not asked, else the
// connection's own error with its `code`.
export async function safeStatus(
  raw: string,
  {
    method = "GET",
    timeout,
    userAgent,
    ports,
    // Only for tests with a local server: which addresses may be private.
    allowPrivate,
    maxHops = MAX_REDIRECTS,
    signal,
  }: { method?: "HEAD" | "GET"; timeout: number; userAgent: string; ports: ReadonlySet<string>; allowPrivate?: (url: URL) => boolean; maxHops?: number; signal?: AbortSignal },
): Promise<{ status: number; hops: { status: number; url: string }[]; tooMany?: boolean }> {
  const until = Date.now() + timeout;
  const hops: { status: number; url: string }[] = [];
  let url = new URL(raw);
  for (;;) {
    const local = allowPrivate?.(url) ?? false;
    assertPublicAddress(url, { http: true, allowPrivate: local, ports });
    const left = until - Date.now();
    if (left <= 0) throw timedOut();
    const answer = await once(url, 0, left, "text/html, */*;q=0.8", local, { method, headers: { "user-agent": userAgent }, statusOnly: true, signal });
    if (!answer.location || ![301, 302, 303, 307, 308].includes(answer.status)) return { status: answer.status, hops };
    if (hops.length >= maxHops) return { status: answer.status, hops, tooMany: true };
    url = new URL(answer.location, url);
    hops.push({ status: answer.status, url: url.href });
  }
}
// A small public resource of an address that came from a stranger (the
// website icons beside mail, lib/mail-icons.ts): https on port 443 only, no
// cookies or credentials, at most `maxHops` redirects with every hop checked
// like the first, the whole exchange – name lookups and redirects included –
// within `timeout`. Refusals leave no line in the security log, which would
// name the host. Throws a RefusedAddress for an address not asked, else the
// connection's own error with its `code`.
const HTTPS_ONLY: ReadonlySet<string> = new Set(["443"]);
export async function safeGet(
  raw: string,
  {
    maxBytes,
    cut,
    timeout,
    accept,
    userAgent,
    maxHops = MAX_REDIRECTS,
    // Only for tests with a local server: which addresses may be private.
    allowPrivate,
  }: { maxBytes: number; cut?: boolean; timeout: number; accept: string; userAgent: string; maxHops?: number; allowPrivate?: (url: URL) => boolean },
): Promise<{ url: string; status: number; type: string; data: Buffer }> {
  const until = Date.now() + timeout;
  let url = new URL(raw);
  for (let hop = 0; ; hop++) {
    const local = allowPrivate?.(url) ?? false;
    assertPublicAddress(url, { http: local, allowPrivate: local, ports: HTTPS_ONLY, quiet: true });
    const left = until - Date.now();
    if (left <= 0) throw timedOut();
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), left);
    try {
      const answer = await once(url, maxBytes, left, accept, local, { quiet: true, cut, userAgent, signal: stop.signal });
      if (!answer.location) return { url: answer.url, status: answer.status, type: answer.type, data: answer.data };
      if (hop >= maxHops) return { url: answer.url, status: answer.status, type: "", data: Buffer.alloc(0) };
      url = new URL(answer.location, url);
    } catch (error) {
      throw stop.signal.aborted ? timedOut() : error;
    } finally {
      clearTimeout(timer);
    }
  }
}
// The request after a redirect (RFC 9110 §15.4) that safeSend's callers
// follow themselves (workflow HTTP requests): 303, and 301/302 after
// anything but GET, become a GET without a body; 307/308 keep the method,
// but a body – and the request's own headers – go only to the origin they
// were meant for: a redirect to another host or scheme gets neither (a
// browser drops credentials there the same way).
export function redirectHop(status: number, from: URL, to: URL, method: string, body: string) {
  const sameOrigin = from.origin === to.origin;
  if (status === 303 || ((status === 301 || status === 302) && method !== "GET")) return { method: "GET", body: "", sameOrigin };
  return { method, body: sameOrigin ? body : "", sameOrigin };
}

export async function safeFetch(
  raw: string,
  {
    maxBytes = 1_000_000,
    timeout = 5000,
    accept = "application/json, text/html;q=0.9",
    allowPrivate = false,
    method,
    headers,
    body,
    signal,
  }: Options = {},
): Promise<Fetched> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "Ungültige Adresse.");
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      assertPublicAddress(url, { http: allowPrivate, allowPrivate });
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    let result;
    try {
      result = await once(url, maxBytes, timeout, accept, allowPrivate, { method, headers, body, signal });
    } catch (error) {
      throw new HttpError(502, `Die Seite konnte nicht geladen werden: ${(error as Error).message}`, { service: "web", host: url });
    }
    if (!result.location) return result;
    url = new URL(result.location, url);
  }
  throw new HttpError(502, "Zu viele Weiterleitungen.", { service: "web", host: url });
}
