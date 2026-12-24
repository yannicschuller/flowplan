// Rows of the booking pages (#1655, tables in modules/platform/db.ts migrateAppointments)
// and what is open to the public. A page or type that is unknown, switched
// off, whose block is off, whose member left or that could not do what it
// promises (no e-mail, no guest link for its call) is all the same to a
// visitor: not there.
import { z } from "zod";
import { one, all } from "@/modules/platform/db";
import { appUrl } from "@/modules/platform/app-url";
import { mailConfig } from "@/modules/notifications/mail";
import { publicBase } from "@/modules/publishing/public-pages";
import { signToken } from "@/modules/calls/tokens";
import type { Identity, User } from "@/modules/shared/types";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { readWebsites } from "./embed";
import { PLACE_KINDS, readConfig, type Answer, type Place, type TypeConfig } from "./config";

export type PageRow = { id: string; workspace_id: string; user_id: string | null; slug: string; title: string; intro: string; enabled: number; people: number; websites: string; created_at: number; updated_at: number };
export type TypeRow = { id: string; page_id: string; slug: string; name: string; enabled: number; position: number; config: string; together: number; created_at: number; updated_at: number };
export type BookingRow = {
  id: string;
  workspace_id: string;
  // The meeting's organiser; null once a team's member has left (#1656).
  host_id: string | null;
  // The team page it was booked on.
  team_id: string | null;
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
  // #1657: the visitor is still to be entered in a database (./entries.ts).
  entry: string | null;
  entry_at: number | null;
};
export type VisitorRow = { booking_id: string; name: string; email: string; time_zone: string; locale: string; answers: string; reason: string };
export type Booking = BookingRow & { visitor: VisitorRow };

// As they were written with the booking; what is odd about one part does not
// lose the others.
const storedPlace: z.ZodType<Place> = z.object({ kind: z.enum(PLACE_KINDS).catch("phone"), value: z.string().catch("") });
const storedReminders = z.array(z.number());
const answerPart = z.string().catch("");
const storedAnswers: z.ZodType<Answer[]> = z.array(z.object({ id: answerPart, label: answerPart, value: answerPart }));
const parsed = <T>(schema: z.ZodType<T>, raw: string, fallback: T): T => {
  try {
    return schema.safeParse(JSON.parse(raw)).data ?? fallback;
  } catch {
    return fallback;
  }
};
export const placeOf = (b: Pick<BookingRow, "place">) => parsed<Place>(storedPlace, b.place, { kind: "phone", value: "" });
export const remindersOf = (b: Pick<BookingRow, "reminders">) => parsed<number[]>(storedReminders, b.reminders, []);
export const answersOf = (v: Pick<VisitorRow, "answers">) => parsed<Answer[]>(storedAnswers, v.answers, []);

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
// Everyone a booking is with: the meeting's organiser first, then who else
// takes part (a team's type "together", #1656).
export async function hostsOf(b: Pick<BookingRow, "id" | "host_id">): Promise<string[]> {
  const others = await all<{ user_id: string }>("SELECT h.user_id FROM appt_booking_hosts h JOIN users u ON u.id=h.user_id WHERE h.booking_id=? ORDER BY u.name,u.id", b.id);
  return [...new Set([...(b.host_id ? [b.host_id] : []), ...others.map((o) => o.user_id)])];
}
// A person's bookings, as their organiser or one of several.
export const HOSTED = "(b.host_id=? OR b.id IN (SELECT h.booking_id FROM appt_booking_hosts h WHERE h.user_id=?))";

// An open type with whose time is booked: the page's member, or those of a
// team's members it can be booked with (#1656). One place turns an address
// into it; a second kind of link to a type joins here.
export type Host = Identity & { priority: number };
export type Offer = {
  page: PageRow;
  type: TypeRow;
  config: TypeConfig;
  hosts: Host[];
  // A team's: everybody at once, or one of them in turn.
  team: boolean;
  together: boolean;
  // What visitors read instead of a name: a team's page names nobody.
  name: string;
};

