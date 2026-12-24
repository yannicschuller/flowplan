// Bookings for the API and MCP (#1657): GET /api/scheduling/bookings, the
// tools of modules/mcp/mcp-appointments.ts. The same rights as in the
// interface: one's own bookings with everything the visitor gave, those of a
// team page one manages with the name only (./follow.ts bookingFor).
import { z } from "zod";
import { all } from "@/modules/platform/db";
import type { Identity } from "@/modules/shared/types";
import { bookingFor } from "./follow";
import { ownAppointments } from "./manage";
import { requireOwn, uuid } from "./own";
import { HOSTED, bookingById } from "./store";
import { teamAppointments } from "./team";

const DAY = 86_400_000;
const span = z.object({ from: z.coerce.number().int().nonnegative(), to: z.coerce.number().int() }).refine((s) => s.to > s.from && s.to - s.from <= 400 * DAY, "Ungültiger Zeitraum.");
const LIMIT = 500;

// Those that touch the span, soonest first: firm ones and, while who booked
// is still known, cancelled ones.
export async function listBookings(user: Identity, input: { workspaceId: unknown; from?: unknown; to?: unknown }, now = Date.now()) {
  const wid = uuid.parse(input.workspaceId);
  await requireOwn(user, wid);
  const from = Number(input.from ?? now);
  const { to } = span.parse({ from, to: input.to ?? from + 14 * DAY });
  const teams = (await ownAppointments(user, wid, now)).teams.filter((t) => t.manages).map((t) => t.id);
  const rows = await all<{ id: string }>(
    `SELECT b.id FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE b.workspace_id=? AND b.state<>'held' AND b.ends_at>? AND b.starts_at<? AND (${HOSTED}${teams.length ? ` OR b.team_id IN (${teams.map(() => "?").join(",")})` : ""}) ORDER BY b.starts_at,b.id LIMIT ${LIMIT}`,
    wid,
    from,
    to,
    user.id,
    user.id,
    ...teams,
  );
  const bookings = [];
  for (const { id } of rows) {
    const b = await bookingById(id);
    const view = b && (await bookingFor(user, b));
    if (view) bookings.push(view);
  }
  return { bookings };
}

// The types one can be booked with, and those of the team pages one manages.
export async function listTypes(user: Identity, workspaceId: Parameters<typeof uuid.parse>[0], now = Date.now()) {
  const own = await ownAppointments(user, workspaceId, now);
  const view = (page: { slug: string; title: string; enabled: boolean }, base: string, types: typeof own.types) => ({
    address: `${base}${page.slug}`,
    title: page.title,
    enabled: page.enabled,
    types: types.map((t) => ({ id: t.id, name: t.name, enabled: t.enabled, address: `${base}${page.slug}/${t.slug}`, duration: t.config.duration, place: t.config.place.kind, timeZone: t.config.timeZone, questions: t.config.questions.map((q) => q.label) })),
  });
  const teams = [];
  for (const t of own.teams.filter((x) => x.manages)) {
    const team = await teamAppointments(user, t.id, now);
    teams.push({ id: t.id, ...view(team.page, team.base, team.types) });
  }
  return { page: view(own.page, own.base, own.types), teams };
}
