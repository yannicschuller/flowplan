// The scheduled maintenance notice (modules/admin/admin-ops.ts) for the banner every
// signed-in person sees until the maintenance has ended, and whether the
// instance is read-only or has moved (modules/instance/instance-read-only.ts).
import { serverError } from "@/modules/platform/request-context";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { maintenanceNotice } from "@/modules/admin/admin-ops";
import { readOnlyState } from "@/modules/instance/instance-read-only";

export async function GET() {
  try {
    await requireUser();
    return Response.json({ notice: await maintenanceNotice(), move: await readOnlyState() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json({ error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: e instanceof HttpError ? e.status : serverError(e) });
  }
}
