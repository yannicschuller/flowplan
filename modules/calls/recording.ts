// Recordings of calls (#954) with LiveKit Egress, a transcript and an AI
// summary. Only with the media server and LIVEKIT_EGRESS (modules/instance/
// media-config.ts).
//
//   Consent    a moderator of the call asks (who started it, or whom the
//              context names – a page's owners and editors, a meeting's
//              organisers; modules/calls/media-rules.ts isModerator), for video
//              and audio as MP4 or audio only; everyone in the call –
//              members and a meeting's guests – is asked, and the
//              recording starts only when all agreed (consentOutcome). One
//              "no", or no answer from everyone within two minutes, ends
//              the request; nobody learns who said no. Whoever joins while
//              it is asked for or running agrees first (modules/calls/store.ts
//              joinCall, modules/calls/guest-call.ts guestJoin). Everyone
//              sees the notice while it runs, and anyone in the call can
//              stop it.
//   Recording  LiveKit Egress records the main room as a composite (grid)
//              into the folder it shares with Flowplan; with a transcript
//              wanted, a second audio-only egress writes an OGG for it.
//              LiveKit's webhook (app/api/webhooks/livekit) says when a
//              file is finished.
//   Storing    the file becomes a file of what the call belongs to – a
//              page (a meeting's minutes page, #953, registers its own
//              target), or a conversation of the chat, where it is posted
//              as a message – with that place's rights, in the instance's
//              storage (local or S3). Then it is removed from the shared
//              folder. It counts against the person who asked (their
//              storage) and the workspace's quota.
//   Transcript the administrators' choice (modules/shared/call-transcription.ts),
//              only where the workspace has the AI on; the summary with the
//              instance's AI as the person who asked (its switches, access
//              and quota apply). Both land in a page below the call's page
//              (or as a Markdown file in the conversation).
//   Retention  the administrators' `callRecordingDays` (default 30, 0 =
//              keep): the recording's file is deleted then (the transcript
//              page stays – people may have worked on it).
//   Guests     of a meeting's guest link (#953) answer on the guest page
//              like members (call_guest_consents – they have no account);
//              a guest who does not agree cannot join while a recording is
//              asked for or runs.
import { errorMessage } from "@/modules/platform/error-message";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, desc, eq, inArray, isNotNull, lt, lte, or, sql } from "drizzle-orm";
import { id as newId, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callRecordingsTable } from "@/modules/platform/db-schema/call-recordings";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { callConsentsTable } from "./db-schema/call-consents";
import { callDevicesTable } from "./db-schema/call-devices";
import { callGuestConsentsTable } from "./db-schema/call-guest-consents";
import { callRoomConsentsTable } from "@/modules/platform/db-schema/call-room-consents";
import type { Identity, Page } from "@/modules/shared/types";
import { deliver } from "./hub";
import { identityOwner, mediaServerApi, parseRoomName, roomName, type MediaEvent } from "./livekit";
import { mediaServerConfig } from "@/modules/instance/media-config";
import { routeOfRow, usesMediaServer } from "./route";
import { consentOutcome, recordingDeleteAt } from "./media-rules";
import { requireModerator, announce, contextOf, participant, registerCallTick, type CallRow } from "./store";
import { callRow } from "./call-row";
import { callTranscriber } from "@/modules/shared/call-transcription";
import { RECORDING_TEXTS, minutesPage } from "./recording-minutes";
export { RECORDING_TEXTS, minutesPage } from "./recording-minutes";

type RecordingRow = typeof callRecordingsTable.$inferSelect;
type EgressFiles = { main?: string | null; audio?: string | null };

// ---- Where a recording goes ----

