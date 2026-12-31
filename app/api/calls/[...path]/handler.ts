// Calls without a media server (#952, lib/calls/store.ts):
//
//   GET  /api/calls/state?kind=page&id=      whether a call runs there, as you
//                                            may see it, and your right
//   GET  /api/calls/mine?workspace=         the calls of that workspace you
//                                            are in now, on any device, with
//                                            their titles (#1126)
//   GET  /api/calls/stream?call=&client=     the call's events for one tab
//                                            (server-sent events: "ready", the
//                                            call now, then what changes;
//                                            keepalive and rights check every
//                                            15 s) – 409: not in it any more
//   POST /api/calls/join    { kind, id, client, device?, call? }  start or join – with
//                                            the ICE servers (STUN, TURN credentials).
//                                            Already in the call on another
//                                            device: device "ask" answers 409
//                                            { code: "already_in_call", options:
//                                            ["add", "transfer"], devices }; "add"
//                                            joins beside it (at most 3 devices,
//                                            else 409 "too_many_devices"),
//                                            "transfer" (and no device: older
//                                            clients) moves the call here;
//                                            `call`: only this running call (a
//                                            tab that comes back), else 404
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
//   POST /api/calls/ice     { call, client, relay, transport }   once per call:
//                                            whether the selected ICE pair runs
//                                            over a TURN relay (a boolean, no
//                                            address) and mesh|livekit – for the
//                                            monitoring's statistics (lib/comms-stats.ts)
//
// With the media server (#954, lib/calls/media.ts, lib/calls/recording.ts):
//   POST /api/calls/join    … consent?, webinar?  agree to a running
//                                            recording (428 without); start as
//                                            a webinar. The answer carries
//                                            `media`: the mesh, or LiveKit's
//                                            address and a token for the room
//   POST /api/calls/token   { call, client }  a fresh token for the room now
//   POST /api/calls/server-info { call, client, version }  LiveKit's version
//                                            as the browser learned it
//   POST /api/calls/record  { call, client, kind: av|audio, transcript }
//   POST /api/calls/consent { call, client, recording, agree }
//   POST /api/calls/record-stop { call, client }      anyone in the call
//   POST /api/calls/mute-all | lower-hands { call, client }   moderators
//   POST /api/calls/remove  { call, client, user }    moderators
//   POST /api/calls/webinar { call, client, on }      moderators
//   POST /api/calls/breakout { call, client, rooms, mode, assign?, minutes?, message? }
//   POST /api/calls/breakout-move { call, client, user, room }
//   POST /api/calls/breakout-close | broadcast { call, client, text? }
//   POST /api/calls/question { call, client, text }   a webinar's Q&A
//   POST /api/calls/question-vote | question-answer { call, client, question, on }
//   POST /api/calls/question-remove { call, client, question }
//   POST /api/calls/spotlight { call, client, tile }  moderators: one tile
//                                            large for everyone (a person's id,
//                                            "screen:<peer>"; null ends it,
//                                            lib/calls/spotlight.ts)
//
// In-call features with server state (calls package, lib/calls/call-features.ts):
//   POST /api/calls/captions { call, client, on }   live captions on or off (anyone)
//   POST /api/calls/caption  { call, client, audio, mime }   a chunk of the
//                                            own microphone (base64) → its text
//                                            to everyone (local Whisper only)
//   POST /api/calls/poll     { call, client, question, options, multiple, anonymous }
//   POST /api/calls/poll-vote { call, client, poll, choices }
//   POST /api/calls/poll-close { call, client, poll }
//   POST /api/calls/co-moderator { call, client, user, on }   moderators
//   POST /api/calls/ask      { call, client, user, what: mic|cam }   moderators
//   POST /api/calls/page-share { call, client, page, role }   share a page
//   POST /api/calls/page-share-stop { call, client }
//   POST /api/calls/share-pages { call, client, q, current }   pages to share
//   GET  /api/calls/call-log?workspace=&channel=   past calls of conversations
//   GET  /api/calls/attendance?meeting=      a meeting's attendance (its moderators)
//
// A guest link for this call (#974, lib/scheduling/call-guest-link.ts),
// for its moderators – browser sessions only:
//   GET  /api/calls/guest-link?call=          { available, url, share, guests }
//   POST /api/calls/guest-link  { call, mode: on|off, share? }   create / revoke
//   POST /api/calls/guest-admit { call, guest, allow }   let in or send away
//
// The iPhone/Android app (#955, lib/calls/app-tokens.ts):
//   POST /api/calls/app-token { kind, id }   the page's session asks for a
//                                            call token to hand to the app
//   POST /api/calls/answer  { ticket }       a ring's one-time ticket for a
//                                            call token (device token)
//   POST /api/calls/decline { ticket } | { call }   decline a ring (device
//                                            token with the ticket, or the
//                                            browser's session)
//   POST /api/calls/refresh { call, client }  the call token another 10 min
//
// Browser sessions, or the app's call token (Authorization: Bearer fpc_…
// with Flowplan-Device: fpd_…) for its own call's requests only – API
// tokens are refused; a session's changes also need the origin check. The
// feature switch "calls" (off by default) is checked with the rights of
// the context on every request.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, cookieName, hash, HttpError, refuseWhileReadOnly, sessionIdentityFromRequest } from "@/lib/auth";
import {
  appDevice,
  bindCallToken,
  callTokenAlive,
  callTokenCaller,
  checkCallTokenScope,
  declineTicket,
  isCallTokenRequest,
  isDeviceTokenRequest,
  issueCallToken,
  redeemAnswerTicket,
  refreshCallToken,
  type CallTokenCaller,
} from "@/lib/calls/app-tokens";
import type { Identity } from "@/lib/types";
import { withRequestLocale } from "@/lib/content-locale";
import { one } from "@/lib/db";
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { onShutdown } from "@/lib/cluster/runtime";
import { SDP_MAX } from "@/lib/calls/signal";
import { noteCallFailure } from "@/lib/calls/failures";
import {
  KEEPALIVE_MS,
  CallJoinChoice,
  allowSpeaking,
  callState,
  followCall,
  joinCall,
  keepalive,
  leaveCall,
  parseContext,
  raiseHand,
  relaySignal,
  ringCall,
  setMedia,
  mediaToken,
  myCalls,
  participant,
  declineRing,
} from "@/lib/calls/store";
import * as media from "@/lib/calls/media";
import * as recording from "@/lib/calls/recording";
import { noteMediaServerVersion } from "@/lib/calls/media-status";
import { noteIceReport } from "@/lib/comms-stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };
const noStore = { headers: { "Cache-Control": "no-store" } };
const uuid = z.uuid();

