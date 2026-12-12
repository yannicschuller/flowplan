import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { transaction } from "@/modules/platform/db";
import { readTextLimited } from "@/modules/platform/request-body";
import { customerReply, requireTicketLink } from "@/modules/forms/service-desk";

// A customer answers on their request page (the link is the key).
async function handlePOST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    await checkOrigin(req);
    const { token } = await params;
    // An unknown link is refused before the body is read; the body itself
    // is read with a limit (UTF-8: up to 4 bytes per character).
    await requireTicketLink(token);
    const raw = await readTextLimited(req, 80_000, "Nachricht zu lang.");
    if (raw.length > 20_000) throw new HttpError(413, "Nachricht zu lang.");
    const ticket = await transaction(async () => await customerReply(token, JSON.parse(raw)));
    return Response.json(ticket, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const invalid = e instanceof z.ZodError || e instanceof SyntaxError;
    return Response.json(
      { error: e instanceof HttpError ? e.message : invalid ? "Bitte Eingaben prüfen." : "Nachricht konnte nicht gesendet werden." },
      { status: e instanceof HttpError ? e.status : invalid ? 400 : serverError(e) },
    );
  }
}
export const POST = withRequestLocale(handlePOST);
