// Meeting notes (#199, modules/meetings/meetings.ts):
//
//   POST /api/meetings                       multipart: audio (one file with
//        everyone) or me + others (separate tracks), title, pageId or
//        databaseId, attendees, instructions, prompt, date, consent – creates
//        the block (or a record with it) and processes it in the background
//   GET  /api/meetings/{id}[?content=1]      status (with summary and transcript)
//   POST /api/meetings/{id}/start            a recording session of a block
//   POST /api/meetings/{id}/chunk?session=&track=&index=   a piece (raw bytes)
//   GET  /api/meetings/{id}/chunks?session=  the pieces that arrived
//   POST /api/meetings/{id}/finish           transcribe and summarise
//        { …, transcripts?: { me: [{ start, end, text }] } } – the own
//        microphone as the recording device recognised it (#1481)
//   POST /api/meetings/{id}/retry            again after an error
//   POST /api/meetings/{id}/summarize        the summary again (other instructions)
//   POST /api/meetings/{id}/retranscribe     transcribe the kept audio again
//        { force?, dryRun?, language? } – corrected passages stay unless force
//   POST /api/meetings/{id}/ask              "Frag diese Besprechung" (text stream)
//   POST /api/meetings/{id}/audio/delete     remove the kept audio now
//   POST /api/meetings/{id}/event            the block's calendar event (its reminder)
//   GET/POST /api/meetings/settings?workspaceId=   the workspace's defaults
//   GET  /api/meetings/events?workspaceId=&date=&zone=   appointments of a day
//
// Browser sessions and API tokens; tokens need "KI und Transkription" for
// everything that records, transcribes or asks the AI.
import { limitedRequest, readBodyLimited, readJsonLimited } from "@/modules/platform/request-body";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireMember } from "@/modules/workspaces/permissions";
import { databaseEvents } from "@/modules/journal/journal-extras";
import { transcribeMaxBytes } from "@/modules/transcription/transcribe";
import {
  askMeeting,
  createMeetingFromUpload,
  deleteMeetingAudio,
  finishMeetingSession,
  meetingChunks,
  meetingStatus,
  meetingStatusOrNew,
  MEETING_CHUNK_BYTES,
  readMeetingSettings,
  regenerateSummary,
  confirmMeetingAssignees,
  retranscribeMeeting,
  retryMeeting,
  saveMeetingSettings,
  startMeetingSession,
  storeMeetingChunk,
  type MeetingUpload,
} from "@/modules/meetings/meetings";
import { MEETING_COPY_CODE, audioMime, type MeetingTrack } from "@/modules/meetings/meeting-core";
import { linkMeetingEvent } from "@/modules/meetings/meeting-reminders";
import { MEETING_COPY } from "@/modules/meetings/meeting-store";
import type { JsonValue } from "@/modules/shared/json-value";
import { storedObject } from "@/modules/shared/stored-object";

const noStore = { headers: { "Cache-Control": "no-store" } };
function error(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error("Besprechung:", cause);
  const status = cause instanceof HttpError ? cause.status : serverError(cause);
  return Response.json(
    {
      error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden.",
      // A copied block: the editor gives it its own id and tries again.
      ...(cause instanceof HttpError && cause.message === MEETING_COPY && { code: MEETING_COPY_CODE }),
    },
    { status },
  );
}
const uuid = z.uuid();
async function json(req: Request, limit = 100_000): Promise<Record<string, JsonValue | undefined>> {
  const body = await readJsonLimited(req, limit).catch((e) => {
    if (e instanceof HttpError) throw e;
    return {};
  });
  return storedObject.safeParse(body).data ?? {};
}

