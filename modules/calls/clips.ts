// Video clips (calls package, like Slack's clips): a short video recorded in
// the browser – the camera, the screen or both (the camera as a small
// picture over the screen) – in the chat's composer or as a page block
// ("/Clip"). Up to CLIP_MAX_SECONDS, with a preview before it is sent.
//
//   The file   is an ordinary upload (POST /api/upload): a page's file
//              (the page's rights) or a conversation's (purpose "chat",
//              modules/chat/chat-files.ts: the conversation's rights). So it counts
//              towards the person's and the workspace's storage like any
//              upload (modules/admin/user-limits.ts, modules/admin/instance-ops.ts) and goes
//              with its page, message or conversation. WebM or MP4,
//              whatever the browser's MediaRecorder makes (Safari: MP4).
//   The clip   is registered after the upload (POST /api/clips, schema 187
//              video_clips): its length, what was recorded and the state of
//              its transcript. Only who uploaded the file registers it,
//              only a video, only once.
//   Transcript only with a local Whisper: the calls' speech recognition set
//              to "local" (modules/shared/call-transcription.ts: CALLS_WHISPER_URL,
//              or the instance's WHISPER_URL without a key) – never an
//              external service: with "external", "off" or nothing set up
//              a clip gets no transcript and nothing is sent anywhere.
//              Never in an end-to-end encrypted space (the server must not
//              read it there), and not where the workspace has the AI
//              switched off (as for the calls' transcripts). The worker
//              below sends the file to the service in the background; the
//              text goes into file_texts (status "transcript"), which makes
//              a page's clip findable in the search (modules/search/search-index.ts)
//              and a chat clip in the chat's search (modules/chat/chat.ts
//              searchChat). The player shows it below the video
//              (modules/files/ui/clip-player.tsx, GET /api/clips/<file id>).
import { errorMessage } from "@/modules/platform/error-message";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, isNull } from "drizzle-orm";
import { all, run } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { videoClipsTable } from "@/modules/platform/db-schema/video-clips";
import { fileTextsTable } from "@/modules/files/db-schema/file-texts";
import { pendingClips } from "./calls-indexes";
import type { Identity } from "@/modules/shared/types";

import { CLIP_MAX_SECONDS, CLIP_SOURCES, type ClipSource, type ClipTranscriptState, type ClipView } from "@/modules/files/clips-shared";

export { CLIP_MAX_SECONDS, CLIP_SOURCES };
export type { ClipSource, ClipTranscriptState, ClipView };

// English in modules/i18n/i18n-errors.ts.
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
  const { instanceSettings } = await import("@/modules/instance/instance-settings");
  const { callTranscriber } = await import("@/modules/shared/call-transcription");
  const transcriber = callTranscriber((await instanceSettings()).callTranscription);
  return transcriber?.kind === "local" ? transcriber : null;
}

type FileRow = Pick<typeof filesTable.$inferSelect, keyof typeof FILE_COLUMNS>;
type ClipRow = { file_id: string; seconds: number; source: string; transcript: string };
const FILE_COLUMNS = {
  id: filesTable.id,
  page_id: filesTable.page_id,
  chat_channel_id: filesTable.chat_channel_id,
  created_by: filesTable.created_by,
  mime: filesTable.mime,
  name: filesTable.name,
  deleted_at: filesTable.deleted_at,
};
const fileOf = async (id: string): Promise<FileRow | undefined> => (await orm.select(FILE_COLUMNS).from(filesTable).where(eq(filesTable.id, id)).limit(1))[0];
const clipOf = async (fileId: string): Promise<ClipRow | undefined> =>
  (
    await orm
      .select({ file_id: videoClipsTable.file_id, seconds: videoClipsTable.seconds, source: videoClipsTable.source, transcript: videoClipsTable.transcript })
      .from(videoClipsTable)
      .where(eq(videoClipsTable.file_id, fileId))
      .limit(1)
  )[0];

