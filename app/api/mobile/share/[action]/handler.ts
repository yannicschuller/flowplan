import { NextResponse } from "next/server";
import { HttpError } from "@/lib/auth";
import { withContentLocale } from "@/lib/content-locale";
import { pickLocale } from "@/lib/i18n";
import { readFormData, readTextLimited } from "@/lib/request-body";
import { deviceFailure, refuseDeviceWrite } from "@/lib/mobile-device-route";
import { widgetLocale } from "@/lib/mobile-widgets";
import { SHARE_MAX_FILES, shareConversations, shareToChat, shareUser, type ShareFile } from "@/lib/mobile-chat-share";
import { requireBodySize } from "@/lib/upload-safety";
import { maxUploadMbFor } from "@/lib/user-limits";
import type { Identity } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Sharing into a chat conversation from the apps' share sheets (#955,
// lib/mobile-chat-share.ts), only with the installation's share token
// (Bearer fps_…):
// GET  /api/mobile/share/conversations
// POST /api/mobile/share/send   JSON, or multipart/form-data with the fields and up to 10 "file"
const headers = { "Cache-Control": "no-store" };
const JSON_LIMIT = 32_000;
const MAX_REQUEST = 100 * 1024 * 1024;

async function withShare(req: Request, handle: (user: Identity, locale: Awaited<ReturnType<typeof widgetLocale>>) => Promise<Response>) {
  const fallback = pickLocale(null, req.headers.get("accept-language"));
  const user = await shareUser(req.headers.get("authorization"));
  if (!user) return deviceFailure(new HttpError(401, "Bitte melde dich an."), fallback);
  const locale = await widgetLocale(user, new URL(req.url).searchParams.get("lang"), req.headers.get("accept-language"));
  return withContentLocale(locale, async () => {
    try {
      await refuseDeviceWrite(req);
      return await handle(user, locale);
    } catch (e) {
      return deviceFailure(e, locale);
    }
  });
}

export async function GET(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  return withShare(req, async (user, locale) => {
    if (action !== "conversations") throw new HttpError(404, "Nicht gefunden");
    return NextResponse.json(await shareConversations(user, locale), { headers });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  return withShare(req, async (user) => {
    if (action !== "send") throw new HttpError(404, "Nicht gefunden");
    if (!(req.headers.get("content-type") || "").startsWith("multipart/form-data")) {
      const text = await readTextLimited(req, JSON_LIMIT);
      return NextResponse.json(await shareToChat(user, JSON.parse(text || "{}")), { headers });
    }
    // Files: the size is known before anything is read.
    requireBodySize(req, Math.min(MAX_REQUEST, (await maxUploadMbFor(user)) * 1024 * 1024 * SHARE_MAX_FILES) + 1_000_000, "Anfrage zu groß.");
    const form = await readFormData(req);
    const files: ShareFile[] = [];
    for (const file of form.getAll("file")) if (file instanceof File) files.push({ name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
    const fields = Object.fromEntries([...form.entries()].filter(([key, value]) => key !== "file" && typeof value === "string"));
    return NextResponse.json(await shareToChat(user, fields, files), { headers });
  });
}
