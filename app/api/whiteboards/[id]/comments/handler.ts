// Comment pins on whiteboards (#455, modules/whiteboards/whiteboard-comments-server.ts).
// Browser sessions only – API tokens are refused; changes also need the
// origin check.
//   GET  ?mentions=<page>,<page>:<record>,…   titles of mentioned pages this
//                                             person may read (null: no access)
//   POST {notify: {item, message}}            the people a new message mentions
//                                             hear of it (once)
//   POST {trash: [fileId, …]}                 files of deleted comments to the
//                                             file trash when nothing uses them
import { readTextLimited } from "@/modules/platform/request-body";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { boardMentionTitles, MENTION_KEYS_LIMIT, notifyBoardMentions, trashBoardCommentFiles } from "@/modules/whiteboards/whiteboard-comments-server";

type Context = { params: Promise<{ id: string }> };
const noStore = { headers: { "Cache-Control": "no-store" } };

async function signedIn(req: Request) {
  if (req.headers.get("authorization")) throw new HttpError(403, "Nur im Browser verfügbar.");
  const user = await sessionIdentityFromRequest(req);
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  if (user.twoFactorSetup) throw new HttpError(403, "Bitte richte zuerst die Zwei-Faktor-Anmeldung ein.");
  return user;
}
function error(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await signedIn(req);
    const pageId = z.uuid().parse((await params).id);
    const keys = (new URL(req.url).searchParams.get("mentions") || "").split(",").filter(Boolean).slice(0, MENTION_KEYS_LIMIT);
    return Response.json({ titles: await boardMentionTitles(user, pageId, keys) }, noStore);
  } catch (e) {
    return error(e);
  }
});

const postSchema = z.union([
  z.object({ notify: z.object({ item: z.string().regex(/^[\w-]{1,64}$/), message: z.string().regex(/^[\w-]{1,64}$/) }) }).strict(),
  z.object({ trash: z.array(z.uuid()).min(1).max(100) }).strict(),
]);

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await signedIn(req);
    // Whiteboards switched off for the instance (#386): read-only.
    await requireModule("whiteboards");
    const pageId = z.uuid().parse((await params).id);
    const text = await readTextLimited(req, 16_384);
    let raw: unknown;
    try {
      raw = JSON.parse(text || "{}");
    } catch {
      throw new HttpError(400, "Ungültige Eingabe.");
    }
    const body = postSchema.parse(raw);
    // Comments switched off for the instance (#794): nobody is told of a
    // message; files of deleted ones still go to the trash.
    if ("notify" in body) {
      await requireModule("comments");
      return Response.json({ notified: await notifyBoardMentions(user, pageId, body.notify.item, body.notify.message) }, noStore);
    }
    return Response.json({ trashed: await trashBoardCommentFiles(user, pageId, body.trash) }, noStore);
  } catch (e) {
    return error(e);
  }
});
