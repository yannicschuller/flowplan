// Recordings of calls (#954) with LiveKit Egress, a transcript and an AI
// summary. Only with the media server and LIVEKIT_EGRESS (lib/calls/
// media-config.ts).
//
//   Consent    a moderator of the call asks (who started it, or whom the
//              context names – a page's owners and editors, a meeting's
//              organisers; lib/calls/media-rules.ts isModerator), for video
//              and audio as MP4 or audio only; everyone in the call –
//              members and a meeting's guests – is asked, and the
//              recording starts only when all agreed (consentOutcome). One
//              "no", or no answer from everyone within two minutes, ends
//              the request; nobody learns who said no. Whoever joins while
//              it is asked for or running agrees first (lib/calls/store.ts
//              joinCall, lib/scheduling/guest-call.ts guestJoin). Everyone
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
//   Transcript the administrators' choice (lib/calls/transcription.ts),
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
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { z } from "zod";
import { HttpError } from "../auth";
import { all, id as newId, one, run } from "../db";
import type { Identity, Page } from "../types";
import { deliver } from "./hub";
import { identityOwner, mediaServerApi, parseRoomName, roomName, type MediaEvent } from "./livekit";
import { mediaServerConfig } from "./media-config";
import { routeOfRow, usesMediaServer } from "./route";
import { consentOutcome, recordingDeleteAt, type RecordingStatus } from "./media-rules";
import { announce, callRow, contextOf, participant, registerCallTick, type CallRow } from "./store";
import { callTranscriber } from "./transcription";

export const RECORDING_TEXTS = {
  noEgress: "Aufzeichnungen brauchen einen Medienserver mit LiveKit Egress.",
  needsPlan: "Aufzeichnungen gibt es im Abo mit Medienserver – für Anrufe, die jemand damit startet.",
  running: "In diesem Anruf läuft schon eine Aufzeichnung.",
  notHere: "Hier lässt sich nicht aufzeichnen.",
  gone: "Diese Aufzeichnung ist beendet.",
  moderators: "Aufzeichnen kann, wer diesen Anruf moderiert.",
} as const;

type RecordingRow = {
  id: string;
  call_id: string;
  workspace_id: string;
  context_kind: string;
  context_id: string;
  title: string;
  kind: "av" | "audio";
  transcript: number;
  status: RecordingStatus;
  requested_by: string | null;
  requested_at: number;
  started_at: number | null;
  ended_at: number | null;
  egress_id: string | null;
  audio_egress_id: string | null;
  egress_done: string | null;
  file_id: string | null;
  page_id: string | null;
  error: string | null;
  delete_at: number | null;
};

// ---- Where a recording goes ----

export type RecordingFile = { path: string; name: string; mime: string; size: number };
export type RecordingInfo = { title: string; startedAt: number };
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
const targets = ((globalThis as { flowplanRecordingTargets?: Map<string, RecordingTarget> }).flowplanRecordingTargets ??= new Map());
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

const dataDir = () => resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");
// A copy of the egress's file next to the uploads (the same file system:
// storing it links instead of copying again).
async function localCopy(file: RecordingFile): Promise<RecordingFile> {
  const { uploadsDir } = await import("../storage");
  const { incomingDir } = await import("../multipart-stream");
  const dir = incomingDir(uploadsDir());
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, `rec-${newId()}`);
  copyFileSync(file.path, path);
  return { ...file, path };
}

const when = (at: number) => new Date(at).toISOString().slice(0, 10);

