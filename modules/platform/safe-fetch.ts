import { lookup as dnsLookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { isIP, type LookupFunction } from "node:net";
import { HttpError } from "@/modules/platform/http-error";
import { securityEvent } from "@/modules/platform/security-recorder";
import { privateAddress } from "./ip-address";
import { errorMessage } from "./error-message";
export { privateAddress };

// Fetches public HTTPS resources (link previews, embeds, profile pictures)
// without reaching internal services: every hop is resolved, private and
// special addresses are refused, and the connection uses exactly the
// checked address. `allowPrivate` exists only for local test setups.
// No request reuses a kept-alive connection (`agent: false`): the address
// check runs in the lookup, i.e. only for new connections, and a socket
// that a trusted call opened to an internal host must not carry an
// untrusted one.
const MAX_REDIRECTS = 3;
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
};
// Why an address is not asked at all; safeFetch turns it into its messages,
// safeStatus's callers (the link check) read the reason.
export type RefusedReason = "scheme" | "credentials" | "port" | "internal";
const REFUSED_TEXT = {
  scheme: "Nur öffentliche HTTPS-Adressen sind erlaubt.",
  credentials: "Nur öffentliche HTTPS-Adressen sind erlaubt.",
  port: "Dieser Port ist nicht erlaubt.",
  internal: "Interne Adressen sind nicht erlaubt.",
} satisfies Record<RefusedReason, string>;
// A refused internal address carries this `code`, so a caller can tell it
// from a network failure (the bookmarks' link check, probeUrl).
export const BLOCKED_ADDRESS = "ERR_FLOWPLAN_BLOCKED_ADDRESS";
export class RefusedAddress extends Error {
  readonly code?: string;
  constructor(readonly reason: RefusedReason) {
    super(REFUSED_TEXT[reason]);
    if (reason === "internal") this.code = BLOCKED_ADDRESS;
  }
}
// The check of an address before each hop: scheme, credentials, port (only
// where `ports` lists some) and an IP address written out (a name is
// checked when it is resolved, pinnedLookup).
function assertPublicAddress(url: URL, { http, allowPrivate, ports }: { http: boolean; allowPrivate: boolean; ports?: ReadonlySet<string> }) {
  if (url.protocol !== "https:" && !(http && url.protocol === "http:")) throw new RefusedAddress("scheme");
  if (url.username || url.password) throw new RefusedAddress("credentials");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate && isIP(host) && privateAddress(host)) {
    securityEvent("blocked.ssrf", { detail: url.hostname });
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
// `blocked` decides which addresses are internal (tests of probeUrl give
// their own; every other caller keeps privateAddress).
export function pinnedLookup(allowPrivate: boolean, blocked: (address: string) => boolean = privateAddress): LookupFunction {
  return (host, options, done) =>
    dnsLookup(host, { all: true }, (error, list) => {
      if (error) return done(error, "", 4);
      if (!list.length || (!allowPrivate && list.some((a) => blocked(a.address)))) {
        if (list.length) securityEvent("blocked.ssrf", { detail: `${host} → ${list[0].address}` });
        return done(new RefusedAddress("internal"), "", 4);
      }
      if (options.all) return done(null, list);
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
      { method, timeout, headers: { ...headers, "content-length": String(Buffer.byteLength(body)) }, lookup: pinnedLookup(allowPrivate), agent: false },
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
  extra: Pick<Options, "method" | "headers" | "body"> & { statusOnly?: boolean; signal?: AbortSignal } = {},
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
          "user-agent": "Flowplan-LinkPreview/1.0",
          accept,
          ...extra.headers,
          ...(extra.body !== undefined && { "content-length": String(Buffer.byteLength(extra.body)) }),
        },
        // Resolve, check and pin the address that is used, on a connection
        // of its own.
        lookup: pinnedLookup(allowPrivate),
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
          res.resume();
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
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy(new Error("Antwort zu groß."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const data = Buffer.concat(chunks);
          resolve({
            url: url.href,
            status,
            type: String(res.headers["content-type"] || ""),
            body: data.toString("utf8"),
            data,
            headers: flatHeaders(res.headers),
          });
        });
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
// modules/api/link-check.ts): public http and https addresses, every hop checked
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
      if (!(error instanceof RefusedAddress)) throw error;
      throw new HttpError(400, error.message);
    }
    let result;
    try {
      result = await once(url, maxBytes, timeout, accept, allowPrivate, { method, headers, body });
    } catch (error) {
      const message = errorMessage(error);
      throw new HttpError(502, message ? `Die Seite konnte nicht geladen werden: ${message}` : "Die Seite konnte nicht geladen werden.", { service: "web", host: url });
    }
    if (!result.location) return result;
    url = new URL(result.location, url);
  }
  throw new HttpError(502, "Zu viele Weiterleitungen.", { service: "web", host: url });
}

