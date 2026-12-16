import { storedObject } from "@/modules/shared/stored-object";
import { readJsonLimited } from "@/modules/platform/request-body";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { clientAddress } from "@/modules/platform/client-address";
import { unlockCookies, unlockShare } from "@/modules/publishing/share-access";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

// The password of a protected link: the right one sets the unlock cookie
// for this link only (modules/publishing/share-access.ts); wrong ones are limited.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    await checkOrigin(req);
    const { token } = await params;
    const body = storedObject.safeParse(await readJsonLimited(req, 2000).catch((e) => {
      if (e instanceof HttpError) throw e;
      return {};
    })).data;
    const { value, maxAge } = await unlockShare(token, body?.password, clientAddress(req.headers));
    const response = Response.json({ ok: true }, { headers });
    if (value) for (const cookie of unlockCookies(token, value, maxAge)) response.headers.append("Set-Cookie", cookie);
    return response;
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 400;
    return Response.json({ error: e instanceof HttpError ? e.message : "Ungültige Anfrage." }, { status, headers });
  }
}
