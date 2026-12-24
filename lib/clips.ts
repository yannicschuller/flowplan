// Video clips (calls package, like Slack's clips): a short video recorded in
// the browser – the camera, the screen or both (the camera as a small
// picture over the screen) – in the chat's composer or as a page block
// ("/Clip"). Up to CLIP_MAX_SECONDS, with a preview before it is sent.
//
//   The file   is an ordinary upload (POST /api/upload): a page's file
//              (the page's rights) or a conversation's (purpose "chat",
//              lib/chat-files.ts: the conversation's rights). So it counts
//              towards the person's and the workspace's storage like any
//              upload (lib/user-limits.ts, lib/instance-ops.ts) and goes
//              with its page, message or conversation. WebM or MP4,
//              whatever the browser's MediaRecorder makes (Safari: MP4).
//   The clip   is registered after the upload (POST /api/clips, schema 187
//              video_clips): its length, what was recorded and the state of
//              its transcript. Only who uploaded the file registers it,
//              only a video, only once.
//   Transcript only with a local Whisper: the calls' speech recognition set
//              to "local" (lib/calls/transcription.ts: CALLS_WHISPER_URL,
//              or the instance's WHISPER_URL without a key) – never an
//              external service: with "external", "off" or nothing set up
//              a clip gets no transcript and nothing is sent anywhere.
//              Never in an end-to-end encrypted space (the server must not
//              read it there), and not where the workspace has the AI
//              switched off (as for the calls' transcripts). The worker
//              below sends the file to the service in the background; the
//              text goes into file_texts (status "transcript"), which makes
//              a page's clip findable in the search (lib/search-index.ts)
//              and a chat clip in the chat's search (lib/chat.ts
//              searchChat). The player shows it below the video
//              (components/clip-player.tsx, GET /api/clips/<file id>).
import { readFileSync } from "node:fs";
import { z } from "zod";
import { HttpError } from "./auth";
import { all, one, run } from "./db";
import type { Identity } from "./types";

import { CLIP_MAX_SECONDS, CLIP_SOURCES, type ClipSource, type ClipTranscriptState, type ClipView } from "./clips-shared";

export { CLIP_MAX_SECONDS, CLIP_SOURCES };
export type { ClipSource, ClipTranscriptState, ClipView };

// English in lib/i18n-errors.ts.
export const CLIP_TEXTS = {
  notFound: "Clip nicht gefunden.",
  notVideo: "Ein Clip ist ein Video.",
  notOwn: "Nur wer das Video hochgeladen hat, erstellt den Clip.",
  tooLong: "Ein Clip dauert höchstens fünf Minuten.",
  browserOnly: "Clips gibt es nur in der Browser-App.",
} as const;

// What happens to a new clip's transcript (pure, tests/clips.test.ts).
export function clipTranscriptPlan(input: { local: boolean; encrypted: boolean; aiOff: boolean }): "pending" | "none" {
  return input.local && !input.encrypted && !input.aiOff ? "pending" : "none";
}
// The length a browser reports is taken with a little slack (the recorder
// stops a moment after the five minutes).
export function clipSecondsAllowed(seconds: number) {
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= CLIP_MAX_SECONDS + 5;
}

// The local service for clips' transcripts: the calls' choice when it is
// "local" (null otherwise – external services never get a clip).
export async function clipTranscriber() {
  const { instanceSettings } = await import("./instance-settings");
  const { callTranscriber } = await import("./calls/transcription");
  const transcriber = callTranscriber((await instanceSettings()).callTranscription);
  return transcriber?.kind === "local" ? transcriber : null;
}

type FileRow = { id: string; page_id: string | null; chat_channel_id: string | null; created_by: string | null; mime: string; name: string; deleted_at?: string | null };
type ClipRow = { file_id: string; seconds: number; source: string; transcript: string };