export type RecordingFile = { path: string; name: string; mime: string; size: number };
export type RecordingInfo = { title: string; startedAt: number };
// A conversation of the chat is a target of its own: modules/chat/chat-recording.ts registers it ("channel", "direct").
export type RecordingTarget = {
  // Throws when nothing may be recorded there (an end-to-end encrypted
  // space: the server would store what it must not read).
  check(user: Identity, contextId: string): Promise<void>;
  // Stores the file there; its id and the page it belongs to (if any).
  store(user: Identity, contextId: string, file: RecordingFile, info: RecordingInfo): Promise<{ fileId: string; pageId: string | null }>;
  // Transcript and summary next to it.
  results(user: Identity, contextId: string, info: RecordingInfo & { fileId: string; summary: string | null; transcript: string }): Promise<{ pageId: string | null }>;
  // Deletes the stored file (retention).
  purge(fileId: string): Promise<void>;
};
const runtime: typeof globalThis & { flowplanRecordingTargets?: Map<string, RecordingTarget> } = globalThis;
const targets = (runtime.flowplanRecordingTargets ??= new Map<string, RecordingTarget>());
// A context kind of its own (a meeting's minutes page, #953) says where
// its recordings go.
export function registerRecordingTarget(kind: string, target: RecordingTarget) {
  targets.set(kind, target);
}
function targetFor(kind: string): RecordingTarget {
  const target = targets.get(kind);
  if (!target) throw new HttpError(409, RECORDING_TEXTS.notHere);
  return target;
}

export const dataDir = () => resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");
// A copy of the egress's file next to the uploads (the same file system:
// storing it links instead of copying again).
export async function localCopy(file: RecordingFile): Promise<RecordingFile> {
  const { uploadsDir } = await import("@/modules/platform/storage");
  const { incomingDir } = await import("@/modules/files/multipart-stream");
  const dir = incomingDir(uploadsDir());
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, `rec-${newId()}`);
  copyFileSync(file.path, path);
  return { ...file, path };
}

export const when = (at: number) => new Date(at).toISOString().slice(0, 10);

