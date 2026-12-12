// The proof-of-work challenge of an anonymous public form (#847,
// modules/forms/form-protection.ts): fetched by the form page, solved in the browser
// while the person fills in the form, sent back with the answer. Other
// forms need none (`challenge: null`). Internal to the form page, outside
// the token API.
import { serverError } from "@/modules/platform/request-context";
import { activeUserFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { getForm } from "@/modules/forms/forms";
import { issueChallenge } from "@/modules/forms/form-protection";
import { protectedForm } from "@/modules/database-model/form-settings";
import { allow } from "@/modules/platform/action-limits";
import { clientAddress } from "@/modules/platform/client-address";

async function handleGET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const headers = { "cache-control": "no-store" };
  try {
    const { token } = await params;
    const form = await getForm(token, await activeUserFromRequest(req));
    if (!protectedForm(form)) return Response.json({ challenge: null }, { headers });
    // Cheap to make, but not without end: per address and minute.
    const address = clientAddress(req.headers);
    if (address && !allow(`form-challenge:${address}`, 60, 60_000)) throw new HttpError(429, "Zu viele Anfragen. Bitte kurz warten.");
    return Response.json(issueChallenge(token), { headers });
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Formular konnte nicht geladen werden." },
      { status: e instanceof HttpError ? e.status : serverError(e), headers },
    );
  }
}
export const GET = withRequestLocale(handleGET);
