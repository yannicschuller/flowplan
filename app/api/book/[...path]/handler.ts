// Booking pages for people without an account (#1655, lib/appointments/):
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
import { NextResponse } from "next/server";
import { z } from "zod";
import { allow } from "@/lib/action-limits";
import { BOOKING_TEXTS, bookingChallenge, bookingSlots, cancelBooking, confirmBooking, moveBooking, moveSlots, personPicture, publicBooking, requestBooking } from "@/lib/appointments/book";
import { enterVisitors } from "@/lib/appointments/entries";
import { checkOrigin, HttpError } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { dispatchMail } from "@/lib/mail";
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { ipKey } from "@/lib/scheduling/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };
const noStore = { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } };
const answer = (body: unknown) => NextResponse.json(body, noStore);
const refuse = (error: string, status: number) => NextResponse.json({ error }, { ...noStore, status });

function error(e: unknown) {
  // German messages of our own schemas; zod's English ones say nothing here.
  if (e instanceof z.ZodError) return refuse(/^(Bitte|Ungültig)/.test(e.issues[0]?.message ?? "") ? e.issues[0].message : "Ungültige Eingabe.", 400);
  if (e instanceof SyntaxError) return refuse("Ungültige Eingabe.", 400);
  if (e instanceof HttpError) return refuse(e.message, e.status);
  console.error(e);
  return refuse("Die Anfrage konnte nicht verarbeitet werden.", serverError(e));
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
    const body = JSON.parse((await readTextLimited(req, 64 * 1024)) || "{}") as Record<string, unknown>;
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
    void dispatchMail();
    // Into the host's database (#1657): a second after the answer, so how
    // long that took says nothing about it.
    if (path === "request" || path === "confirm") setTimeout(() => void enterVisitors().catch((e) => console.error("Entering visitors failed", e)), 1000).unref();
    return answer(result);
  } catch (e) {
    return error(e);
  }
});