// The stored hash of the session cookie this request came with.
function sessionHash(req: Request) {
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name !== cookieName) continue;
    try {
      return hash(decodeURIComponent(value.join("=")));
    } catch {
      return "";
    }
  }
  return "";
}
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
  // Already in the call on another device: the choice (code, options, devices).
  const extra = e instanceof CallJoinChoice ? e.extra : {};
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden.", ...extra },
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

// The app's call token, when the request carries one (null: a session).
async function appCaller(req: Request): Promise<CallTokenCaller | null> {
  if (!isCallTokenRequest(req.headers.get("authorization"))) return null;
  return await callTokenCaller(req.headers.get("authorization"), req.headers.get("flowplan-device"));
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const app = await appCaller(req);
    const user = app ? app.user : await signedIn(req);
    const path = (await params).path ?? [];
    const url = new URL(req.url);
    if (path.length === 1 && path[0] === "state") {
      const context = parseContext({ kind: url.searchParams.get("kind"), id: url.searchParams.get("id") });
      if (app) checkCallTokenScope(app.token, "state", { context });
      return NextResponse.json(await callState(user, context), noStore);
    }
    if (path.length === 1 && (path[0] === "call-log" || path[0] === "attendance")) {
      if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
      const history = await import("@/lib/calls/history");
      if (path[0] === "attendance") return NextResponse.json({ calls: await history.meetingAttendance(user, url.searchParams.get("meeting")) }, noStore);
      return NextResponse.json(await history.callLog(user, { workspaceId: url.searchParams.get("workspace"), ...(url.searchParams.get("channel") ? { channelId: url.searchParams.get("channel") } : {}) }), noStore);
    }
    // The person's calls on their other devices (#1126, lib/calls/store.ts myCalls).
    if (path.length === 1 && path[0] === "mine") {
      if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
      return NextResponse.json({ calls: await myCalls(user, url.searchParams.get("workspace")) }, noStore);
    }
    if (path.length === 1 && path[0] === "guest-link") {
      if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
      const { callGuestLink } = await import("@/lib/scheduling/call-guest-link");
      return NextResponse.json(await callGuestLink(user, uuid.parse(url.searchParams.get("call"))), noStore);
    }
    if (path.length === 1 && path[0] === "stream") {
      const callId = uuid.parse(url.searchParams.get("call"));
      const clientId = uuid.parse(url.searchParams.get("client"));
      if (app) checkCallTokenScope(app.token, "stream", { call: callId, client: clientId });
      if (!(await keepalive(user, callId, clientId))) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
      const session = app ? "" : hash((await cookies()).get(cookieName)?.value || "");
      // The session (a browser) or the call token (the app) still valid.
      const alive = async () => (app ? await callTokenAlive(app.token) : await sessionAlive(session));
      const encoder = new TextEncoder();
      let stop = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
          const unwatch = followCall(callId, user.id, clientId, send);
          // The instance stops: the browser reconnects to another one.
          const forget = onShutdown(() => stop());
          const ping = setInterval(async () => {
            try {
              if (!(await alive()) || !(await keepalive(user, callId, clientId))) {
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
    const path = (await params).path ?? [];
    const action = path.length === 1 ? path[0] : "";
    const authorization = req.headers.get("authorization");
    // A ring answered or declined on the app with its ticket: the
    // installation's device token, no session.
    if ((action === "answer" || action === "decline") && isDeviceTokenRequest(authorization)) {
      await refuseWhileReadOnly(req);
      const device = await appDevice(authorization);
      if (!device) throw new HttpError(401, "Bitte melde dich an.");
      const b = z.object({ ticket: z.string().max(100) }).parse(JSON.parse((await readTextLimited(req, 4096)) || "{}"));
      if (action === "answer") return NextResponse.json(await redeemAnswerTicket(device, b.ticket), noStore);
      const { callId } = await declineTicket(device, b.ticket);
      return NextResponse.json(await declineRing(device.user, callId, device.deviceId), noStore);
    }
    const app = await appCaller(req);
    // A bearer token is no cookie a browser sends by itself: no origin check.
    if (app) await refuseWhileReadOnly(req);
    else await checkOrigin(req);
    const user: Identity = app ? app.user : await signedIn(req);
    const body = JSON.parse((await readTextLimited(req, SDP_MAX + 8192)) || "{}") as Record<string, unknown>;
    if (app) {
      let context = null;
      if (action === "join") context = parseContext({ kind: body.kind, id: body.id });
      checkCallTokenScope(app.token, action, { call: body.call, client: body.client, context });
    }
    switch (action) {
      case "app-token": {
        if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
        const b = z.object({ kind: z.string(), id: z.string() }).parse(body);
        return NextResponse.json(await issueCallToken(user, sessionHash(req), parseContext(b)), noStore);
      }
      case "decline": {
        const b = z.object({ call: uuid }).parse(body);
        return NextResponse.json(await declineRing(user, b.call), noStore);
      }
      case "refresh": {
        if (!app) throw new HttpError(404, "Nicht gefunden.");
        const b = callBody.parse(body);
        await participant(user, b.call, b.client);
        return NextResponse.json(await refreshCallToken(app.token), noStore);
      }
      case "join": {
        const b = z
          .object({ kind: z.string(), id: z.string(), client: uuid, consent: z.boolean().optional(), webinar: z.boolean().optional(), device: z.enum(["ask", "add", "transfer"]).optional(), call: uuid.optional() })
          .parse(body);
        const joined = await joinCall(user, parseContext({ kind: b.kind, id: b.id }), b.client, Date.now(), { consent: b.consent, webinar: b.webinar, device: b.device, deviceId: app?.token.device_id ?? null, call: b.call });
        // The token now belongs to this call and this client only.
        if (app) await bindCallToken(app.token, joined.call.id, b.client);
        return NextResponse.json(joined, noStore);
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
      case "ice": {
        const b = callBody.extend({ relay: z.boolean(), transport: z.enum(["mesh", "livekit"]) }).parse(body);
        await participant(user, b.call, b.client);
        return NextResponse.json({ noted: await noteIceReport(b.call, { relay: b.relay, transport: b.transport }) }, noStore);
      }
      case "server-info": {
        // The media server's version as the browser learned it (monitoring).
        const b = callBody.extend({ version: z.string().max(40) }).parse(body);
        await participant(user, b.call, b.client);
        return NextResponse.json({ noted: await noteMediaServerVersion(b.version) }, noStore);
      }
      case "token": {
        const b = callBody.parse(body);
        return NextResponse.json(await mediaToken(user, b.call, b.client), noStore);
      }
      case "record": {
        const { call, client, ...rest } = callBody.passthrough().parse(body);
        return NextResponse.json(await recording.requestRecording(user, call, client, rest), noStore);
      }
      case "consent": {
        const b = callBody.extend({ recording: z.string(), agree: z.boolean() }).parse(body);
        return NextResponse.json(await recording.answerConsent(user, b.call, b.client, b.recording, b.agree), noStore);
      }
      case "record-stop": {
        const b = callBody.parse(body);
        return NextResponse.json(await recording.stopRecording(user, b.call, b.client), noStore);
      }
      case "mute-all": {
        const b = callBody.parse(body);
        return NextResponse.json(await media.muteAll(user, b.call, b.client), noStore);
      }
      case "mute-room": {
        const b = callBody.extend({ user: z.string() }).parse(body);
        return NextResponse.json(await media.muteRoom(user, b.call, b.client, b.user), noStore);
      }
      case "lower-hands": {
        const b = callBody.parse(body);
        return NextResponse.json(await media.lowerHands(user, b.call, b.client), noStore);
      }
      case "remove": {
        const b = callBody.extend({ user: z.string() }).parse(body);
        return NextResponse.json(await media.removeParticipant(user, b.call, b.client, b.user), noStore);
      }
      case "webinar": {
        const b = callBody.extend({ on: z.boolean() }).parse(body);
        return NextResponse.json(await media.setWebinar(user, b.call, b.client, b.on), noStore);
      }
      case "breakout": {
        const { call, client, ...rest } = callBody.passthrough().parse(body);
        return NextResponse.json(await media.openBreakouts(user, call, client, rest), noStore);
      }
      case "breakout-move": {
        const b = callBody.extend({ user: z.string(), room: z.number() }).parse(body);
        return NextResponse.json(await media.moveToRoom(user, b.call, b.client, b.user, b.room), noStore);
      }
      case "breakout-close": {
        const b = callBody.parse(body);
        return NextResponse.json(await media.closeBreakouts(user, b.call, b.client), noStore);
      }
      case "broadcast": {
        const b = callBody.extend({ text: z.string() }).parse(body);
        return NextResponse.json(await media.broadcast(user, b.call, b.client, b.text), noStore);
      }
      case "question": {
        const b = callBody.extend({ text: z.string() }).parse(body);
        return NextResponse.json(await media.askQuestion(user, b.call, b.client, b.text), noStore);
      }
      case "question-vote": {
        const b = callBody.extend({ question: z.string(), on: z.boolean() }).parse(body);
        return NextResponse.json(await media.voteQuestion(user, b.call, b.client, b.question, b.on), noStore);
      }
      case "question-answer": {
        const b = callBody.extend({ question: z.string(), on: z.boolean() }).parse(body);
        return NextResponse.json(await media.answerQuestion(user, b.call, b.client, b.question, b.on), noStore);
      }
      case "guest-link": {
        if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
        const { call, ...rest } = z.object({ call: uuid }).passthrough().parse(body);
        const { setCallGuestLink } = await import("@/lib/scheduling/call-guest-link");
        return NextResponse.json(await setCallGuestLink(user, call, rest), noStore);
      }
      case "guest-admit": {
        if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
        const b = z.object({ call: uuid, guest: uuid, allow: z.boolean() }).parse(body);
        const { admitCallGuest } = await import("@/lib/scheduling/call-guest-link");
        return NextResponse.json(await admitCallGuest(user, b.call, b.guest, b.allow), noStore);
      }
      case "spotlight": {
        const b = callBody.extend({ tile: z.string().max(80).nullable() }).parse(body);
        const { setSpotlight } = await import("@/lib/calls/spotlight");
        return NextResponse.json(await setSpotlight(user, b.call, b.client, b.tile), noStore);
      }
      case "captions": {
        const b = callBody.extend({ on: z.boolean() }).parse(body);
        const { setCaptions } = await import("@/lib/calls/captions");
        return NextResponse.json(await setCaptions(user, b.call, b.client, b.on), noStore);
      }
      case "caption": {
        const { call, client, ...rest } = callBody.passthrough().parse(body);
        const { memberCaption } = await import("@/lib/calls/captions");
        return NextResponse.json(await memberCaption(user, call, client, rest), noStore);
      }
      case "poll": {
        const { call, client, ...rest } = callBody.passthrough().parse(body);
        const { startPoll } = await import("@/lib/calls/polls");
        return NextResponse.json(await startPoll(user, call, client, rest), noStore);
      }
      case "poll-vote": {
        const b = callBody.extend({ poll: z.string(), choices: z.unknown() }).parse(body);
        const { votePoll } = await import("@/lib/calls/polls");
        return NextResponse.json(await votePoll(user, b.call, b.client, b.poll, b.choices), noStore);
      }
      case "poll-close": {
        const b = callBody.extend({ poll: z.string() }).parse(body);
        const { closePoll } = await import("@/lib/calls/polls");
        return NextResponse.json(await closePoll(user, b.call, b.client, b.poll), noStore);
      }
      case "co-moderator": {
        const b = callBody.extend({ user: z.string(), on: z.boolean() }).parse(body);
        const { setCoModerator } = await import("@/lib/calls/roles");
        return NextResponse.json(await setCoModerator(user, b.call, b.client, b.user, b.on), noStore);
      }
      case "ask": {
        const b = callBody.extend({ user: z.string(), what: z.string() }).parse(body);
        const { askToSwitchOn } = await import("@/lib/calls/roles");
        return NextResponse.json(await askToSwitchOn(user, b.call, b.client, b.user, b.what), noStore);
      }
      case "page-share": {
        if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
        const { call, client, ...rest } = callBody.passthrough().parse(body);
        const { startPageShare } = await import("@/lib/calls/page-share");
        return NextResponse.json(await startPageShare(user, call, client, rest), noStore);
      }
      case "share-pages": {
        if (app) throw new HttpError(403, "Nur im Browser verfügbar.");
        const b = callBody.extend({ q: z.string().max(100).optional(), current: z.string().max(40).optional() }).parse(body);
        const { shareCandidates } = await import("@/lib/calls/page-share");
        return NextResponse.json({ pages: await shareCandidates(user, b.call, b.client, b.q, b.current) }, noStore);
      }
      case "page-share-stop": {
        const b = callBody.parse(body);
        const { stopPageShare } = await import("@/lib/calls/page-share");
        return NextResponse.json(await stopPageShare(user, b.call, b.client), noStore);
      }
      case "question-remove": {
        const b = callBody.extend({ question: z.string() }).parse(body);
        return NextResponse.json(await media.removeQuestion(user, b.call, b.client, b.question), noStore);
      }
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});
