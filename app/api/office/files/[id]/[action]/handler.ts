// Flowplan's own office editors (lib/office-live.ts), for the app itself:
//   POST /api/office/files/<id>/open      { view? } → the file and its room
//   GET  …/state?generation=              the room's state (204: none yet)
//   GET  …/updates?generation=&after=     the updates after a seq
//   GET  …/live?generation=&client=&edit= server-sent events
//   POST …/push?generation=&client=&op=   one update (its bytes)
//   POST …/presence?client=               { data }
//   POST …/state?generation=&seq=         the whole state up to seq
//   POST …/save?generation=&seq=          the file made of it
// Only with a session; the rights are asked with every request.
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError, refuseReadToken, requireUser } from "@/lib/auth";
import { onShutdown } from "@/lib/cluster/runtime";
import { withRequestLocale } from "@/lib/content-locale";
import { maxUploadMbFor } from "@/lib/user-limits";
import { receiveBody } from "@/lib/multipart-stream";
import { MAX_STATE_BYTES, MAX_UPDATE_BYTES, OFFICE_LIVE_TEXTS, officeState, officeStillOpen, officeUpdates, openOfficeLive, pushOfficeUpdate, saveOfficeFile, storeOfficeState, tellOfficePresence, watchOffice } from "@/lib/office-live";
import { readBodyLimited, readJsonLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { uploadsDir } from "@/lib/storage";
import type { Identity } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; action: string }> };
const headers = { "Cache-Control": "private, no-store" };
const PING_MS = 15_000;
const seqOf = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const missing = () => new HttpError(404, "Nicht gefunden.");
const refused = (e: unknown) => {
  if (e instanceof z.ZodError || e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
  if (!(e instanceof HttpError)) console.error(e);
  const gone = e instanceof HttpError && e.message === OFFICE_LIVE_TEXTS.gone;
  return NextResponse.json({ error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden.", ...(gone ? { gone: true } : {}) }, { status: e instanceof HttpError ? e.status : serverError(e), headers });
};

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const { id: raw, action } = await params,
      id = z.uuid().parse(raw),
      query = new URL(req.url).searchParams;
    if (action === "live") return await live(req, user, id, query);
    const generation = z.uuid().parse(query.get("generation"));
    if (action === "updates") return NextResponse.json(await officeUpdates(user, id, generation, seqOf.parse(query.get("after"))), { headers });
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
    editing = query.get("edit") === "1";
  const now = await officeStillOpen(user, id, generation, editing);
  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
      const unwatch = watchOffice(id, client, send);
      const forget = onShutdown(() => stop());
      const tell = (found: { lastSeq: number } | null) => {
        send(`data: ${JSON.stringify(found ? { type: "here", lastSeq: found.lastSeq } : { type: "gone", generation })}\n\n`);
        if (!found) stop();
      };
      const ping = setInterval(async () => {
        try {
          // The last seq with every ping: a message lost on the way shows.
          tell(await officeStillOpen(user, id, generation, editing));
        } catch {
          try {
            send(`data: ${JSON.stringify({ type: "revoked" })}\n\n`);
          } catch {}
          stop();
        }
      }, PING_MS);
      stop = () => {
        clearInterval(ping);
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
      const { view } = z.object({ view: z.boolean().optional() }).parse(await readJsonLimited(req, 1024));
      return NextResponse.json(await openOfficeLive(user, id, view), { headers });
    }
    if (action === "presence") {
      const { data } = z.object({ data: z.unknown() }).parse(await readJsonLimited(req, 32 * 1024));
      await tellOfficePresence(user, id, z.uuid().parse(query.get("client")), data ?? null);
      return new Response(null, { status: 204, headers });
    }
    const generation = z.uuid().parse(query.get("generation"));
    if (action === "push") {
      const client = z.uuid().parse(query.get("client")),
        op = z.string().regex(/^[\w-]{1,80}$/).parse(query.get("op"));
      return NextResponse.json(await pushOfficeUpdate(user, id, { generation, client, op, data: await readBodyLimited(req, MAX_UPDATE_BYTES, OFFICE_LIVE_TEXTS.update) }), { headers });
    }
    const seq = seqOf.parse(query.get("seq"));
    if (action === "state") return NextResponse.json(await storeOfficeState(user, id, generation, seq, await readBodyLimited(req, MAX_STATE_BYTES, OFFICE_LIVE_TEXTS.large)), { headers });
    if (action === "save") {
      const incoming = await receiveBody(req, { uploads: uploadsDir(), prefix: "office", maxBytes: (await maxUploadMbFor(user)) * 1024 * 1024 });
      if (!incoming) throw new HttpError(413, OFFICE_LIVE_TEXTS.large);
      return NextResponse.json(await saveOfficeFile(user, id, generation, seq, incoming), { headers });
    }
    throw missing();
  } catch (e) {
    return refused(e);
  }
});
