import { z } from "zod";
import { checkOrigin, refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { onShutdown } from "@/modules/platform/cluster/runtime";
import { ct, localeOfRequest, withContentLocale } from "@/modules/platform/content-locale";
import { run } from "@/modules/platform/db";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { isLocale, pickLocale, type Locale } from "@/modules/i18n/i18n";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { withIdempotency } from "@/modules/platform/idempotency";
import { IDEMPOTENCY_HEADER, isIdempotencyKey } from "@/modules/platform/idempotency-key";
import { readOnlyState } from "@/modules/instance/instance-read-only";
import { withReadMemo } from "@/modules/platform/read-memo";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { roomAction, type RoomAction } from "@/modules/rooms";
import { signOutDisplay } from "@/modules/displays/admin";
import { callFollower, joinRoomCall, roomCallAlive, roomCallLeave, roomCallMedia, roomCallSpeak, roomCallToken } from "@/modules/displays/call-rooms";
import { endShares } from "@/modules/displays/share";
import { eventText, openDisplayStream } from "@/modules/displays/events";
import { pollPairing, startPairing } from "@/modules/displays/pairing";
import { displayNotes } from "@/modules/displays/notes";
import { displayMove, presentSlide } from "@/modules/displays/present";
import { MEDIA_WIDTHS, displayContent, displayLocale, displayMedia, displayState, etagOf } from "@/modules/displays/state";
import { DisplayError, displayRow, tooMany, type DisplayRow } from "@/modules/displays/store";
import { displayAlive, displayCookie, displayFromRequest } from "@/modules/displays/tokens";
import { watchDisplay } from "@/modules/displays/watch";
import { isOneOf } from "@/modules/shared/is-one-of";
import { jsonMembers, type JsonMembers, type JsonValue } from "@/modules/shared/json-value";

// The displays' own API (#1473, docs/specs/displays.md): everything under
// /api/display, with the display's token (fpt_…, modules/displays/tokens.ts) –
// except pairing, which has no credential yet. No person signs in here and
// no other token is read.
const noStore = { "Cache-Control": "no-store" };
const json = (body: JsonValue, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...noStore, ...headers } });

// The `code` of refusals that carry none of their own.
const CODES = new Map([
  [400, "invalid"],
  [401, "unauthorized"],
  [403, "not_allowed"],
  [404, "not_found"],
  [409, "conflict"],
  [410, "ended"],
  [413, "too_large"],
  [423, "read_only"],
  [429, "rate_limited"],
]);
const withCode = z.object({ code: z.string() });
function failure(cause: unknown, locale: Locale, extra: JsonMembers = {}) {
  const invalid = cause instanceof z.ZodError || cause instanceof SyntaxError;
  const status = cause instanceof HttpError ? cause.status : invalid ? 400 : serverError(cause);
  if (!(cause instanceof HttpError) && !invalid) console.error(cause);
  const message = invalid ? "Ungültige Anfrage." : cause instanceof HttpError ? cause.message : "Fehler";
  const own = cause instanceof HttpError ? withCode.safeParse(cause).data?.code : undefined;
  const code = own ?? CODES.get(status) ?? "error";
  const retry = cause instanceof DisplayError && cause.retryAfter ? cause.retryAfter : status === 429 ? 60 : 0;
  return json({ error: localizedMessage(message, locale), code, ...extra }, status, retry ? { "Retry-After": String(retry) } : {});
}

type Context = { params: Promise<{ path: string[] }> };
// Errors in the language of ?lang=, else Accept-Language.
async function answer(req: Request, work: (locale: Locale) => Promise<Response>): Promise<Response> {
  const wanted = new URL(req.url).searchParams.get("lang");
  const locale = wanted ? (isLocale(wanted) ? wanted : pickLocale(null, wanted)) : localeOfRequest(req);
  await ensureCatalog(locale);
  return await withContentLocale(locale, async () =>
    withReadMemo(async () => {
      try {
        return await work(locale);
      } catch (e) {
        return failure(e, locale);
      }
    }),
  );
}
async function signedIn(req: Request) {
  const found = await displayFromRequest(req);
  if (!allow(`display:${found.display.id}`, 120, 60_000)) throw tooMany(60);
  return found;
}
const body = async (req: Request, limit = 8_000): Promise<JsonValue> => JSON.parse((await readTextLimited(req, limit)) || "{}");
const notFound = () => new DisplayError(404, "not_found", "Nicht gefunden.");

