import { readFormData, readTextLimited } from "@/modules/platform/request-body";
import { HttpError } from "@/modules/platform/http-error";
import { withDevice } from "@/modules/mobile/mobile-device-route";
import { captureParse, captureTargets, MAX_CAPTURE_FILES, saveCapture, spotlightItems } from "@/modules/mobile/mobile-capture";
import { limitWidgets } from "@/modules/mobile/mobile-widgets";
import type { UploadFile } from "@/modules/mobile/mobile-widget-actions";
import { requireBodySize } from "@/modules/files/upload-safety";
import { maxUploadMbFor } from "@/modules/admin/user-limits";
import { withIdempotency } from "@/modules/platform/idempotency";

// Share extension, document scanner and Spotlight of the mobile apps
// (modules/mobile/mobile-capture.ts), only with the device token (Bearer fpd_…):
// GET  /api/mobile/capture/targets
// GET  /api/mobile/capture/spotlight
// POST /api/mobile/capture/save   JSON, or multipart/form-data with the fields and up to 10 "file"
// POST /api/mobile/capture/parse  JSON {text, today, locale, targetId?}: the title's shorthand as chips (flowplan#1042, #1034)
const headers = { "Cache-Control": "no-store" };
const JSON_LIMIT = 150_000;
// The whole request with its files; each file has its own limit as well.
const MAX_REQUEST = 100 * 1024 * 1024;

export async function GET(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  return withDevice(req, async (user) => {
    limitWidgets(user, "options");
    if (action === "targets") return Response.json(await captureTargets(user), { headers });
    if (action === "spotlight") return Response.json(await spotlightItems(user), { headers });
    throw new HttpError(404, "Nicht gefunden");
  });
}

// Saved once per Idempotency-Key (the share extension retries with the same one).
export const POST = withIdempotency(handlePOST);
async function handlePOST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  return withDevice(req, async (user) => {
    if (action === "parse") {
      limitWidgets(user, "parse");
      return Response.json(await captureParse(user, JSON.parse((await readTextLimited(req, 4_000)) || "{}")), { headers });
    }
    if (action !== "save") throw new HttpError(404, "Nicht gefunden");
    limitWidgets(user, "action");
    if (!(req.headers.get("content-type") || "").startsWith("multipart/form-data")) {
      const text = await readTextLimited(req, JSON_LIMIT);
      return Response.json(await saveCapture(user, JSON.parse(text || "{}")), { headers });
    }
    // Files: the size is known before anything is read.
    requireBodySize(req, Math.min(MAX_REQUEST, (await maxUploadMbFor(user)) * 1024 * 1024 * MAX_CAPTURE_FILES) + 1_000_000, "Anfrage zu groß.");
    limitWidgets(user, "upload");
    const form = await readFormData(req);
    const files: UploadFile[] = [];
    for (const file of form.getAll("file")) {
      if (file instanceof File) files.push({ name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
    }
    const fields = Object.fromEntries([...form.entries()].filter(([key, value]) => key !== "file" && typeof value === "string"));
    return Response.json(await saveCapture(user, fields, files), { headers });
  });
}