const pageTarget: RecordingTarget = {
  async check(user, contextId) {
    const { requirePage } = await import("../permissions");
    const { isEncryptedPage } = await import("../e2ee-server");
    const page = await requirePage(user, contextId);
    if (await isEncryptedPage(page)) throw new HttpError(409, RECORDING_TEXTS.notHere);
  },
  async store(user, contextId, file) {
    const { storeUploadFile } = await import("../page-upload");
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
    const { createPage } = await import("../seed");
    const { htmlState } = await import("../document-server");
    const { markdownHtml } = await import("../markdown-import");
    const { ct } = await import("../content-locale");
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", contextId);
    if (!page) return { pageId: null };
    const html = resultsHtml(info, ct, markdownHtml);
    const title = `${ct("Anruf", "Call")}${info.title ? ` – ${info.title}` : ""} – ${when(info.startedAt)}`.slice(0, 500);
    const created = await createPage(page.workspace_id, page.space_id, user.id, title, "document", page.id);
    await run("UPDATE pages SET icon=? WHERE id=?", "🎙️", created);
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), created);
    return { pageId: created };
  },
  async purge(fileId) {
    const { purgeFiles } = await import("../file-trash");
    const file = await one<{ id: string; page_id: string }>("SELECT id,page_id FROM files WHERE id=?", fileId);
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

async function chatChannel(user: Identity, contextId: string) {
  const { requireChannel } = await import("../chat");
  const { encryptedSpace } = await import("../e2ee-server");
  const { channel } = await requireChannel(user, contextId);
  if (await encryptedSpace(channel.space_id)) throw new HttpError(409, RECORDING_TEXTS.notHere);
  return channel;
}
// A file into the conversation and a message showing it, as the person who asked.
async function postChatFile(user: Identity, contextId: string, file: RecordingFile, text: string) {
  const channel = await chatChannel(user, contextId);
  const { enforceQuota } = await import("../instance-ops");
  const { enforceUserStorage } = await import("../user-limits");
  const { publishUpload, unpublishUpload, uploadPath, uploadsDir } = await import("../storage");
  const { sha256File } = await import("../file-hashes");
  const { sendMessage } = await import("../chat");
  const { linkSync } = await import("node:fs");
  const { transaction } = await import("../db");
  const copy = await localCopy(file);
  const fileId = newId();
  const path = uploadPath(fileId);
  mkdirSync(uploadsDir(), { recursive: true });
  try {
    const sha256 = await sha256File(copy.path);
    linkSync(copy.path, path);
    await publishUpload(fileId);
    await transaction(async () => {
      await enforceQuota(channel.workspace_id, file.size);
      await enforceUserStorage(user, file.size);
      await run("INSERT INTO files(id,page_id,chat_channel_id,name,mime,size,created_by,sha256) VALUES(?,NULL,?,?,?,?,?,?)", fileId, channel.id, file.name, file.mime, file.size, user.id, sha256);
    }, user);
  } catch (error) {
    rmSync(path, { force: true });
    await unpublishUpload(fileId).catch(() => {});
    throw error;
  } finally {
    rmSync(copy.path, { force: true });
  }
  await sendMessage(user, { channelId: channel.id, text, attachments: [fileId] });
  return fileId;
}
const chatTarget: RecordingTarget = {
  async check(user, contextId) {
    await chatChannel(user, contextId);
  },
  async store(user, contextId, file) {
    const { ct } = await import("../content-locale");
    return { fileId: await postChatFile(user, contextId, file, ct("Aufzeichnung des Anrufs", "Recording of the call")), pageId: null };
  },
  async results(user, contextId, info) {
    const { ct } = await import("../content-locale");
    const md = [info.summary ? `## ${ct("Zusammenfassung", "Summary")}\n\n${info.summary}` : "", `## ${ct("Transkript", "Transcript")}\n\n${info.transcript}`].filter(Boolean).join("\n\n");
    const dir = resolve(dataDir(), "uploads");
    mkdirSync(dir, { recursive: true });
    const path = resolve(dir, `.transcript-${newId()}.md`);
    writeFileSync(path, md);
    try {
      await postChatFile(user, contextId, { path, name: `${ct("Transkript", "Transcript")} ${when(info.startedAt)}.md`, mime: "text/markdown", size: statSync(path).size }, ct("Transkript und Zusammenfassung des Anrufs", "Transcript and summary of the call"));
    } finally {
      rmSync(path, { force: true });
    }
    return { pageId: null };
  },
  async purge(fileId) {
    const { purgeChatFiles } = await import("../chat-files");
    await run("DELETE FROM chat_attachments WHERE file_id=?", fileId);
    await purgeChatFiles([fileId]);
  },
};
registerRecordingTarget("channel", chatTarget);
registerRecordingTarget("direct", chatTarget);

// A scheduled meeting's call (#953): its minutes page – for a series, the
// page of the occurrence that was running (made when missing).
export async function minutesPage(contextId: string, at: number, user: Identity) {
  const { meetingRow, ruleOf, timeOf, ensureOccurrencePage } = await import("../scheduling/meetings");
  const { nextOccurrence } = await import("../scheduling/time");
  const m = await meetingRow(contextId);
  if (!m) throw new HttpError(404, RECORDING_TEXTS.notHere);
  let pageId = m.page_id;
  if (ruleOf(m)) {
    const start = nextOccurrence(timeOf(m), at - 6 * 3_600_000);
    if (start !== null && start !== undefined) pageId = (await ensureOccurrencePage(m, start, user)) ?? m.page_id;
  }
  if (!pageId) throw new HttpError(409, RECORDING_TEXTS.notHere);
  return pageId;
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

async function recording(id: string) {
  return await one<RecordingRow>("SELECT * FROM call_recordings WHERE id=?", id);
}
async function activeRecording(callId: string) {
  return await one<RecordingRow>("SELECT * FROM call_recordings WHERE call_id=? AND status IN ('consent','recording','stopping') ORDER BY requested_at DESC LIMIT 1", callId);
}
// The person who asked, as an identity of their own (they may have left the call).
async function requester(r: RecordingRow): Promise<Identity | null> {
  if (!r.requested_by) return null;
  const u = await one<{ id: string; name: string; email: string | null; disabled: number }>("SELECT id,name,email,disabled FROM users WHERE id=?", r.requested_by);
  if (!u || u.disabled) return null;
  return { id: u.id, name: u.name, email: u.email ?? "", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}

export const recordInput = z.object({ kind: z.enum(["av", "audio"]).default("av"), transcript: z.boolean().default(false) });
export async function requestRecording(user: Identity, callId: string, clientId: string, body: unknown, now = Date.now()) {
  const b = recordInput.parse(body ?? {});
  const { row, member, right } = await participant(user, callId, clientId);
  // Only who moderates the call asks (the flag follows the context's
  // rights on every keepalive, lib/calls/store.ts).
  if (!member.moderator || right !== "speak") throw new HttpError(403, RECORDING_TEXTS.moderators);
  if (!mediaServerConfig()?.egress || !mediaServerApi()) throw new HttpError(409, RECORDING_TEXTS.noEgress);
  // A call peer to peer (who started it has no plan with the media server, lib/calls/route.ts).
  if (!usesMediaServer(routeOfRow(row))) throw new HttpError(409, RECORDING_TEXTS.needsPlan);
  if (await activeRecording(callId)) throw new HttpError(409, RECORDING_TEXTS.running);
  await targetFor(row.context_kind).check(user, row.context_id);
  const { contextAccess } = await import("./rights");
  const title = (await contextAccess(user, contextOf(row))).title.slice(0, 200);
  const transcript = b.transcript && (await transcriptPossible(row.workspace_id));
  const rid = newId();
  await run(
    "INSERT INTO call_recordings(id,call_id,workspace_id,context_kind,context_id,title,kind,transcript,status,requested_by,requested_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    rid,
    callId,
    row.workspace_id,
    row.context_kind,
    row.context_id,
    title,
    b.kind,
    transcript ? 1 : 0,
    "consent",
    user.id,
    now,
  );
  await run("INSERT INTO call_consents(recording_id,user_id,agreed,at) VALUES(?,?,1,?)", rid, user.id, now);
  await settleConsent(rid, now);
  await announce(row);
  return { id: rid, transcript };
}
async function transcriptPossible(workspaceId: string) {
  const { instanceSettings } = await import("../instance-settings");
  const { moduleOffIn } = await import("../workspace-modules");
  if (!callTranscriber((await instanceSettings()).callTranscription)) return false;
  return !(await moduleOffIn("ai", workspaceId));
}

export async function answerConsent(user: Identity, callId: string, clientId: string, recordingId: unknown, agree: boolean, now = Date.now()) {
  const rid = z.uuid().parse(recordingId);
  const { row } = await participant(user, callId, clientId);
  const r = await recording(rid);
  if (!r || r.call_id !== callId || r.status !== "consent") throw new HttpError(409, RECORDING_TEXTS.gone);
  await run("INSERT INTO call_consents(recording_id,user_id,agreed,at) VALUES(?,?,?,?) ON CONFLICT(recording_id,user_id) DO UPDATE SET agreed=excluded.agreed,at=excluded.at", rid, user.id, agree ? 1 : 0, now);
  await settleConsent(rid, now);
  await announce(row);
  return { ok: true };
}

// A meeting's guest (#953) answers a request from the guest page; the guest
// link and that they are in this call are checked by
// lib/scheduling/guest-call.ts.
export async function answerGuestConsent(guestId: string, callId: string, recordingId: unknown, agree: boolean, now = Date.now()) {
  const rid = z.uuid().parse(recordingId);
  const r = await recording(rid);
  if (!r || r.call_id !== callId || r.status !== "consent") throw new HttpError(409, RECORDING_TEXTS.gone);
  await run("INSERT INTO call_guest_consents(recording_id,guest_id,agreed,at) VALUES(?,?,?,?) ON CONFLICT(recording_id,guest_id) DO UPDATE SET agreed=excluded.agreed,at=excluded.at", rid, guestId, agree ? 1 : 0, now);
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
  await run("INSERT INTO call_room_consents(recording_id,room_id,agreed,at) VALUES(?,?,?,?) ON CONFLICT(recording_id,room_id) DO UPDATE SET agreed=excluded.agreed,at=excluded.at", recordingId, roomId, agree ? 1 : 0, now);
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
  const members = (await all<{ user_id: string }>("SELECT user_id FROM call_members WHERE call_id=?", callId)).map((m) => m.user_id);
  // Somebody's own display sends nothing: its owner answers (#1518).
  return [...members, ...(await extraParticipants(callId)).filter((g) => g.kind !== "display").map((g) => g.id)];
}
// Everyone's answers to a request, members' and guests'.
export async function consentAnswers(rid: string) {
  const members = await all<{ id: string; agreed: number }>("SELECT user_id id,agreed FROM call_consents WHERE recording_id=?", rid);
  const guests = await all<{ id: string; agreed: number }>("SELECT guest_id id,agreed FROM call_guest_consents WHERE recording_id=?", rid);
  const rooms = await all<{ id: string; agreed: number }>("SELECT room_id id,agreed FROM call_room_consents WHERE recording_id=?", rid);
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
    await run("UPDATE call_recordings SET status=?,ended_at=? WHERE id=? AND status='consent'", outcome, now, rid);
    deliver({ callId: r.call_id, payload: { type: "recording", outcome } });
    return;
  }
  const claimed = await run("UPDATE call_recordings SET status='recording',started_at=? WHERE id=? AND status='consent'", now, rid);
  if (!claimed.changes) return;
  const api = mediaServerApi();
  try {
    if (!api) throw new Error("no media server");
    const room = roomName(r.call_id);
    const main = await api.startRecording(room, `${rid}.${r.kind === "audio" ? "ogg" : "mp4"}`, r.kind === "audio");
    await run("UPDATE call_recordings SET egress_id=? WHERE id=?", main.egressId, rid);
    // The transcript wants audio of its own (an MP4's video is no use to Whisper).
    if (r.transcript && r.kind === "av") {
      try {
        const audio = await api.startRecording(room, `${rid}-audio.ogg`, true);
        await run("UPDATE call_recordings SET audio_egress_id=? WHERE id=?", audio.egressId, rid);
      } catch (error) {
        await run("UPDATE call_recordings SET transcript=0,error=? WHERE id=?", `transcript audio: ${String((error as Error)?.message || error).slice(0, 300)}`, rid);
      }
    }
    deliver({ callId: r.call_id, payload: { type: "recording", outcome: "started" } });
  } catch (error) {
    console.error("Starting a recording failed", (error as Error)?.message || error);
    await run("UPDATE call_recordings SET status='failed',ended_at=?,error=? WHERE id=?", now, String((error as Error)?.message || error).slice(0, 500), rid);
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
    await run("UPDATE call_recordings SET status='declined',ended_at=? WHERE id=?", now, r.id);
    return;
  }
  if (r.status !== "recording") return;
  await run("UPDATE call_recordings SET status='stopping',ended_at=? WHERE id=? AND status='recording'", now, r.id);
  const api = mediaServerApi();
  for (const egress of [r.egress_id, r.audio_egress_id])
    if (egress && api)
      try {
        await api.stopRecording(egress);
      } catch (error) {
        // Ended already (the room closed): the webhook brings the file.
        console.warn("Stopping a recording failed", (error as Error)?.message || error);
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
    // The identity is per device (lib/calls/livekit.ts identityOwner): a
    // person's added device counts while it is in the call.
    const owner = identityOwner(event.identity);
    const member = await one<{ room: number }>("SELECT room FROM call_members WHERE call_id=? AND user_id=?", room.callId, owner.person);
    const device = !owner.device || !member || !!(await one("SELECT 1 x FROM call_devices WHERE call_id=? AND user_id=? AND peer_id=?", room.callId, owner.person, owner.device));
    // A meeting's guest (#953) is in the main room.
    const { extraParticipants } = await import("./extras");
    // So is a meeting room (#1475), with the laptop screen shared to it.
    const guest =
      !member && room.breakout === 0 && (await extraParticipants(room.callId)).some((g) => (owner.device ? g.kind === "room" && g.id === owner.person && !!g.devices?.some((d) => d.peer === owner.device) : g.id === event.identity));
    if (!guest && (!member || !device || (Number(member.room) || 0) !== room.breakout)) {
      const api = mediaServerApi();
      await api?.remove(event.room, event.identity).catch(() => {});
      return { handled: true, removed: true };
    }
  }
  return { handled: false };
}

// EgressStatus of LiveKit's protocol: 3 complete, 4 failed, 5 aborted, 6 limit reached.
const EGRESS_DONE = new Set([3, 4, 5, 6]);
async function onEgress(egress: NonNullable<MediaEvent["egress"]>, ended: boolean, now: number) {
  const r = await one<RecordingRow>("SELECT * FROM call_recordings WHERE egress_id=? OR audio_egress_id=?", egress.id, egress.id);
  if (!r) return { handled: false };
  if (!ended && !EGRESS_DONE.has(egress.status)) return { handled: true };
  const which = egress.id === r.audio_egress_id ? "audio" : "main";
  const file = egress.files.map((f) => basename(f)).find((f) => FILE.test(f) && FILE.exec(f)![1] === r.id && (which === "audio") === f.includes("-audio")) ?? null;
  const done = { ...(JSON.parse(r.egress_done || "{}") as Record<string, string | null>), [which]: egress.status === 3 && file ? file : null };
  await run("UPDATE call_recordings SET egress_done=?,ended_at=COALESCE(ended_at,?) WHERE id=?", JSON.stringify(done), now, r.id);
  if (which === "main" && egress.status !== 3) await run("UPDATE call_recordings SET error=? WHERE id=?", `egress: ${egress.error || `status ${egress.status}`}`.slice(0, 500), r.id);
  const waiting = (r.egress_id && !("main" in done)) || (r.audio_egress_id && !("audio" in done));
  if (waiting) return { handled: true };
  const claimed = await run("UPDATE call_recordings SET status='processing' WHERE id=? AND status IN ('recording','stopping')", r.id);
  if (!claimed.changes) return { handled: true };
  // The call's notice goes away at once.
  const call = await callRow(r.call_id);
  if (call) await announce(call);
  void processRecording(r.id).catch((error) => console.error("Processing a recording failed", error));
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
  const done = JSON.parse(r.egress_done || "{}") as Record<string, string | null>;
  const mainPath = egressFile(done.main);
  const audioPath = egressFile(done.audio);
  const fail = async (message: string) => {
    await run("UPDATE call_recordings SET status='failed',error=? WHERE id=?", message.slice(0, 500), rid);
  };
  try {
    const user = await requester(r);
    if (!user) return await fail("the person who asked for it is gone");
    if (!mainPath) return await fail(r.error || "no file from the egress");
    // Outside a request: names, headings and the summary in the language of
    // the person who asked (#1317), not always German.
    const { userLocale } = await import("../user-locale");
    const { withContentLocale } = await import("../content-locale");
    await withContentLocale(await userLocale(user.id), () => storeAndTranscribe(r, user, mainPath, audioPath, now));
    await run("UPDATE call_recordings SET status='done' WHERE id=?", rid);
  } catch (error) {
    await fail(String((error as Error)?.message || error));
  } finally {
    // Out of the shared folder, whatever happened.
    for (const path of [mainPath, audioPath])
      if (path)
        try {
          rmSync(path, { force: true });
        } catch (error) {
          // The folder must be Flowplan's (docker/entrypoint.sh gives it over).
          console.error("A recording stays in LIVEKIT_EGRESS_DIR – Flowplan may not delete there:", (error as Error)?.message || error);
        }
  }
}

// The file into its place, then transcript, summary and – with the
// workspace's results set to "automatically" – suggested results for the
// person who asked (#1317, lib/ai/results.ts; nothing is written).
async function storeAndTranscribe(r: RecordingRow, user: Identity, mainPath: string, audioPath: string | null, now: number) {
  const rid = r.id;
  const target = targetFor(r.context_kind);
  const info = { title: r.title, startedAt: r.started_at ?? r.requested_at };
  const ext = r.kind === "audio" ? "ogg" : "mp4";
  const { ct } = await import("../content-locale");
  const name = `${ct("Aufzeichnung", "Recording")}${r.title ? ` ${r.title.replace(/[\\/:*?"<>|]/g, " ").slice(0, 80)}` : ""} ${when(info.startedAt)}.${ext}`;
  const stored = await target.store(user, r.context_id, { path: mainPath, name, mime: r.kind === "audio" ? "audio/ogg" : "video/mp4", size: statSync(mainPath).size }, info);
  const { instanceSettings } = await import("../instance-settings");
  const settings = await instanceSettings();
  await run("UPDATE call_recordings SET file_id=?,page_id=?,delete_at=? WHERE id=?", stored.fileId, stored.pageId, recordingDeleteAt(now, settings.callRecordingDays), rid);
  if (r.transcript) {
    try {
      const results = await transcriptAndSummary(user, r, audioPath ?? (r.kind === "audio" ? mainPath : null), settings.callTranscription);
      if (results) {
        const page = await target.results(user, r.context_id, { ...info, fileId: stored.fileId, ...results });
        if (page.pageId) {
          await run("UPDATE call_recordings SET page_id=? WHERE id=?", page.pageId, rid);
          const { resultSettings, prepareResults } = await import("../ai/results");
          if ((await resultSettings(r.workspace_id)).mode === "auto")
            await prepareResults(user, r.workspace_id, { kind: "page", pageId: page.pageId }).catch((error) => console.warn("Results of a recording skipped", (error as Error)?.message || error));
        }
      }
    } catch (error) {
      console.error("Transcript of a recording failed", (error as Error)?.message || error);
      await run("UPDATE call_recordings SET error=? WHERE id=?", `transcript: ${String((error as Error)?.message || error)}`.slice(0, 500), rid);
    }
  }
}

// "[mm:ss] text" lines; then the summary through the instance's AI.
async function transcriptAndSummary(user: Identity, r: RecordingRow, audioPath: string | null, choice: Parameters<typeof callTranscriber>[0]) {
  const transcriber = callTranscriber(choice);
  if (!audioPath || !transcriber) return null;
  const { transcribe } = await import("../transcribe");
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
      console.warn("Summary of a recording skipped", (error as Error)?.message || error);
    }
  return { transcript, summary };
}
async function summarize(user: Identity, workspaceId: string, title: string, transcript: string) {
  const { aiComplete } = await import("../ai/run");
  const { reduceContent, SUMMARY_LIMITS } = await import("../ai/summarize");
  const { summaryPrompt, cleanAnswer } = await import("../ai/prompts");
  const { resolveAi, isLocalProvider } = await import("../ai/resolve");
  const resolved = await resolveAi(user, "summarize", { workspaceId });
  if (!resolved.ok) return null;
  const chunk = isLocalProvider(resolved.config) ? SUMMARY_LIMITS.chunkChars.local : SUMMARY_LIMITS.chunkChars.remote;
  const { contentLocale } = await import("../content-locale");
  const { aiLocale } = await import("../i18n");
  const wanted = aiLocale(contentLocale());
  const locale = (["de", "en", "fr", "pl", "pt", "pt-BR", "zh", "ru", "es", "hi", "ko"] as const).find((l) => l === wanted) ?? "en";
  const plan = { kind: "transcript" as const, content: transcript, title, locale };
  const reduced = await reduceContent(plan, chunk, (input) => aiComplete(user, "summarize", input, { workspaceId }));
  const answer = await aiComplete(user, "summarize", summaryPrompt({ ...plan, content: reduced.content, partial: reduced.partial, language: reduced.language }), { workspaceId });
  return cleanAnswer(answer);
}

// ---- Retention ----

// Recordings past their time: the file goes (the row keeps who asked and
// when, for the administrators, without the file).
export async function pruneCallRecordings(now = Date.now()) {
  const due = await all<{ id: string; context_kind: string; file_id: string | null }>("SELECT id,context_kind,file_id FROM call_recordings WHERE delete_at IS NOT NULL AND delete_at<=? LIMIT 200", now);
  for (const r of due) {
    if (r.file_id)
      try {
        await targetFor(r.context_kind).purge(r.file_id);
      } catch (error) {
        console.error("Deleting a recording failed", error);
        continue;
      }
    await run("UPDATE call_recordings SET file_id=NULL,delete_at=NULL,status='done' WHERE id=?", r.id);
  }
  // Requests that never became a recording, after a day.
  await run("DELETE FROM call_recordings WHERE status IN ('declined','expired') AND requested_at<?", now - 86_400_000);
  return due.length;
}