const notModified = (req: Request, etag: string) => (req.headers.get("if-none-match") ?? "").split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag);
function withEtag(req: Request, etag: string, value: JsonValue) {
  const headers = { ETag: etag, "Cache-Control": "private, no-cache" };
  return notModified(req, etag) ? new Response(null, { status: 304, headers }) : json(value, 200, headers);
}

/* ---------- Events ---------- */

const PING_MS = 20_000;
// What changed without anybody telling the display – a page was edited, a
// person lost access, the clock moved on: looked up on every second ping.
const LOOK_EVERY = 2;
type Seen = { etag: string; revs: Map<string, string> };
const seenOf = async (display: DisplayRow): Promise<Seen> => {
  const { state, etag } = await displayState(display);
  return { etag, revs: new Map(state.playlist.items.map((i) => [i.id, i.rev])) };
};
async function events(req: Request, display: DisplayRow, tokenHash: string) {
  const encoder = new TextEncoder();
  let seen = await seenOf(display);
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
      let round = 0;
      let busy = false;
      const ping = setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
          // The token and the instance's switch, on every ping: a removed
          // display's stream ends, its reconnect gets the 401.
          const current = await displayAlive(display.id, tokenHash);
          if (!current) return stop();
          send(": ping\n\n");
          if (++round % LOOK_EVERY) return;
          follow();
          const next = await seenOf(current);
          if (next.etag !== seen.etag) {
            for (const [id, rev] of next.revs) if (seen.revs.has(id) && seen.revs.get(id) !== rev) send(eventText("content", { id, rev }));
            send(eventText("state"));
          }
          seen = next;
        } catch {
          stop();
        } finally {
          busy = false;
        }
      }, PING_MS);
      // Captions, recordings and the end of the call its room is in (§8).
      const calls = callFollower(display.id, (data) => {
        try {
          send(eventText("call", data));
        } catch {
          stop();
        }
      });
      const follow = () => {
        calls.follow().catch((error) => console.error("A display does not follow its call", error));
      };
      // Presentations and live notes show at once what changed.
      const unwatch = watchDisplay(display.id, send);
      const close = openDisplayStream(display.id, { send, stop: () => stop(), onState: follow });
      follow();
      // The instance stops: the display reconnects to another one.
      const forget = onShutdown(() => stop());
      stop = () => {
        clearInterval(ping);
        calls.close();
        unwatch();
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

/* ---------- Methods ---------- */

export async function GET(req: Request, { params }: Context) {
  const path = (await params).path;
  return answer(req, async () => {
    const { display, tokenHash } = await signedIn(req);
    if (path.length === 1 && path[0] === "state") {
      const { state, etag } = await displayState(display);
      return withEtag(req, etag, state);
    }
    if (path.length === 1 && path[0] === "events") return await events(req, display, tokenHash);
    if (path.length === 2 && path[0] === "content") {
      const { body, etag } = await displayContent(display, path[1]);
      return withEtag(req, etag, body);
    }
    if (path.length === 4 && path[0] === "present" && path[2] === "slides") {
      const index = /^\d{1,6}$/.test(path[3]) ? Number(path[3]) : -1;
      if (index < 0) throw new DisplayError(400, "invalid", "Ungültige Anfrage.");
      const slide = await presentSlide(display, path[1], index);
      return withEtag(req, etagOf(slide), slide);
    }
    if (path.length === 1 && path[0] === "notes") {
      const notes = await displayNotes(display);
      return withEtag(req, etagOf(notes), notes);
    }
    if (path.length === 2 && path[0] === "media") {
      const wanted = Number(new URL(req.url).searchParams.get("w") ?? 1920);
      const width = MEDIA_WIDTHS.find((known) => known === wanted);
      if (!width) throw new DisplayError(400, "invalid", "Ungültige Anfrage.");
      const picture = await displayMedia(display, path[1], width);
      if (!picture) throw notFound();
      const headers = { ETag: picture.etag, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" };
      if (notModified(req, picture.etag)) return new Response(null, { status: 304, headers });
      return new Response(new Uint8Array(picture.bytes), { headers: { ...headers, "Content-Type": picture.mime, "Content-Length": String(picture.bytes.length) } });
    }
    throw notFound();
  });
}

const line = (max: number) => z.string().catch("").transform((text) => text.slice(0, max));
const heartbeat = z.object({
  appVersion: line(40),
  osVersion: line(40),
  showing: line(64),
  error: line(120),
  uptime: z.number().min(0).transform((seconds) => Math.min(Math.round(seconds), 1e10)).nullable().catch(null),
});
const CALL_ACTIONS = new Map<string, (display: DisplayRow, input: JsonValue) => Promise<JsonValue>>([
  ["call/join", (display, input) => joinRoomCall(display, input, displayLocale(display))],
  ["call/token", (display, input) => roomCallToken(display, input)],
  ["call/media", (display, input) => roomCallMedia(display, input)],
  ["call/speak", (display, input) => roomCallSpeak(display, input)],
  ["call/alive", (display, input) => roomCallAlive(display, input)],
  ["call/leave", (display, input) => roomCallLeave(display, input)],
]);
const ROOM_ACTIONS = ["book", "checkin", "extend", "end"] as const satisfies readonly RoomAction[];

export async function POST(req: Request, context: Context) {
  const path = (await context.params).path;
  const address = path.join("/");
  return answer(req, async (locale) => {
    if (address === "pair" || address === "pair/poll") {
      await refuseWhileReadOnly(req);
      const input = await body(req, 4_000);
      // A browser names its origin: only the instance's own page pairs one
      // (and gets the cookie). The app sends none.
      if (req.headers.get("origin") !== null || jsonMembers(input).platform === "web") await checkOrigin(req);
      if (address === "pair") return json(await startPairing(req.headers, input), 201);
      const polled = await pollPairing(input);
      if (polled.state === "waiting") return json(polled);
      const { platform, token, ...rest } = polled;
      // In a browser the token never reaches the page.
      return platform === "web" ? json(rest, 200, { "Set-Cookie": displayCookie(token) }) : json({ ...rest, token });
    }
    if (address === "heartbeat") {
      const { display } = await signedIn(req);
      const b = heartbeat.parse(await body(req));
      if (!(await readOnlyState()).readOnly)
        await run("UPDATE displays SET last_seen_at=?,app_version=?,os_version=?,showing=?,error=?,uptime=? WHERE id=?", Date.now(), b.appVersion, b.osVersion, b.showing, b.error, b.uptime, display.id);
      return json({ ok: true });
    }
    const { display } = await signedIn(req);
    if (path.length === 2 && path[0] === "present") {
      await refuseWhileReadOnly(req);
      return json(await displayMove(display, path[1], await body(req)));
    }
    const action = path[1];
    if (path.length === 2 && path[0] === "room" && isOneOf(ROOM_ACTIONS, action)) {
      await refuseWhileReadOnly(req);
      if (!isIdempotencyKey(req.headers.get(IDEMPOTENCY_HEADER))) throw new DisplayError(400, "idempotency_key_required", ct("Der Header Idempotency-Key fehlt.", "The Idempotency-Key header is missing."));
      const roomId = display.room_id;
      if (!roomId) throw new DisplayError(403, "not_allowed", ct("Diesem Display ist kein Raum zugeordnet.", "No room is assigned to this display."));
      const fresh = async () => (await displayState((await displayRow(display.id)) ?? display)).state;
      // Stored for a retry is only that it was done; the state in the
      // answer is always the current one.
      const acted = await withIdempotency(async (request: Request) => {
        try {
          await roomAction(roomId, action, await body(request), { displayId: display.id, displayName: display.name }, Date.now());
          return json({ ok: true });
        } catch (e) {
          const conflict = e instanceof HttpError && e.status === 409;
          return failure(e, locale, conflict ? { state: await fresh() } : {});
        }
      })(req);
      return acted.status === 200 ? json({ ok: true, state: await fresh() }) : acted;
    }
    const inCall = CALL_ACTIONS.get(address);
    if (inCall) {
      await refuseWhileReadOnly(req);
      return json(await inCall(display, await body(req)));
    }
    if (address === "share/stop") {
      await refuseWhileReadOnly(req);
      await endShares(display.id);
      return json({ ok: true });
    }
    throw notFound();
  });
}

export async function DELETE(req: Request, { params }: Context) {
  const path = (await params).path;
  return answer(req, async () => {
    if (path.join("/") !== "token") {
      await signedIn(req);
      throw notFound();
    }
    const { display, via } = await signedIn(req);
    await refuseWhileReadOnly(req);
    await signOutDisplay(display);
    return json({ ok: true }, 200, via === "cookie" ? { "Set-Cookie": displayCookie("") } : {});
  });
}
