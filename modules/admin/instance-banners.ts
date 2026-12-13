// Banners people click away once (Administration → Maintenance & notices):
// unlike the lasting notice for everyone, each person sees a banner until
// they close it or follow its link – then never again, on no device. For
// news like the apps or a community: text, an optional link, a colour, who
// sees it (everyone or administrators), where (everywhere or only in the
// browser, not in the apps) and optionally from when until when. Banners
// that went out can be paused, shown again to everyone or deleted; the
// administration sees how many closed and how many followed the link.
import { z } from "zod";
import { count, desc, eq, sql as q } from "drizzle-orm";
import { audit, id, run, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { instanceBannersTable } from "@/modules/admin/db-schema/instance-banners";
import { instanceBannerSeenTable } from "@/modules/admin/db-schema/instance-banner-seen";
import { adminUserIds } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import { BANNER_AUDIENCES, BANNER_ROW, BANNER_SURFACES, BANNER_TONES, toBanner, type Banner, type BannerRow } from "./banners-for";

export { bannersFor, BANNER_AUDIENCES, BANNER_SURFACES, BANNER_TONES, type Banner } from "./banners-for";
export const MAX_BANNERS = 50;

export type AdminBanner = Banner & {
  paused: boolean;
  createdAt: number;
  updatedAt: number;
  closed: number;
  clicked: number;
  // People who would see it (signed-in accounts of its audience).
  reach: number;
  state: "active" | "planned" | "ended" | "paused";
};

const b = instanceBannersTable,
  seen = instanceBannerSeenTable;
const bannerExists = async (bannerId: string) => (await orm.select({ one: q`1` }).from(b).where(eq(b.id, bannerId)).limit(1)).length > 0;

// Links: https addresses, or a place in this instance ("/…", "#…").
export function safeBannerLink(value: string) {
  const link = value.trim();
  if (!link) return null;
  if (/^#[^\s]*$/.test(link) || /^\/(?!\/)[^\s]*$/.test(link)) return link;
  try {
    const url = new URL(link);
    if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return url.toString();
  } catch {}
  return undefined;
}

const input = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().max(80).default(""),
  message: z.string().trim().min(1).max(300),
  linkUrl: z.string().trim().max(500).default(""),
  linkLabel: z.string().trim().max(40).default(""),
  tone: z.enum(BANNER_TONES).default("info"),
  audience: z.enum(BANNER_AUDIENCES).default("all"),
  surface: z.enum(BANNER_SURFACES).default("everywhere"),
  startsAt: z.number().int().positive().nullable().default(null),
  endsAt: z.number().int().positive().nullable().default(null),
  paused: z.boolean().default(false),
});

const requireAdmin = (user: Identity) => {
  if (!user.isAdmin || user.apiScope) throw new HttpError(403, "Nur für Administratoren.");
};

function stateOf(r: BannerRow, now: number): AdminBanner["state"] {
  if (r.ends_at && r.ends_at <= now) return "ended";
  if (r.paused) return "paused";
  if (r.starts_at && r.starts_at > now) return "planned";
  return "active";
}

export async function listBanners(user: Identity, now = Date.now()): Promise<AdminBanner[]> {
  requireAdmin(user);
  const people = (await orm.select({ n: count() }).from(usersTable).where(eq(usersTable.disabled, 0)))[0]?.n ?? 0;
  const rows: (BannerRow & { closed: number; clicked: number })[] = await orm
    .select({ ...BANNER_ROW, closed: count(seen.user_id), clicked: q<number>`coalesce(sum(${seen.clicked}),0)` })
    .from(b)
    .leftJoin(seen, eq(seen.banner_id, b.id))
    .groupBy(b.id)
    .orderBy(desc(b.created_at));
  const admins = rows.some((r) => r.audience === "admins") ? (await adminCount()) : 0;
  return rows.map((r) => ({
    ...toBanner(r),
    paused: !!r.paused,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    closed: Number(r.closed) || 0,
    clicked: Number(r.clicked) || 0,
    reach: r.audience === "admins" ? admins : people,
    state: stateOf(r, now),
  }));
}
const adminCount = async () => (await adminUserIds()).length;

export async function saveBanner(user: Identity, body: Parameters<typeof input.parse>[0], now = Date.now()) {
  requireAdmin(user);
  const v = input.parse(body);
  const link = safeBannerLink(v.linkUrl);
  if (link === undefined) throw new HttpError(400, "Der Link muss mit https:// beginnen oder auf eine Seite dieser Instanz zeigen.");
  if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) throw new HttpError(400, "Das Ende muss nach dem Beginn liegen.");
  if (v.endsAt && v.endsAt <= now && !v.id) throw new HttpError(400, "Das Ende liegt in der Vergangenheit.");
  const values = {
    title: v.title,
    message: v.message,
    link_url: link,
    link_label: link ? v.linkLabel || null : null,
    tone: v.tone,
    audience: v.audience,
    surface: v.surface,
    starts_at: v.startsAt,
    ends_at: v.endsAt,
    paused: v.paused ? 1 : 0,
    updated_at: now,
  };
  if (v.id) {
    if (!(await bannerExists(v.id))) throw new HttpError(404, "Banner nicht gefunden.");
    await orm.update(b).set(values).where(eq(b.id, v.id));
    await audit(user.id, "admin.banner.update", v.id, v.message.slice(0, 80));
    return v.id;
  }
  if (((await orm.select({ n: count() }).from(b))[0]?.n ?? 0) >= MAX_BANNERS)
    throw new HttpError(400, `Höchstens ${MAX_BANNERS} Banner – lösche zuerst alte.`);
  const bannerId = id();
  await orm.insert(b).values({ ...values, id: bannerId, created_by: user.id, created_at: now });
  await audit(user.id, "admin.banner.create", bannerId, v.message.slice(0, 80));
  return bannerId;
}

export async function deleteBanner(user: Identity, bannerId: string) {
  requireAdmin(user);
  await orm.delete(b).where(eq(b.id, bannerId));
  await audit(user.id, "admin.banner.delete", bannerId, "");
}
// Everyone sees it again, also those who closed it.
export async function showBannerAgain(user: Identity, bannerId: string) {
  requireAdmin(user);
  await orm.delete(seen).where(eq(seen.banner_id, bannerId));
  await audit(user.id, "admin.banner.reset", bannerId, "");
}

// Closed, or its link followed: gone for this person.
export async function dismissBanner(user: Identity, bannerId: string, clicked: boolean, now = Date.now()) {
  if (user.apiScope) throw new HttpError(403, "Nicht mit einem API-Token.");
  if (!(await bannerExists(bannerId))) return { ok: false };
  // Raw: sql.greatest is dialect SQL (MAX on SQLite, greatest on PostgreSQL).
  await run(
    `INSERT INTO instance_banner_seen(banner_id,user_id,dismissed_at,clicked) VALUES(?,?,?,?) ON CONFLICT(banner_id,user_id) DO UPDATE SET clicked=${sql.greatest("instance_banner_seen.clicked", "excluded.clicked")}`,
    bannerId,
    user.id,
    now,
    clicked ? 1 : 0,
  );
  return { ok: true };
}
