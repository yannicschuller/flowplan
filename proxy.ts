import { NextResponse, type NextRequest } from "next/server";
import {
  CUSTOM_HOST_HEADER,
  customHostPolicy,
  customHostRoute,
  type HostState,
} from "./lib/custom-domain-routing";
import { upgradeInsecureRequests } from "./lib/instance-https";
import { appAliasOrigins } from "./lib/branding-hosts";
import { BUILD_HEADER } from "./lib/stale-copy";
import { markPublicTexts } from "./lib/public-texts";
import { embedFrameOrigins, type EmbedPolicy } from "./lib/embed-providers";
import { bookingAddress, framing } from "./lib/appointments/embed";
import { drawioServerConfig } from "./lib/drawio-bundle";
import { mediaServerOrigins } from "./lib/calls/media-config";
import { appHostRedirect, appOrigin, framedByApp, onPublicHost, PUBLIC_HOST_HEADER, publicHostCookies, publicHostRoute, publicPagesHost } from "./lib/public-pages";

// Content Security Policy for every page. Scripts run only with the nonce
// of this request (Next.js adds it to its own scripts), so an injected
// script tag does nothing even if it slips past the HTML cleaning. Styles
// stay 'unsafe-inline' (the editor, KaTeX and Mermaid set inline styles);
// images may come from any HTTPS address (pasted pictures, link cards);
// frames only from the supported embed players and block extensions.
// "upgrade-insecure-requests" only where the instance is served over HTTPS
// (lib/instance-https.ts): on plain http it would send every script and
// style to an https address nobody answers (#62).
// The players come from lib/embed-providers.ts; Google's (#1095) only while
// the administrators allow Google embeds (instance setting googleEmbeds).