const pageTarget: RecordingTarget = {
  async check(user, contextId) {
    const { requirePage } = await import("@/modules/workspaces/permissions");
    const { isEncryptedPage } = await import("@/modules/auth/e2ee-server");
    const page = await requirePage(user, contextId);
    if (await isEncryptedPage(page)) throw new HttpError(409, RECORDING_TEXTS.notHere);
  },
  async store(user, contextId, file) {
    const { storeUploadFile } = await import("@/modules/files/page-upload");
    // Raw: the whole page (SELECT *) goes to storeUploadFile().
    const page = (await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", contextId))!;
    if (!page) throw new HttpError(404, RECORDING_TEXTS.notHere);
    const copy = await localCopy(file);
    const fileId = newId();
    try {
      await storeUploadFile(user, page, { id: fileId, name: file.name, mime: file.mime, size: file.size, path: copy.path });
    } finally {
      rmSync(copy.path, { force: true });
    }
    return { fileId, pageId: page.id };
  },
  async results(user, contextId, info) {
    const { createPage } = await import("@/modules/workspaces/seed");
    const { htmlState } = await import("@/modules/document-model/document-server");
    const { markdownHtml } = await import("@/modules/document-model/markdown-import");
    const { ct } = await import("@/modules/platform/content-locale");
    // Raw: read as a Page, like store() above.
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", contextId);
    if (!page) return { pageId: null };
    const html = resultsHtml(info, ct, markdownHtml);
    const title = `${ct("Anruf", "Call")}${info.title ? ` – ${info.title}` : ""} – ${when(info.startedAt)}`.slice(0, 500);
    const created = await createPage(page.workspace_id, page.space_id, user.id, title, "document", page.id);
    await orm.update(pagesTable).set({ icon: "🎙️" }).where(eq(pagesTable.id, created));
    await orm.update(documentsTable).set({ html, state: htmlState(html) }).where(eq(documentsTable.page_id, created));
    return { pageId: created };
  },
  async purge(fileId) {
    const { purgeFiles } = await import("@/modules/files/file-trash");
    const [file] = await orm
      .select({ id: filesTable.id, page_id: sql<Page["id"]>`${filesTable.page_id}` })
      .from(filesTable)
      .where(eq(filesTable.id, fileId))
      .limit(1);
    if (file) await purgeFiles([file]);
  },
};
registerRecordingTarget("page", pageTarget);

// What the page with the results says: summary, the recording, the transcript.
export function resultsHtml(info: { fileId: string; summary: string | null; transcript: string }, ct: (de: string, en: string) => string, markdown: (md: string) => string) {
  const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const parts: string[] = [];
  if (info.summary) parts.push(`<h2>${esc(ct("Zusammenfassung", "Summary"))}</h2>`, markdown(info.summary));
  parts.push(`<h2>${esc(ct("Aufzeichnung", "Recording"))}</h2>`, `<p><a href="/api/files/${esc(info.fileId)}">${esc(ct("Aufzeichnung öffnen", "Open the recording"))}</a></p>`);
  parts.push(`<h2>${esc(ct("Transkript", "Transcript"))}</h2>`);
  for (const line of info.transcript.split("\n").filter((l) => l.trim())) parts.push(`<p>${esc(line)}</p>`);
  return parts.join("");
}

registerRecordingTarget("meeting", {
  async check(user, contextId) {
    await pageTarget.check(user, await minutesPage(contextId, Date.now(), user));
  },
  async store(user, contextId, file, info) {
    return await pageTarget.store(user, await minutesPage(contextId, info.startedAt, user), file, info);
  },
  async results(user, contextId, info) {
    return await pageTarget.results(user, await minutesPage(contextId, info.startedAt, user), info);
  },
  purge: (fileId) => pageTarget.purge(fileId),
});

// ---- Asking, agreeing, starting, stopping ----

async function recording(id: string): Promise<RecordingRow | undefined> {
  return (await orm.select().from(callRecordingsTable).where(eq(callRecordingsTable.id, id)).limit(1))[0];
}
async function activeRecording(callId: string): Promise<RecordingRow | undefined> {
  return (
    await orm
      .select()
      .from(callRecordingsTable)
      .where(and(eq(callRecordingsTable.call_id, callId), inArray(callRecordingsTable.status, ["consent", "recording", "stopping"])))
      .orderBy(desc(callRecordingsTable.requested_at))
      .limit(1)
  )[0];
}
// The person who asked, as an identity of their own (they may have left the call).
async function requester(r: RecordingRow): Promise<Identity | null> {
  if (!r.requested_by) return null;
  const [u] = await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, disabled: usersTable.disabled })
    .from(usersTable)
    .where(eq(usersTable.id, r.requested_by))
    .limit(1);
  if (!u || u.disabled) return null;
  return { id: u.id, name: u.name, email: u.email ?? "", groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

const recordingIdInput = z.uuid();
export const recordInput = z.object({ kind: z.enum(["av", "audio"]).default("av"), transcript: z.boolean().default(false) });
export async function requestRecording(user: Identity, callId: string, clientId: string, body: Parameters<typeof recordInput.parse>[0], now = Date.now()) {
  const b = recordInput.parse(body ?? {});
  const { row } = await requireModerator(user, callId, clientId, RECORDING_TEXTS.moderators);
  if (!mediaServerConfig()?.egress || !mediaServerApi()) throw new HttpError(409, RECORDING_TEXTS.noEgress);
  // A call peer to peer (who started it has no plan with the media server, modules/calls/route.ts).
  if (!usesMediaServer(routeOfRow(row))) throw new HttpError(409, RECORDING_TEXTS.needsPlan);
  if (await activeRecording(callId)) throw new HttpError(409, RECORDING_TEXTS.running);
  await targetFor(row.context_kind).check(user, row.context_id);
  const { contextAccess } = await import("./rights");
  const title = (await contextAccess(user, contextOf(row))).title.slice(0, 200);
  const transcript = b.transcript && (await transcriptPossible(row.workspace_id));
  const rid = newId();
  await orm.insert(callRecordingsTable).values({
    id: rid,
    call_id: callId,
    workspace_id: row.workspace_id,
    context_kind: row.context_kind,
    context_id: row.context_id,
    title,
    kind: b.kind,
    transcript: transcript ? 1 : 0,
    status: "consent",
    requested_by: user.id,
    requested_at: now,
  });
  await orm.insert(callConsentsTable).values({ recording_id: rid, user_id: user.id, agreed: 1, at: now });
  await settleConsent(rid, now);
  await announce(row);
  return { id: rid, transcript };
}
async function transcriptPossible(workspaceId: string) {
  const { instanceSettings } = await import("@/modules/instance/instance-settings");
  const { moduleOffIn } = await import("@/modules/feature-modules/workspace-modules");
  if (!callTranscriber((await instanceSettings()).callTranscription)) return false;
  return !(await moduleOffIn("ai", workspaceId));
}

export async function answerConsent(user: Identity, callId: string, clientId: string, recordingId: Parameters<typeof recordingIdInput.parse>[0], agree: boolean, now = Date.now()) {
  const rid = recordingIdInput.parse(recordingId);
  const { row } = await participant(user, callId, clientId);
  const r = await recording(rid);
  if (!r || r.call_id !== callId || r.status !== "consent") throw new HttpError(409, RECORDING_TEXTS.gone);
  await orm
    .insert(callConsentsTable)
    .values({ recording_id: rid, user_id: user.id, agreed: agree ? 1 : 0, at: now })
    .onConflictDoUpdate({ target: [callConsentsTable.recording_id, callConsentsTable.user_id], set: { agreed: sql`excluded.agreed`, at: sql`excluded.at` } });
  await settleConsent(rid, now);
  await announce(row);
  return { ok: true };
}

// A meeting's guest (#953) answers a request from the guest page; the guest
// link and that they are in this call are checked by
// modules/calls/guest-call.ts.
export async function answerGuestConsent(guestId: string, callId: string, recordingId: Parameters<typeof recordingIdInput.parse>[0], agree: boolean, now = Date.now()) {
  const rid = recordingIdInput.parse(recordingId);
  const r = await recording(rid);
  if (!r || r.call_id !== callId || r.status !== "consent") throw new HttpError(409, RECORDING_TEXTS.gone);
  await orm
    .insert(callGuestConsentsTable)
    .values({ recording_id: rid, guest_id: guestId, agreed: agree ? 1 : 0, at: now })
    .onConflictDoUpdate({ target: [callGuestConsentsTable.recording_id, callGuestConsentsTable.guest_id], set: { agreed: sql`excluded.agreed`, at: sql`excluded.at` } });
  await settleConsent(rid, now);
  const row = await callRow(callId);
  if (row) await announce(row);
  return { ok: true };
}
// A guest stops a running recording like anyone in the call.
export async function guestStopRecording(callId: string, now = Date.now()) {
  await stopRunning(callId, now);
  const row = await callRow(callId);
  if (row) await announce(row);
  return { ok: true };
}
// A meeting room (#1475) answers a request at its display.
export async function answerRoomConsent(roomId: string, callId: string, recordingId: string, agree: boolean, now = Date.now()) {
  await orm
    .insert(callRoomConsentsTable)
    .values({ recording_id: recordingId, room_id: roomId, agreed: agree ? 1 : 0, at: now })
    .onConflictDoUpdate({ target: [callRoomConsentsTable.recording_id, callRoomConsentsTable.room_id], set: { agreed: sql`excluded.agreed`, at: sql`excluded.at` } });
  await settleConsent(recordingId, now);
  const row = await callRow(callId);
  if (row) await announce(row);
}
// Someone left the call (a guest, whose leaving runs no call tick): a
// request everyone left agreed to starts now.
export async function settleCallConsent(callId: string, now = Date.now()) {
  const r = await activeRecording(callId);
  if (!r || r.status !== "consent") return;
  await settleConsent(r.id, now);
  const after = await recording(r.id);
  const row = after && after.status !== "consent" ? await callRow(callId) : undefined;
  if (row) await announce(row);
}

// Who is in the call now: its members and a meeting's guests (#953).
async function presentIn(callId: string) {
  const { extraParticipants } = await import("./extras");
  const members = (await orm.select({ user_id: callMembersTable.user_id }).from(callMembersTable).where(eq(callMembersTable.call_id, callId))).map((m) => m.user_id);
  // Somebody's own display sends nothing: its owner answers (#1518).
  return [...members, ...(await extraParticipants(callId)).filter((g) => g.kind !== "display").map((g) => g.id)];
}
// Everyone's answers to a request, members' and guests'.
export async function consentAnswers(rid: string) {
  const members = await orm.select({ id: callConsentsTable.user_id, agreed: callConsentsTable.agreed }).from(callConsentsTable).where(eq(callConsentsTable.recording_id, rid));
  const guests = await orm
    .select({ id: callGuestConsentsTable.guest_id, agreed: callGuestConsentsTable.agreed })
    .from(callGuestConsentsTable)
    .where(eq(callGuestConsentsTable.recording_id, rid));
  const rooms = await orm.select({ id: callRoomConsentsTable.room_id, agreed: callRoomConsentsTable.agreed }).from(callRoomConsentsTable).where(eq(callRoomConsentsTable.recording_id, rid));
  return new Map([...members, ...guests, ...rooms].map((c) => [c.id, !!Number(c.agreed)]));
}

// Everyone agreed: start. Someone said no, or time ran out: the request ends.
async function settleConsent(rid: string, now: number) {
  const r = await recording(rid);
  if (!r || r.status !== "consent") return;
  const present = await presentIn(r.call_id);
  const answers = await consentAnswers(rid);
  const outcome = consentOutcome(present, answers, r.requested_at, now);
  if (outcome === "pending") return;
  if (outcome !== "agreed") {
    // Only that it ended, never who said no.
    await orm.update(callRecordingsTable).set({ status: outcome, ended_at: now }).where(and(eq(callRecordingsTable.id, rid), eq(callRecordingsTable.status, "consent")));
    deliver({ callId: r.call_id, payload: { type: "recording", outcome } });
    return;
  }
  const claimed = await changes(orm.update(callRecordingsTable).set({ status: "recording", started_at: now }).where(and(eq(callRecordingsTable.id, rid), eq(callRecordingsTable.status, "consent"))));
  if (!claimed) return;
  const api = mediaServerApi();
  try {
    if (!api) throw new Error("no media server");
    const room = roomName(r.call_id);
    const main = await api.startRecording(room, `${rid}.${r.kind === "audio" ? "ogg" : "mp4"}`, r.kind === "audio");
    await orm.update(callRecordingsTable).set({ egress_id: main.egressId }).where(eq(callRecordingsTable.id, rid));
    // The transcript wants audio of its own (an MP4's video is no use to Whisper).
    if (r.transcript && r.kind === "av") {
      try {
        const audio = await api.startRecording(room, `${rid}-audio.ogg`, true);
        await orm.update(callRecordingsTable).set({ audio_egress_id: audio.egressId }).where(eq(callRecordingsTable.id, rid));
      } catch (error) {
        await orm
          .update(callRecordingsTable)
          .set({ transcript: 0, error: `transcript audio: ${(errorMessage(error) || "Unknown error").slice(0, 300)}` })
          .where(eq(callRecordingsTable.id, rid));
      }
    }
    deliver({ callId: r.call_id, payload: { type: "recording", outcome: "started" } });
  } catch (error) {
    console.error("Starting a recording failed", errorMessage(error) || "Unknown error");
    await orm
      .update(callRecordingsTable)
      .set({ status: "failed", ended_at: now, error: (errorMessage(error) || "Unknown error").slice(0, 500) })
      .where(eq(callRecordingsTable.id, rid));
    deliver({ callId: r.call_id, payload: { type: "recording", outcome: "failed" } });
  }
}

// Anyone in the call stops it – an agreement can be taken back this way.
export async function stopRecording(user: Identity, callId: string, clientId: string, now = Date.now()) {
  const { row } = await participant(user, callId, clientId);
  await stopRunning(callId, now);
  await announce(row);
  return { ok: true };
}
async function stopRunning(callId: string, now: number) {
  const r = await activeRecording(callId);
  if (!r) return;
  if (r.status === "consent") {
    await orm.update(callRecordingsTable).set({ status: "declined", ended_at: now }).where(eq(callRecordingsTable.id, r.id));
    return;
  }
  if (r.status !== "recording") return;
  await orm.update(callRecordingsTable).set({ status: "stopping", ended_at: now }).where(and(eq(callRecordingsTable.id, r.id), eq(callRecordingsTable.status, "recording")));
  const api = mediaServerApi();
  for (const egress of [r.egress_id, r.audio_egress_id])
    if (egress && api)
      try {
        await api.stopRecording(egress);
      } catch (error) {
        // Ended already (the room closed): the webhook brings the file.
        console.warn("Stopping a recording failed", errorMessage(error) || "Unknown error");
      }
}

// Consent that a leaver completed, a request that lapsed; a call that
// ended stops its recording (LiveKit ends it with the room anyway).
registerCallTick("recording", async (row: CallRow, now: number, ended: boolean) => {
  const r = await activeRecording(row.id);
  if (!r) return;
  if (ended) return await stopRunning(row.id, now);
  if (r.status === "consent") {
    await settleConsent(r.id, now);
    const after = await recording(r.id);
    if (after && after.status !== "consent") {
      const current = await callRow(row.id);
      if (current) await announce(current);
    }
  }
});

// ---- LiveKit's webhooks ----

// The file names an egress may write: "<recording>.mp4|ogg", "<recording>-audio.ogg".
const FILE = /^([0-9a-f-]{36})(-audio)?\.(mp4|ogg)$/;
export async function onMediaEvent(event: MediaEvent, now = Date.now()) {
  if (event.egress && (event.event === "egress_ended" || event.event === "egress_updated")) return await onEgress(event.egress, event.event === "egress_ended", now);
  // Someone in a room without being in the call (a token used after its
  // holder left): out. Tokens are short-lived; this closes the gap.
  if (event.event === "participant_joined" && event.room && event.identity) {
    // A laptop's screen shared to a display outside a call (#1477).
    if (event.room.startsWith("share.")) return await (await import("./extras")).extraConnected(event.room, event.identity);
    const room = parseRoomName(event.room);
    if (!room) return { handled: false };
    // The identity is per device (modules/calls/livekit.ts identityOwner): a
    // person's added device counts while it is in the call.
    const owner = identityOwner(event.identity);
    const [member] = await orm
      .select({ room: callMembersTable.room })
      .from(callMembersTable)
      .where(and(eq(callMembersTable.call_id, room.callId), eq(callMembersTable.user_id, owner.person)))
      .limit(1);
    const device =
      !owner.device ||
      !member ||
      !!(
        await orm
          .select({ x: sql`1` })
          .from(callDevicesTable)
          .where(and(eq(callDevicesTable.call_id, room.callId), eq(callDevicesTable.user_id, owner.person), eq(callDevicesTable.peer_id, owner.device)))
          .limit(1)
      )[0];
    // A meeting's guest (#953) is in the main room.
    const { extraParticipants } = await import("./extras");
    // So is a meeting room (#1475), with the laptop screen shared to it.
    const guest =
      !member && room.breakout === 0 && (await extraParticipants(room.callId)).some((g) => (owner.device ? g.kind === "room" && g.id === owner.person && !!g.devices?.some((d) => d.peer === owner.device) : g.id === event.identity));
    if (!guest && (!member || !device || (Number(member.room) || 0) !== room.breakout)) {
      const api = mediaServerApi();
      await api?.remove(event.room, event.identity).catch(() => console.error("Failed to remove a participant from the media room"));
      return { handled: true, removed: true };
    }
  }
  return { handled: false };
}

// EgressStatus of LiveKit's protocol: 3 complete, 4 failed, 5 aborted, 6 limit reached.
const EGRESS_DONE = new Set([3, 4, 5, 6]);
async function onEgress(egress: NonNullable<MediaEvent["egress"]>, ended: boolean, now: number) {
  const r = (await orm.select().from(callRecordingsTable).where(or(eq(callRecordingsTable.egress_id, egress.id), eq(callRecordingsTable.audio_egress_id, egress.id))).limit(1))[0];
  if (!r) return { handled: false };
  if (!ended && !EGRESS_DONE.has(egress.status)) return { handled: true };
  const which = egress.id === r.audio_egress_id ? "audio" : "main";
  const file = egress.files.map((f) => basename(f)).find((f) => FILE.test(f) && FILE.exec(f)![1] === r.id && (which === "audio") === f.includes("-audio")) ?? null;
  const previous: EgressFiles = JSON.parse(r.egress_done || "{}");
  const done = { ...previous, [which]: egress.status === 3 && file ? file : null };
  await orm
    .update(callRecordingsTable)
    .set({ egress_done: JSON.stringify(done), ended_at: sql`coalesce(${callRecordingsTable.ended_at}, ${now})` })
    .where(eq(callRecordingsTable.id, r.id));
  if (which === "main" && egress.status !== 3)
    await orm
      .update(callRecordingsTable)
      .set({ error: `egress: ${egress.error || `status ${egress.status}`}`.slice(0, 500) })
      .where(eq(callRecordingsTable.id, r.id));
  const waiting = (r.egress_id && !("main" in done)) || (r.audio_egress_id && !("audio" in done));
  if (waiting) return { handled: true };
  const claimed = await changes(orm.update(callRecordingsTable).set({ status: "processing" }).where(and(eq(callRecordingsTable.id, r.id), inArray(callRecordingsTable.status, ["recording", "stopping"]))));
  if (!claimed) return { handled: true };
  // The call's notice goes away at once.
  const call = await callRow(r.call_id);
  if (call) await announce(call);
  processRecording(r.id).catch((error) => console.error("Processing a recording failed", error));
  return { handled: true, processing: true };
}

// The egress's folder as Flowplan sees it, and a file of it.
function egressFile(name: string | null | undefined): string | null {
  const dir = mediaServerConfig()?.egress?.dir;
  if (!dir || !name || !FILE.test(name)) return null;
  const path = resolve(dir, name);
  return existsSync(path) ? path : null;
}

// Stores the recording, makes transcript and summary, cleans up.
export async function processRecording(rid: string, now = Date.now()) {
  const r = await recording(rid);
  if (!r || r.status !== "processing") return;
  const done: EgressFiles = JSON.parse(r.egress_done || "{}");
  const mainPath = egressFile(done.main);
  const audioPath = egressFile(done.audio);
  const fail = async (message: string) => {
    await orm.update(callRecordingsTable).set({ status: "failed", error: message.slice(0, 500) }).where(eq(callRecordingsTable.id, rid));
  };
  try {
    const user = await requester(r);
    if (!user) return await fail("the person who asked for it is gone");
    if (!mainPath) return await fail(r.error || "no file from the egress");
    // Outside a request: names, headings and the summary in the language of
    // the person who asked (#1317), not always German.
    const { userLocale } = await import("@/modules/platform/user-locale");
    const { withContentLocale } = await import("@/modules/platform/content-locale");
    await withContentLocale(await userLocale(user.id), () => storeAndTranscribe(r, user, mainPath, audioPath, now));
    await orm.update(callRecordingsTable).set({ status: "done" }).where(eq(callRecordingsTable.id, rid));
  } catch (error) {
    await fail(errorMessage(error) || "Unknown error");
  } finally {
    // Out of the shared folder, whatever happened.
    for (const path of [mainPath, audioPath])
      if (path)
        try {
          rmSync(path, { force: true });
        } catch (error) {
          // The folder must be Flowplan's (docker/entrypoint.sh gives it over).
          console.error("A recording stays in LIVEKIT_EGRESS_DIR – Flowplan may not delete there:", errorMessage(error) || "Unknown error");
        }
  }
}

// The file into its place, then transcript, summary and – with the
// workspace's results set to "automatically" – suggested results for the
// person who asked (#1317, modules/meetings/results.ts; nothing is written).
async function storeAndTranscribe(r: RecordingRow, user: Identity, mainPath: string, audioPath: string | null, now: number) {
  const rid = r.id;
  const target = targetFor(r.context_kind);
  const info = { title: r.title, startedAt: r.started_at ?? r.requested_at };
  const ext = r.kind === "audio" ? "ogg" : "mp4";
  const { ct } = await import("@/modules/platform/content-locale");
  const name = `${ct("Aufzeichnung", "Recording")}${r.title ? ` ${r.title.replace(/[\\/:*?"<>|]/g, " ").slice(0, 80)}` : ""} ${when(info.startedAt)}.${ext}`;
  const stored = await target.store(user, r.context_id, { path: mainPath, name, mime: r.kind === "audio" ? "audio/ogg" : "video/mp4", size: statSync(mainPath).size }, info);
  const { instanceSettings } = await import("@/modules/instance/instance-settings");
  const settings = await instanceSettings();
  await orm.update(callRecordingsTable).set({ file_id: stored.fileId, page_id: stored.pageId, delete_at: recordingDeleteAt(now, settings.callRecordingDays) }).where(eq(callRecordingsTable.id, rid));
  if (r.transcript) {
    try {
      const results = await transcriptAndSummary(user, r, audioPath ?? (r.kind === "audio" ? mainPath : null), settings.callTranscription);
      if (results) {
        const page = await target.results(user, r.context_id, { ...info, fileId: stored.fileId, ...results });
        if (page.pageId) {
          await orm.update(callRecordingsTable).set({ page_id: page.pageId }).where(eq(callRecordingsTable.id, rid));
          const { resultSettings, prepareResults } = await import("@/modules/meetings/results");
          if ((await resultSettings(r.workspace_id)).mode === "auto")
            await prepareResults(user, r.workspace_id, { kind: "page", pageId: page.pageId }).catch((error) => console.warn("Results of a recording skipped", error instanceof Error ? error.message : error));
        }
      }
    } catch (error) {
      console.error("Transcript of a recording failed", error instanceof Error ? error.message : error);
      await orm.update(callRecordingsTable).set({ error: `transcript: ${errorMessage(error) || "Unknown error"}`.slice(0, 500) }).where(eq(callRecordingsTable.id, rid));
    }
  }
}

// "[mm:ss] text" lines; then the summary through the instance's AI.
async function transcriptAndSummary(user: Identity, r: RecordingRow, audioPath: string | null, choice: Parameters<typeof callTranscriber>[0]) {
  const transcriber = callTranscriber(choice);
  if (!audioPath || !transcriber) return null;
  const { transcribe } = await import("@/modules/transcription/transcribe");
  const { callLanguage } = await import("./captions");
  const audio = new Blob([readFileSync(audioPath)], { type: "audio/ogg" });
  const result = await transcribe(audio, "call.ogg", { language: await callLanguage(r.workspace_id), detect: true, endpoint: { url: transcriber.url, apiKey: transcriber.apiKey, model: transcriber.model, uploadMaxBytes: transcriber.uploadMaxBytes } });
  const stamp = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const lines = result.segments.length ? result.segments.filter((s) => !s.hallucination && s.text.trim()).map((s) => `[${stamp(s.start)}] ${s.text.trim()}`) : [result.text.trim()];
  const transcript = lines.join("\n").slice(0, 400_000);
  let summary: string | null = null;
  if (transcript.length > 200)
    try {
      summary = await summarize(user, r.workspace_id, r.title, transcript);
    } catch (error) {
      // No AI, not allowed, quota used: the transcript stands alone.
      console.warn("Summary of a recording skipped", errorMessage(error) || "Unknown error");
    }
  return { transcript, summary };
}
async function summarize(user: Identity, workspaceId: string, title: string, transcript: string) {
  const { aiComplete } = await import("@/modules/ai/run");
  const { reduceContent, SUMMARY_LIMITS } = await import("@/modules/ai/summarize-reduce");
  const { summaryPrompt, cleanAnswer } = await import("@/modules/ai/prompts");
  const { resolveAi, isLocalProvider } = await import("@/modules/ai/resolve");
  const resolved = await resolveAi(user, "summarize", { workspaceId });
  if (!resolved.ok) return null;
  const chunk = isLocalProvider(resolved.config) ? SUMMARY_LIMITS.chunkChars.local : SUMMARY_LIMITS.chunkChars.remote;
  const { contentLocale } = await import("@/modules/platform/content-locale");
  const { aiLocale } = await import("@/modules/i18n/i18n");
  const wanted = aiLocale(contentLocale());
  const locale = (["de", "en", "fr", "pl", "pt", "zh", "ru", "es", "hi"] as const).find((l) => l === wanted) ?? "en";
  const plan = { kind: "transcript" as const, content: transcript, title, locale };
  const reduced = await reduceContent(plan, chunk, (input) => aiComplete(user, "summarize", input, { workspaceId }));
  const answer = await aiComplete(user, "summarize", summaryPrompt({ ...plan, content: reduced.content, partial: reduced.partial, language: reduced.language }), { workspaceId });
  return cleanAnswer(answer);
}

// ---- Retention ----

// Recordings past their time: the file goes (the row keeps who asked and
// when, for the administrators, without the file).
export async function pruneCallRecordings(now = Date.now()) {
  const due = await orm
    .select({ id: callRecordingsTable.id, context_kind: callRecordingsTable.context_kind, file_id: callRecordingsTable.file_id })
    .from(callRecordingsTable)
    .where(and(isNotNull(callRecordingsTable.delete_at), lte(callRecordingsTable.delete_at, now)))
    .limit(200);
  for (const r of due) {
    if (r.file_id)
      try {
        await targetFor(r.context_kind).purge(r.file_id);
      } catch (error) {
        console.error("Deleting a recording failed", error);
        continue;
      }
    await orm.update(callRecordingsTable).set({ file_id: null, delete_at: null, status: "done" }).where(eq(callRecordingsTable.id, r.id));
  }
  // Requests that never became a recording, after a day.
  await orm.delete(callRecordingsTable).where(and(inArray(callRecordingsTable.status, ["declined", "expired"]), lt(callRecordingsTable.requested_at, now - 86_400_000)));
  return due.length;
}
