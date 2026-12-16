// Administration → Operations (modules/admin/admin-ops.ts): the overview, the
// activity log export (`?export=audit&format=csv|json&from&to`), health
// alert settings with a test message, the maintenance notice, the banners
// people click away once (`banners.*`) and the push
// relay's signing keys (`pushRelay.keys`, `pushRelay.rotate`,
// modules/notifications/push-identity.ts) and the given-up e-mails (`mail.resolve`,
// `mail.retry`, `mail.discard`, one by `id` or every open one;
// modules/notifications/mail-failures.ts). Administrators only; API tokens never.
import { storedObject } from "@/modules/shared/stored-object";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { audit } from "@/modules/platform/db";
import { pushIdentityStatus, rotatePushIdentity } from "@/modules/notifications/push-identity";
import { mailFailureAction, mailFailures } from "@/modules/notifications/mail-failures";
import { mailStatus } from "@/modules/notifications/mail";
import { deleteBanner, listBanners, saveBanner, showBannerAgain } from "@/modules/admin/instance-banners";
import { auditExport, checkHealthAlerts, opsOverview, requireOpsAdmin, saveAlertSettings, saveMaintenance, sendTestAlert } from "@/modules/admin/admin-ops";

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe.", details: cause.issues.map((i) => i.message) }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}
const admin = async () => requireOpsAdmin(await requireUser());

export const GET = withRequestLocale(async (req: Request) => {
  try {
    await admin();
    const url = new URL(req.url);
    if (url.searchParams.get("export") === "audit") {
      const file = await auditExport({
        from: url.searchParams.get("from") || undefined,
        to: url.searchParams.get("to") || undefined,
        format: url.searchParams.get("format") || undefined,
      });
      return new Response(file.body, {
        headers: { "Content-Type": file.type, "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "no-store" },
      });
    }
    return Response.json(await opsOverview(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await admin();
    const body = storedObject.parse((await req.json().catch(() => ({}))));
    switch (body.action) {
      case "alerts.save":
        await saveAlertSettings(user.id, body);
        break;
      case "alerts.test":
        return Response.json({ test: await sendTestAlert(user.id), ...(await opsOverview()) });
      case "alerts.check":
        return Response.json({ sent: await checkHealthAlerts(), ...(await opsOverview()) });
      case "maintenance.save":
        await saveMaintenance(user.id, body.notice ?? null);
        break;
      // Banners people click away once (modules/admin/instance-banners.ts).
      case "banners.list":
        return Response.json({ banners: await listBanners(user) }, { headers: { "Cache-Control": "no-store" } });
      case "banners.save": {
        const saved = await saveBanner(user, body.banner);
        return Response.json({ id: saved, banners: await listBanners(user) }, { headers: { "Cache-Control": "no-store" } });
      }
      case "banners.delete":
        await deleteBanner(user, z.string().uuid().parse(body.id));
        return Response.json({ banners: await listBanners(user) }, { headers: { "Cache-Control": "no-store" } });
      case "banners.reset":
        await showBannerAgain(user, z.string().uuid().parse(body.id));
        return Response.json({ banners: await listBanners(user) }, { headers: { "Cache-Control": "no-store" } });
      // The push relay's signing key: list, or replace with a grace period
      // for the old one (immediate: the old one goes at once).
      case "pushRelay.keys":
        return Response.json({ keys: await pushIdentityStatus() }, { headers: { "Cache-Control": "no-store" } });
      case "pushRelay.rotate": {
        const b = z.object({ immediate: z.boolean().default(false), graceDays: z.number().int().min(0).max(90).default(7) }).parse(body);
        const rotated = await rotatePushIdentity({ immediate: b.immediate, graceMs: b.graceDays * 86_400_000 });
        await audit(user.id, "admin.push.rotate", "instance", b.immediate ? "immediate" : `grace ${b.graceDays} d`);
        return Response.json({ rotated, keys: await pushIdentityStatus() }, { headers: { "Cache-Control": "no-store" } });
      }
      // Given-up e-mails (#1208): mark as resolved, send again or discard.
      case "mail.resolve":
      case "mail.retry":
      case "mail.discard": {
        const done = await mailFailureAction(user, body);
        return Response.json({ ...done, mail: { ...(await mailStatus()), failures: await mailFailures() } }, { headers: { "Cache-Control": "no-store" } });
      }
      default:
        throw new HttpError(400, "Unbekannte Aktion.");
    }
    return Response.json(await opsOverview(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
});
