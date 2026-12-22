import { checkOrigin, refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withContentLocale } from "@/modules/platform/content-locale";
import { pickLocale } from "@/modules/i18n/i18n";
import { deviceFailure } from "@/modules/mobile/mobile-device-route";
import { widgetLocale } from "@/modules/mobile/mobile-widgets";
import { readFormData, readTextLimited } from "@/modules/platform/request-body";
import { requireBodySize } from "@/modules/files/upload-safety";
import { allow } from "@/modules/platform/action-limits";
import { ct } from "@/modules/platform/content-locale";
import { withIdempotency } from "@/modules/platform/idempotency";
import type { Identity } from "@/modules/shared/types";
import { issueWatchToken, listWatches, revokeOwnWatch, revokeWatch, watchCaller, watchIssuer, type WatchCaller } from "@/modules/mobile/watch-tokens";
import { addPin, listPins, removePin } from "@/modules/mobile/watch-pins";
import { watchSnapshot } from "@/modules/mobile/watch-snapshot";
import { MAX_WATCH_AUDIO, storeWatchAudio, watchActions } from "@/modules/mobile/watch-actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The Apple Watch (#1471, docs/specs/watch.md):
// POST   /api/watch/token     phone app (session or Bearer fpd_…): a watch token for this profile
// DELETE /api/watch/token     the watch itself (Bearer fpw_…), or the phone/settings with ?id=
// GET    /api/watch/devices   phone app / settings: the person's watches
// GET    /api/watch/pins      phone app / settings: the pinned quick actions
// POST   /api/watch/pins      { pageId, rowId | viewId, fieldId, label } or { kind: "habits", pageId }
// DELETE /api/watch/pins?id=
// GET    /api/watch/snapshot  watch (fpw_) or phone bridge (fpd_): everything the watch shows (ETag)
// POST   /api/watch/actions   watch or phone bridge: a batch of actions with client ids (idempotent)
// POST   /api/watch/audio     watch or phone bridge: a voice note (multipart "file") before its capture
// Personal API tokens (fp_…) are refused here; watch tokens are refused
// everywhere else (modules/mobile/watch-tokens.ts).
const headers = { "Cache-Control": "no-store" };

const notFound = () => new HttpError(404, "Nicht gefunden");
const refuseApiToken = (req: Request) => {
  if (/^Bearer\s+fp_/.test(req.headers.get("authorization") || "")) throw new HttpError(403, ct("Mit einem API-Token nicht erlaubt.", "Not allowed with an API token."));
};

// Changes from the web view (the cookie) pass the origin check; the
// device token and the watch token are never sent by a browser on its own.
async function refuseForgedOrReadOnly(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return;
  if (/^Bearer\s+fp[dw]_/.test(req.headers.get("authorization") || "")) await refuseWhileReadOnly(req);
  else await checkOrigin(req);
}

async function inLocale(req: Request, user: Identity | null, work: () => Promise<Response>) {
  const fallback = pickLocale(null, req.headers.get("accept-language"));
  const locale = user ? await widgetLocale(user, new URL(req.url).searchParams.get("lang"), req.headers.get("accept-language")) : fallback;
  return withContentLocale(locale, async () => {
    try {
      return await work();
    } catch (e) {
      return deviceFailure(e, locale);
    }
  });
}

// The phone app or the settings (session cookie or device token).
async function asIssuer(req: Request, work: (issuer: NonNullable<Awaited<ReturnType<typeof watchIssuer>>>) => Promise<Response>) {
  const fallback = pickLocale(null, req.headers.get("accept-language"));
  try {
    refuseApiToken(req);
    if (/^Bearer\s+fpw_/.test(req.headers.get("authorization") || "")) throw new HttpError(403, ct("Mit dem Token der Uhr nicht erlaubt.", "Not allowed with the watch's token."));
    const issuer = await watchIssuer(req);
    if (!issuer) throw new HttpError(401, "Bitte melde dich an.");
    return await inLocale(req, issuer.user, async () => {
      await refuseForgedOrReadOnly(req);
      return await work(issuer);
    });
  } catch (e) {
    return deviceFailure(e, fallback);
  }
}