// Where the file lives: its workspace and whether its space is encrypted.
async function fileHome(file: FileRow): Promise<{ workspaceId: string | null; encrypted: boolean } | null> {
  const { encryptedSpace } = await import("@/modules/auth/e2ee-server");
  if (file.page_id) {
    const [page] = await orm
      .select({ workspace_id: pagesTable.workspace_id, space_id: pagesTable.space_id })
      .from(pagesTable)
      .where(eq(pagesTable.id, file.page_id))
      .limit(1);
    return page ? { workspaceId: page.workspace_id, encrypted: !!(await encryptedSpace(page.space_id)) } : null;
  }
  if (file.chat_channel_id) {
    const [channel] = await orm
      .select({ workspace_id: chatChannelsTable.workspace_id, space_id: chatChannelsTable.space_id })
      .from(chatChannelsTable)
      .where(eq(chatChannelsTable.id, file.chat_channel_id))
      .limit(1);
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
export async function registerClip(user: Identity, input: Parameters<typeof registerInput.parse>[0]): Promise<ClipView> {
  const b = registerInput.parse(input);
  if (!clipSecondsAllowed(b.seconds)) throw new HttpError(400, CLIP_TEXTS.tooLong);
  const { readableFile } = await import("@/modules/files/file-access");
  await readableFile(user, b.fileId);
  const file = await fileOf(b.fileId);
  if (!file || file.deleted_at) throw new HttpError(404, CLIP_TEXTS.notFound);
  if (file.created_by !== user.id) throw new HttpError(403, CLIP_TEXTS.notOwn);
  if (!(file.mime || "").toLowerCase().startsWith("video/")) throw new HttpError(400, CLIP_TEXTS.notVideo);
  const known = await clipOf(file.id);
  if (!known) {
    const home = await fileHome(file);
    if (!home) throw new HttpError(404, CLIP_TEXTS.notFound);
    const { moduleOffIn } = await import("@/modules/feature-modules/workspace-modules");
    const plan = clipTranscriptPlan({ local: !!(await clipTranscriber()), encrypted: home.encrypted, aiOff: await moduleOffIn("ai", home.workspaceId) });
    await orm
      .insert(videoClipsTable)
      .values({ file_id: file.id, seconds: Math.round(Math.min(b.seconds, CLIP_MAX_SECONDS)), source: b.source, transcript: plan, created_by: user.id, created_at: Date.now() })
      .onConflictDoNothing();
    if (plan === "pending") kickClipWorker();
  }
  return (await clipView(file.id))!;
}

async function clipView(fileId: string): Promise<ClipView | null> {
  const row = await clipOf(fileId);
  if (!row) return null;
  const state = row.transcript === "pending" || row.transcript === "done" || row.transcript === "failed" ? row.transcript : "none";
  const text = state === "done" ? ((await orm.select({ text: fileTextsTable.text }).from(fileTextsTable).where(eq(fileTextsTable.file_id, fileId)).limit(1))[0]?.text ?? "") : null;
  return { fileId, seconds: Number(row.seconds), source: CLIP_SOURCES.find((source) => source === row.source) ?? "camera", transcript: state, text };
}

// GET /api/clips/<file id>: the clip as whoever may read the file sees it.
export async function clipInfo(user: Identity, fileId: string): Promise<ClipView> {
  const { readableFile } = await import("@/modules/files/file-access");
  await readableFile(user, z.uuid().parse(fileId));
  const view = await clipView(fileId);
  if (!view) throw new HttpError(404, CLIP_TEXTS.notFound);
  return view;
}

// Which of these files are clips (a conversation's attachments, modules/chat/chat-messages.ts).
export async function clipIds(fileIds: string[]) {
  if (!fileIds.length) return new Set<string>();
  const { sql: dialect } = await import("@/modules/platform/db");
  // Raw: the ids as one JSON parameter (sql.jsonValues()), not one per id.
  return new Set((await all<{ file_id: string }>(`SELECT file_id FROM video_clips WHERE file_id IN ${dialect.jsonValues()}`, JSON.stringify(fileIds))).map((r) => r.file_id));
}

// ---- The transcripts, in the background ----

const RETRY_MS = 10 * 60_000;
const runtime: typeof globalThis & { flowplanClipTimer?: ReturnType<typeof setInterval>; flowplanClipBusy?: boolean; flowplanClipRound?: Promise<void> } = globalThis;

// One round: the waiting clips, one after the other. Without the local
// service (switched off meanwhile) they get no transcript; a failure is
// tried again once after RETRY_MS, then the clip stays without one.
export async function transcribePendingClips(limit = 3, now = Date.now()) {
  // Raw: LIMIT is the caller's number (Drizzle drops a negative one).
  const pending = await all<ClipRow & { tried_at: number | null }>(
    "SELECT * FROM video_clips WHERE transcript='pending' AND (tried_at IS NULL OR tried_at<?) ORDER BY created_at LIMIT ?",
    now - RETRY_MS,
    limit,
  );
  if (!pending.length) return 0;
  const transcriber = await clipTranscriber();
  for (const clip of pending) {
    if (!transcriber) {
      await orm.update(videoClipsTable).set({ transcript: "none" }).where(and(eq(videoClipsTable.file_id, clip.file_id), pendingClips()));
      continue;
    }
    const file = await fileOf(clip.file_id);
    const home = file && !file.deleted_at ? await fileHome(file) : null;
    if (!file || !home || home.encrypted) {
      await orm.update(videoClipsTable).set({ transcript: "none" }).where(and(eq(videoClipsTable.file_id, clip.file_id), pendingClips()));
      continue;
    }
    // Claimed for this round (another instance's or a kicked round skips it).
    // Claimed only when nobody else took it meanwhile ("IS ?" is SQLite-only).
    const claimed =
      clip.tried_at === null
        ? await changes(orm.update(videoClipsTable).set({ tried_at: now }).where(and(eq(videoClipsTable.file_id, clip.file_id), pendingClips(), isNull(videoClipsTable.tried_at))))
        : await changes(orm.update(videoClipsTable).set({ tried_at: now }).where(and(eq(videoClipsTable.file_id, clip.file_id), pendingClips(), eq(videoClipsTable.tried_at, clip.tried_at))));
    if (!claimed) continue;
    try {
      const { transcribe } = await import("@/modules/transcription/transcribe");
      const { callLanguage } = await import("./captions");
      const language = home.workspaceId ? await callLanguage(home.workspaceId) : undefined;
      const { contentKey, withUploadFile } = await import("@/modules/platform/storage");
      const result = await withUploadFile(await contentKey(file.id), async (path) => {
        const audio = new Blob([readFileSync(path)], { type: String(file.mime) });
        return await transcribe(audio, file.name || "clip.webm", { language, detect: true, endpoint: { url: transcriber.url, apiKey: transcriber.apiKey, model: transcriber.model, uploadMaxBytes: transcriber.uploadMaxBytes } });
      });
      if (!result) throw new Error("file missing");
      const text = (result.segments.length ? result.segments.filter((s) => !s.hallucination && s.text.trim()).map((s) => s.text.trim()).join(" ") : result.text.trim()).slice(0, 100_000);
      await orm.delete(fileTextsTable).where(eq(fileTextsTable.file_id, file.id));
      // Raw: INSERT … SELECT of some columns (Drizzle's insert().select() takes every column).
      await run("INSERT INTO file_texts(file_id,text,status) SELECT id,?,'transcript' FROM files WHERE id=?", text, file.id);
      await orm.update(videoClipsTable).set({ transcript: "done" }).where(eq(videoClipsTable.file_id, file.id));
    } catch (error) {
      console.error("Transcript of a clip failed:", errorMessage(error) || "Unknown error");
      // Tried once before: it stays without a transcript.
      await orm
        .update(videoClipsTable)
        .set({ transcript: clip.tried_at === null ? "pending" : "failed", tried_at: Date.now() })
        .where(eq(videoClipsTable.file_id, file.id));
    }
  }
  return pending.length;
}

async function round() {
  if (runtime.flowplanClipBusy) return;
  runtime.flowplanClipBusy = true;
  const { promise, resolve } = Promise.withResolvers<void>();
  runtime.flowplanClipRound = promise;
  try {
    while (await transcribePendingClips()) {}
  } catch (error) {
    console.error("Clip transcripts failed", error);
  } finally {
    runtime.flowplanClipBusy = false;
    resolve();
  }
}
export const clipRoundDone = () => runtime.flowplanClipRound ?? Promise.resolve();
// A new clip waits: the round now (on the cluster's leader only).
export function kickClipWorker() {
  import("@/modules/platform/cluster/leader")
    .then(({ leaderDuty }) => leaderDuty("clip-transcripts", round))
    .catch(() => console.error("Failed to start clip transcription"));
}
export function startClipWorker() {
  if (runtime.flowplanClipTimer) return;
  runtime.flowplanClipTimer = setInterval(kickClipWorker, 60_000);
  runtime.flowplanClipTimer.unref();
  kickClipWorker();
}
