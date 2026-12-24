import { httpRedirect } from "@/modules/platform/http-redirect";
import {
  CUSTOM_HOST_HEADER,
  customHostPolicy,
  customHostRoute,
  type HostState,
} from "@/modules/publishing/custom-domain-routing";
import { upgradeInsecureRequests } from "@/modules/platform/instance-https";
import { appAliasOrigins } from "@/modules/instance/branding-hosts";
import { embedFrameOrigins, type EmbedPolicy } from "@/modules/document-model/embed-providers";
import { bookingAddress, framing } from "@/modules/appointments/embed";
import { PATH_HEADER } from "@/modules/i18n/catalog-parts-client";
import { drawioServerConfig } from "@/modules/drawio/drawio-bundle";
import { mediaServerOrigins } from "@/modules/instance/media-config";
import { appHostRedirect, appOrigin, framedByApp, onPublicHost, PUBLIC_HOST_HEADER, publicHostCookies, publicHostRoute, publicPagesHost } from "@/modules/publishing/public-pages";

// Content Security Policy for every page. Scripts run only with the nonce
// of this request (the renderer adds it to its own scripts), so an injected
// script tag does nothing even if it slips past the HTML cleaning. Styles
// stay 'unsafe-inline' (the editor, KaTeX and Mermaid set inline styles);
// images may come from any HTTPS address (pasted pictures, link cards);
// frames only from the supported embed players and block extensions.
// "upgrade-insecure-requests" only where the instance is served over HTTPS
// (modules/platform/instance-https.ts): on plain http it would send every script and
// style to an https address nobody answers (#62).
// The players come from modules/document-model/embed-providers.ts; Google's (#1095) only while
// the administrators allow Google embeds (instance setting googleEmbeds).

// editorFrames: frames only the app's editor opens (draw.io, modules/document-model/drawio.ts),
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
    // Block extensions (modules/marketplace/plugins.ts) load their frames from their own origins.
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
// modules/document-model/drawio.ts); no other page needs it. The draw.io Flowplan ships is on
// this origin, which 'self' allows already (#454).
export function editorFrameOrigins(path: string): string[] {
  if (path !== "/" && !path.startsWith("/w/")) return [];
  const drawio = drawioServerConfig();
  return drawio && !drawio.bundled && drawio.origin ? [drawio.origin] : [];
}

