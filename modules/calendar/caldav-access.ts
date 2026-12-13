// The accesses of the CalDAV server (modules/calendar/caldav.ts): each
// person creates an access per calendar view; the password is shown once
// and only its hash is stored. The `calendar.caldav` commands of
// modules/api/api.ts create and revoke them; the feed status
// (app/api/[...path]/handler.ts) asks after one. Serving requests stays in
// caldav.ts, which re-exports these.
import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { caldavAccessesTable } from "@/modules/platform/db-schema/caldav-accesses";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import type { Identity, View } from "@/modules/shared/types";

export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
export const BASE = "/api/caldav";

/* ---------- Accesses ---------- */

const accessOf = (userId: string, pageId: string, viewId: string) =>
  and(eq(caldavAccessesTable.user_id, userId), eq(caldavAccessesTable.page_id, pageId), eq(caldavAccessesTable.view_id, viewId));

export async function createCalDavAccess(user: Identity, pageId: string, viewId: string) {
  // A credential of its own would outlive the API token (as for CardDAV).
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const page = await requirePage(user, pageId);
  const view = await viewOf(page.id, viewId);
  if (!view) throw new HttpError(404, "Kalenderansicht nicht gefunden.");
  const password = randomBytes(18).toString("base64url");
  await orm.delete(caldavAccessesTable).where(accessOf(user.id, page.id, viewId));
  const access = id();
  await orm.insert(caldavAccessesTable).values({ id: access, user_id: user.id, page_id: page.id, view_id: viewId, token_hash: hash(password), created_at: Date.now() });
  return {
    server: `${appUrl()}${BASE}`,
    calendar: `${appUrl()}${BASE}/calendars/${access}/`,
    username: user.email || user.name,
    password,
  };
}
export async function revokeCalDavAccess(user: Identity, pageId: string, viewId: string) {
  await orm.delete(caldavAccessesTable).where(accessOf(user.id, pageId, viewId));
}
export async function hasCalDavAccess(user: Identity, pageId: string, viewId: string) {
  return !!(await orm.select({ one: sql`1` }).from(caldavAccessesTable).where(accessOf(user.id, pageId, viewId)).limit(1)).length;
}

export async function viewOf(pageId: string, viewId: string) {
  const [raw] = await orm.select({ views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  const views: View[] = JSON.parse(raw?.views || "[]");
  return views.find((v) => v.id === viewId && v.type === "calendar");
}
