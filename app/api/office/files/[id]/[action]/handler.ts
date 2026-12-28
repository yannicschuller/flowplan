// Flowplan's own office editors (modules/office/office-live.ts), for the app itself:
//   POST /api/office/files/<id>/open      { view?, fresh? } → the file and its room
//   GET  …/state?generation=              the room's state (204: none yet)
//   GET  …/updates?generation=&after=     the updates after a seq
//   GET  …/live?generation=&client=&edit=&version= server-sent events
//   POST …/push?generation=&client=&op=   one update (its bytes)
//   POST …/presence?client=               { data }
//   POST …/leave?generation=&client=&stays= { updates } the window closes (or asks first)
//   POST …/state?generation=&seq=         the whole state up to seq
//   POST …/save?generation=&seq=          the file made of it
// Only with a session; the rights are asked with every request.
import { z } from "zod";
import { checkOrigin, identityOfSession, refuseReadToken, requestSessionHash, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { onShutdown } from "@/modules/platform/cluster/runtime";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { maxUploadMbFor } from "@/modules/admin/user-limits";
import { receiveBody } from "@/modules/files/multipart-stream";
import { leaveOffice, MAX_STATE_BYTES, MAX_UPDATE_BYTES, OFFICE_LIVE_TEXTS, officeState, officeStillOpen, officeUpdates, openOfficeLive, pushOfficeUpdate, saveOfficeFile, storeOfficeState, tellOfficePresence, watchOffice, type OfficeNow } from "@/modules/office/office-live";
import { storedObject } from "@/modules/shared/stored-object";
import { readBodyLimited, readJsonLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { uploadsDir } from "@/modules/platform/storage";
import type { Identity } from "@/modules/shared/types";
import { watchChanges } from "@/modules/workspaces/workspace-live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; action: string }> };
const headers = { "Cache-Control": "private, no-store" };
const PING_MS = 15_000;
const seqOf = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const opOf = z.string().regex(/^[\w-]{1,80}$/);
const missing = () => new HttpError(404, "Nicht gefunden.");
const refused = (cause: unknown) => {
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
  if (!(cause instanceof HttpError)) console.error(cause);
  const gone = cause instanceof HttpError && cause.message === OFFICE_LIVE_TEXTS.gone;
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden.", ...(gone && { gone: true }) }, { status: cause instanceof HttpError ? cause.status : serverError(cause), headers });
};

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const { id: raw, action } = await params,
      id = z.uuid().parse(raw),
      query = new URL(req.url).searchParams;
    if (action === "live") return await live(req, user, id, query);
    const generation = z.uuid().parse(query.get("generation"));
    if (action === "updates") return Response.json(await officeUpdates(user, id, generation, seqOf.parse(query.get("after"))), { headers });
    if (action === "state") {
      const state = await officeState(user, id, generation);
      if (!state) return new Response(null, { status: 204, headers });
      return new Response(new Uint8Array(state.data), { headers: { ...headers, "Content-Type": "application/octet-stream", "X-Office-Seq": String(state.seq) } });
    }
    throw missing();
  } catch (e) {
    return refused(e);
  }
});

async function live(req: Request, user: Identity, id: string, query: URLSearchParams) {
  const client = z.uuid().parse(query.get("client")),
    generation = query.get("generation") ? z.uuid().parse(query.get("generation")) : null,
    editing = query.get("edit") === "1",
    version = query.get("version") ? seqOf.parse(query.get("version")) : undefined;
  const session = requestSessionHash(req);
  // The session, the account and the rights as they are at this moment.
  const look = async (): Promise<OfficeNow | null> => {
    const person = session && (await identityOfSession(session));
    if (!person || person.id !== user.id || person.twoFactorSetup) throw new HttpError(403, "Kein Zugriff");
    return await officeStillOpen(person, id, generation, editing && !left, Date.now(), version);
  };
  let left = false;
  const now = await look();
  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
      let over = false,
        pageId = now?.page?.id;
      const tell = (found: OfficeNow | null) => {
        if (over) return;
        // The last seq with every ping: a message lost on the way shows.
        send(`data: ${JSON.stringify(found ? { type: "here", ...found } : { type: "gone", generation })}\n\n`);
        pageId = found?.page?.id;
        if (!found) stop();
      };
      const check = async () => {
        try {
          tell(await look());
        } catch (error) {
          // A database that is busy takes nobody's rights away.
          if (!(error instanceof HttpError) || error.status >= 500) return false;
          if (!over)
            try {
              send(`data: ${JSON.stringify({ type: "revoked", ...(error.status === 409 && { error: error.message }) })}\n\n`);
            } catch {}
          stop();
        }
        return !over;
      };
      const unwatch = watchOffice(id, client, send, {
        check,
        editing,
        left: () => {
          left = true;
        },
      });
      const forget = onShutdown(() => stop());
      const ping = setInterval(() => {
        check().catch(console.error);
      }, PING_MS);
      // Rights, memberships or the file's folder changed: asked right away.
      const unfollow = watchChanges(({ trees, pages }) => {
        if (trees.has("*") || (pageId && pages.has(pageId))) check().catch(console.error);
      });
      stop = () => {
        over = true;
        clearInterval(ping);
        unfollow();
        unwatch();
        forget();
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener("abort", () => stop());
      tell(now);
    },
    cancel() {
      stop();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    refuseReadToken(user);
    const { id: raw, action } = await params,
      id = z.uuid().parse(raw),
      query = new URL(req.url).searchParams;
    if (action === "open") {
      const { view, fresh } = z.object({ view: z.boolean().optional(), fresh: z.boolean().optional() }).parse(await readJsonLimited(req, 1024));
      return Response.json(await openOfficeLive(user, id, view, Date.now(), fresh), { headers });
    }
    if (action === "leave") {
      const { updates } = z.object({ updates: z.array(z.object({ op: opOf, data: z.base64() })).max(1000) }).parse(await readJsonLimited(req, 64 * 1024));
      await leaveOffice(user, id, z.uuid().parse(query.get("client")), query.get("generation") ? z.uuid().parse(query.get("generation")) : null, updates, query.get("stays") === "1");
      return new Response(null, { status: 204, headers });
    }
    if (action === "presence") {
      const { data } = storedObject.parse(await readJsonLimited(req, 32 * 1024));
      await tellOfficePresence(user, id, z.uuid().parse(query.get("client")), data ?? null);
      return new Response(null, { status: 204, headers });
    }
    const generation = z.uuid().parse(query.get("generation"));
    if (action === "push") {
      const client = z.uuid().parse(query.get("client")),
        op = opOf.parse(query.get("op"));
      return Response.json(await pushOfficeUpdate(user, id, { generation, client, op, data: await readBodyLimited(req, MAX_UPDATE_BYTES, OFFICE_LIVE_TEXTS.update) }), { headers });
    }
    const seq = seqOf.parse(query.get("seq"));
    if (action === "state") return Response.json(await storeOfficeState(user, id, generation, seq, await readBodyLimited(req, MAX_STATE_BYTES, OFFICE_LIVE_TEXTS.large)), { headers });
    if (action === "save") {
      const incoming = await receiveBody(req, { uploads: uploadsDir(), prefix: "office", maxBytes: (await maxUploadMbFor(user)) * 1024 * 1024 });
      if (!incoming) throw new HttpError(413, OFFICE_LIVE_TEXTS.large);
      return Response.json(await saveOfficeFile(user, id, generation, seq, incoming), { headers });
    }
    throw missing();
  } catch (e) {
    return refused(e);
  }
});