// Where the file lives: its workspace and whether its space is encrypted.
async function fileHome(file: FileRow): Promise<{ workspaceId: string; encrypted: boolean } | null> {
  const { encryptedSpace } = await import("./e2ee-server");
  if (file.page_id) {
    const page = await one<{ workspace_id: string; space_id: string | null }>("SELECT workspace_id,space_id FROM pages WHERE id=?", file.page_id);
    return page ? { workspaceId: page.workspace_id, encrypted: !!(await encryptedSpace(page.space_id)) } : null;
  }
  if (file.chat_channel_id) {
    const channel = await one<{ workspace_id: string; space_id: string | null }>("SELECT workspace_id,space_id FROM chat_channels WHERE id=?", file.chat_channel_id);
    return channel ? { workspaceId: channel.workspace_id, encrypted: !!(channel.space_id && (await encryptedSpace(channel.space_id))) } : null;
  }
  return null;
}

const registerInput = z.object({
  fileId: z.uuid(),
  seconds: z.number(),
  source: z.enum(CLIP_SOURCES),
});
// POST /api/clips: the uploaded video becomes a clip.
export async function registerClip(user: Identity, input: unknown): Promise<ClipView> {
  const b = registerInput.parse(input);
  if (!clipSecondsAllowed(b.seconds)) throw new HttpError(400, CLIP_TEXTS.tooLong);
  const { readableFile } = await import("./file-access");
  await readableFile(user, b.fileId);
  const file = await one<FileRow>("SELECT * FROM files WHERE id=?", b.fileId);
  if (!file || file.deleted_at) throw new HttpError(404, CLIP_TEXTS.notFound);
  if (file.created_by !== user.id) throw new HttpError(403, CLIP_TEXTS.notOwn);
  if (!(file.mime || "").toLowerCase().startsWith("video/")) throw new HttpError(400, CLIP_TEXTS.notVideo);
  const known = await one<ClipRow>("SELECT * FROM video_clips WHERE file_id=?", file.id);
  if (!known) {
    const home = await fileHome(file);
    if (!home) throw new HttpError(404, CLIP_TEXTS.notFound);
    const { moduleOffIn } = await import("./workspace-modules");
    const plan = clipTranscriptPlan({ local: !!(await clipTranscriber()), encrypted: home.encrypted, aiOff: await moduleOffIn("ai", home.workspaceId) });
    await run(
      "INSERT INTO video_clips(file_id,seconds,source,transcript,created_by,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      file.id,
      Math.round(Math.min(b.seconds, CLIP_MAX_SECONDS)),
      b.source,
      plan,
      user.id,
      Date.now(),
    );
    if (plan === "pending") kickClipWorker();
  }
  return (await clipView(file.id))!;
}

async function clipView(fileId: string): Promise<ClipView | null> {
  const row = await one<ClipRow>("SELECT * FROM video_clips WHERE file_id=?", fileId);
  if (!row) return null;
  const state = (["pending", "done", "none", "failed"].includes(row.transcript) ? row.transcript : "none") as ClipTranscriptState;
  const text = state === "done" ? ((await one<{ text: string }>("SELECT text FROM file_texts WHERE file_id=?", fileId))?.text ?? "") : null;
  return { fileId, seconds: Number(row.seconds), source: (CLIP_SOURCES as readonly string[]).includes(row.source) ? (row.source as ClipSource) : "camera", transcript: state, text };
}

// GET /api/clips/<file id>: the clip as whoever may read the file sees it.
export async function clipInfo(user: Identity, fileId: string): Promise<ClipView> {
  const { readableFile } = await import("./file-access");
  await readableFile(user, z.uuid().parse(fileId));
  const view = await clipView(fileId);
  if (!view) throw new HttpError(404, CLIP_TEXTS.notFound);
  return view;
}

// Which of these files are clips (a conversation's attachments, lib/chat.ts).
export async function clipIds(fileIds: string[]) {
  if (!fileIds.length) return new Set<string>();
  const { sql } = await import("./db");
  return new Set((await all<{ file_id: string }>(`SELECT file_id FROM video_clips WHERE file_id IN ${sql.jsonValues()}`, JSON.stringify(fileIds))).map((r) => r.file_id));
}

// ---- The transcripts, in the background ----

const RETRY_MS = 10 * 60_000;
const runtime = globalThis as typeof globalThis & { flowplanClipTimer?: ReturnType<typeof setInterval>; flowplanClipBusy?: boolean };

