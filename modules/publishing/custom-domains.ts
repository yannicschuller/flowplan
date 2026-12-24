// Custom domains for publications: an owner gives a published page its own
// host name (docs.example.org), proves control over it with a DNS TXT record
// (_flowplan-verify.<host>) – only DNS: a file served under the host would
// prove nothing once the host already points at this instance – and the
// proxy (proxy.ts,
// modules/publishing/custom-domain-routing.ts) then serves that publication – and nothing
// else – under the host. TLS stays with the reverse proxy; Caddy asks
// GET /api/domains/allowed?domain= before it requests a certificate.
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { and, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { customDomainsTable } from "@/modules/platform/db-schema/custom-domains";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { publicationThemesTable } from "./db-schema/publication-themes";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage, requirePageSharer } from "@/modules/workspaces/permissions";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { txtRecords } from "./dns-txt";
import { brandableHosts } from "@/modules/instance/branding-hosts";
import { publicFile, publicTree } from "./publication";
import type { HostState } from "./custom-domain-routing";
import type { Identity } from "@/modules/shared/types";

export const VERIFY_PREFIX = "_flowplan-verify";
const uuid = z.uuid();
type DomainInput = { pageId?: string; host?: string; theme?: PublicationTheme };

export function appHost() {
  try {
    return new URL(appUrl()).hostname.toLowerCase();
  } catch {
    return "localhost";
  }
}
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
// A host name as typed (with or without https:// and path) in its stored
// form, or an error: no IP addresses, no ports, no local names, not the
// instance's own host.
export function normalizeHost(raw: string | undefined) {
  let text = z.string().trim().min(1).max(300).parse(raw).toLowerCase();
  if (text.includes("://")) {
    try {
      text = new URL(text).hostname;
    } catch {
      throw new HttpError(400, "Ungültiger Domainname.");
    }
  }
  text = text.replace(/\.$/, "");
  const labels = text.split(".");
  if (
    text.length > 253 ||
    labels.length < 2 ||
    !labels.every((label) => LABEL.test(label)) ||
    /^\d+$/.test(labels[labels.length - 1]) ||
    ["localhost", "local", "internal", "test", "invalid", "example"].includes(labels[labels.length - 1])
  )
    throw new HttpError(400, "Ungültiger Domainname.");
  // Nor another address of the app itself (APP_ALIASES, #1127).
  if (text === appHost() || brandableHosts().includes(text)) throw new HttpError(400, "Diese Domain gehört zur Instanz selbst.");
  return text;
}

const d = customDomainsTable;
const DOMAIN_ROW = { host: d.host, page_id: d.page_id, token: d.token, verified_at: d.verified_at, checked_at: d.checked_at, last_error: d.last_error };
const domainOf = async (pageId: string) => (await orm.select(DOMAIN_ROW).from(d).where(eq(d.page_id, pageId)).limit(1))[0];
async function requireEnabled() {
  if (!(await instanceSettings()).customDomains)
    throw new HttpError(403, "Eigene Domains sind auf dieser Instanz nicht freigeschaltet.");
}
// A publication that can be shown under a domain: published, no password.
async function requirePublished(pageId: string) {
  const [row] = await orm
    .select({
      public_token: pagesTable.public_token,
      published: sql<number>`${isNotNull(publicationsTable.page_id)}`,
      password: sql<number>`${isNotNull(publicationsTable.password_hash)}`,
    })
    .from(pagesTable)
    .leftJoin(publicationsTable, eq(publicationsTable.page_id, pagesTable.id))
    .where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at)))
    .limit(1);
  if (!row?.public_token || !row.published) throw new HttpError(400, "Diese Seite ist nicht veröffentlicht.");
  if (row.password)
    throw new HttpError(400, "Veröffentlichungen mit Passwort lassen sich nicht unter einer eigenen Domain zeigen.");
  return row.public_token;
}

// ---- Look ----