export const GET = withRequestLocale(async (req: Request, { params }: { params: Promise<{ path?: string[] }> }) => {
  try {
    const path = (await params).path || [];
    const user = await requireUser();
    const url = new URL(req.url);
    if (path.length === 1 && path[0] === "settings")
      return Response.json(await readMeetingSettings(user, uuid.parse(url.searchParams.get("workspaceId"))), noStore);
    if (path.length === 1 && path[0] === "events") {
      const workspaceId = uuid.parse(url.searchParams.get("workspaceId"));
      await requireMember(user, workspaceId);
      const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(url.searchParams.get("date"));
      const zone = z.string().max(100).catch("UTC").parse(url.searchParams.get("zone") || "UTC");
      return Response.json({ events: await databaseEvents(user, workspaceId, date, zone) }, noStore);
    }
    if (path.length === 1)
      return Response.json(
        url.searchParams.get("content") === "1" ? await meetingStatus(user, path[0], { content: true }) : await meetingStatusOrNew(user, path[0]),
        noStore,
      );
    if (path.length === 2 && path[1] === "chunks")
      return Response.json(await meetingChunks(user, path[0], Number(url.searchParams.get("session"))), noStore);
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});

const formText = (form: FormData, name: string) => {
  const value = form.get(name);
  return value === null || value instanceof File ? undefined : value;
};
async function uploadInput(req: Request): Promise<MeetingUpload> {
  const max = transcribeMaxBytes() * 2 + 2 * 1024 * 1024;
  const form = await limitedRequest(req, max, "Die Aufnahme ist zu lang.").formData().catch((e) => {
    throw e instanceof HttpError ? e : new HttpError(400, "Ungültige Eingabe.");
  });
  const audio: MeetingUpload["audio"] = {};
  for (const [field, track] of [
    ["audio", "mixed"],
    ["me", "me"],
    ["others", "others"],
  ] satisfies [string, MeetingTrack][]) {
    const file = form.get(field);
    if (!(file instanceof Blob)) continue;
    const name = file instanceof File ? file.name : `${field}.webm`;
    const mime = audioMime(file.type || "", name);
    if (!mime) throw new HttpError(415, "Dieses Audioformat wird nicht unterstützt.");
    audio[track] = { data: new Uint8Array(await file.arrayBuffer()), mime, name, durationMs: Number(formText(form, `${field}DurationMs`)) || undefined };
  }
  const rawAttendees = formText(form, "attendees") || "";
  let attendees: string[] = [];
  try {
    const parsed = JSON.parse(rawAttendees);
    if (Array.isArray(parsed)) attendees = parsed.map((a) => String(a));
  } catch {
    attendees = rawAttendees.split(",");
  }
  return {
    title: formText(form, "title"),
    pageId: formText(form, "pageId") || undefined,
    databaseId: formText(form, "databaseId") || undefined,
    attendees,
    instructions: formText(form, "instructions"),
    prompt: formText(form, "prompt"),
    date: formText(form, "date"),
    consent: /^(1|true|yes|on)$/i.test(formText(form, "consent") || ""),
    language: formText(form, "language"),
    audio,
    transcript: formText(form, "transcript"),
  };
}

export const POST = withRequestLocale(async (req: Request, { params }: { params: Promise<{ path?: string[] }> }) => {
  try {
    await checkOrigin(req);
    const path = (await params).path || [];
    const user = await requireUser();
    // Meetings switched off for the instance (#386): nothing recorded,
    // transcribed or summarised; the kept audio can still be deleted.
    if (!(path.length === 3 && path[1] === "audio" && path[2] === "delete")) await requireModule("meetings");
    if (!path.length) return Response.json(await createMeetingFromUpload(user, await uploadInput(req)), { status: 202, ...noStore });
    if (path.length === 1 && path[0] === "settings") {
      const b = await json(req);
      return Response.json(await saveMeetingSettings(user, uuid.parse(b.workspaceId), b.settings), noStore);
    }
    const [meetingId, action, sub] = path;
    uuid.parse(meetingId);
    if (path.length === 2 && action === "start") return Response.json(await startMeetingSession(user, { ...(await json(req)), meetingId }), noStore);
    if (path.length === 2 && action === "chunk") {
      const url = new URL(req.url);
      const bytes = new Uint8Array(await readBodyLimited(req, MEETING_CHUNK_BYTES));
      return Response.json(
        await storeMeetingChunk(
          user,
          meetingId,
          { session: Number(url.searchParams.get("session")), track: String(url.searchParams.get("track")), index: Number(url.searchParams.get("index")) },
          bytes,
        ),
        noStore,
      );
    }
    if (path.length === 2 && action === "finish") return Response.json(await finishMeetingSession(user, meetingId, await json(req, 2_000_000)), noStore);
    if (path.length === 2 && action === "retry") {
      const { language } = await json(req);
      return Response.json(await retryMeeting(user, meetingId, z.string().safeParse(language).data), noStore);
    }
    if (path.length === 2 && action === "retranscribe") return Response.json(await retranscribeMeeting(user, meetingId, await json(req)), noStore);
    if (path.length === 2 && action === "summarize") return Response.json(await regenerateSummary(user, meetingId, await json(req)), noStore);
    // "Zuständige benachrichtigen": tasks of the AI summary told only now.
    if (path.length === 2 && action === "assignees") return Response.json(await confirmMeetingAssignees(user, meetingId, await json(req)), noStore);
    if (path.length === 2 && action === "ask") return await askMeeting(user, meetingId, await json(req, 200_000), req.signal);
    // The block's calendar event: its reminder (modules/meetings/meeting-reminders.ts).
    if (path.length === 2 && action === "event") return Response.json(await linkMeetingEvent(user, meetingId, await json(req)), noStore);
    if (path.length === 3 && action === "audio" && sub === "delete") return Response.json(await deleteMeetingAudio(user, meetingId), noStore);
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
});
