// Banners people click away once (modules/admin/instance-banners.ts): the ones for the
// signed-in person, and closing one (`{ action: "dismiss", id, clicked }`;
// clicked: its link was followed). Not with API tokens.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { bannersFor, dismissBanner } from "@/modules/admin/instance-banners";

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: cause instanceof HttpError ? cause.status : serverError(cause) });
}

export async function GET() {
  try {
    return Response.json({ banners: await bannersFor(await requireUser()) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    const body = z.object({ action: z.literal("dismiss"), id: z.string().uuid(), clicked: z.boolean().default(false) }).parse(await req.json().catch(() => ({})));
    return Response.json(await dismissBanner(user, body.id, body.clicked));
  } catch (e) {
    return failure(e);
  }
}
