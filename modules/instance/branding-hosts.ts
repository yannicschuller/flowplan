// The host names this instance answers as the app (#1127): APP_URL's, the
// address for public pages (PUBLIC_PAGES_URL, #819) and the further
// addresses of APP_ALIASES – the operator's list, set where the reverse
// proxy is set up:
//
//   APP_ALIASES=https://team-a.example.com,https://team-b.example.com
//
// A domain branding profile (modules/publishing/branding.ts) may only name one of these
// hosts, and a request's Host header picks a profile only when it is one
// of them and an administrator gave it a profile: any other Host header
// gets the instance's own branding. Sessions stay per origin (each host
// has its own cookies); changes from an alias are accepted only on that
// alias itself (modules/auth/auth.ts checkOrigin). Pure, without imports beyond
// modules/instance/public-origin.ts: proxy.ts, the server and tests use it.
// In instance, not publishing, because the sign-in check of auth reads it.
import { appOrigin, publicPagesHost, requestHost } from "./public-origin";

type Env = Record<string, string | undefined>;

const originOf = (value: string) => {
  const v = value.trim();
  if (!/^https?:\/\/[^\s/]+\/?$/i.test(v)) return null;
  try {
    const url = new URL(v);
    return url.username || url.password ? null : url.origin;
  } catch {
    return null;
  }
};
// The further origins of the app (APP_ALIASES): valid http(s) origins
// without path, not APP_URL's or the public pages' own.
export function appAliasOrigins(env: Env = process.env): string[] {
  const app = appOrigin(env);
  const publicHost = publicPagesHost(env);
  const out = new Set<string>();
  for (const part of (env.APP_ALIASES || "").split(/[\s,]+/)) {
    if (!part) continue;
    const origin = originOf(part);
    if (!origin || origin === app || new URL(origin).hostname.toLowerCase() === publicHost) continue;
    out.add(origin);
  }
  return [...out];
}
export const appHostName = (env: Env = process.env) => new URL(appOrigin(env)).hostname.toLowerCase();
// Every host a branding profile may name: the app's, the public pages'
// and the aliases'.
export function brandableHosts(env: Env = process.env): string[] {
  const hosts = [appHostName(env), publicPagesHost(env), ...appAliasOrigins(env).map((o) => new URL(o).hostname.toLowerCase())].filter((h): h is string => !!h);
  return [...new Set(hosts)];
}
// The host of a request that may carry a profile, or null: only a host of
// brandableHosts, whatever the client sent.
export function brandableHost(rawHost: string | null | undefined, env: Env = process.env): string | null {
  const host = requestHost(rawHost);
  return host && brandableHosts(env).includes(host) ? host : null;
}
// A change from an alias origin is accepted only when it arrives on that
// alias itself (the request's Host): another site cannot send it, since
// browsers set Origin themselves.
export function aliasOriginAllowed(origin: string | null | undefined, rawHost: string | null | undefined, env: Env = process.env) {
  if (!origin) return false;
  const alias = appAliasOrigins(env).find((o) => o === origin);
  if (!alias) return false;
  return new URL(alias).host.toLowerCase() === (rawHost || "").toLowerCase().replace(/\.$/, "") || new URL(alias).hostname.toLowerCase() === requestHost(rawHost);
}