// The watch (fpw_) or the phone bridge (fpd_).
async function asWatch(req: Request, work: (caller: WatchCaller) => Promise<Response>) {
  const fallback = pickLocale(null, req.headers.get("accept-language"));
  try {
    refuseApiToken(req);
    const caller = await watchCaller(req.headers.get("authorization"));
    if (!caller) throw new HttpError(401, "Bitte melde dich an.");
    return await inLocale(req, caller.user, async () => {
      await refuseForgedOrReadOnly(req);
      return await work(caller);
    });
  } catch (e) {
    return deviceFailure(e, fallback);
  }
}

const jsonBody = async (req: Request, limit = 64_000) => JSON.parse((await readTextLimited(req, limit)) || "{}") as Record<string, unknown>;

export async function GET(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const query = new URL(req.url).searchParams;
  if (action === "snapshot")
    return asWatch(req, async (caller) => {
      if (!allow(`watch-snapshot:${caller.user.id}`, 60, 60_000))
        throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
      const { etag, body } = await watchSnapshot(caller, { today: query.get("today"), zone: query.get("zone") });
      const cache = { ETag: etag, "Cache-Control": "private, no-cache" };
      if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cache });
      return Response.json(body, { headers: cache });
    });
  if (action === "devices") return asIssuer(req, async ({ user }) => Response.json({ watches: await listWatches(user) }, { headers }));
  if (action === "pins") return asIssuer(req, async ({ user }) => Response.json(await listPins(user), { headers }));
  return deviceFailure(notFound(), pickLocale(null, req.headers.get("accept-language")));
}

// Token and pins once per Idempotency-Key (a retried token request gets 409,
// never the token again); the actions have their own client ids.
export const POST = withIdempotency(handlePOST, { skip: (req) => !/\/api\/watch\/(token|pins)$/.test(new URL(req.url).pathname) });
async function handlePOST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (action === "token") return asIssuer(req, async (issuer) => Response.json(await issueWatchToken(issuer, await jsonBody(req, 4_000)), { headers }));
  if (action === "pins") return asIssuer(req, async ({ user }) => Response.json(await addPin(user, await jsonBody(req, 4_000)), { headers }));
  if (action === "actions") return asWatch(req, async (caller) => Response.json(await watchActions(caller, await jsonBody(req)), { headers }));
  if (action === "audio")
    return asWatch(req, async (caller) => {
      requireBodySize(req, MAX_WATCH_AUDIO + 1_000_000, "Anfrage zu groß.");
      const form = await readFormData(req);
      const file = form.get("file");
      if (!(file instanceof File)) throw new HttpError(400, ct("Datei fehlt.", "File missing."));
      return Response.json(await storeWatchAudio(caller.user, { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) }), { headers });
    });
  return deviceFailure(notFound(), pickLocale(null, req.headers.get("accept-language")));
}

export async function DELETE(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const fallback = pickLocale(null, req.headers.get("accept-language"));
  const idOf = async () => new URL(req.url).searchParams.get("id") ?? (await jsonBody(req, 2_000).catch(() => ({}) as Record<string, unknown>)).id;
  if (action === "token") {
    // The watch signs itself out (also while the phone's session is gone).
    if (/^Bearer\s+fpw_/.test(req.headers.get("authorization") || "")) {
      try {
        await refuseWhileReadOnly(req);
        return Response.json({ ok: await revokeOwnWatch(req.headers.get("authorization")) }, { headers });
      } catch (e) {
        return deviceFailure(e, fallback);
      }
    }
    return asIssuer(req, async ({ user }) => Response.json(await revokeWatch(user, await idOf()), { headers }));
  }
  if (action === "pins") return asIssuer(req, async ({ user }) => Response.json(await removePin(user, await idOf()), { headers }));
  return deviceFailure(notFound(), fallback);
}

