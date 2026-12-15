import { after } from "@/modules/platform/http-context";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { sharedContent, mutateSharedContent } from "@/modules/publishing/shared-content";
import { sharedStudyCards } from "@/modules/publishing/shared-study";
import { carriedGuestPresence, guestPresenceAfterSync, sharePresence } from "@/modules/publishing/share-presence";
import { dispatchPush } from "@/modules/notifications/push";
import { withShareRequest } from "@/modules/publishing/share-access";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
function failure(cause: unknown) {
  const status =
    cause instanceof HttpError
      ? cause.status
      : cause instanceof z.ZodError || cause instanceof SyntaxError
        ? 400
        : serverError(cause);
  return Response.json(
    {
      error:
        cause instanceof HttpError
          ? cause.message
          : "Anfrage konnte nicht verarbeitet werden.",
    },
    { status, headers },
  );
}
export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params,
      url = new URL(req.url);
    // The cards of a shared deck (modules/publishing/shared-study.ts): ?study=1, the
    // study view, and the offset of the next part.
    if (url.searchParams.get("study") === "1")
      return Response.json(
        await withShareRequest(req, async () =>
          await sharedStudyCards(token, {
            pageId: url.searchParams.get("pageId") || undefined,
            viewId: url.searchParams.get("viewId") || undefined,
            offset: Number(url.searchParams.get("offset") || 0) || 0,
          }),
        ),
        { headers },
      );
    return Response.json(
      await withShareRequest(req, async () =>
        await sharedContent(
          token,
          url.searchParams.get("pageId") || undefined,
          url.searchParams.get("rowId") || undefined,
        ),
      ),
      { headers },
    );
  } catch (e) {
    return failure(e);
  }
}
export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    await checkOrigin(req);
    const { token } = await params,
      text = await readTextLimited(req, 2_100_000);
    const body = JSON.parse(text);
    // Cursor of a guest editor: frequent and small, outside the edit limits.
    if (body?.action === "presence") return Response.json(await withShareRequest(req, async () => await sharePresence(token, body)), { headers });
    // The guest's cursor carried in its live save (#418).
    const cursor = carriedGuestPresence(body);
    const data = await withShareRequest(req, async () => await mutateSharedContent(token, body));
    const peers = cursor && (await withShareRequest(req, async () => await guestPresenceAfterSync(token, cursor)));
    after(dispatchPush);
    return Response.json(peers ? { ...data, peers } : data, { headers });
  } catch (e) {
    return failure(e);
  }
}
