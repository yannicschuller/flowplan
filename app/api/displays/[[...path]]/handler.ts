// Displays from a person's own browser: those they paired themselves (#1516,
// modules/displays/member.ts), presenting (#1479, modules/displays/present.ts) and
// sending a running call (#1518, modules/displays/send.ts).
// The displays themselves use /api/display.
//
//   GET    /api/displays                          the displays this person paired
//   POST   /api/displays                          pair, name, content, message, remove …
//   GET    /api/displays/present?page=            the displays offered for a page
//   POST   /api/displays/present                  start (409 `busy`: somebody presents there)
//   GET    /api/displays/present/{id}             what runs, for the remote
//   GET    /api/displays/present/{id}/slides/{n}  a slide with its speaker notes
//   GET    /api/displays/present/{id}/media/{m}   a picture of a slide
//   GET    /api/displays/present/{id}/events      server-sent: steps from another remote
//   POST   /api/displays/present/{id}             step, pointer, zoom
//   POST   /api/displays/present/{id}/alive       still there, once in 25 seconds
//   DELETE /api/displays/present/{id}             stop
//   GET    /api/displays/send?call=&client=       where this call can go, and where it is
//   POST   /api/displays/send                     send it (409: the room was taken)
//   POST   /api/displays/send/{id}/end            take it out again
//
// Signed-in sessions only, never API tokens. Titles, slides and notes only
// to the presenter.
import { z } from "zod";
import { checkOrigin, cookieName, hash, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { onShutdown } from "@/modules/platform/cluster/runtime";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { readTextLimited } from "@/modules/platform/request-body";
import { noteRequestCaller, serverError } from "@/modules/platform/request-context";
import { openDisplayStream } from "@/modules/displays/events";
import { memberDisplayAction, memberDisplays } from "@/modules/displays/member";
import { PresentBusy, presentTargets, remoteMedia, remoteMove, remoteSlide, remoteState, startPresenting, stopPresenting, type Presenter } from "@/modules/displays/present";
import { sendCall, sendTargets, takeBack } from "@/modules/displays/send";
import { remoteChannel } from "@/modules/displays/present-store";
import { MEDIA_WIDTHS } from "@/modules/displays/render";
import { DisplayError } from "@/modules/displays/store";
import type { MediaWidth } from "@/modules/displays/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };
type Context = { params: Promise<{ path?: string[] }> };

function failure(e: unknown) {
  if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(e instanceof HttpError)) console.error(e);
  return Response.json(
    {
      error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden.",
      ...(e instanceof DisplayError ? { code: e.code } : {}),
      // Whom the question before taking over names.
      ...(e instanceof PresentBusy ? { running: { id: e.presentation, by: e.by } } : {}),
    },
    { status: e instanceof HttpError ? e.status : serverError(e), ...noStore },
  );
}
async function presenter(req: Request): Promise<Presenter> {
  const user = req.headers.get("authorization") ? null : await sessionIdentityFromRequest(req);
  noteRequestCaller(user);
  if (!user || user.twoFactorSetup) throw new HttpError(401, "Bitte melde dich an.");
  const cookie = (req.headers.get("cookie") || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`)) ?? "";
  return { user, session: hash(decodeURIComponent(cookie.slice(cookieName.length + 1))) };
}
const notFound = () => new HttpError(404, "Nicht gefunden.");
const body = async (req: Request, limit = 4_000) => JSON.parse((await readTextLimited(req, limit)) || "{}") as unknown;

const PING_MS = 20_000;
async function events(req: Request, who: Presenter, id: string) {
  await remoteState(who, id, false);
  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
      const ping = setInterval(() => {
        try {
          send(": ping\n\n");
        } catch {
          stop();
        }
      }, PING_MS);
      const close = openDisplayStream(remoteChannel(id), { send, stop: () => stop() });
      const forget = onShutdown(() => stop());
      stop = () => {
        clearInterval(ping);
        close();
        forget();
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener("abort", () => stop());
      send(": connected\n\n");
    },
    cancel() {
      stop();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const [root, id, what, item, ...more] = (await params).path ?? [];
    if (!root) return Response.json(await memberDisplays((await presenter(req)).user), noStore);
    const query = new URL(req.url).searchParams;
    if (root === "send" && !id) return Response.json(await sendTargets((await presenter(req)).user, { call: query.get("call"), client: query.get("client") }), noStore);
    if (root !== "present" || more.length) throw notFound();
    const who = await presenter(req);
    if (!id) return Response.json(await presentTargets(who, query.get("page") ?? ""), noStore);
    if (!what) return Response.json(await remoteState(who, id, false), noStore);
    if (what === "events" && !item) return await events(req, who, id);
    if (what === "slides" && /^\d{1,6}$/.test(item ?? "")) return Response.json(await remoteSlide(who, id, Number(item)), noStore);
    if (what === "media" && item) {
      const width = Number(query.get("w") ?? 1920);
      if (!(MEDIA_WIDTHS as readonly number[]).includes(width)) throw notFound();
      const picture = await remoteMedia(who, id, item, width as MediaWidth);
      if (!picture) throw notFound();
      const headers = { ETag: picture.etag, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" };
      if (req.headers.get("if-none-match") === picture.etag) return new Response(null, { status: 304, headers });
      return new Response(new Uint8Array(picture.bytes), { headers: { ...headers, "Content-Type": picture.mime } });
    }
    throw notFound();
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const [root, id, what, ...more] = (await params).path ?? [];
    if (!root) return Response.json(await memberDisplayAction((await presenter(req)).user, req.headers, await body(req, 200_000)), noStore);
    if (root === "send" && !more.length && (!id || what === "end")) {
      const { user } = await presenter(req);
      return Response.json(id ? await takeBack(user, id, await body(req)) : await sendCall(user, await body(req)), noStore);
    }
    if (root !== "present" || more.length || (what && what !== "alive")) throw notFound();
    const who = await presenter(req);
    if (what) return Response.json(await remoteState(who, id, true), noStore);
    return Response.json(id ? await remoteMove(who, id, await body(req)) : await startPresenting(who, await body(req)), noStore);
  } catch (e) {
    return failure(e);
  }
});

export const DELETE = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const [root, id, ...more] = (await params).path ?? [];
    if (root !== "present" || !id || more.length) throw notFound();
    return Response.json(await stopPresenting(await presenter(req), id), noStore);
  } catch (e) {
    return failure(e);
  }
});
