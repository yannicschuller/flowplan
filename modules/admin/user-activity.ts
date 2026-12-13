// Who is here right now (Administration → Users): the open app reports once
// a minute that it is open and how long ago someone last typed, clicked,
// scrolled or touched it (modules/auth/ui/activity-ping.tsx) – nothing about
// what they did or where. Two times per account:
//   last_open_at    the app was open (any tab, also in the background)
//   last_active_at  someone used it
// Accounts without pings (older apps, API tokens) fall back to their
// sessions' last request.
//
// The ping also names the open workspace: someone who used it lately is
// recorded per workspace (workspace_activity, at most hourly) – what the
// inactivity message "only this workspace" (#282, modules/auth/dead-man-switch.ts)
// counts as a sign of life.
import { z } from "zod";
import { and, eq, isNull, notExists, sql } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceActivityTable } from "@/modules/platform/db-schema/workspace-activity";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import type { UserActivity } from "./user-activity-state";

export type { UserActivity };

// Idle times beyond this are reported as this (the app may sleep longer).
const MAX_IDLE_MS = 24 * 3_600_000;
// Use of a workspace counts when it was this recent; written once an hour.
const WORKSPACE_USE_MS = 5 * 60_000;
const WORKSPACE_EVERY_MS = 3_600_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const workspaceWrites = new Map<string, number>();

// The person used this workspace at `at` (full members only, no guests).
export async function recordWorkspaceActivity(userId: string, workspaceId: string, at: number) {
  const key = `${userId}:${workspaceId}`;
  if ((workspaceWrites.get(key) ?? -Infinity) > at - WORKSPACE_EVERY_MS) return false;
  workspaceWrites.set(key, at);
  if (workspaceWrites.size > 10_000) workspaceWrites.clear();
  const m = membersTable,
    g = workspaceGuestsTable,
    wa = workspaceActivityTable;
  const changed = await changes(
    orm
      .insert(wa)
      .select(
        orm
          .select({ user_id: m.user_id, workspace_id: m.workspace_id, at: sql<number>`${at}`.as("at") })
          .from(m)
          .where(
            and(
              eq(m.workspace_id, workspaceId),
              eq(m.user_id, userId),
              notExists(orm.select({ x: sql`1` }).from(g).where(and(eq(g.workspace_id, m.workspace_id), eq(g.user_id, m.user_id)))),
            ),
          ),
      )
      .onConflictDoUpdate({ target: [wa.user_id, wa.workspace_id], set: { at: sql`excluded.at` }, setWhere: sql`${wa.at} < excluded.at` }),
  );
  return changed > 0;
}

const activityPing = z.custom<{ idleMs?: unknown; workspaceId?: unknown }>((value) => z.util.isObject(value) || Array.isArray(value));
const workspaceKey = z.string().regex(UUID);
export async function recordActivity(
  user: Identity,
  body: Parameters<typeof activityPing.safeParse>[0],
  now = Date.now(),
) {
  // Only the signed-in app, not scripts with an API token.
  if (user.apiScope) return { ok: false };
  const ping = activityPing.safeParse(body).data;
  const idle = Number(ping?.idleMs);
  const activeAt =
    Number.isFinite(idle) && idle >= 0
      ? now - Math.min(idle, MAX_IDLE_MS)
      : null;
  const u = usersTable;
  // Without an idle time the last use stays; otherwise it only moves forward.
  await orm
    .update(u)
    .set({
      last_open_at: now,
      ...(activeAt !== null &&
          { last_active_at: sql`case when ${u.last_active_at} is null or ${u.last_active_at} < ${activeAt} then ${activeAt} else ${u.last_active_at} end` }),
    })
    .where(eq(u.id, user.id));
  const workspaceId = ping?.workspaceId;
  if (activeAt !== null && now - activeAt <= WORKSPACE_USE_MS) {
    const parsed = workspaceKey.safeParse(workspaceId);
    if (parsed.success) await recordWorkspaceActivity(user.id, parsed.data, activeAt);
  }
  return { ok: true };
}

export async function userActivity(admin: Identity): Promise<UserActivity[]> {
  if (!admin.isAdmin)
    throw new HttpError(403, "Administrator-Gruppe erforderlich.");
  const u = usersTable,
    se = sessionsTable;
  return (
    await orm
      .select({
        id: u.id,
        open_at: u.last_open_at,
        active_at: u.last_active_at,
        seen: sql<number | null>`(select max(${se.last_seen}) from ${se} where ${se.user_id} = ${u.id})`,
      })
      .from(u)
      .where(isNull(u.demo_until))
  ).map((r) => ({
    id: r.id,
    openAt: r.open_at,
    activeAt: r.active_at ?? r.seen,
  }));
}