// One round: the waiting clips, one after the other. Without the local
// service (switched off meanwhile) they get no transcript; a failure is
// tried again once after RETRY_MS, then the clip stays without one.
export async function transcribePendingClips(limit = 3, now = Date.now()) {
  const pending = await all<ClipRow & { tried_at: number | null }>(
    "SELECT * FROM video_clips WHERE transcript='pending' AND (tried_at IS NULL OR tried_at<?) ORDER BY created_at LIMIT ?",
    now - RETRY_MS,
    limit,
  );
  if (!pending.length) return 0;
  const transcriber = await clipTranscriber();
  for (const clip of pending) {
    if (!transcriber) {
      await run("UPDATE video_clips SET transcript='none' WHERE file_id=? AND transcript='pending'", clip.file_id);
      continue;
    }
    const file = await one<FileRow>("SELECT * FROM files WHERE id=?", clip.file_id);
    const home = file && !file.deleted_at ? await fileHome(file) : null;
    if (!file || !home || home.encrypted) {
      await run("UPDATE video_clips SET transcript='none' WHERE file_id=? AND transcript='pending'", clip.file_id);
      continue;
    }
    // Claimed for this round (another instance's or a kicked round skips it).
    // Claimed only when nobody else took it meanwhile ("IS ?" is SQLite-only).
    const claimed =
      clip.tried_at === null
        ? await run("UPDATE video_clips SET tried_at=? WHERE file_id=? AND transcript='pending' AND tried_at IS NULL", now, clip.file_id)
        : await run("UPDATE video_clips SET tried_at=? WHERE file_id=? AND transcript='pending' AND tried_at=?", now, clip.file_id, clip.tried_at);
    if (!claimed.changes) continue;
    try {
      const { transcribe } = await import("./transcribe");
      const { callLanguage } = await import("./calls/captions");
      const language = await callLanguage(home.workspaceId);
      const { contentKey, withUploadFile } = await import("./storage");
      const result = await withUploadFile(await contentKey(file.id), async (path) => {
        const audio = new Blob([readFileSync(path)], { type: file.mime });
        return await transcribe(audio, file.name || "clip.webm", { language, detect: true, endpoint: { url: transcriber.url, apiKey: transcriber.apiKey, model: transcriber.model, uploadMaxBytes: transcriber.uploadMaxBytes } });
      });
      if (!result) throw new Error("file missing");
      const text = (result.segments.length ? result.segments.filter((s) => !s.hallucination && s.text.trim()).map((s) => s.text.trim()).join(" ") : result.text.trim()).slice(0, 100_000);
      await run("DELETE FROM file_texts WHERE file_id=?", file.id);
      await run("INSERT INTO file_texts(file_id,text,status) SELECT id,?,'transcript' FROM files WHERE id=?", text, file.id);
      await run("UPDATE video_clips SET transcript='done' WHERE file_id=?", file.id);
    } catch (error) {
      console.error("Transcript of a clip failed:", (error as Error)?.message || error);
      // Tried once before: it stays without a transcript.
      await run("UPDATE video_clips SET transcript=?,tried_at=? WHERE file_id=?", clip.tried_at === null ? "pending" : "failed", Date.now(), file.id);
    }
  }
  return pending.length;
}

async function round() {
  if (runtime.flowplanClipBusy) return;
  runtime.flowplanClipBusy = true;
  try {
    while (await transcribePendingClips()) {}
  } catch (error) {
    console.error("Clip transcripts failed", error);
  } finally {
    runtime.flowplanClipBusy = false;
  }
}
// A new clip waits: the round now (on the cluster's leader only).
export function kickClipWorker() {
  void import("./cluster/leader").then(({ leaderDuty }) => leaderDuty("clip-transcripts", round)).catch(() => {});
}
export function startClipWorker() {
  if (runtime.flowplanClipTimer) return;
  runtime.flowplanClipTimer = setInterval(kickClipWorker, 60_000);
  runtime.flowplanClipTimer.unref();
  kickClipWorker();
}
