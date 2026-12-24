// The addresses of the app and of its public pages (#819) and which API
// addresses are public by nature. Cut out of modules/publishing/public-pages.ts,
// which re-exports these names: the sign-in check in modules/auth/auth.ts
// lets a request from the public host through for those APIs only.
// Pure and without imports: used by proxy.ts, the server and the browser.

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

// Their APIs: reading and guest editing of shares, form submission and
// drafts, report sending.
export const PUBLIC_API = /^\/api\/(share|forms|book|collect)\/[^/]+(\/.*)?$|^\/api\/report$/;
export const isPublicApiPath = (path: string) => PUBLIC_API.test(path) && !path.includes("..");
