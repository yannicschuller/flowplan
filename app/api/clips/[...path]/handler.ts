// Video clips (modules/calls/clips.ts), for the browser app's recorder and player:
//
//   POST /api/clips/register { fileId, seconds, source }  the video just
//                                            uploaded (POST /api/upload) becomes
//                                            a clip – its transcript follows
//                                            in the background with a local
//                                            Whisper only
//   GET  /api/clips/<file id>                the clip: length, source and its
//                                            transcript (state and text)
//
// Signed-in browser sessions only (API tokens are refused).
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { serverError } from "@/modules/platform/request-context";
import { clipInfo, CLIP_TEXTS, registerClip } from "@/modules/calls/clips";

const noStore = { headers: { "Cache-Control": "no-store" } };
const failed = (cause: unknown) => {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
};
async function browserUser() {
  const user = await requireUser();
  if (user.apiScope) throw new HttpError(403, CLIP_TEXTS.browserOnly);
  return user;
}

export const GET = withRequestLocale(async (_req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  try {
    const { path } = await params;
    const user = await browserUser();
    if (path.length === 1) return Response.json(await clipInfo(user, path[0]), noStore);
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failed(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  try {
    await checkOrigin(req);
    const { path } = await params;
    const user = await browserUser();
    if (user.demo) throw new HttpError(403, "Hier nicht verfügbar.");
    if (path.length === 1 && path[0] === "register") return Response.json(await registerClip(user, await req.json()));
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failed(e);
  }
});
