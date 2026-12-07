// Calls without a media server (#952, lib/calls/store.ts):
//
//   GET  /api/calls/state?kind=page&id=      whether a call runs there, as you
//                                            may see it, and your right
//   GET  /api/calls/stream?call=&client=     the call's events for one tab
//                                            (server-sent events; keepalive
//                                            and rights check every 15 s)
//   POST /api/calls/join    { kind, id, client }      start or join – with the
//                                            ICE servers (STUN, TURN credentials)
//   POST /api/calls/leave   { call, client }
//   POST /api/calls/signal  { call, client, kind, … } signalling, chat,
//                                            reactions, pointer (lib/calls/signal.ts)
//   POST /api/calls/media   { call, client, media }   microphone, camera, screen
//   POST /api/calls/hand    { call, client, up }
//   POST /api/calls/speak   { call, client, user, allow }   let someone speak
//   POST /api/calls/ring    { call, client, users }   ring people (#951 uses it)
//   POST /api/calls/failed  { call, client, peer }    a connection did not come
//                                            about (counted per day for the
//                                            administrators' TURN hint)
//
// Browser sessions only – API tokens are refused; changes also need the
// origin check. The feature switch "calls" (off by default) is checked
// with the rights of the context on every request.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, cookieName, hash, HttpError, sessionIdentityFromRequest } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { one } from "@/lib/db";
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { onShutdown } from "@/lib/cluster/runtime";
import { watchCall } from "@/lib/calls/hub";
import { SDP_MAX } from "@/lib/calls/signal";
import { noteCallFailure } from "@/lib/calls/failures";
import {
  KEEPALIVE_MS,
  allowSpeaking,
  callState,
  joinCall,
  keepalive,
  leaveCall,
  parseContext,
  raiseHand,
  relaySignal,
  ringCall,
  setMedia,
} from "@/lib/calls/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };
const noStore = { headers: { "Cache-Control": "no-store" } };
const uuid = z.uuid();

async function signedIn(req: Request) {
  if (req.headers.get("authorization")) throw new HttpError(403, "Nur im Browser verfügbar.");
  const user = await sessionIdentityFromRequest(req);
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  if (user.twoFactorSetup) throw new HttpError(403, "Bitte richte zuerst die Zwei-Faktor-Anmeldung ein.");
  return user;
}
function error(e: unknown) {
  if (e instanceof z.ZodError)
    return NextResponse.json({ error: "Ungültige Eingabe.", details: e.issues.map((i) => i.message) }, { status: 400 });
  if (e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? e.status : serverError(e) },
  );
}
// The session still valid (signed out elsewhere, disabled): checked with
// every keepalive like the other live streams.
async function sessionAlive(token: string) {
  return !!(await one(
    "SELECT 1 ok FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.disabled=0",
    token,
    Date.now(),
  ));
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await signedIn(req);
    const path = (await params).path ?? [];
    const url = new URL(req.url);
    if (path.length === 1 && path[0] === "state") {
      const context = parseContext({ kind: url.searchParams.get("kind"), id: url.searchParams.get("id") });
      return NextResponse.json(await callState(user, context), noStore);
    }
    if (path.length === 1 && path[0] === "stream") {
      const callId = uuid.parse(url.searchParams.get("call"));
      const clientId = uuid.parse(url.searchParams.get("client"));
      if (!(await keepalive(user, callId, clientId))) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
      const session = hash((await cookies()).get(cookieName)?.value || "");
      const encoder = new TextEncoder();
      let stop = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
          const unwatch = watchCall(callId, user.id, clientId, send);
          send(`data: ${JSON.stringify({ type: "ready" })}\n\n`);
          // The instance stops: the browser reconnects to another one.
          const forget = onShutdown(() => stop());
          const ping = setInterval(async () => {
            try {
              if (!(await sessionAlive(session)) || !(await keepalive(user, callId, clientId))) {
                send(`data: ${JSON.stringify({ type: "revoked" })}\n\n`);
                return stop();
              }
              send(": ping\n\n");
            } catch {
              stop();
            }
          }, KEEPALIVE_MS);
          stop = () => {
            clearInterval(ping);
            unwatch();
            forget();
            try {
              controller.close();
            } catch {}
          };
          req.signal.addEventListener("abort", () => stop());
        },
        cancel() {
          stop();
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});

const callBody = z.object({ call: uuid, client: uuid });
export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await signedIn(req);
    const path = (await params).path ?? [];
    const action = path.length === 1 ? path[0] : "";
    const body = JSON.parse((await readTextLimited(req, SDP_MAX + 8192)) || "{}") as Record<string, unknown>;
    switch (action) {
      case "join": {
        const b = z.object({ kind: z.string(), id: z.string(), client: uuid }).parse(body);
        return NextResponse.json(await joinCall(user, parseContext({ kind: b.kind, id: b.id }), b.client), noStore);
      }
      case "leave": {
        const b = callBody.parse(body);
        return NextResponse.json(await leaveCall(user, b.call, b.client), noStore);
      }
      case "signal": {
        const { call, client, ...signal } = callBody.passthrough().parse(body);
        return NextResponse.json(await relaySignal(user, call, client, signal), noStore);
      }
      case "media": {
        const b = callBody.extend({ media: z.unknown() }).parse(body);
        return NextResponse.json(await setMedia(user, b.call, b.client, b.media), noStore);
      }
      case "hand": {
        const b = callBody.extend({ up: z.boolean() }).parse(body);
        return NextResponse.json(await raiseHand(user, b.call, b.client, b.up), noStore);
      }
      case "speak": {
        const b = callBody.extend({ user: uuid, allow: z.boolean() }).parse(body);
        return NextResponse.json(await allowSpeaking(user, b.call, b.client, b.user, b.allow), noStore);
      }
      case "failed": {
        const b = callBody.extend({ peer: z.string() }).parse(body);
        return NextResponse.json({ counted: await noteCallFailure(user, b.call, b.client, b.peer) }, noStore);
      }
      case "ring": {
        const b = callBody.extend({ users: z.array(z.string()).max(20) }).parse(body);
        return NextResponse.json(await ringCall(user, b.call, b.client, b.users), noStore);
      }
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});
