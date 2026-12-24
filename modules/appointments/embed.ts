// Booking pages on other websites (#1657), in a frame without any script:
// which websites may show one, and the code its owner puts there. Pure –
// proxy.ts, the settings and the tests share it.
//
// The list of a page (appt_pages.websites) goes into the response header
// Content-Security-Policy: frame-ancestors. So an entry is an origin and
// nothing else – https, a plain host name, maybe a port; http only for
// localhost – checked when it is saved and again whenever it is read. No
// entry, no frame. What is reached with a private link (the visitor's own,
// a one-time link) is never shown in a frame at all.
import { z } from "zod";
import { validPageSlug, validTypeSlug } from "./slugs";
import { APPOINTMENT_LIMITS } from "./shared";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
// After URL(): small letters, umlauts as punycode. URL() itself would leave
// ";", "'", "," or "*" in a host name.
const ORIGIN = new RegExp(`^(https?)://(${LABEL}(?:\\.${LABEL})*)(?::(\\d{1,5}))?$`);
const LOCAL = new Set(["localhost", "127.0.0.1"]);

// "https://www.example.com/" → "https://www.example.com". Null: not the
// address of a website alone.
const typed = z.string().trim();
export function websiteOrigin(raw: Parameters<typeof typed.safeParse>[0]): string | null {
  const text = typed.safeParse(raw).data;
  if (text === undefined) return null;
  if (text.length > 300 || !/^https?:\/\/[^\s/\\?#@]+\/?$/i.test(text) || !URL.canParse(text)) return null;
  const { origin } = new URL(text);
  const m = ORIGIN.exec(origin);
  if (!m || m[2].length > 253 || (m[1] === "http" && !LOCAL.has(m[2]))) return null;
  return origin;
}
// What is stored; whatever is no origin is left out.
export function readWebsites(stored: string | null | undefined): string[] {
  try {
    const list: unknown = JSON.parse(stored || "[]");
    return Array.isArray(list) ? [...new Set(list.map((entry) => websiteOrigin(entry)).filter((o): o is string => o !== null))].slice(0, APPOINTMENT_LIMITS.websites) : [];
  } catch {
    return [];
  }
}

// ---- Framing (proxy.ts) ----

// Every address under /book, and the page's slug where a frame can be
// allowed: /book/<page> and /book/<page>/<type>, no other.
export function bookingAddress(path: string): { page: string | null } | null {
  if (!/^\/book(\/|$)/i.test(path)) return null;
  const m = /^\/book\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?\/?$/.exec(path);
  return { page: m && validPageSlug(m[1]) && (m[2] === undefined || validTypeSlug(m[2])) ? m[1] : null };
}
// The value of frame-ancestors, and of X-Frame-Options – which cannot name
// a website, so it is left out where one is allowed.
type Framing = { ancestors: string; options: "SAMEORIGIN" | "DENY" | null };
export function framing(address: { page: string | null }, websites: string[]): Framing {
  if (!address.page) return { ancestors: "'none'", options: "DENY" };
  return websites.length ? { ancestors: ["'self'", ...websites].join(" "), options: null } : { ancestors: "'self'", options: "SAMEORIGIN" };
}

// ---- How it looks there ----

export type EmbedLook = { theme: "auto" | "light" | "dark"; clear: boolean };
export type EmbedOptions = EmbedLook & { type: string | null; height: number };
export const EMBED_HEIGHT = { min: 400, max: 2000, default: 720 } as const;
// The page's address says how it is shown: ?embed=page|type (one type alone
// has no way back to the others), theme=light|dark, background=none.
export function embedQuery(o: Pick<EmbedOptions, "theme" | "clear" | "type">): string {
  const q = new URLSearchParams({ embed: o.type ? "type" : "page" });
  if (o.theme !== "auto") q.set("theme", o.theme);
  if (o.clear) q.set("background", "none");
  return q.toString();
}
export type EmbedView = EmbedLook & { one: boolean; query: string };
export function readEmbed(params: Record<string, string | string[] | undefined>): EmbedView | null {
  if (params.embed !== "page" && params.embed !== "type") return null;
  const one = params.embed === "type";
  const theme = params.theme === "light" || params.theme === "dark" ? params.theme : "auto";
  const clear = params.background === "none";
  return { one, theme, clear, query: `?${embedQuery({ theme, clear, type: one ? "type" : null })}` };
}

const attribute = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// `url`: the booking page's address. No script, and the frame gets nothing
// of the website it is on but its origin.
export function embedCode(url: string, title: string, o: EmbedOptions): string {
  const height = Math.min(EMBED_HEIGHT.max, Math.max(EMBED_HEIGHT.min, Math.round(o.height) || EMBED_HEIGHT.default));
  const src = `${url}${o.type ? `/${o.type}` : ""}?${embedQuery(o)}`;
  return `<iframe src="${attribute(src)}" title="${attribute(title)}" width="100%" height="${height}" style="border:0" loading="lazy" referrerpolicy="strict-origin"></iframe>`;
}
