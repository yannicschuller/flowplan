// Website icons beside mail (#1903, docs/specs/mail.md "Website icons"): the
// server asks the website of a mail's domain for its icon, itself – no icon
// service in between – and keeps the answer for a while. The domains come
// from strangers' mail, so nothing about them is trusted:
//
// - only names below a known public suffix, never an IP address or a local
//   name; the exact domain first, then the registrable one;
// - fetched with safeGet (lib/safe-fetch.ts): https on port 443, every hop
//   resolved, checked and pinned, no cookies, short limits. Icons are taken
//   only from the website itself, not from another host it names;
// - only raster pictures, drawn anew as a PNG of at most 64 px
//   (lib/link-pictures.ts): nothing of the original's bytes reaches a browser;
// - at most one request per domain at a time, a few per person and in all.
//
// What a person's mail contains stays theirs: icons are kept per person
// (table mail_icons), so neither the answer nor its speed tells anyone that
// somebody else has mail from a domain. The row holds a keyed hash instead
// of the domain and the picture sealed; nothing is logged.
import { domainToASCII } from "node:url";
import { parse } from "tldts";
import { allow } from "./action-limits";
import { one, run } from "./db";
import { scanHtml } from "./html-tokens";
import { instanceSettings } from "./instance-settings";
import { rasterKind, reencodePicture } from "./link-pictures";
import { localName, normalHost } from "./mail-relay-filter";
import { RefusedAddress, safeGet } from "./safe-fetch";
import { openSecret, sealSecret, signValue } from "./secret-box";

const DAY = 86_400_000;
export const ICON_KEEP_MS = 30 * DAY;
// A website that did not answer or had trouble: asked again after this.
export const ICON_RETRY_MS = 3_600_000;
export const ICON_BATCH = 25;
export const ICONS_PER_PERSON = 500;
export const ICONS_TOTAL = 10_000;
// Domains newly asked per person and hour.
export const ICON_FETCHES_PER_HOUR = 300;
// A request answers after this long; what is still on its way is `pending`.
const ANSWER_MS = 4_000;
const DOMAIN_MS = 8_000;
const REQUEST_MS = 4_000;
const HTML_BYTES = 200_000;
const ICON_BYTES = 200_000;
const PNG_BYTES = 24_000;
const MAX_PIXELS = 2048 * 2048;
const PER_PROCESS = 8;
const PER_PERSON = 3;
const MAX_WAITING = 400;
const USER_AGENT = "Mozilla/5.0 (compatible; Flowplan-MailIcon/1.0)";

// ---- Domains ----

const suffixes = { allowPrivateDomains: true } as const;
const registrable = (host: string) => parse(host, suffixes).domain;

