// Booking pages for people without an account (#1655, modules/appointments/):
// no session, no cookie. Reading (GET) never changes anything – mail
// filters open the links of e-mails – and every change is a POST from one of
// our own pages.
//
//   GET  /api/book/slots?page=&type=&from=&to=   free starts (ms), at most 45 days
//   GET  /api/book/challenge?page=&type=         the spam check of a request
//   POST /api/book/request { page, type, start, name, email, timeZone,
//                            answers, proof }     → held | confirmed
//   GET  /api/book/picture?page=&v=              a member's picture on a team page
//                                                that shows its members (#1656)
// With a one-time link (#1667, /book/link/<token>) link= instead of page= and
// type=, in the body as well.
// With the signed link of a booking (its e-mail, /book/m/<token>):
//   GET  /api/book/booking?t=
//   GET  /api/book/move-slots?t=&from=&to=
//   POST /api/book/confirm { t } | move { t, start, reason } | cancel { t, reason }
// An address that does not exist, one switched off and one that is gone
// answer alike. Limited per address (hashed, in memory only) and per type.
import { z } from "zod";
import { allow } from "@/modules/platform/action-limits";
import { BOOKING_TEXTS, bookingChallenge, bookingSlots, cancelBooking, confirmBooking, moveBooking, moveSlots, personPicture, publicBooking, requestBooking } from "@/modules/appointments/book";
import { enterVisitors } from "@/modules/appointments/entries";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { storedObject } from "@/modules/shared/stored-object";
import { contentLocale, withRequestLocale } from "@/modules/platform/content-locale";
import { dispatchMail } from "@/modules/notifications/mail";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { ipKey } from "@/modules/calls/tokens";

type Context = { params: Promise<{ path: string[] }> };
const noStore = { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } };
const answer = (body: Parameters<typeof Response.json>[0]) => Response.json(body, noStore);
const refuse = (error: string, status: number) => Response.json({ error: localizedMessage(error, contentLocale()) }, { ...noStore, status });

function error(cause: unknown) {
  // German messages of our own schemas; zod's English ones say nothing here.
  if (cause instanceof z.ZodError) return refuse(/^(Bitte|Ungültig)/.test(cause.issues[0]?.message ?? "") ? cause.issues[0].message : "Ungültige Eingabe.", 400);
  if (cause instanceof SyntaxError) return refuse("Ungültige Eingabe.", 400);
  if (cause instanceof HttpError) return refuse(cause.message, cause.status);
  console.error(cause);
  return refuse("Die Anfrage konnte nicht verarbeitet werden.", serverError(cause));
}
function sender(req: Request) {
  const address = ipKey(req.headers);
  if (address && !allow(`book-any:${address}`, 300, 60_000)) throw new HttpError(429, BOOKING_TEXTS.many);
  return address;
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const address = sender(req);
    const q = new URL(req.url).searchParams;
    const where = { page: q.get("page"), type: q.get("type"), link: q.get("link") };
    const range = { from: q.get("from"), to: q.get("to") };
    switch (((await params).path ?? []).join("/")) {
      case "slots":
        return answer(await bookingSlots(where, range, address));
      case "picture": {
        const picture = await personPicture(q.get("page"), q.get("v"), address);
        // Not for long: the page may stop showing it.
        return new Response(new Uint8Array(picture.data), { headers: { "Content-Type": picture.mime, "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
      }
      case "challenge":
        return answer(await bookingChallenge(where, address));
      case "booking":
        return answer(await publicBooking(q.get("t"), address));
      case "move-slots":
        return answer(await moveSlots(q.get("t"), range, address));
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const address = sender(req);
    const path = ((await params).path ?? []).join("/");
    const body = storedObject.parse(JSON.parse((await readTextLimited(req, 64 * 1024)) || "{}"));
    const change = async () => {
      switch (path) {
        case "request":
          return await requestBooking(body, address);
        case "confirm":
          return await confirmBooking(body.t, address);
        case "move":
          return await moveBooking(body.t, body.start, body.reason, address);
        case "cancel":
          return await cancelBooking(body.t, body.reason, address);
      }
      throw new HttpError(404, "Nicht gefunden.");
    };
    const result = await change();
    dispatchMail().catch((cause: unknown) => console.error("E-Mail-Versand fehlgeschlagen", cause));
    // Into the host's database (#1657): a second after the answer, so how
    // long that took says nothing about it.
    if (path === "request" || path === "confirm")
      setTimeout(() => {
        enterVisitors().catch((cause: unknown) => console.error("Entering visitors failed", cause));
      }, 1000).unref();
    return answer(result);
  } catch (e) {
    return error(e);
  }
});
