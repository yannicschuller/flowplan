// Rows of the booking pages (#1655, tables in lib/db.ts migrateAppointments)
// and what is open to the public. A page or type that is unknown, switched
// off, whose block is off, whose member left or that could not do what it
// promises (no e-mail, no guest link for its call) is all the same to a
// visitor: not there.
import { one, all } from "../db";
import { appUrl } from "../auth";
import { mailConfig } from "../mail";
import { publicBase } from "../public-pages";
import { signToken } from "../scheduling/tokens";
import type { Identity } from "../types";
import { moduleOffIn } from "../workspace-modules";
import { readConfig, type Answer, type Place, type TypeConfig } from "./config";

export type PageRow = { id: string; workspace_id: string; user_id: string | null; slug: string; title: string; intro: string; enabled: number; created_at: number; updated_at: number };
export type TypeRow = { id: string; page_id: string; slug: string; name: string; enabled: number; position: number; config: string; created_at: number; updated_at: number };
export type BookingRow = {
  id: string;
  workspace_id: string;
  host_id: string;
  type_id: string | null;
  type_name: string;
  meeting_id: string | null;
  state: "held" | "confirmed" | "cancelled";
  starts_at: number;
  ends_at: number;
  buffer_before: number;
  buffer_after: number;
  room_id: string | null;
  place: string;
  reminders: string;
  nonce: string;
  hold_until: number | null;
  moves: number;
  since: number;
  created_at: number;
  // #1667: the one-time link it came through (./one-time.ts); what happened
  // afterwards (./afterwards.ts).
  link_id: string | null;
  no_show_at: number | null;
  no_show_mail_at: number | null;
  no_show_mailed_at: number | null;
  thanks_minutes: number | null;
  thanked_at: number | null;
};
export type VisitorRow = { booking_id: string; name: string; email: string; time_zone: string; locale: string; answers: string; reason: string };
export type Booking = BookingRow & { visitor: VisitorRow };

const parsed = <T>(raw: string, fallback: T): T => {
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
};
export const placeOf = (b: Pick<BookingRow, "place">) => parsed<Place>(b.place, { kind: "phone", value: "" });
export const remindersOf = (b: Pick<BookingRow, "reminders">) => parsed<number[]>(b.reminders, []);
export const answersOf = (v: Pick<VisitorRow, "answers">) => parsed<Answer[]>(v.answers, []);

const maybe = (n: number | null) => (n === null ? null : Number(n));
const numbers = (b: BookingRow): BookingRow => ({ ...b, no_show_at: maybe(b.no_show_at), no_show_mail_at: maybe(b.no_show_mail_at), no_show_mailed_at: maybe(b.no_show_mailed_at), starts_at: Number(b.starts_at), ends_at: Number(b.ends_at), hold_until: maybe(b.hold_until), since: Number(b.since), created_at: Number(b.created_at) });
async function withVisitor(b: BookingRow | undefined): Promise<Booking | null> {
  const visitor = b && (await one<VisitorRow>("SELECT * FROM appt_visitors WHERE booking_id=?", b.id));
  return b && visitor ? { ...numbers(b), visitor } : null;
}
// Null as well once the visitor's details are gone.
export const bookingById = async (id: string) => await withVisitor(await one<BookingRow>("SELECT * FROM appt_bookings WHERE id=?", id));
export const bookingOfMeeting = async (meetingId: string) => await withVisitor(await one<BookingRow>("SELECT * FROM appt_bookings WHERE meeting_id=?", meetingId));

// ---- What visitors reach ----

// appt_types.enabled: 0 off, 1 on the page, 2 only by a one-time link (#1667)
// – then its public address is as unknown as one that never was.
export const TYPE_OFF = 0,
  TYPE_LISTED = 1,
  TYPE_BY_LINK = 2;
// An open type with the person whose time is booked. One place turns an
// address into it; a second kind of link to a type joins here.
export type Offer = { page: PageRow; type: TypeRow; config: TypeConfig; host: Identity };

async function hostOf(userId: string | null, workspaceId: string): Promise<Identity | null> {
  const row = userId
    ? await one<{ id: string; name: string; email: string }>(
        `SELECT u.id,u.name,u.email FROM users u JOIN members m ON m.user_id=u.id AND m.workspace_id=? WHERE u.id=? AND u.disabled=0
           AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=u.id)`,
        workspaceId,
        userId,
      )
    : null;
  return row ? ({ ...row, groups: [], isAdmin: false } as unknown as Identity) : null;
}
export const callsWork = async (workspaceId: string) => !(await moduleOffIn("calls", workspaceId)) && !(await moduleOffIn("guestlinks", workspaceId));
async function openPage(page: PageRow | undefined) {
  if (!page?.enabled || !mailConfig() || (await moduleOffIn("appointments", page.workspace_id))) return null;
  const host = await hostOf(page.user_id, page.workspace_id);
  return host ? { page, host } : null;
}
const offers = async (type: TypeRow, workspaceId: string) => {
  const config = readConfig(type.config);
  return type.enabled && (config.place.kind !== "call" || (await callsWork(workspaceId))) ? config : null;
};
export async function publicPageOf(slug: string): Promise<{ page: PageRow; host: Identity; types: { type: TypeRow; config: TypeConfig }[] } | null> {
  const open = await openPage(await one<PageRow>("SELECT * FROM appt_pages WHERE slug=?", slug));
  if (!open) return null;
  const types: { type: TypeRow; config: TypeConfig }[] = [];
  for (const type of await all<TypeRow>("SELECT * FROM appt_types WHERE page_id=? ORDER BY position,created_at,id", open.page.id)) {
    if (type.enabled !== TYPE_LISTED) continue;
    const config = await offers(type, open.page.workspace_id);
    if (config) types.push({ type, config });
  }
  return { ...open, types };
}
async function offerOf(type: TypeRow | undefined): Promise<Offer | null> {
  const open = type && (await openPage(await one<PageRow>("SELECT * FROM appt_pages WHERE id=?", type.page_id)));
  const config = open && type ? await offers(type, open.page.workspace_id) : null;
  return open && type && config ? { ...open, type, config } : null;
}
// By its public address …
export const offerAt = async (pageSlug: string, typeSlug: string) =>
  await offerOf(await one<TypeRow>("SELECT t.* FROM appt_types t JOIN appt_pages p ON p.id=t.page_id WHERE p.slug=? AND t.slug=? AND t.enabled=1", pageSlug, typeSlug));
// … or for a one-time link and what is booked already.
export const offerOfType = async (typeId: string | null) => (typeId ? await offerOf(await one<TypeRow>("SELECT * FROM appt_types WHERE id=?", typeId)) : null);

// ---- Links ----

export const bookingPageUrl = (pageSlug: string, typeSlug?: string) => `${publicBase()}/book/${pageSlug}${typeSlug ? `/${typeSlug}` : ""}`;
// The visitor's own link: confirming, moving, cancelling. Until a week
// after the appointment; a moved one gets a new link with its mail.
export const manageUrl = (b: Pick<BookingRow, "id" | "nonce" | "ends_at">) =>
  `${publicBase()}/book/m/${signToken({ scope: "booking", meeting: b.id, attendee: null, nonce: b.nonce, expires: Number(b.ends_at) + 7 * 86_400_000 })}`;
export const meetingAddress = (meetingId: string) => `${appUrl().replace(/\/$/, "")}/#meeting/${meetingId}`;