const imageRef = z
  .string()
  .trim()
  .max(500)
  .regex(/^(https:\/\/[^\s"'<>()\\]+|\/api\/files\/[0-9a-f-]{36})$/i, "Bild als HTTPS-Adresse oder hochgeladene Datei angeben.");
export const publicationThemeSchema = z.object({
  logo: imageRef.or(z.literal("")).optional(),
  favicon: imageRef.or(z.literal("")).optional(),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i, "Farbe als #rrggbb angeben.").or(z.literal("")).optional(),
  footer: z.string().trim().max(300).optional(),
  hideBranding: z.boolean().optional(),
});
export type PublicationTheme = z.infer<typeof publicationThemeSchema>;
export async function publicationTheme(pageId: string): Promise<PublicationTheme> {
  const [row] = await orm.select({ theme: publicationThemesTable.theme }).from(publicationThemesTable).where(eq(publicationThemesTable.page_id, pageId)).limit(1);
  if (!row) return {};
  try {
    const parsed = publicationThemeSchema.safeParse(JSON.parse(row.theme));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
export async function savePublicationTheme(user: Identity, input: DomainInput) {
  const page = await requirePageSharer(user, uuid.parse(input.pageId));
  await requirePublished(page.id);
  const theme = publicationThemeSchema.parse(input.theme ?? {});
  await orm
    .insert(publicationThemesTable)
    .values({ page_id: page.id, theme: JSON.stringify(theme), updated_at: Date.now() })
    .onConflictDoUpdate({
      target: publicationThemesTable.page_id,
      set: { theme: sql`excluded.theme`, updated_at: sql`excluded.updated_at` },
    });
  await audit(user.id, "publication.theme", page.id);
  return await domainSettings(user, page.id);
}

// The look as a published page uses it: uploaded images through the
// publication's own file address (only when the publication serves them).
export async function renderedTheme(token: string, pageId: string) {
  const theme = await publicationTheme(pageId);
  const image = async (value: string | undefined) => {
    if (!value) return undefined;
    const file = /^\/api\/files\/([0-9a-f-]{36})$/i.exec(value);
    if (!file) return value;
    try {
      await publicFile(token, file[1]);
      return `/api/share/${token}/files/${file[1]}`;
    } catch {
      return undefined;
    }
  };
  return {
    logo: await image(theme.logo),
    favicon: await image(theme.favicon),
    accent: theme.accent || undefined,
    footer: theme.footer || "",
    hideBranding: !!theme.hideBranding,
  };
}

// ---- Domains ----

// How long a domain may stay unverified. Until then nobody else can enter
// the host; afterwards the claim goes, so whoever entered someone else's
// domain first cannot keep its rightful owner out for good.
export const PENDING_DOMAIN_TTL = 7 * 24 * 60 * 60_000;
// Removes the unverified claims older than that (the leader's operations
// sweep, modules/admin/admin-ops.ts). Verified domains stay until they are removed.
export async function sweepPendingDomains(now = Date.now()) {
  return await changes(orm.delete(d).where(and(isNull(d.verified_at), lt(d.created_at, now - PENDING_DOMAIN_TTL))));
}

export async function domainSettings(user: Identity, pageId: string) {
  const page = await requirePage(user, uuid.parse(pageId));
  const row = await domainOf(page.id);
  return {
    enabled: (await instanceSettings()).customDomains,
    appHost: appHost(),
    domain: row
      ? {
          host: row.host,
          verified: !!row.verified_at,
          verifiedAt: row.verified_at,
          checkedAt: row.checked_at,
          lastError: row.last_error,
          record: { type: "TXT", name: `${VERIFY_PREFIX}.${row.host}`, value: row.token },
        }
      : null,
    theme: await publicationTheme(page.id),
  };
}
export async function addDomain(user: Identity, input: DomainInput) {
  await requireEnabled();
  const page = await requirePageSharer(user, uuid.parse(input.pageId));
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  await requirePublished(page.id);
  const host = normalizeHost(input.host);
  // An unverified claim does not hold a host forever (sweepPendingDomains);
  // here also before the leader's next sweep.
  await orm.delete(d).where(and(eq(d.host, host), isNull(d.verified_at), lt(d.created_at, Date.now() - PENDING_DOMAIN_TTL)));
  const [taken] = await orm.select({ page_id: d.page_id }).from(d).where(eq(d.host, host)).limit(1);
  if (taken && taken.page_id !== page.id) throw new HttpError(409, "Diese Domain wird bereits verwendet.");
  const current = await domainOf(page.id);
  if (current?.host !== host) {
    await orm.delete(d).where(eq(d.page_id, page.id));
    await orm.insert(d).values({
      host,
      page_id: page.id,
      token: `flowplan-verify-${randomBytes(16).toString("hex")}`,
      created_by: user.id,
      created_at: Date.now(),
    });
    await audit(user.id, "domain.add", page.id, host);
  }
  return await domainSettings(user, page.id);
}
export async function removeDomain(user: Identity, input: DomainInput) {
  const page = await requirePageSharer(user, uuid.parse(input.pageId));
  const row = await domainOf(page.id);
  if (row) {
    await orm.delete(d).where(eq(d.page_id, page.id));
    await audit(user.id, "domain.remove", page.id, row.host);
  }
  return await domainSettings(user, page.id);
}

// Checks the TXT record. A domain once verified stays verified until it is
// removed; failed checks only note the reason.
export async function verifyDomain(user: Identity, input: DomainInput) {
  await requireEnabled();
  const pageId = uuid.parse(input.pageId);
  await requirePageSharer(user, pageId);
  const row = await domainOf(pageId);
  if (!row) throw new HttpError(404, "Für diese Veröffentlichung ist keine Domain eingetragen.");
  let method: "dns" | null = null;
  let reason = "";
  try {
    if ((await txtRecords(`${VERIFY_PREFIX}.${row.host}`)).some((value) => value.trim() === row.token)) method = "dns";
  } catch (error) {
    reason = `DNS: ${String(z.util.isObject(error) ? error.message : undefined)}`;
  }
  // Rights and the row may have changed while the checks ran.
  await requirePageSharer(user, pageId);
  const [still] = await orm.select(DOMAIN_ROW).from(d).where(and(eq(d.page_id, pageId), eq(d.host, row.host))).limit(1);
  if (!still) throw new HttpError(404, "Für diese Veröffentlichung ist keine Domain eingetragen.");
  const now = Date.now();
  if (method) {
    await orm
      .update(d)
      .set({ verified_at: sql`coalesce(${d.verified_at}, ${now})`, checked_at: now, last_error: null })
      .where(eq(d.host, row.host));
    await audit(user.id, "domain.verify", pageId, `${row.host} ${method}`);
  } else
    await orm
      .update(d)
      .set({ checked_at: now, last_error: (reason || "Kein passender TXT-Eintrag gefunden.").slice(0, 300) })
      .where(eq(d.host, row.host));
  return { ...(await domainSettings(user, pageId)), method };
}

// ---- Serving ----

// What the proxy does with a request for `host` (modules/publishing/custom-domain-routing.ts).
export async function hostState(rawHost: string): Promise<HostState> {
  const host = rawHost.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!host || host === appHost() || !(await instanceSettings()).customDomains) return { status: "none" };
  const [row] = await orm
    .select({
      verified_at: d.verified_at,
      public_token: pagesTable.public_token,
      deleted_at: pagesTable.deleted_at,
      published: sql<number>`${isNotNull(publicationsTable.page_id)}`,
      password: sql<number>`${isNotNull(publicationsTable.password_hash)}`,
    })
    .from(d)
    .innerJoin(pagesTable, eq(pagesTable.id, d.page_id))
    .leftJoin(publicationsTable, eq(publicationsTable.page_id, d.page_id))
    .where(eq(d.host, host))
    .limit(1);
  if (!row) return { status: "none" };
  if (!row.verified_at) return { status: "pending" };
  if (!row.public_token || row.deleted_at || !row.published || row.password) return { status: "gone" };
  return { status: "verified", token: row.public_token };
}
// Caddy's on-demand TLS asks before it requests a certificate.
export async function domainAllowed(rawHost: string) {
  try {
    return (await hostState(normalizeHost(rawHost))).status === "verified";
  } catch {
    return false;
  }
}
// The verified domain of a publication (canonical addresses).
export async function publicationHost(pageId: string) {
  if (!(await instanceSettings()).customDomains) return null;
  return (await orm.select({ host: d.host }).from(d).where(and(eq(d.page_id, pageId), isNotNull(d.verified_at))).limit(1))[0]?.host || null;
}
// The host a request came in on, when it is the verified domain of the
// publication behind `token`.
export async function customHostFor(rawHost: string | null | undefined, token: string) {
  if (!rawHost) return null;
  const state = await hostState(rawHost);
  return state.status === "verified" && state.token === token ? rawHost.toLowerCase().replace(/:\d+$/, "") : null;
}

const xml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export async function domainSitemap(rawHost: string) {
  const state = await hostState(rawHost);
  if (state.status !== "verified") return null;
  const host = rawHost.toLowerCase().replace(/:\d+$/, "");
  const { root, pages } = await publicTree(state.token);
  const urls = pages.map((page) => {
    const loc = `https://${host}/${page.id === root.id ? "" : page.id}`;
    const lastmod = page.updated_at ? `<lastmod>${xml(new Date(page.updated_at.replace(" ", "T") + "Z").toISOString().slice(0, 10))}</lastmod>` : "";
    return `<url><loc>${xml(loc)}</loc>${lastmod}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}
export async function domainRobots(rawHost: string) {
  const state = await hostState(rawHost);
  if (state.status !== "verified") return null;
  const host = rawHost.toLowerCase().replace(/:\d+$/, "");
  return `User-agent: *\nAllow: /\nAllow: /api/share/*/share-image/\nDisallow: /api/\nSitemap: https://${host}/sitemap.xml\n`;
}