// ---- Link check (#1176, modules/capture/link-check.ts) ----
// Whether an address answers, and where it ends after its redirects: GET
// with the same per-hop rules as safeFetch (no credentials in the address,
// internal addresses refused – also behind a redirect or a DNS name – on a
// fresh pinned connection), but plain http is allowed too (old bookmarks)
// and no body is read: the connection is closed once the status line and
// headers are in. One deadline covers every hop.
export type ProbeFailure = "timeout" | "blocked" | "network" | "too_many_redirects" | "invalid";
export type Probe = {
  // The last answer's status; null when no answer came.
  status: number | null;
  finalUrl: string;
  // Redirects followed (3xx with a Location).
  redirects: number;
  failure?: ProbeFailure;
};
const PROBE_HEADERS = { "user-agent": "Flowplan-LinkCheck/1.0", accept: "text/html,*/*;q=0.8" };
const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");
export async function probeUrl(
  raw: string,
  {
    deadline = 10_000,
    hops = 5,
    allowPrivate = false,
    // Tests only: which addresses count as internal (default: privateAddress).
    blocked = privateAddress,
  }: { deadline?: number; hops?: number; allowPrivate?: boolean; blocked?: (address: string) => boolean } = {},
): Promise<Probe> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { status: null, finalUrl: raw, redirects: 0, failure: "invalid" };
  }
  const ends = Date.now() + deadline;
  for (let redirects = 0; ; redirects++) {
    const finalUrl = url.href;
    if (!(url.protocol === "https:" || url.protocol === "http:") || url.username || url.password)
      return { status: null, finalUrl, redirects, failure: "invalid" };
    const host = bareHost(url);
    if (!allowPrivate && isIP(host) && blocked(host)) {
      securityEvent("blocked.ssrf", { detail: host });
      return { status: null, finalUrl, redirects, failure: "blocked" };
    }
    const left = ends - Date.now();
    if (left <= 0) return { status: null, finalUrl, redirects, failure: "timeout" };
    const answer = await probeOnce(url, left, allowPrivate, blocked);
    if ("failure" in answer) return { status: null, finalUrl, redirects, failure: answer.failure };
    const { status, location } = answer;
    if (status < 300 || status >= 400 || location === undefined) return { status, finalUrl, redirects };
    if (redirects >= hops) return { status, finalUrl, redirects, failure: "too_many_redirects" };
    try {
      url = new URL(location, url);
    } catch {
      return { status, finalUrl, redirects, failure: "invalid" };
    }
  }
}
type Hop = { status: number; location?: string };
type HopAnswer = Hop | { failure: ProbeFailure };
function probeOnce(url: URL, timeout: number, allowPrivate: boolean, blocked: (address: string) => boolean) {
  return new Promise<HopAnswer>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (value: HopAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const request = url.protocol === "http:" ? httpRequest : httpsRequest;
    let req: ReturnType<typeof httpRequest>;
    try {
      req = request(url, { method: "GET", headers: PROBE_HEADERS, lookup: pinnedLookup(allowPrivate, blocked), agent: false }, (res) => {
        const hop: Hop = { status: res.statusCode || 0 };
        if (res.headers.location !== undefined) hop.location = res.headers.location;
        settle(hop);
        // Status and headers are all the check needs: no body is read.
        res.destroy();
        req.destroy();
      });
    } catch {
      return settle({ failure: "invalid" });
    }
    timer = setTimeout(() => {
      settle({ failure: "timeout" });
      req.destroy();
    }, timeout);
    timer.unref?.();
    req.on("error", (error: Error & { code?: string }) => settle({ failure: error.code === BLOCKED_ADDRESS ? "blocked" : "network" }));
    req.end();
  });
}
