// The e-mails of a booked appointment (#1655). To the visitor, in the
// language and time zone they booked in: the link that makes it firm, the
// confirmation, a move, a cancellation, the reminders. To the member whose
// time it is: the same changes with the calendar file, so it lands in
// their own calendar.
//
// Nothing the visitor typed goes to an address that may be somebody
// else's: the mail with the link says only what the page offers.
import { randomUUID } from "node:crypto";
import { one, run } from "@/modules/platform/db";
import { contentLocale } from "@/modules/platform/content-locale";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { isLocale, localeTag, translate, type Locale } from "@/modules/i18n/i18n";
import { mailConfig, mailEscape, mailLayout, queueMail, senderAddress } from "@/modules/notifications/mail";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { meetingWhen, meetingWhenParams } from "@/modules/shared/when-text";
import { guestUrl } from "@/modules/calls/guests";
import { buildIcs } from "@/modules/calls/ics";
import type { MeetingRow } from "@/modules/calls/meetings";
import { parseRule } from "@/modules/shared/time";
import { userClockHours } from "@/modules/notifications/user-clock";
import { userLocale } from "@/modules/platform/user-locale";
import { PHONE_QUESTION } from "./config";
import { textParts, type TextPart } from "./links";
import { TYPE_BY_LINK, TYPE_LISTED, answersOf, bookingPageUrl, hostsOf, identityOf, offerOfType, manageUrl, meetingAddress, placeOf, type Booking } from "./store";

type Tr = (de: string, en: string) => string;
const minutesOf = (b: Pick<Booking, "starts_at" | "ends_at">) => Math.round((b.ends_at - b.starts_at) / 60_000);

// The page and type it was booked on, while they are there.
async function pageOf(b: Booking) {
  return await one<{ title: string }>("SELECT p.title FROM appt_types t JOIN appt_pages p ON p.id=t.page_id WHERE t.id=?", b.type_id ?? "");
}
// Whom it is with: the name the page goes by – its member's own, unless
// they chose another. A team (#1656) names nobody before the appointment is
// firm; then who it is, and the team.
export async function hostName(b: Booking) {
  const page = await pageOf(b);
  if (!b.team_id) return page?.title || (await identityOf(b.host_id))?.name || "K-Note";
  const team = page?.title ?? (await one<{ title: string }>("SELECT title FROM appt_pages WHERE id=?", b.team_id))?.title ?? "K-Note";
  if (b.state !== "confirmed") return team;
  const names: string[] = [];
  for (const id of await hostsOf(b)) names.push((await identityOf(id))?.name ?? "");
  return names.filter(Boolean).length ? `${names.filter(Boolean).join(", ")} (${team})` : team;
}
// Where it takes place, for the calendar file and the mail.
export async function placeText(b: Booking, m: MeetingRow | null, tr: Tr): Promise<{ text: string; url: string | null }> {
  const place = placeOf(b);
  if (place.kind === "call") {
    const url = m ? await guestUrl(m) : null;
    return { text: tr("Videoanruf in K-Note", "Video call in K-Note"), url };
  }
  if (place.kind === "link") return { text: tr("Videoanruf", "Video call"), url: place.value };
  if (place.kind === "address") return { text: place.value, url: null };
  if (place.value) return { text: `${tr("Telefon", "Phone")}: ${place.value}`, url: null };
  return { text: `${tr("Du wirst angerufen", "You will be called")}: ${answersOf(b.visitor).find((a) => a.id === PHONE_QUESTION)?.value ?? ""}`, url: null };
}

async function icsOf(b: Booking, m: MeetingRow, to: { name: string; email: string }, input: { title: string; cancel: boolean; url: string; place: string; host: string }) {
  const config = mailConfig();
  return buildIcs({
    start_local: m.start_local,
    time_zone: m.time_zone,
    duration_min: m.duration_min,
    rrule: parseRule(m.rrule),
    method: input.cancel ? "CANCEL" : "REQUEST",
    uid: m.uid,
    sequence: m.sequence,
    title: input.title,
    url: input.url,
    location: input.place,
    organizer: { name: input.host, email: config ? senderAddress(config) : "flowplan@localhost" },
    attendees: [{ ...to, partstat: "ACCEPTED" }],
    stamp: Date.now(),
  });
}