// The office server (#1664, modules/office/office-server.ts) only on the page that shows
// its editor (/office/<file>): there it may be framed and gets the form with
// its token. Asked every time, so a new address counts at once.
async function officeOrigins(path: string): Promise<string[]> {
  if (!path.startsWith("/office/")) return [];
  try {
    return await (await import("./modules/office/office-server")).officeFrameOrigins(path);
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
    const { pluginFrameOrigins } = await import("@/modules/marketplace/plugin-origins");
    origins = await pluginFrameOrigins();
  } catch {}
  pluginOriginCache = { at: Date.now(), origins };
  return origins;
}
// Whether Google embeds are allowed (#1095, modules/instance/instance-settings.ts).
let embedPolicyCache: { at: number; policy: EmbedPolicy } | null = null;
async function embedPolicy(): Promise<EmbedPolicy> {
  if (embedPolicyCache && Date.now() - embedPolicyCache.at < CACHE_MS) return embedPolicyCache.policy;
  let policy: EmbedPolicy = { google: true };
  try {
    const { instanceSettings } = await import("@/modules/instance/instance-settings");
    policy = { google: (await instanceSettings()).googleEmbeds };
  } catch {}
  embedPolicyCache = { at: Date.now(), policy };
  return policy;
}
// The mail client's origins (docs/specs/mail.md, modules/mail/mail-client-config.ts):
// none while it is off.
let mailConnectCache: { at: number; origins: string[]; on: boolean } | null = null;
async function mailConnectOrigins(host: string, https: boolean): Promise<string[]> {
  if (!mailConnectCache || Date.now() - mailConnectCache.at >= CACHE_MS) {
    let origins: string[] = [],
      on = false;
    try {
      const [{ instanceSettings }, { mailClientConnectOrigins, mailClientForcedOff }] = await Promise.all([import("./modules/instance/instance-settings"), import("./modules/mail/mail-client-config")]);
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
// modules/ui/marketplace-connect.ts): only the app itself (/ and /w/), only while the
// marketplace is on, and only the browser goes there.
let marketplaceCache: { at: number; origins: string[] } | null = null;
async function marketplaceConnectOrigins(path: string): Promise<string[]> {
  if (path !== "/" && !path.startsWith("/w/")) return [];
  if (!marketplaceCache || Date.now() - marketplaceCache.at >= CACHE_MS) {
    let origins: string[] = [];
    try {
      const { marketplaceConfig } = await import("@/modules/marketplace/marketplace-config");
      const config = await marketplaceConfig();
      origins = config ? [config.origin] : [];
    } catch {}
    marketplaceCache = { at: Date.now(), origins };
  }
  return marketplaceCache.origins;
}
// Booking pages (#1657, modules/appointments/embed.ts): the websites a page's
// owner allowed may show it in a frame, private links nobody. Asked every
// time, so a website that was removed is refused at once; when in doubt it
// stays refused. app/http-entry.ts leaves X-Frame-Options of such a page out.
async function bookingFraming(path: string) {
  const address = bookingAddress(path);
  if (!address) return null;
  let websites: string[] = [];
  if (address.page)
    try {
      websites = await (await import("@/modules/appointments/store")).websitesOf(address.page);
    } catch {}
  return framing(address, websites);
}
const framed = (response: Response, rule: Awaited<ReturnType<typeof bookingFraming>>) => {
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
    const { hostState } = await import("@/modules/publishing/custom-domains");
    state = await hostState(host);
  } catch {}
  if (hostCache.size > 1000) hostCache.clear();
  hostCache.set(host, { at: Date.now(), state });
  return state;
}
// Requests that get no policy: API answers, build files, icons and fonts;
// the shipped
// draw.io (/drawio/, #454) brings its own (modules/drawio/drawio-bundle.ts), and so
// does the display in a browser (/display, modules/displays/web/page.ts), whose
// script old television browsers load without a nonce.
const POLICY_EXCLUDED =
  /^\/(api\/(?!docs\/?$)|assets\/|drawio\/|display$|display\/|ext\/|fonts\/|icons\/|sw\.js$|fonts\.css$|manifest\.webmanifest$|icon\.svg$|favicon\.ico$)/;
const servedOverHttps = (request: Request) =>
  upgradeInsecureRequests({ forwardedProto: request.headers.get("x-forwarded-proto"), requestProtocol: new URL(request.url).protocol });
// The running build (modules/offline/offline-assets-server.ts) in
// every answer that passes here, pages and API alike: stored copies of the
// app compare it with the build they belong to (#61, modules/platform/stale-copy.ts).
// The pages carry the id anyway, so it tells a visitor nothing new.
let build: string | null = null;
async function runningBuildId() {
  if (build === null) {
    try {
      const { runningBuild } = await import("@/modules/offline/offline-assets-server");
      build = runningBuild();
    } catch {
      build = "";
    }
  }
  return build;
}

// Addresses and networks the administrators blocked (Administration →
// Sicherheit, modules/auth/security-events.ts) get nothing but a short refusal.
async function blocked(request: Request) {
  try {
    const { blockedRequest } = await import("@/modules/auth/security-events");
    return await blockedRequest(request.headers);
  } catch {
    return false;
  }
}

type Forward = (options: {
  headers: Headers;
  rewrite?: URL;
  auth?: Awaited<ReturnType<typeof proxySignIn>>;
  build?: string;
}) => Response | Promise<Response>;

// Browser prefetches also receive a fresh nonce.
export async function routeHttp(request: Request, forward: Forward): Promise<Response> {
  if (await blocked(request))
    return new Response("Forbidden", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const url = new URL(request.url);
  const path = url.pathname;
  const host = (request.headers.get("host") || url.host).toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  // The extension origin of Flowlets (FLOWPLAN_EXTENSION_ORIGIN, #1318)
  // serves their files (/ext/, with their own policy) and nothing else,
  // never with the app's cookies.
  const extension = extensionHost();
  if (extension && host === extension) {
    if (!path.startsWith("/ext/"))
      return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" } });
    const headers = cleanRequestHeaders(request);
    headers.delete("cookie");
    headers.delete("authorization");
    return forward({ headers });
  }
  // A custom domain (modules/publishing/custom-domains.ts) shows one publication and
  // nothing else; its requests never carry the app's cookies or tokens.
  const custom = await customHostState(host);
  if (custom.status !== "none") return customHostResponse(request, custom, host, forward);
  // The address for public pages (PUBLIC_PAGES_URL, #819, modules/publishing/public-pages.ts):
  // only the public pages, without the app's session.
  if (onPublicHost(host)) return publicHostResponse(request, path, forward);
  // On the app's address, public pages move there – except into a frame of
  // the app itself (framedByApp).
  const moved = framedByApp(request.headers) ? null : appHostRedirect(path, url.search, request.method);
  if (moved) return httpRedirect(moved, { status: 308 });
  // CalDAV and CardDAV also speak PROPFIND and REPORT.
  if (path.startsWith("/api/caldav") || path.startsWith("/.well-known/caldav")) {
    const { handleCalDav } = await import("@/modules/calendar/caldav");
    return handleCalDav(request);
  }
  if (path.startsWith("/api/carddav") || path.startsWith("/.well-known/carddav")) {
    const { handleCardDav } = await import("@/modules/contacts/carddav");
    return handleCardDav(request);
  }
  // Signed in (or out) by a trusted reverse proxy: the request goes on with
  // the new session cookie, and the answer sets it.
  const auth = request.method === "GET" || request.method === "HEAD" || !path.startsWith("/api/")
    ? await proxySignIn(request, path)
    : null;
  const headers = cleanRequestHeaders(request);
  auth?.request(headers);
  const build = await runningBuildId();
  if (POLICY_EXCLUDED.test(path)) return forward({ headers, auth, build });
  // Trailing slashes are kept for CalDAV; pages redirect
  // to the address without one, as before.
  if (path.length > 1 && path.endsWith("/")) {
    const url = new URL(request.url);
    url.pathname = path.replace(/\/+$/, "");
    return httpRedirect(url, { status: 308 });
  }
  const dev = process.env.NODE_ENV === "development";
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const https = servedOverHttps(request);
  const rule = await bookingFraming(path);
  const office = await officeOrigins(path);
  const policy = contentSecurityPolicy(nonce, dev, await pluginOrigins(), https, [...editorFrameOrigins(path), ...office], await embedPolicy(), [
    ...(await mailConnectOrigins((request.headers.get("host") || "").toLowerCase(), https)),
    ...(await marketplaceConnectOrigins(path)),
  ], rule?.ancestors, office);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  // The route whose catalogue parts the page loads (src/server/document.ts).
  headers.set(PATH_HEADER, path);
  const response = await forward({ headers, auth, build });
  response.headers.set("Content-Security-Policy", policy);
  return framed(response, rule);
}

// Sign-in through a trusted reverse proxy (AUTH_PROXY_USER_HEADER,
// modules/auth/proxy-auth.ts) for pages and API requests – not for build files,
// icons or the health check. null: nothing changes.
const PROXY_AUTH_SKIPPED = /^\/(assets\/|drawio\/|fonts\/|icons\/|sw\.js$|fonts\.css$|manifest\.webmanifest$|icon\.svg$|favicon\.ico$|api\/health$)/;
async function proxySignIn(request: Request, path: string) {
  if (!process.env.AUTH_PROXY_USER_HEADER?.trim() || PROXY_AUTH_SKIPPED.test(path)) return null;
  try {
    const { proxySignInStep, proxyStepCookies } = await import("@/modules/auth/proxy-auth");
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
async function publicHostResponse(request: Request, path: string, forward: Forward) {
  if (path === "/_serverFn" || path.startsWith("/_serverFn/")) return new Response("Not found", { status: 404 });
  const route = publicHostRoute(path, request.method);
  if (route.kind === "notFound")
    return new Response("Not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" },
    });
  // Shared pages stay out of search engines, as on the app's address.
  if (route.kind === "robots")
    return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  if (route.kind === "app") return httpRedirect(`${appOrigin()}${path}${new URL(request.url).search}`, { status: 308 });
  if (path.length > 1 && path.endsWith("/")) {
    const url = new URL(request.url);
    url.pathname = path.replace(/\/+$/, "");
    return httpRedirect(url, { status: 308 });
  }
  const headers = cleanRequestHeaders(request);
  const kept = publicHostCookies(request.headers.get("cookie"));
  if (kept) headers.set("cookie", kept);
  else headers.delete("cookie");
  headers.delete("authorization");
  headers.set(PUBLIC_HOST_HEADER, "1");
  const page = !POLICY_EXCLUDED.test(path);
  let policy = "";
  const rule = page ? await bookingFraming(path) : null;
  if (page) {
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === "development", await pluginOrigins(), servedOverHttps(request), [], await embedPolicy(), [], rule?.ancestors);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", policy);
    headers.set(PATH_HEADER, path);
  }
  const response = await forward({ headers, build: await runningBuildId() });
  if (policy) response.headers.set("Content-Security-Policy", policy);
  return framed(response, rule);
}

function cleanRequestHeaders(request: Request) {
  const headers = new Headers(request.headers);
  headers.delete(CUSTOM_HOST_HEADER);
  headers.delete(PUBLIC_HOST_HEADER);
  headers.delete("x-nonce");
  headers.delete("Content-Security-Policy");
  headers.delete(PATH_HEADER);
  return headers;
}

async function customHostResponse(request: Request, state: HostState, host: string, forward: Forward) {
  const route = customHostRoute(state, new URL(request.url).pathname, request.method);
  const secure = (response: Response) => {
    // Never a cookie on a custom domain, never framed.
    response.headers.delete("set-cookie");
    response.headers.set("X-Frame-Options", "DENY");
    return response;
  };
  const plain = (body: string, status = 200) =>
    secure(
      new Response(body, {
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
    const url = new URL(request.url);
    url.pathname = route.path;
    return secure(httpRedirect(url, { status: 308 }));
  }
  // Without the visitor's cookies and credentials: the app's session never
  // applies here, even if a browser held one for this host.
  const headers = cleanRequestHeaders(request);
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
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", policy);
    headers.set(PATH_HEADER, route.path);
  }
  let rewrite: URL | undefined;
  if (route.kind === "rewrite") {
    rewrite = new URL(request.url);
    rewrite.pathname = route.path;
  }
  const response = await forward({ headers, rewrite });
  // Static assets and the publication's read endpoints keep their own type;
  // only pages get the full policy.
  if (page || route.kind === "rewrite") response.headers.set("Content-Security-Policy", policy);
  return secure(response);
}
