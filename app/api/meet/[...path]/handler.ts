// Scheduled meetings for people without an account (#953) – no session, no
// cookie: every request carries a signed link (lib/scheduling/tokens.ts).
//
// Invited addresses (the link of their invitation, /meet/r/<token>):
//   GET  /api/meet/invite?t=                    the meeting as they see it
//   POST /api/meet/respond  { t, response }     accepted | declined | tentative
//   POST /api/meet/vote     { t, votes }        { slotId: yes | maybe | no }
// Guests (the guest link, /meet/<token>):
//   GET  /api/meet/guest?t=                     title, time, whether the call runs
//   POST /api/meet/guest/knock { t, name }      into the waiting room → { guest, key }
//   GET  /api/meet/guest/wait?t=&guest=&key=    waiting, admitted or refused
//   POST /api/meet/guest/leave { t, guest, key }
//   …/guest/call/join|leave|signal|media|hand|failed (POST) and
//   …/guest/call/stream (GET): the call, as /api/calls/* for members
//   …/guest/call/join { consent?, call? }: agree to a running recording (428
//                                               without); only this running call
//   …/guest/call/token { call, client }         a fresh token for the media server
//   …/guest/call/consent { call, client, recording, agree }   answer a
//                                               recording request (#954)
//   …/guest/call/record-stop { call, client }   stop a running recording
//   …/guest/call/poll-vote { call, client, poll, choices }   vote in a poll
//   …/guest/call/captions { call, client, on }  live captions on or off
//   …/guest/call/caption { call, client, audio, mime }   a chunk of the
//                                               guest's microphone (local Whisper)
//   …/guest/call/share-open { call, client }    the unlock of the page shared
//                                               in the call (Set-Cookie)
// Limited per address (hashed, in memory only) and per meeting.
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { onShutdown } from "@/lib/cluster/runtime";
import { allow } from "@/lib/action-limits";
import { SDP_MAX } from "@/lib/calls/signal";
import { followCall, KEEPALIVE_MS } from "@/lib/calls/store";
import { ipKey } from "@/lib/scheduling/tokens";
import { publicInvitation, publicRespond, publicVote } from "@/lib/scheduling/public";
import { guestLanding, guestLeaves, guestState, knock, requireGuest } from "@/lib/scheduling/guests";
import { guestCaptionChunk, guestCaptions, guestConsent, guestJoin, guestKeepalive, guestLeaveCall, guestMedia, guestShareOpen, guestSignal, guestStopRecording, guestToken, guestVote } from "@/lib/scheduling/guest-call";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };
const noStore = { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } };
const uuid = z.uuid();

function error(e: unknown) {
  if (e instanceof z.ZodError) return NextResponse.json({ error: e.issues[0]?.message || "Ungültige Eingabe." }, { status: 400 });
  if (e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json({ error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: e instanceof HttpError ? e.status : serverError(e) });
}
// Every request of an address counts (on top of each action's own limit).
function limited(req: Request) {
  const address = ipKey(req.headers);
  if (address && !allow(`meet-any:${address}`, 600, 60_000)) throw new HttpError(429, "Zu viele Anfragen. Bitte versuche es in ein paar Minuten noch einmal.");
  return address;
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const address = limited(req);
    const path = ((await params).path ?? []).join("/");
    const url = new URL(req.url);
    const q = (name: string) => url.searchParams.get(name);
    switch (path) {
      case "invite":
        return NextResponse.json(await publicInvitation(q("t"), address), noStore);
      case "guest":
        return NextResponse.json(await guestLanding(q("t")), noStore);
      case "guest/wait":
        return NextResponse.json(await guestState(q("t"), q("guest"), q("key")), noStore);
      case "guest/call/stream": {
        const auth = { t: q("t"), guest: q("guest"), key: q("key") };
        const callId = uuid.parse(q("call"));
        const clientId = uuid.parse(q("client"));
        if (!(await guestKeepalive(auth, callId, clientId))) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
        const { guest } = await requireGuest(auth.t, auth.guest, auth.key);
        const encoder = new TextEncoder();
        let stop = () => {};
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
            const unwatch = followCall(callId, guest.id, clientId, send);
            const forget = onShutdown(() => stop());
            const ping = setInterval(async () => {
              try {
                if (!(await guestKeepalive(auth, callId, clientId))) {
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
        return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
      }
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const address = limited(req);
    const path = ((await params).path ?? []).join("/");
    const body = JSON.parse((await readTextLimited(req, SDP_MAX + 8192)) || "{}") as Record<string, unknown>;
    const auth = { t: body.t, guest: body.guest, key: body.key };
    const call = () => ({ callId: uuid.parse(body.call), clientId: uuid.parse(body.client) });
    switch (path) {
      case "respond":
        return NextResponse.json(await publicRespond(body.t, body.response, address), noStore);
      case "vote":
        return NextResponse.json(await publicVote(body.t, body.votes, address), noStore);
      case "guest/knock":
        return NextResponse.json(await knock(body.t, body.name, address), noStore);
      case "guest/leave":
        return NextResponse.json(await guestLeaves(body.t, body.guest, body.key), noStore);
      case "guest/call/join":
        return NextResponse.json(await guestJoin(auth, uuid.parse(body.client), Date.now(), { consent: body.consent === true, call: body.call === undefined ? undefined : uuid.parse(body.call) }), noStore);
      case "guest/call/leave": {
        const c = call();
        return NextResponse.json(await guestLeaveCall(auth, c.callId, c.clientId), noStore);
      }
      case "guest/call/token": {
        const c = call();
        return NextResponse.json(await guestToken(auth, c.callId, c.clientId), noStore);
      }
      case "guest/call/signal": {
        const c = call();
        const { t: _t, guest: _g, key: _k, call: _c, client: _cl, ...signal } = body;
        return NextResponse.json(await guestSignal(auth, c.callId, c.clientId, signal), noStore);
      }
      case "guest/call/media": {
        const c = call();
        return NextResponse.json(await guestMedia(auth, c.callId, c.clientId, body.media), noStore);
      }
      case "guest/call/consent": {
        const c = call();
        return NextResponse.json(await guestConsent(auth, c.callId, c.clientId, body.recording, z.boolean().parse(body.agree)), noStore);
      }
      case "guest/call/record-stop": {
        const c = call();
        return NextResponse.json(await guestStopRecording(auth, c.callId, c.clientId), noStore);
      }
      case "guest/call/poll-vote": {
        const c = call();
        return NextResponse.json(await guestVote(auth, c.callId, c.clientId, body.poll, body.choices), noStore);
      }
      case "guest/call/captions": {
        const c = call();
        return NextResponse.json(await guestCaptions(auth, c.callId, c.clientId, z.boolean().parse(body.on)), noStore);
      }
      case "guest/call/caption": {
        const c = call();
        return NextResponse.json(await guestCaptionChunk(auth, c.callId, c.clientId, "text" in body || "cipher" in body ? { text: body.text } : { audio: body.audio, mime: body.mime }), noStore);
      }
      case "guest/call/share-open": {
        const c = call();
        const opened = await guestShareOpen(auth, c.callId, c.clientId);
        const headers = new Headers(noStore.headers);
        for (const cookie of opened.cookies) headers.append("Set-Cookie", cookie);
        return NextResponse.json({ token: opened.token, rev: opened.rev }, { headers });
      }
      // Guests speak by being let in; a raised hand and the connection
      // report have nothing to do for them.
      case "guest/call/hand":
      case "guest/call/failed":
        await requireGuest(body.t, body.guest, body.key);
        return NextResponse.json({ ok: true }, noStore);
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});