const visitorLocale = async (b: Booking): Promise<Locale> => {
  const locale = isLocale(b.visitor.locale) ? b.visitor.locale : contentLocale();
  await ensureCatalog(locale);
  return locale;
};
const visitorWhen = (b: Booking, locale: Locale) => meetingWhen(b.starts_at, minutesOf(b), b.visitor.time_zone, localeTag(locale), null);
// `own`: the member's text, with its links (./links.ts).
type Paragraph = string | { text: string; url: string } | { own: string };
const isPlain = (part: Paragraph | TextPart): part is string => typeof part === "string";
const ownHtml = (text: string) => textParts(text).map((p) => (isPlain(p) ? mailEscape(p).replace(/\n/g, "<br>") : `<a href="${mailEscape(p.url)}">${mailEscape(p.label)}</a>`)).join("");
const ownText = (text: string) => textParts(text).map((p) => (isPlain(p) ? p : p.label === p.url ? p.url : `${p.label} (${p.url})`)).join("");
async function toVisitor(b: Booking, locale: Locale, subject: string, paragraphs: Paragraph[], action: { label: string; url: string } | undefined, ics?: string) {
  const shown = paragraphs.filter((p) => !isPlain(p) || p);
  const html = await mailLayout(
    subject,
    shown.map((p) => (isPlain(p) ? mailEscape(p).replace(/\n/g, "<br>") : "own" in p ? ownHtml(p.own) : `${mailEscape(p.text)}: <a href="${mailEscape(p.url)}">${mailEscape(p.url)}</a>`)),
    action,
    locale,
    "booking",
  );
  const text = [...shown.map((p) => (isPlain(p) ? p : "own" in p ? ownText(p.own) : `${p.text}: ${p.url}`)), action ? `${action.label}: ${action.url}` : ""].filter(Boolean).join("\n\n");
  return await queueMail(b.visitor.email, subject, `${text}\n`, html, { ics });
}

// "Click to confirm": nothing is firm yet.
export async function mailHold(b: Booking) {
  const locale = await visitorLocale(b);
  const tr = translate(locale);
  const host = await hostName(b);
  await toVisitor(
    b,
    locale,
    tr(`Bitte bestätigen: ${b.type_name}`, `Please confirm: ${b.type_name}`),
    [
      tr(`Du hast „${b.type_name}“ mit ${host} ausgesucht:`, `You chose “${b.type_name}” with ${host}:`),
      visitorWhen(b, locale),
      tr("Der Termin steht erst, wenn du ihn bestätigst. Die Zeit ist 15 Minuten für dich reserviert.", "The appointment is only firm once you confirm it. The time is held for you for 15 minutes."),
      tr("Du warst das nicht? Dann brauchst du nichts zu tun.", "This wasn't you? Then there is nothing to do."),
    ],
    { label: tr("Termin bestätigen", "Confirm appointment"), url: manageUrl(b) },
  );
}

