// The signed-in person's own sessions ("devices"), to see where they are
// signed in and to sign out a single device or all others.
import { z } from "zod";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { securityEvent } from "./security-events";
import { hash, sessionPublicId } from "./auth";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import { deviceName } from "@/modules/shared/device-name";
export { deviceName };

export async function mySessions(user: Identity, currentToken: string | undefined) {
  const current = currentToken ? hash(currentToken) : "";
  const t = sessionsTable, d = mobileDevicesTable;
  const rows = await orm
    .select({
      token: t.token,
      created_at: t.created_at,
      last_seen: t.last_seen,
      expires: t.expires,
      remember: t.remember,
      agent: t.agent,
      // Qualified: a bare column of a one-table select renders unqualified.
      widgets_only: sql<number>`(exists(select 1 from ${d} where ${d.session_token} = ${t}.${sql.identifier("token")}) and not exists(select 1 from ${d} where ${d.session_token} = ${t}.${sql.identifier("token")} and ${d.push_enabled} <> 0))`,
    })
    .from(t)
    .where(and(eq(t.user_id, user.id), gt(t.expires, Date.now())))
    .orderBy(desc(sql`coalesce(${t.last_seen}, ${t.created_at}, 0)`));
  return rows.map((s) => ({
    id: sessionPublicId(s.token),
    current: s.token === current,
    ...deviceName(s.agent),
    createdAt: s.created_at,
    lastSeen: s.last_seen,
    expires: s.expires,
    remember: !!s.remember,
    // An app profile that is not the active one: it stays signed in for its
    // widgets, without notifications (modules/mobile/mobile-devices.ts).
    widgetsOnly: !!Number(s.widgets_only),
  }));
}

const sessionId = z.string();

// Signs out one device, or all but the current one.
export async function endMySessions(user: Identity, currentToken: string | undefined, target: { id?: unknown; others?: unknown }) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  const current = currentToken ? hash(currentToken) : "";
  const t = sessionsTable;
  const sessions = await orm.select({ token: t.token }).from(t).where(eq(t.user_id, user.id));
  const ended = sessions.filter((s) =>
    target.others === true ? s.token !== current : sessionId.safeParse(target.id).success && sessionPublicId(s.token) === target.id,
  );
  if (!ended.length && target.others !== true) throw new HttpError(404, "Diese Sitzung gibt es nicht mehr.");
  for (const s of ended) await orm.delete(t).where(and(eq(t.token, s.token), eq(t.user_id, user.id)));
  if (ended.length) securityEvent("session.revoked", { actorId: user.id, severity: "info", detail: target.others === true ? `${ended.length} other sessions` : "one session" });
  return { ended: ended.length, current: ended.some((s) => s.token === current) };
}
