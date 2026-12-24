// Links to collect files (#1661, modules/collect/collect-visits.ts), for people without
// an account: no session is read. Reading changes nothing; every change
// comes from our own page (checkOrigin).
//
//   GET    /api/collect/{token}/challenge            the spam check of a visit
//   POST   /api/collect/{token}/unlock  { password } the link's password
//   POST   /api/collect/{token}/visit   { name, email, proof } → { visit }
// With the visit's key in the header x-collect-visit:
//   GET    /api/collect/{token}/visit                what this visit sent
//   POST   /api/collect/{token}/done                 the visitor is done
//   POST   /api/collect/{token}/files   { name, size, type } → { id, partSize }
//   PUT    /api/collect/{token}/files/{id}?offset=N  one part, the raw body
//   POST   /api/collect/{token}/files/{id}           all parts are there
//   DELETE /api/collect/{token}/files/{id}           cancels it on its way
// There is no address that gives a file back.
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { clientAddress } from "@/modules/platform/client-address";
import { COLLECT_TEXTS, COLLECT_VISIT_HEADER } from "@/modules/collect/collect-config";
import { closed, collectProtection } from "@/modules/collect/collect-links";
import { cancelFile, COLLECT_LIMIT, collectChallenge, completeFile, endVisit, filePart, limitCollect, sentFiles, startFile, startVisit, visitOf, visitorError, visitorLink } from "@/modules/collect/collect-visits";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { ipKey } from "@/modules/calls/tokens";
import { shareCookieOf, unlockCookies, unlockShare } from "@/modules/publishing/share-access";

type Context = { params: Promise<{ token: string; path?: string[] }> };
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const bodySchema = z.record(z.string(), z.json());
const refuse = (e: HttpError) => Response.json({ error: e.message }, { status: e.status, headers });

function error(cause: unknown) {
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return refuse(new HttpError(400, COLLECT_TEXTS.again));
  if (!(cause instanceof HttpError)) {
    console.error(cause);
    return Response.json({ error: COLLECT_TEXTS.again }, { status: serverError(cause), headers });
  }
  return refuse(visitorError(cause));
}

const run = (method: string) =>
  withRequestLocale(async (req: Request, { params }: Context) => {
    try {
      if (method !== "GET") await checkOrigin(req);
      const address = ipKey(req.headers);
      limitCollect("any", address, COLLECT_LIMIT.perAddress, 60_000);
      const { token, path = [] } = await params;
      const [what, fileId, more] = path;
      const answer = (sent: Parameters<typeof Response.json>[0]) => Response.json(sent, { headers });
      const body = async () => bodySchema.parse(JSON.parse((await readTextLimited(req, 16 * 1024)) || "{}"));
      if (more !== undefined) throw closed();
      if (method === "POST" && what === "unlock" && !fileId) {
        const { password } = await body();
        const { value, maxAge } = await unlockShare(token, password, clientAddress(req.headers), Date.now(), collectProtection).catch((e) => {
          // The wrong password and too many of them in the words of a share
          // link; everything else is the closed link.
          if (e instanceof HttpError && (e.status === 401 || e.status === 429)) return Promise.reject(new Response(JSON.stringify({ error: e.message }), { status: e.status, headers: { ...headers, "Content-Type": "application/json" } }));
          throw e instanceof HttpError ? closed() : e;
        });
        const response = answer({ ok: true });
        if (value) for (const cookie of unlockCookies(token, value, maxAge, "collect")) response.headers.append("Set-Cookie", cookie);
        return response;
      }
      const unlock = shareCookieOf(req.headers);
      const visiting = async () => {
        const open = await visitorLink(token, unlock, Date.now(), { full: true });
        return { open, visit: await visitOf(open, req.headers.get(COLLECT_VISIT_HEADER)) };
      };
      switch (`${method} ${what ?? ""}${fileId ? "/{id}" : ""}`) {
        case "GET challenge":
          return answer(await collectChallenge(await visitorLink(token, unlock), address));
        case "POST visit":
          return answer(await startVisit(await visitorLink(token, unlock), await body(), address));
        case "GET visit":
          return answer(await sentFiles((await visiting()).visit));
        case "POST done":
          return answer(await endVisit((await visiting()).visit));
        case "POST files": {
          const { open, visit } = await visiting();
          return answer(await startFile(open, visit, await body(), address));
        }
        case "PUT files/{id}": {
          const { visit } = await visiting();
          const offset = new URL(req.url).searchParams.get("offset") ?? "";
          const length = req.headers.get("content-length") ?? "";
          return answer(await filePart(visit, fileId, /^\d{1,15}$/.test(offset) ? Number(offset) : -1, /^\d{1,15}$/.test(length) ? Number(length) : null, req.body));
        }
        case "POST files/{id}": {
          const { open, visit } = await visiting();
          return answer(await completeFile(open, visit, fileId));
        }
        case "DELETE files/{id}":
          return answer(await cancelFile((await visiting()).visit, fileId));
      }
      throw closed();
    } catch (e) {
      return e instanceof Response ? e : error(e);
    }
  });

export const GET = run("GET");
export const POST = run("POST");
export const PUT = run("PUT");
export const DELETE = run("DELETE");