// handed: somebody else of the team has it now (#1656). The calendar file
// changes the entry the visitor has, it does not make a second one.
export type VisitorNews = "confirmed" | "moved" | "cancelled" | "handed";
// To the visitor's address on the meeting (modules/calls/meetings.ts
// mailTo), instead of the invitation other addresses get.
export async function mailVisitor(b: Booking, m: MeetingRow, news: VisitorNews, by: { visitor: boolean }) {
  const locale = await visitorLocale(b);
  const tr = translate(locale);
  const host = await hostName(b);
  const place = await placeText(b, m, tr);
  const url = manageUrl(b);
  const subject = {
    confirmed: tr(`Gebucht: ${b.type_name}`, `Booked: ${b.type_name}`),
    moved: tr(`Verschoben: ${b.type_name}`, `Moved: ${b.type_name}`),
    cancelled: tr(`Abgesagt: ${b.type_name}`, `Cancelled: ${b.type_name}`),
    handed: tr(`Geändert: ${b.type_name}`, `Changed: ${b.type_name}`),
  }[news];
  const lead = {
    confirmed: tr(`Dein Termin „${b.type_name}“ mit ${host} steht.`, `Your appointment “${b.type_name}” with ${host} is booked.`),
    moved: by.visitor ? tr(`Du hast „${b.type_name}“ mit ${host} verschoben.`, `You moved “${b.type_name}” with ${host}.`) : tr(`${host} hat „${b.type_name}“ verschoben.`, `${host} moved “${b.type_name}”.`),
    cancelled: by.visitor ? tr(`Du hast „${b.type_name}“ mit ${host} abgesagt.`, `You cancelled “${b.type_name}” with ${host}.`) : tr(`${host} hat „${b.type_name}“ abgesagt.`, `${host} cancelled “${b.type_name}”.`),
    handed: tr(`Dein Termin „${b.type_name}“ ist jetzt mit ${host}. Zeit und Ort bleiben gleich.`, `Your appointment “${b.type_name}” is now with ${host}. Time and place stay the same.`),
  }[news];
  const off = news === "cancelled";
  // Where to book again, while that page is there (a team without anybody
  // has none) – as on the booking's own page (publicBooking in ./book.ts).
  const offer = off ? await offerOfType(b.type_id) : null;
  const again = offer?.type.enabled === TYPE_LISTED ? offer : null;
  const ics = await icsOf(b, m, { name: b.visitor.name, email: b.visitor.email }, { title: `${b.type_name} (${host})`, cancel: off, url, place: place.url ?? place.text, host });
  return await toVisitor(
    b,
    locale,
    subject,
    [lead, visitorWhen(b, locale), off ? "" : place.url ? { text: place.text, url: place.url } : place.text],
    off ? (again ? { label: tr("Neuen Termin buchen", "Book another time"), url: bookingPageUrl(again.page.slug, again.type.slug) } : undefined) : { label: tr("Verschieben oder absagen", "Move or cancel"), url },
    ics,
  );
}

export async function mailReminder(b: Booking, m: MeetingRow | null) {
  const locale = await visitorLocale(b);
  const tr = translate(locale);
  const host = await hostName(b);
  const place = await placeText(b, m, tr);
  await toVisitor(
    b,
    locale,
    tr(`Erinnerung: ${b.type_name}`, `Reminder: ${b.type_name}`),
    [tr(`Bald ist dein Termin „${b.type_name}“ mit ${host}.`, `Your appointment “${b.type_name}” with ${host} is coming up.`), visitorWhen(b, locale), place.url ? { text: place.text, url: place.url } : place.text],
    { label: tr("Verschieben oder absagen", "Move or cancel"), url: manageUrl(b) },
  );
}

// Afterwards (#1667, ./afterwards.ts), off unless the type wants it: a few
// words of the member's own, or ours when they left the field empty.
export async function mailAfterwards(b: Booking, kind: "thanks" | "noShow", text: string) {
  const locale = await visitorLocale(b);
  const tr = translate(locale);
  const host = await hostName(b);
  // A type only by one-time link has no address to book at again.
  const offer = kind === "noShow" ? await offerOfType(b.type_id) : null;
  const again = offer?.type.enabled === TYPE_BY_LINK ? null : offer;
  const alone = !!offer && !again;
  await toVisitor(
    b,
    locale,
    kind === "thanks" ? tr(`Danke für deinen Termin: ${b.type_name}`, `Thank you for your appointment: ${b.type_name}`) : tr(`Verpasst: ${b.type_name}`, `Missed: ${b.type_name}`),
    [
      kind === "thanks" ? tr(`Das war dein Termin „${b.type_name}“ mit ${host}:`, `This was your appointment “${b.type_name}” with ${host}:`) : tr(`Wir haben dich bei „${b.type_name}“ mit ${host} vermisst:`, `We missed you at “${b.type_name}” with ${host}:`),
      visitorWhen(b, locale),
      text ? { own: text } : kind === "thanks" ? tr("Danke für deine Zeit!", "Thank you for your time!") : alone ? "" : tr("Wenn du magst, such dir eine neue Zeit aus.", "If you like, choose a new time."),
    ],
    again ? { label: tr("Neuen Termin buchen", "Book another time"), url: bookingPageUrl(again.page.slug, again.type.slug) } : undefined,
  );
}