type Account = Pick<User, "id" | "name" | "email" | "disabled" | "created_at">;
async function hostOf(userId: string, workspaceId: string): Promise<Host | null> {
  const row = await one<Account>(
    `SELECT u.id,u.name,u.email,u.disabled,u.created_at FROM users u JOIN members m ON m.user_id=u.id AND m.workspace_id=? WHERE u.id=? AND u.disabled=0
       AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=u.id)`,
    workspaceId,
    userId,
  );
  return row ? asHost(row, 1) : null;
}
const asHost = ({ id, name, email, disabled, created_at }: Account, priority: number): Host => ({ id, name, email, disabled, created_at, groups: [], isAdmin: false, priority });
// Somebody a booking is with, whatever their page says by now.
export async function identityOf(userId: string | null): Promise<Host | null> {
  const row = userId ? await one<Account>("SELECT id,name,email,disabled,created_at FROM users WHERE id=?", userId) : undefined;
  return row ? asHost(row, 1) : null;
}
// Whom a team's type can be booked with right now: chosen for it, still
// full members of the workspace, and they said yes. Together it needs
// everyone who was chosen; nobody is booked without having agreed.
export async function teamHosts(type: Pick<TypeRow, "id" | "page_id" | "together">): Promise<Host[]> {
  const rows = await all<Account & { priority: number; agreed_at: number | null }>(
    `SELECT u.id,u.name,u.email,u.disabled,u.created_at,h.priority,am.agreed_at FROM appt_hosts h
       JOIN appt_pages p ON p.id=? JOIN appt_members am ON am.page_id=p.id AND am.user_id=h.user_id AND am.hosts=1
       JOIN users u ON u.id=h.user_id AND u.disabled=0 JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=u.id
     WHERE h.type_id=? AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=p.workspace_id AND g.user_id=u.id) ORDER BY u.name,u.id`,
    type.page_id,
    type.id,
  );
  if (type.together && rows.some((r) => r.agreed_at === null)) return [];
  return rows.filter((r) => r.agreed_at !== null).map((r) => asHost(r, Number(r.priority)));
}
export const callsWork = async (workspaceId: string) => !(await moduleOffIn("calls", workspaceId)) && !(await moduleOffIn("guestlinks", workspaceId));
async function openPage(page: PageRow | undefined) {
  if (!page?.enabled || !mailConfig() || (await moduleOffIn("appointments", page.workspace_id))) return null;
  if (!page.user_id) return { page, name: page.title, host: null };
  const host = await hostOf(page.user_id, page.workspace_id);
  return host ? { page, name: page.title || host.name, host } : null;
}
type Open = NonNullable<Awaited<ReturnType<typeof openPage>>>;
async function offerIn(open: Open, type: TypeRow): Promise<Offer | null> {
  const config = await offers(type, open.page.workspace_id);
  const hosts = config ? (open.host ? [open.host] : await teamHosts(type)) : [];
  return config && hosts.length ? { page: open.page, name: open.name, type, config, hosts, team: !open.host, together: !open.host && !!type.together } : null;
}
const offers = async (type: TypeRow, workspaceId: string) => {
  const config = readConfig(type.config);
  return type.enabled && (config.place.kind !== "call" || (await callsWork(workspaceId))) ? config : null;
};
export async function publicPageOf(slug: string): Promise<{ page: PageRow; name: string; types: Offer[] } | null> {
  const open = await openPage(await one<PageRow>("SELECT * FROM appt_pages WHERE slug=?", slug));
  if (!open) return null;
  const types: Offer[] = [];
  for (const type of await all<TypeRow>("SELECT * FROM appt_types WHERE page_id=? ORDER BY position,created_at,id", open.page.id)) {
    if (type.enabled !== TYPE_LISTED) continue;
    const offer = await offerIn(open, type);
    if (offer) types.push(offer);
  }
  return { page: open.page, name: open.name, types };
}
async function offerOf(type: TypeRow | undefined): Promise<Offer | null> {
  const open = type && (await openPage(await one<PageRow>("SELECT * FROM appt_pages WHERE id=?", type.page_id)));
  return open && type ? await offerIn(open, type) : null;
}
// By its public address …
export const offerAt = async (pageSlug: string, typeSlug: string) =>
  await offerOf(await one<TypeRow>("SELECT t.* FROM appt_types t JOIN appt_pages p ON p.id=t.page_id WHERE p.slug=? AND t.slug=? AND t.enabled=1", pageSlug, typeSlug));
// … or for a one-time link and what is booked already.
export const offerOfType = async (typeId: string | null) => (typeId ? await offerOf(await one<TypeRow>("SELECT * FROM appt_types WHERE id=?", typeId)) : null);

// Who may show a page in a frame (#1657, proxy.ts): nobody but Flowplan
// itself where there is no open page.
export async function websitesOf(slug: string): Promise<string[]> {
  const page = await one<PageRow>("SELECT * FROM appt_pages WHERE slug=? AND websites<>'[]'", slug);
  return page && (await openPage(page)) ? readWebsites(page.websites) : [];
}

// ---- Links ----

export const bookingPageUrl = (pageSlug: string, typeSlug?: string) => `${publicBase()}/book/${pageSlug}${typeSlug ? `/${typeSlug}` : ""}`;
// The visitor's own link: confirming, moving, cancelling. Until a week
// after the appointment; a moved one gets a new link with its mail.
export const manageUrl = (b: Pick<BookingRow, "id" | "nonce" | "ends_at">) =>
  `${publicBase()}/book/m/${signToken({ scope: "booking", meeting: b.id, attendee: null, nonce: b.nonce, expires: Number(b.ends_at) + 7 * 86_400_000 })}`;
export const meetingAddress = (meetingId: string) => `${appUrl().replace(/\/$/, "")}/#meeting/${meetingId}`;
