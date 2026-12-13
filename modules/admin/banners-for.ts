// The banners for this person right now (bannersFor, at most three, newest
// first): what the bootstrap of the app (modules/api/api.ts) and the banners
// route (app/api/banners/handler.ts) ask for. Managing banners (list, save,
// pause, reset, delete, dismiss) stays in modules/admin/instance-banners.ts,
// which re-exports everything here.
import { isOneOf } from "@/modules/shared/is-one-of";
import { BANNER_TONES, type Banner } from "@/modules/shared/banner-types";
export { BANNER_TONES, BANNER_AUDIENCES, BANNER_SURFACES, type Banner } from "@/modules/shared/banner-types";
import { and, desc, eq, gt, isNull, lte, notExists, or, sql as q } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { instanceBannersTable } from "@/modules/admin/db-schema/instance-banners";
import { instanceBannerSeenTable } from "@/modules/admin/db-schema/instance-banner-seen";
import { keepUntil } from "@/modules/platform/read-memo";
import type { Identity } from "@/modules/shared/types";

const b = instanceBannersTable,
  seen = instanceBannerSeenTable;
// Every column of BannerRow.
export const BANNER_ROW = {
  id: b.id,
  title: b.title,
  message: b.message,
  link_url: b.link_url,
  link_label: b.link_label,
  tone: b.tone,
  audience: b.audience,
  surface: b.surface,
  starts_at: b.starts_at,
  ends_at: b.ends_at,
  paused: b.paused,
  created_at: b.created_at,
  updated_at: b.updated_at,
};

export type BannerRow = {
  id: string;
  title: string;
  message: string;
  link_url: string | null;
  link_label: string | null;
  tone: string;
  audience: string;
  surface: string;
  starts_at: number | null;
  ends_at: number | null;
  paused: number;
  created_at: number;
  updated_at: number;
};

export const toBanner = (r: BannerRow): Banner => ({
  id: r.id,
  title: r.title,
  message: r.message,
  linkUrl: r.link_url,
  linkLabel: r.link_label,
  tone: isOneOf(BANNER_TONES, r.tone) ? r.tone : "info",
  audience: r.audience === "admins" ? "admins" : "all",
  surface: r.surface === "browser" ? "browser" : "everywhere",
  startsAt: r.starts_at,
  endsAt: r.ends_at,
});

// The banners for this person right now, newest first, at most three.
export async function bannersFor(user: Identity, now = Date.now()): Promise<Banner[]> {
  if (user.apiScope || user.demo) return [];
  // A kept bootstrap (modules/platform/kept-answers.ts) ends when a banner starts or ends.
  // The earliest start and the earliest end still ahead (one MIN over both
  // as before; Drizzle's UNION parenthesizes its parts, which SQLite refuses).
  const [next] = await orm
    .select({
      start: q<number | null>`min(case when ${b.starts_at} > ${now} then ${b.starts_at} end)`,
      end: q<number | null>`min(case when ${b.ends_at} > ${now} then ${b.ends_at} end)`,
    })
    .from(b)
    .where(eq(b.paused, 0));
  const ahead = [next?.start, next?.end].filter((at) => at != null).map(Number);
  if (ahead.length) keepUntil(Math.min(...ahead));
  const rows: BannerRow[] = await orm
    .select(BANNER_ROW)
    .from(b)
    .where(
      and(
        eq(b.paused, 0),
        or(isNull(b.starts_at), lte(b.starts_at, now)),
        or(isNull(b.ends_at), gt(b.ends_at, now)),
        user.isAdmin ? undefined : eq(b.audience, "all"),
        notExists(orm.select({ one: q`1` }).from(seen).where(and(eq(seen.banner_id, b.id), eq(seen.user_id, user.id)))),
      ),
    )
    .orderBy(desc(b.created_at))
    .limit(3);
  return rows.map(toBanner);
}