// To a member it is with (`userId`): by e-mail with the calendar file, and
// in the inbox when the visitor or somebody else (`by.actor`) did it.
// passed: somebody else of the team has it now instead of them.
type HostNews = VisitorNews | "passed";
export async function tellHost(b: Booking, m: MeetingRow, userId: string, news: HostNews, by: { visitor: boolean; actor?: { id: string; name: string } | null }) {
  const host = await one<{ name: string; email: string; disabled: number }>("SELECT name,email,disabled FROM users WHERE id=?", userId);
  if (!host || host.disabled) return;
  const other = by.visitor || !by.actor || by.actor.id === userId ? "" : by.actor.name;
  const locale = (await userLocale(userId)) ?? contentLocale();
  await ensureCatalog(locale);
  const tr = translate(locale);
  const when = meetingWhen(Number(m.starts_at), m.duration_min, m.time_zone, localeTag(locale), await userClockHours(userId, locale));
  if (by.visitor || other || news === "handed") {
    const subtype = ({ confirmed: "booking_new", moved: "booking_moved", cancelled: "booking_cancelled", handed: "booking_handed", passed: "booking_passed" } as const)[news];
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
      randomUUID(),
      userId,
      `${{ confirmed: "Gebucht", moved: "Verschoben", cancelled: "Abgesagt", handed: "Jetzt dein Termin", passed: "Abgegeben" }[news]}: ${m.title}`,
      `#meeting/${m.id}`,
      ...notificationFields({ subtype, params: { meeting: m.title, when, ...meetingWhenParams(Number(m.starts_at), m.duration_min, m.time_zone) } }),
    );
  }
  if (!host.email) return;
  const subject = {
    confirmed: tr(`Neue Buchung: ${m.title}`, `New booking: ${m.title}`),
    moved: tr(`Verschoben: ${m.title}`, `Moved: ${m.title}`),
    cancelled: tr(`Abgesagt: ${m.title}`, `Cancelled: ${m.title}`),
    handed: tr(`Jetzt dein Termin: ${m.title}`, `Your appointment now: ${m.title}`),
    passed: tr(`Abgegeben: ${m.title}`, `Handed over: ${m.title}`),
  }[news];
  const who = b.visitor.name;
  const lead = {
    confirmed: tr(`${who} (${b.visitor.email}) hat „${b.type_name}“ gebucht.`, `${who} (${b.visitor.email}) booked “${b.type_name}”.`),
    moved: by.visitor ? tr(`${who} hat den Termin verschoben.`, `${who} moved the appointment.`) : other ? tr(`${other} hat den Termin verschoben.`, `${other} moved the appointment.`) : tr("Du hast den Termin verschoben.", "You moved the appointment."),
    cancelled: by.visitor ? tr(`${who} hat den Termin abgesagt.`, `${who} cancelled the appointment.`) : other ? tr(`${other} hat den Termin abgesagt.`, `${other} cancelled the appointment.`) : tr("Du hast den Termin abgesagt.", "You cancelled the appointment."),
    handed: tr(`Du hast jetzt den Termin mit ${who} (${b.visitor.email}).`, `You now have the appointment with ${who} (${b.visitor.email}).`),
    passed: tr("Jemand anderes aus dem Team hat den Termin übernommen.", "Someone else from the team has taken over the appointment."),
  }[news];
  const lines = [lead, when];
  if (b.visitor.reason && by.visitor && news !== "confirmed") lines.push(`${tr("Grund", "Reason||appointment")}: ${b.visitor.reason}`);
  if (news === "confirmed" || news === "handed") for (const a of answersOf(b.visitor)) lines.push(`${a.label || tr("Telefonnummer", "Phone number")}: ${a.value}`);
  const url = meetingAddress(m.id);
  const place = placeOf(b);
  const off = news === "cancelled" || news === "passed";
  const action = off ? undefined : { label: tr("Meeting öffnen", "Open meeting"), url };
  const html = await mailLayout(subject, lines.map((l) => mailEscape(l).replace(/\n/g, "<br>")), action, locale);
  // Entered in their calendar directly (#1666): no second copy by mail.
  const entered = await one("SELECT 1 FROM appt_events e JOIN calendar_connections x ON x.id=e.connection_id WHERE e.booking_id=? AND x.user_id=?", b.id, userId);
  const ics = entered ? undefined : await icsOf(b, m, { name: host.name, email: host.email }, { title: m.title, cancel: off, url, place: place.kind === "call" ? url : place.value || url, host: host.name });
  await queueMail(host.email, subject, `${[...lines, ...(action ? [`${action.label}: ${action.url}`] : [])].join("\n\n")}\n`, html, { ics });
}
