// An own address for public pages (#819): with PUBLIC_PAGES_URL (e.g.
// https://share.flowplan.org) published pages, share links, public forms and
// the report form live on that host, the app on APP_URL. Phishing put on a
// public page then gets the public host blocked by browsers and filters,
// not the app's. Both hosts reach the same server; proxy.ts decides by the
// Host header:
//
// - On the public host only the public routes answer (publicHostRoute):
//   /share/…, /forms/…, /book/… (appointments, #1655), /collect/… (files for a folder, #1661), /report, their APIs and the build's assets; other
//   pages go to the app (308), other API addresses are not found. No
//   session cookie is read there (the request loses every cookie but the
//   unlock cookie of password-protected links and the language).
// - On the app host the public pages move there (appHostRedirect, 308);
//   forms decide themselves (app/forms/[token]/page.tsx), since members-only
//   forms need the app's session.
// - Every address built for others (dialogs, API answers, e-mails, QR codes,
//   link previews, reports) uses publicBase().
//
// Pure and without imports: used by proxy.ts, the server and the browser.

export const PUBLIC_HOST_HEADER = "x-flowplan-public-host";
// The public address for the browser (app/layout.tsx), read by
// clientPublicBase().
export const PUBLIC_PAGES_META = "flowplan-public-pages";

const origin = (value: string | undefined) => {
  const v = (value || "").trim();
  if (!/^https?:\/\/\S+$/i.test(v)) return null;
  try {
    return new URL(v).origin;
  } catch {
    return null;
  }
};
export const appOrigin = (env: Record<string, string | undefined> = process.env) => origin(env.APP_URL) || "http://localhost:3000";
// The public pages' own origin, or null when unset, invalid or the app's own.
export function publicPagesOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const own = origin(env.PUBLIC_PAGES_URL);
  return own && own !== appOrigin(env) ? own : null;
}
export function publicPagesHost(env: Record<string, string | undefined> = process.env): string | null {
  const own = publicPagesOrigin(env);
  return own ? new URL(own).hostname.toLowerCase() : null;
}
// The host of a Host header, without port and final dot.
export const requestHost = (host: string | null | undefined) => (host || "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
// Whether a request came in on the address for public pages.
export const onPublicHost = (host: string | null | undefined, env: Record<string, string | undefined> = process.env) => {
  const own = publicPagesHost(env);
  return !!own && requestHost(host) === own;
};
// Where public addresses start: the public host, else the app.
export const publicBase = (env: Record<string, string | undefined> = process.env) => publicPagesOrigin(env) || appOrigin(env);

// The pages that are public by nature.
export const PUBLIC_PAGE = /^\/(share|forms|book|collect)\/[^/]+(\/.*)?$|^\/report$/;
// Their APIs: reading and guest editing of shares, form submission and
// drafts, report sending.
export const PUBLIC_API = /^\/api\/(share|forms|book|collect)\/[^/]+(\/.*)?$|^\/api\/report$/;
// Build output and files every page needs (fonts, icons, the PDF viewer,
// Typst, the 3D and DWG viewers, translations).
// The pictures of a branding (#1127, /api/branding/<id>/<slot>): public,
// for reading, on every host.
export const BRANDING_ASSET = /^\/api\/branding\/[\w-]{1,64}\/[\w-]{1,32}$/;
export const isBrandingAssetRead = (path: string, method: string) => (method === "GET" || method === "HEAD") && BRANDING_ASSET.test(path);
// The pictures of a branding too.
const ASSET =
  /^\/(_next\/static\/|_next\/image$|fonts\/|icons\/|stickers\/|pdfjs\/|typst\/|occt\/|libredwg\/|i18n\/)|^\/(fonts\.css|icon\.svg|favicon\.ico|opengraph-image|manifest\.webmanifest)$|^\/api\/branding\/[\w-]{1,64}\/[\w-]{1,32}$/;
export const isPublicApiPath = (path: string) => PUBLIC_API.test(path) && !path.includes("..");

export type PublicHostRoute = { kind: "next" } | { kind: "robots" } | { kind: "app" } | { kind: "notFound" };
// What the public host does with a request.
export function publicHostRoute(path: string, method: string): PublicHostRoute {
  if (path.includes("..")) return { kind: "notFound" };
  if (path === "/robots.txt") return { kind: "robots" };
  if (PUBLIC_PAGE.test(path) || isPublicApiPath(path) || ASSET.test(path)) return { kind: "next" };
  // Anything else of the app (sign-in, the start page): there, for reading.
  if ((method === "GET" || method === "HEAD") && !path.startsWith("/api/")) return { kind: "app" };
  return { kind: "notFound" };
}
// A page of the app framing a public page of its own origin (the guest
// page of a call shows the page shared in the call through its link,
// components/scheduling/guest-meeting.tsx): the browser's fetch metadata
// says so. Moved to the public host, that frame would be cross-origin and
// refused (frame-ancestors 'self', X-Frame-Options SAMEORIGIN) – a blank
// frame – and the unlock cookie the guest got on the app host would not
// reach it. A visitor following a link (a top-level navigation) still moves.
type HeaderGetter = { get(name: string): string | null };
export const framedByApp = (headers: HeaderGetter) =>
  headers.get("sec-fetch-dest") === "iframe" && headers.get("sec-fetch-site") === "same-origin";
// On the app host: the address on the public host a public page moved to,
// or null. Forms are left to their page; "?copy=1" on a publication is the
// copy into a workspace, which needs the app's session.
export function appHostRedirect(path: string, search: string, method: string, env: Record<string, string | undefined> = process.env): string | null {
  const own = publicPagesOrigin(env);
  if (!own || (method !== "GET" && method !== "HEAD")) return null;
  if (!/^\/(share|book|collect)\/[^/]+(\/.*)?$|^\/report$/.test(path)) return null;
  if (path.startsWith("/share/") && new URLSearchParams(search).get("copy") === "1") return null;
  return `${own}${path}${search}`;
}
// Cookies the public host keeps: the unlock of a password-protected link
// (lib/share-access.ts) and the chosen language. Never the session.
const KEPT_COOKIES = new Set(["flowplan_share", "flowplan-lang"]);
export function publicHostCookies(header: string | null): string {
  if (!header) return "";
  return header
    .split(";")
    .map((c) => c.trim())
    .filter((c) => KEPT_COOKIES.has(c.split("=")[0]))
    .join("; ");
}

// An address of a public page: `/share/…`, `/forms/…` with the public base.
export const publicUrl = (path: string, env: Record<string, string | undefined> = process.env) => `${publicBase(env)}${path}`;

// In the browser: the public base the server named (app/layout.tsx), else
// the page's own origin.
export function clientPublicBase(): string {
  if (typeof document === "undefined") return "";
  const meta = document.querySelector<HTMLMetaElement>(`meta[name="${PUBLIC_PAGES_META}"]`)?.content;
  return meta && /^https?:\/\/[^/\s]+$/i.test(meta) ? meta : location.origin;
}