// The domain of a mail address as a website's host name, or null when no
// public website can be behind it.
export function iconDomain(raw: string): string | null {
  // domainToASCII reads like a URL's host: it would drop what follows "/".
  if (raw.length > 253 || /[\s/\\:@?#%[\]]/.test(raw)) return null;
  const host = normalHost(domainToASCII(raw.toLowerCase()));
  if (!host || host.includes("_") || localName(host)) return null;
  const parsed = parse(host, suffixes);
  return !parsed.isIp && parsed.domain && (parsed.isIcann || parsed.isPrivate) ? host : null;
}

// ---- Fetching ----

export type Found = { kind: "icon"; png: Buffer } | { kind: "none" } | { kind: "later" };
const NONE: Found = { kind: "none" };
const LATER: Found = { kind: "later" };

const decode = (value: string) => value.replace(/&amp;/gi, "&").trim();
// The icons a page names, the one closest above 64 px first (a larger one
// is drawn smaller, a smaller one stays blurred). No SVG, no data: address.
export function iconLinks(html: string, page: string): string[] {
  const found: { url: string; size: number }[] = [];
  scanHtml(html, {
    open: ({ name, attrs }) => {
      if (name === "body") return false;
      if (name !== "link" || found.length >= 20) return;
      const rel = (attrs.get("rel") || "").toLowerCase().split(/\s+/);
      const apple = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed");
      if (!apple && !rel.includes("icon")) return;
      const type = (attrs.get("type") || "").toLowerCase();
      let url: URL;
      try {
        url = new URL(decode(attrs.get("href") || ""), page);
      } catch {
        return;
      }
      if (!attrs.get("href") || url.protocol !== new URL(page).protocol || type.includes("svg") || /\.svgz?$/i.test(url.pathname)) return;
      const size = Math.max(0, ...(attrs.get("sizes") || "").split(/\s+/).map((s) => Number(/^(\d{1,4})x\d{1,4}$/i.exec(s)?.[1] ?? 0)));
      found.push({ url: url.href, size: size || (apple ? 180 : 32) });
    },
    close: (name) => (name === "head" ? false : undefined),
    text: () => {},
  });
  const rank = (size: number) => (size >= 64 ? size : 100_000 - size);
  return [...new Set(found.sort((a, b) => rank(a.size) - rank(b.size)).map((f) => f.url))];
}

// Why there was no picture: a name that does not exist and a file over the
// limit are answers, everything else may be different in an hour.
function failure(error: unknown): Found {
  if (error instanceof RefusedAddress || (error as Error)?.message === "Antwort zu groß.") return NONE;
  const e = error as { code?: string; errors?: { code?: string }[] };
  const code = e?.code || e?.errors?.[0]?.code || "";
  return code === "ENOTFOUND" || code === "ERR_TLS_CERT_ALTNAME_INVALID" ? NONE : LATER;
}
const troubled = (status: number) => status >= 500 || status === 408 || status === 425 || status === 429;

export type FetchOptions = { allowPrivate?: (url: URL) => boolean; origin?: string; timeout?: number };
// One website's icon. The options are only for the tests' local server.
export async function fetchDomainIcon(domain: string, { allowPrivate, origin = `https://${domain}`, timeout = DOMAIN_MS }: FetchOptions = {}): Promise<Found> {
  const until = Date.now() + timeout;
  const get = (url: string, accept: string, maxBytes: number, cut = false) =>
    safeGet(url, { maxBytes, cut, accept, userAgent: USER_AGENT, maxHops: 3, timeout: Math.min(REQUEST_MS, until - Date.now()), allowPrivate });
  let page: Awaited<ReturnType<typeof safeGet>>;
  try {
    page = await get(`${origin}/`, "text/html", HTML_BYTES, true);
  } catch (error) {
    return failure(error);
  }
  let later = troubled(page.status);
  const site = new URL(page.url).hostname;
  const own = new Set([registrable(domain), registrable(site)]);
  const links = page.status < 400 && /html/i.test(page.type) ? iconLinks(page.data.toString("utf8"), page.url) : [];
  const theirs = links.filter((url) => {
    const host = new URL(url).hostname;
    return host === site || own.has(registrable(host) ?? "");
  });
  for (const url of [...theirs.slice(0, 2), new URL("/favicon.ico", page.url).href]) {
    try {
      const answer = await get(url, "image/png,image/webp,image/jpeg,image/gif,image/avif,image/x-icon;q=0.8", ICON_BYTES);
      if (answer.status !== 200) {
        later ||= troubled(answer.status);
        continue;
      }
      // By its bytes, whatever type it claims: no SVG, no HTML.
      if (!rasterKind(answer.data)) continue;
      const picture = await reencodePicture(answer.data, "icon", MAX_PIXELS);
      if (picture && picture.data.length <= PNG_BYTES) return { kind: "icon", png: picture.data };
    } catch (error) {
      later ||= failure(error) === LATER;
    }
  }
  return later ? LATER : NONE;
}

// ---- One request per domain, a few at a time ----

const busy = new Set<string>();
const people = new Map<string, number>();
const waiting: (() => void)[] = [];
async function turn<T>(user: string, domain: string, work: () => Promise<T>): Promise<T | null> {
  if (waiting.length >= MAX_WAITING) return null;
  while (busy.has(domain) || busy.size >= PER_PROCESS || (people.get(user) ?? 0) >= PER_PERSON) await new Promise<void>((resolve) => waiting.push(resolve));
  busy.add(domain);
  people.set(user, (people.get(user) ?? 0) + 1);
  try {
    return await work();
  } finally {
    busy.delete(domain);
    const left = people.get(user)! - 1;
    if (left) people.set(user, left);
    else people.delete(user);
    for (const next of waiting.splice(0)) next();
  }
}

// ---- Kept per person ----

const keyOf = (user: string, domain: string) => signValue("mail-icon", `${user}\0${domain}`);
const aad = (key: string) => `mail-icon:${key}`;

async function kept(key: string, user: string, now: number): Promise<Found | null> {
  const row = await one<{ icon: string | null }>("SELECT icon FROM mail_icons WHERE user_id=? AND domain_key=? AND expires_at>?", user, key, now);
  if (!row) return null;
  if (!row.icon) return NONE;
  try {
    return { kind: "icon", png: Buffer.from(openSecret(row.icon, aad(key)), "base64") };
  } catch {
    // Sealed with a key this instance no longer has (a restored backup).
    return null;
  }
}
async function keep(key: string, user: string, found: Found, now: number) {
  const icon = found.kind === "icon" ? sealSecret(found.png.toString("base64"), aad(key)) : null;
  await run(
    "INSERT INTO mail_icons(user_id,domain_key,icon,expires_at) VALUES(?,?,?,?) ON CONFLICT(user_id,domain_key) DO UPDATE SET icon=excluded.icon,expires_at=excluded.expires_at",
    user,
    key,
    icon,
    now + (found.kind === "later" ? ICON_RETRY_MS : ICON_KEEP_MS),
  );
  // Never more than the limits: what ran out goes, then the oldest.
  await run("DELETE FROM mail_icons WHERE expires_at<=?", now);
  await run("DELETE FROM mail_icons WHERE user_id=? AND domain_key NOT IN (SELECT domain_key FROM mail_icons WHERE user_id=? ORDER BY expires_at DESC LIMIT ?)", user, user, ICONS_PER_PERSON);
  const total = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM mail_icons"))?.n ?? 0);
  if (total > ICONS_TOTAL) await run("DELETE FROM mail_icons WHERE domain_key IN (SELECT domain_key FROM mail_icons ORDER BY expires_at LIMIT ?)", total - ICONS_TOTAL);
}

// Switched on by the person, and allowed on this instance (#1995).
export async function mailIconsOn(user: string): Promise<boolean> {
  if (!(await instanceSettings()).mailClientIcons) return false;
  return !!(await one("SELECT 1 FROM mail_vault WHERE user_id=? AND icons=1", user));
}
// Saved with the vault (lib/mail-vault-server.ts); switched off, what was
// kept goes.
export async function setMailIcons(user: string, on: boolean) {
  await run("UPDATE mail_vault SET icons=? WHERE user_id=?", on ? 1 : 0, user);
  if (!on) await run("DELETE FROM mail_icons WHERE user_id=?", user);
}

export type IconDeps = { fetch?: (domain: string) => Promise<Found>; now?: () => number; answerMs?: number };
// The same person's second tab waits for the first one's request.
const running = new Map<string, Promise<Found>>();
function entry(user: string, domain: string, deps: IconDeps): Promise<Found> {
  const key = keyOf(user, domain);
  const current = running.get(key);
  if (current) return current;
  const clock = deps.now ?? Date.now;
  const work = (async () => {
    const stored = await kept(key, user, clock());
    if (stored) return stored;
    if (!allow(`mail-icon-fetch:${user}`, ICON_FETCHES_PER_HOUR, 3_600_000)) return LATER;
    // Asked again when its turn comes: it may have waited while they were switched off.
    const found = await turn(user, domain, async () => ((await mailIconsOn(user)) ? (deps.fetch ?? fetchDomainIcon)(domain) : null));
    if (!found) return LATER;
    // Switched off in the meantime: nothing is kept.
    if (await mailIconsOn(user)) await keep(key, user, found, clock());
    return found;
  })().finally(() => running.delete(key));
  running.set(key, work);
  return work;
}
async function iconFor(user: string, domain: string, deps: IconDeps): Promise<string | null> {
  const base = registrable(domain);
  for (const host of base && base !== domain ? [domain, base] : [domain]) {
    const found = await entry(user, host, deps);
    if (found.kind === "icon") return `data:image/png;base64,${found.png.toString("base64")}`;
  }
  return null;
}

// The icons of the domains asked for: a PNG as a data: address, null for
// none (the initials stay), or `pending` while a website is still asked.
export async function mailIcons(user: string, domains: string[], deps: IconDeps = {}): Promise<{ icons: Record<string, string | null>; pending: string[] }> {
  const icons = new Map<string, string | null>();
  const open = new Set(domains);
  const work = [...open].map(async (raw) => {
    const domain = iconDomain(raw);
    icons.set(raw, domain ? await iconFor(user, domain, deps).catch(() => null) : null);
    open.delete(raw);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(work), new Promise<void>((resolve) => (timer = setTimeout(resolve, deps.answerMs ?? ANSWER_MS)))]);
  clearTimeout(timer);
  return { icons: Object.fromEntries(icons), pending: [...open] };
}
