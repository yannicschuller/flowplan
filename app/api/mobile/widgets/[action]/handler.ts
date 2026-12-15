import { limitedRequest, readFormData, readTextLimited } from "@/modules/platform/request-body";
import { HttpError } from "@/modules/platform/http-error";
import { withDevice } from "@/modules/mobile/mobile-device-route";
import { limitWidgets, widgetKinds, widgetOptions, widgetsData, type WidgetKind } from "@/modules/mobile/mobile-widgets";
import { SHARE_MAX_FILES, widgetAction, type UploadFile } from "@/modules/mobile/mobile-widget-actions";
import { withIdempotency } from "@/modules/platform/idempotency";
import { maxUploadMbFor } from "@/modules/admin/user-limits";
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";
import { closedTheme, widgetThemes } from "@/modules/mobile/mobile-widget-theme";
import type { Identity } from "@/modules/shared/types";

// Configurable widgets, Live Activities and Shortcuts of the mobile apps
// (modules/mobile/mobile-widgets.ts), only with the device token (Bearer fpd_…):
// GET  /api/mobile/widgets/options?kind=…[&pageId=…]
// POST /api/mobile/widgets/data      { today, zone, lang, widgets: [{ id, kind, config }] }
//                                    (a refused refresh – signed out, too many – also
//                                    carries `theme`, so a closed widget keeps its colour)
// POST /api/mobile/widgets/action    { action, … } (JSON), or multipart/form-data
//                                    for capture.upload (fields + "file") and
//                                    capture.share (fields + up to 10 "file")
const headers = { "Cache-Control": "no-store" };
const JSON_LIMIT = 32_000;
// Photos, voice memos and shared PDFs are read into memory: the whole
// request stays below this (each file has its own limit as well), even
// when the upload limit is far higher (up to 10 GB, POST /api/upload).
const MAX_REQUEST = 100 * 1024 * 1024;

export async function GET(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const query = new URL(req.url).searchParams;
  return withDevice(req, async (user) => {
    if (action !== "options") throw new HttpError(404, "Nicht gefunden");
    const kind = query.get("kind");
    if (!widgetKinds.includes(kind as WidgetKind)) throw new HttpError(400, "Ungültige Anfrage.");
    limitWidgets(user, "options");
    return Response.json(await widgetOptions(user, kind as WidgetKind, { pageId: query.get("pageId") }), { headers });
  });
}

// #1147: a refused data refresh with the colours the widgets would have had
// (the person's fallback workspace, or K-Note's and the instance's
// accent when the device is signed out).
async function withTheme(answer: Response, user: Identity | null, host: string | null) {
  try {
    const body = z.looseObject({}).parse(await answer.clone().json());
    const theme = user ? await (await widgetThemes(user, host))(null) : await closedTheme(host);
    return Response.json({ ...body, theme }, { status: answer.status, headers: answer.headers });
  } catch {
    return answer;
  }
}

async function jsonBody(req: Request) {
  const text = await readTextLimited(req, JSON_LIMIT);
  return JSON.parse(text || "{}") as Record<string, JsonValue | undefined>;
}

// Widget actions with Idempotency-Key (the apps send one per tap and keep
// it for retries, modules/platform/idempotency.ts); the data refresh only reads.
export const POST = withIdempotency(handlePOST, { skip: (req) => !new URL(req.url).pathname.endsWith("/action") });
async function handlePOST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (action === "data") {
    let person: Identity | null = null;
    const answer = await withDevice(req, async (user) => {
      person = user;
      limitWidgets(user, "data");
      return Response.json(await widgetsData(user, await jsonBody(req), Date.now(), req.headers.get("host")), { headers });
    });
    return answer.ok ? answer : await withTheme(answer, person, req.headers.get("host"));
  }
  return withDevice(req, async (user) => {
    if (action !== "action") throw new HttpError(404, "Nicht gefunden");
    limitWidgets(user, "action");
    // Photos and voice memos come as multipart/form-data.
    if ((req.headers.get("content-type") || "").startsWith("multipart/form-data")) {
      const max = Math.min(MAX_REQUEST, (await maxUploadMbFor(user)) * 1024 * 1024 * SHARE_MAX_FILES) + 1_000_000;
      const limited = limitedRequest(req, max);
      limitWidgets(user, "upload");
      const form = await readFormData(limited);
      // capture.share takes several "file" parts, capture.upload the first.
      const parts = form.getAll("file").filter((value): value is File => value instanceof File);
      if (parts.length > SHARE_MAX_FILES) throw new HttpError(413, "Anfrage zu groß.");
      const uploads: UploadFile[] = await Promise.all(
        parts.map(async (file) => ({ name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) })),
      );
      const fields = Object.fromEntries([...form.entries()].filter(([key, value]) => key !== "file" && !(value instanceof File)));
      const input = { ...fields, ...(fields.transcribe !== undefined && { transcribe: fields.transcribe !== "0" && fields.transcribe !== "false" }) };
      return Response.json(await widgetAction(user, input, uploads[0] ?? null, uploads), { headers });
    }
    return Response.json(await widgetAction(user, await jsonBody(req)), { headers });
  });
}