// editorFrames: frames only the app's editor opens (draw.io, lib/drawio.ts),
// not shared pages or publications.
// connect: further origins the pages may reach – the mail client's
// (docs/specs/mail.md, mailConnectOrigins below): its relay as a WebSocket
// on this host (covered by 'self' in current browsers, named for older
// ones) and the OAuth token endpoints of the providers whose client id the
// administrators set. Empty while the mail client is off. And the
// marketplace (marketplaceConnectOrigins below).
// ancestors: who may show the page in a frame (bookingFraming below).
// forms: further origins the page may send a form to – the office server's,
// which gets its token that way (officeOrigins below).
export function contentSecurityPolicy(nonce: string | null, dev: boolean, pluginOrigins: string[] = [], https = true, editorFrames: string[] = [], embeds: EmbedPolicy = { google: true }, connect: string[] = [], ancestors = "'self'", forms: string[] = []) {
  const scripts = nonce
    ? `'self' 'nonce-${nonce}' 'strict-dynamic'`
    : // Static pages without user content (documentation) have no nonce.
      "'self' 'unsafe-inline'";
  return [
    "default-src 'self'",
    // 'wasm-unsafe-eval': the PDF viewer decodes some images with WebAssembly.
    `script-src ${scripts} 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    // The media server of calls, only when configured (LIVEKIT_URL, #954).
    `connect-src 'self'${dev ? " ws: wss:" : ""}${[...new Set([...mediaServerOrigins(), ...connect])].map((o) => ` ${o}`).join("")}`,
    // Block extensions (lib/plugins.ts) load their frames from their own origins.
    `frame-src 'self' ${[...new Set([...embedFrameOrigins(embeds), ...pluginOrigins, ...editorFrames])].join(" ")}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action ${["'self'", ...forms].join(" ")}`,
    `frame-ancestors ${ancestors}`,
    ...(dev || !https ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

// The app itself (/, where the editor runs) may frame draw.io (DRAWIO_URL,
// lib/drawio.ts); no other page needs it. The draw.io Flowplan ships is on
// this origin, which 'self' allows already (#454).
export function editorFrameOrigins(path: string): string[] {
  if (path !== "/") return [];
  const drawio = drawioServerConfig();
  return drawio && !drawio.bundled && drawio.origin ? [drawio.origin] : [];
}

// The office server (#1664, lib/office-server.ts) only on the page that shows
// its editor (/office/<file>): there it may be framed and gets the form with
// its token. Asked every time, so a new address counts at once.
async function officeOrigins(path: string): Promise<string[]> {
  if (!path.startsWith("/office/")) return [];
  try {
    return await (await import("./lib/office-server")).officeFrameOrigins(path);
  } catch {
    return [];
  }
}

// Lookups the proxy would repeat for every request, kept for a few seconds:
// host → custom domain state, and the origins of block extensions.
const CACHE_MS = 10_000;
const hostCache = new Map<string, { at: number; state: HostState }>();
let pluginOriginCache: { at: number; origins: string[] } | null = null;
async function pluginOrigins() {
  if (pluginOriginCache && Date.now() - pluginOriginCache.at < CACHE_MS) return pluginOriginCache.origins;
  let origins: string[] = [];
  try {
    const { pluginFrameOrigins } = await import("./lib/plugin-origins");
    origins = await pluginFrameOrigins();
  } catch {}
  pluginOriginCache = { at: Date.now(), origins };
  return origins;
}
// Whether Google embeds are allowed (#1095, lib/instance-settings.ts).
let embedPolicyCache: { at: number; policy: EmbedPolicy } | null = null;
async function embedPolicy(): Promise<EmbedPolicy> {
  if (embedPolicyCache && Date.now() - embedPolicyCache.at < CACHE_MS) return embedPolicyCache.policy;
  let policy: EmbedPolicy = { google: true };
  try {
    const { instanceSettings } = await import("./lib/instance-settings");
    policy = { google: (await instanceSettings()).googleEmbeds };
  } catch {}
  embedPolicyCache = { at: Date.now(), policy };
  return policy;
}
// The mail client's origins (docs/specs/mail.md, lib/mail-client-config.ts):
// none while it is off.
let mailConnectCache: { at: number; origins: string[]; on: boolean } | null = null;
async function mailConnectOrigins(host: string, https: boolean): Promise<string[]> {
  if (!mailConnectCache || Date.now() - mailConnectCache.at >= CACHE_MS) {
    let origins: string[] = [],
      on = false;
    try {
      const [{ instanceSettings }, { mailClientConnectOrigins, mailClientForcedOff }] = await Promise.all([import("./lib/instance-settings"), import("./lib/mail-client-config")]);
      const settings = await instanceSettings();
      on = settings.mailClient && !mailClientForcedOff();
      origins = mailClientConnectOrigins(settings);
    } catch {}
    mailConnectCache = { at: Date.now(), origins, on };
  }
  if (!mailConnectCache.on) return [];
  // The relay on the host the page came from (only a plain host name and port).
  const relay = /^[a-z0-9.-]+(:\d{1,5})?$/.test(host) ? [`${https ? "wss" : "ws"}://${host}`] : [];
  return [...relay, ...mailConnectCache.origins];
}
// The configured marketplace, for submitting from the publish dialog (#1542,
// lib/marketplace-connect.ts): only the app itself (/), only while the
// marketplace is on, and only the browser goes there.
let marketplaceCache: { at: number; origins: string[] } | null = null;
async function marketplaceConnectOrigins(path: string): Promise<string[]> {
  if (path !== "/") return [];
  if (!marketplaceCache || Date.now() - marketplaceCache.at >= CACHE_MS) {
    let origins: string[] = [];
    try {
      const { marketplaceConfig } = await import("./lib/marketplace-config");
      const config = await marketplaceConfig();
      origins = config ? [config.origin] : [];
    } catch {}
    marketplaceCache = { at: Date.now(), origins };
  }
  return marketplaceCache.origins;
}
// Booking pages (#1657, lib/appointments/embed.ts): the websites a page's
// owner allowed may show it in a frame, private links nobody. Asked every
// time, so a website that was removed is refused at once; when in doubt it
// stays refused. next.config.ts leaves X-Frame-Options of /book/ to this.
async function bookingFraming(path: string) {
  const address = bookingAddress(path);
  if (!address) return null;
  let websites: string[] = [];
  if (address.page)
    try {
      websites = await (await import("./lib/appointments/store")).websitesOf(address.page);
    } catch {}
  return framing(address, websites);
}
const framed = (response: NextResponse, rule: Awaited<ReturnType<typeof bookingFraming>>) => {
  if (rule?.options) response.headers.set("X-Frame-Options", rule.options);
  return response;
};
// The host of FLOWPLAN_EXTENSION_ORIGIN when it is not the app's own.
function extensionHost() {
  const raw = (process.env.FLOWPLAN_EXTENSION_ORIGIN || "").trim();
  if (!raw) return null;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === new URL(process.env.APP_URL || "http://localhost:3000").hostname.toLowerCase() ? null : host;
  } catch {
    return null;
  }
}
// Host names that may be custom domains: not the instance's own, not an IP
// address or a name without a dot.
function candidateHost(host: string) {
  if (!host || !host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[")) return false;
  try {
    if (host === new URL(process.env.APP_URL || "http://localhost:3000").hostname.toLowerCase()) return false;
  } catch {}
  // Nor the address for public pages (#819), nor another address of the
  // app (APP_ALIASES, #1127).
  if (host === publicPagesHost() || appAliasOrigins().some((o) => new URL(o).hostname.toLowerCase() === host)) return false;
  return true;
}
async function customHostState(host: string): Promise<HostState> {
  if (!candidateHost(host)) return { status: "none" };
  const cached = hostCache.get(host);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.state;
  let state: HostState = { status: "none" };
  try {
    const { hostState } = await import("./lib/custom-domains");
    state = await hostState(host);
  } catch {}
  if (hostCache.size > 1000) hostCache.clear();
  hostCache.set(host, { at: Date.now(), state });
  return state;
}
// Requests that get no policy: API answers, build files, icons and fonts;
// prefetches keep the nonce of the page that loads them. The shipped
// draw.io (/drawio/, #454) brings its own (lib/drawio-bundle.ts), and so
// does the display in a browser (/display, lib/displays/web/page.ts), whose
// script old television browsers load without a nonce.
const POLICY_EXCLUDED =
  /^\/(api\/|drawio\/|display$|display\/|ext\/|_next\/static|_next\/image|fonts\/|icons\/|sw\.js$|fonts\.css$|manifest\.webmanifest$|icon\.svg$|favicon\.ico$)/;
const servedOverHttps = (request: NextRequest) =>
  upgradeInsecureRequests({ forwardedProto: request.headers.get("x-forwarded-proto"), requestProtocol: request.nextUrl.protocol });
// Only the router's prefetches (RSC payloads, never a document): a browser
// prefetch ("Purpose: prefetch", <link rel=prefetch>, speculation rules)
// fetches the HTML page that a later navigation shows, so it gets the
// policy like any page.
const prefetch = (request: NextRequest) => request.headers.has("next-router-prefetch") && request.headers.has("rsc");

// The running build (Next's BUILD_ID, lib/offline-assets-server.ts) in
// every answer that passes here, pages and API alike: stored copies of the
// app compare it with the build they belong to (#61, lib/stale-copy.ts).
// The pages carry the id anyway, so it tells a visitor nothing new.
let build: string | null = null;
async function withBuild(response: NextResponse) {
  if (build === null) {
    try {
      const { runningBuild } = await import("./lib/offline-assets-server");
      build = runningBuild();
    } catch {
      build = "";
    }
  }
  if (build) response.headers.set(BUILD_HEADER, build);
  return response;
}

// Addresses and networks the administrators blocked (Administration →
// Sicherheit, lib/security-events.ts) get nothing but a short refusal.
async function blocked(request: NextRequest) {
  try {
    const { blockedRequest } = await import("./lib/security-events");
    return await blockedRequest(request.headers);
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  if (await blocked(request))
    return new NextResponse("Forbidden", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const path = request.nextUrl.pathname;
  const host = (request.headers.get("host") || "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  // The extension origin of Flowlets (FLOWPLAN_EXTENSION_ORIGIN, #1318)
  // serves their files (/ext/, with their own policy) and nothing else,
  // never with the app's cookies.
  const extension = extensionHost();
  if (extension && host === extension) {
    if (!path.startsWith("/ext/"))
      return new NextResponse("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" } });
    const headers = new Headers(request.headers);
    headers.delete("cookie");
    headers.delete("authorization");
    return NextResponse.next({ request: { headers } });
  }
  // A custom domain (lib/custom-domains.ts) shows one publication and
  // nothing else; its requests never carry the app's cookies or tokens.
  const custom = await customHostState(host);
  if (custom.status !== "none") return customHostResponse(request, custom, host);
  // The address for public pages (PUBLIC_PAGES_URL, #819, lib/public-pages.ts):
  // only the public pages, without the app's session.
  if (onPublicHost(host)) return publicHostResponse(request, path);
  // On the app's address, public pages move there – except into a frame of
  // the app itself (framedByApp).
  const moved = framedByApp(request.headers) ? null : appHostRedirect(path, request.nextUrl.search, request.method);
  if (moved) return NextResponse.redirect(moved, 308);
  // The custom domain and public host markers are set here only; nobody
  // brings their own.
  const forged = request.headers.has(CUSTOM_HOST_HEADER) || request.headers.has(PUBLIC_HOST_HEADER);
  // CalDAV speaks PROPFIND and REPORT, which route handlers do not accept.
  if (path.startsWith("/api/caldav") || path.startsWith("/.well-known/caldav")) {
    const { handleCalDav } = await import("./lib/caldav");
    return handleCalDav(request);
  }
  // CardDAV (contacts databases, lib/carddav.ts) for the same reason.
  if (path.startsWith("/api/carddav") || path.startsWith("/.well-known/carddav")) {
    const { handleCardDav } = await import("./lib/carddav");
    return handleCardDav(request);
  }
  // Signed in (or out) by a trusted reverse proxy: the request goes on with
  // the new session cookie, and the answer sets it.
  const auth = await proxySignIn(request, path);
  const pass = () => {
    if (!forged && !auth) return withBuild(NextResponse.next());
    const headers = new Headers(request.headers);
    headers.delete(CUSTOM_HOST_HEADER);
    headers.delete(PUBLIC_HOST_HEADER);
    auth?.request(headers);
    const response = NextResponse.next({ request: { headers } });
    auth?.response(response);
    return withBuild(response);
  };
  if (POLICY_EXCLUDED.test(path) || prefetch(request)) {
    // Not a page to look at: framed by nobody else (X-Frame-Options).
    const response = framed(await pass(), bookingAddress(path) && framing({ page: null }, []));
    // The installed app's name and icons follow the host (#1127,
    // lib/branding.ts): no cache may hand one host's manifest to another.
    if (path === "/manifest.webmanifest") response.headers.set("Vary", "Host");
    return response;
  }
  // Trailing slashes are kept for CalDAV (next.config.ts); pages redirect
  // to the address without one, as before.
  if (path.length > 1 && path.endsWith("/")) {
    const url = request.nextUrl.clone();
    url.pathname = path.replace(/\/+$/, "");
    return NextResponse.redirect(url, 308);
  }
  const dev = process.env.NODE_ENV === "development";
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const https = servedOverHttps(request);
  const rule = await bookingFraming(path);
  const office = await officeOrigins(path);
  const policy = contentSecurityPolicy(nonce, dev, await pluginOrigins(), https, [...editorFrameOrigins(path), ...office], await embedPolicy(), [
    ...(await mailConnectOrigins((request.headers.get("host") || "").toLowerCase(), https)),
    ...(await marketplaceConnectOrigins(path)),
    // Connecting an app (/oauth/authorize, #1862): never in a frame, not even
    // one of this instance.
  ], path.startsWith("/oauth/") ? "'none'" : rule?.ancestors, office);
  const headers = new Headers(request.headers);
  headers.delete(CUSTOM_HOST_HEADER);
  headers.delete(PUBLIC_HOST_HEADER);
  if (nonce) headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  auth?.request(headers);
  markPublicTexts(headers, path);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  auth?.response(response);
  return withBuild(framed(response, rule));
}

// Sign-in through a trusted reverse proxy (AUTH_PROXY_USER_HEADER,
// lib/proxy-auth.ts) for pages and API requests – not for build files,
// icons or the health check. null: nothing changes.
const PROXY_AUTH_SKIPPED = /^\/(_next\/static|drawio\/|_next\/image|fonts\/|icons\/|sw\.js$|fonts\.css$|manifest\.webmanifest$|icon\.svg$|favicon\.ico$|api\/health$)/;
async function proxySignIn(request: NextRequest, path: string) {
  if (!process.env.AUTH_PROXY_USER_HEADER?.trim() || PROXY_AUTH_SKIPPED.test(path)) return null;
  try {
    const { proxySignInStep, proxyStepCookies } = await import("./lib/proxy-auth");
    return proxyStepCookies(await proxySignInStep(request.headers));
  } catch (e) {
    console.error("Sign-in through the reverse proxy failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

// The address for public pages (PUBLIC_PAGES_URL, #819): the public pages,
// their APIs and the build's files; the rest of the app is on APP_URL. No
// cookie but the unlock of protected links and the language reaches the
// app here, nor an Authorization header: the app's session never applies.
async function publicHostResponse(request: NextRequest, path: string) {
  const route = publicHostRoute(path, request.method);
  if (route.kind === "notFound")
    return new NextResponse("Not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" },
    });
  // Shared pages stay out of search engines, as on the app's address.
  if (route.kind === "robots")
    return new NextResponse("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  if (route.kind === "app") return NextResponse.redirect(`${appOrigin()}${path}${request.nextUrl.search}`, 308);
  if (path.length > 1 && path.endsWith("/")) {
    const url = request.nextUrl.clone();
    url.pathname = path.replace(/\/+$/, "");
    return NextResponse.redirect(url, 308);
  }
  const headers = new Headers(request.headers);
  const kept = publicHostCookies(request.headers.get("cookie"));
  if (kept) headers.set("cookie", kept);
  else headers.delete("cookie");
  headers.delete("authorization");
  headers.delete(CUSTOM_HOST_HEADER);
  headers.set(PUBLIC_HOST_HEADER, "1");
  const page = !POLICY_EXCLUDED.test(path) && !prefetch(request);
  let policy = "";
  const rule = page ? await bookingFraming(path) : bookingAddress(path) && framing({ page: null }, []);
  if (page) {
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === "development", await pluginOrigins(), servedOverHttps(request), [], await embedPolicy(), [], rule?.ancestors);
    markPublicTexts(headers, path);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", policy);
  }
  const response = NextResponse.next({ request: { headers } });
  if (policy) response.headers.set("Content-Security-Policy", policy);
  return withBuild(framed(response, rule));
}

async function customHostResponse(request: NextRequest, state: HostState, host: string) {
  const route = customHostRoute(state, request.nextUrl.pathname, request.method);
  const secure = (response: NextResponse) => {
    // Never a cookie on a custom domain, never framed.
    response.headers.delete("set-cookie");
    response.headers.set("X-Frame-Options", "DENY");
    return response;
  };
  const plain = (body: string, status = 200) =>
    secure(
      new NextResponse(body, {
        status,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        },
      }),
    );
  if (route.kind === "notFound") return plain("Not found", 404);
  if (route.kind === "redirect") {
    const url = request.nextUrl.clone();
    url.pathname = route.path;
    return secure(NextResponse.redirect(url, 308));
  }
  // Without the visitor's cookies and credentials: the app's session never
  // applies here, even if a browser held one for this host.
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  headers.delete("authorization");
  headers.set(CUSTOM_HOST_HEADER, host);
  const page = route.kind === "rewrite" && route.path.startsWith("/share/");
  let policy = "default-src 'none'; frame-ancestors 'none'";
  if (page) {
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    policy = customHostPolicy(
      contentSecurityPolicy(nonce, process.env.NODE_ENV === "development", await pluginOrigins(), servedOverHttps(request), [], await embedPolicy()),
    );
    markPublicTexts(headers, route.path);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", policy);
  }
  let response: NextResponse;
  if (route.kind === "rewrite") {
    const url = request.nextUrl.clone();
    url.pathname = route.path;
    response = NextResponse.rewrite(url, { request: { headers } });
  } else response = NextResponse.next({ request: { headers } });
  // Static assets and the publication's read endpoints keep their own type;
  // only pages get the full policy.
  if (page || route.kind === "rewrite") response.headers.set("Content-Security-Policy", policy);
  return secure(response);
}

export const config = {
  matcher: [
    // Every request without a body: custom domains (lib/custom-domains.ts)
    // must not reach the app. Requests with a body are left out – the proxy
    // would buffer uploads in memory (proxyClientMaxBodySize) and cut them
    // off at 10 MB – and are guarded by the origin check and by never
    // carrying cookies there. A body sent in chunks (Transfer-Encoding,
    // no Content-Length) is one too. The address block applies to them in
    // app/api/[...path]/route.ts, and handlers read bodies with a limit
    // (lib/request-body.ts).
    {
      source: "/:path*",
      missing: [
        { type: "header", key: "content-length" },
        { type: "header", key: "transfer-encoding" },
      ],
    },
    "/api/caldav",
    "/api/caldav/:path*",
    "/.well-known/caldav",
    "/.well-known/caldav/:path*",
    "/api/carddav",
    "/api/carddav/:path*",
    "/.well-known/carddav",
    "/.well-known/carddav/:path*",
    // Pages with a body (forms posting to themselves).
    "/((?!api/|_next/static|_next/image|fonts/|icons/|sw\\.js|fonts\\.css|manifest\\.webmanifest|icon\\.svg|favicon\\.ico).*)",
  ],
};
