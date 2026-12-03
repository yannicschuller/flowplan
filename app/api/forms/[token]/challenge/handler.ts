// The proof-of-work challenge of an anonymous public form (#847,
// lib/form-protection.ts): fetched by the form page, solved in the browser
// while the person fills in the form, sent back with the answer. Other
// forms need none (`challenge: null`). Internal to the form page, outside
// the token API.
import { NextResponse } from "next/server";
import { serverError } from "@/lib/request-context";
import { activeUserFromRequest, HttpError } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { getForm } from "@/lib/forms";
import { issueChallenge, protectedForm } from "@/lib/form-protection";
import { allow } from "@/lib/action-limits";
import { clientAddress } from "@/lib/client-address";

async function handleGET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const headers = { "cache-control": "no-store" };
  try {
    const { token } = await params;
    const form = await getForm(token, await activeUserFromRequest(req));
    if (!protectedForm(form)) return NextResponse.json({ challenge: null }, { headers });
    // Cheap to make, but not without end: per address and minute.
    const address = clientAddress(req.headers);
    if (address && !allow(`form-challenge:${address}`, 60, 60_000)) throw new HttpError(429, "Zu viele Anfragen. Bitte kurz warten.");
    return NextResponse.json(issueChallenge(token), { headers });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Formular konnte nicht geladen werden." },
      { status: e instanceof HttpError ? e.status : serverError(e), headers },
    );
  }
}
export const GET = withRequestLocale(handleGET);
