// Meeting notes (#199): recording, transcription and the AI's notes of a
// "/meet" block (modules/document-model/meeting-schema.ts, modules/meetings/ui/meeting-block.tsx).
//
// The block keeps everything people read in the document; this module keeps
// the rest in `meetings` (one row per block, keyed by its meetingId):
//
//   sessions   [{ n, offsetMs, durationMs, tracks, parts, mime, by, byName, at, state }]
//              one per recording ("continue later" adds one; its segments
//              start at the offset, so the transcript grows in order)
//   status     new | recording | transcribing | summarizing | done | failed
//   audio      [{ session, track, fileId, mime }] kept audio (files of the page)
//   audio_until  when kept audio goes (workspace retention), NULL = keep
//
// Upload: the browser records each track (microphone "me", in the desktop
// app also the system sound "others") with MediaRecorder in 30-second
// pieces and sends them as they come (POST …/chunk), keeping each until the
// server confirmed it; after a lost connection it asks which pieces arrived
// (GET …/chunks) and sends the rest. "finish" puts each track together and
// starts the processing in the background: Whisper per track
// (modules/transcription/transcribe.ts), speaker names from the tracks, echoes of the call in
// the microphone dropped (modules/meetings/meeting-core.ts removeEchoes), the segments
// written into the transcript part – then the summary (at least a minute of
// audio) into the summary part, with tasks that "Meine Aufgaben" lists
// (modules/tasks/doc-tasks.ts). Afterwards the audio is deleted or kept per the
// workspace's retention.
//
// While a recording goes on, its pieces are already transcribed in windows
// (liveStep, modules/transcription/webm.ts): at the end only the last window and the summary
// are left. Whenever that does not work (no WebM, the service failed), the
// whole track is transcribed at the end as before – the pieces stay until
// the transcript is there. A track's finished transcript is kept with the
// pieces, so a retry only redoes the track that failed. Kept audio can be
// transcribed again ("retranscribe"); passages people corrected stay.
// The own microphone may come recognised (#1481, modules/meetings/meeting-recorder.ts):
// `device` at the start (its pieces are then not transcribed meanwhile),
// its words with "finish" – kept like a finished transcript of the track
// and not counted against anyone's minutes. Without them the track is
// transcribed here.
// Errors: `error` is the message people see, `error_detail` what went
// wrong for administrators (timeout, refused connection, the service's
// answer).
//
// Rights: reading the page reads the block (guests only when the page is
// shared with them); recording, processing and settings need edit rights,
// a page that is not locked, not encrypted end-to-end (the server would
// hear the audio) and a journal that is unlocked. Transcription and the AI
// follow their own switches; API tokens need "KI und Transkription"
// (modules/ai/token-access.ts).
import { errorMessage } from "@/modules/platform/error-message";
import { rm } from "node:fs/promises";
import { renameSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { staging } from "@/modules/files/staging";
import { resolve } from "node:path";
import { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { z } from "zod";
import { and, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { audit, id as newId, lockFor, one, onTransactionRollback, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { filesTable } from "@/modules/platform/db-schema/files";
import { meetingsTable } from "@/modules/platform/db-schema/meetings";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { requireMember, requirePage } from "@/modules/workspaces/permissions";
import { ensureRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { htmlJson, jsonHtml } from "@/modules/document-model/document-server";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { extractTasks, syncDocTasks } from "@/modules/tasks/doc-tasks";
import { TASK_TEXT_MAX } from "@/modules/tasks/task-text-max";
import { mayHear } from "@/modules/document-model/comment-recipients";
import { personCell, personIds } from "@/modules/database-model/person-values";
import { recordPageEdit } from "@/modules/documents/page-activity";
import { assertMinutesLeft, liveEnabled, transcriptionLimits, transcriptionQuota } from "@/modules/transcription/transcription-quota";
import { TranscribeError, transcribe, transcribeMaxBytes, transcriptionEnabled, whisperPrompt } from "@/modules/transcription/transcribe";
import type { TranscriptSegment } from "@/modules/shared/transcription";
import { webmClusters, webmHeader, webmWindow } from "@/modules/transcription/webm";
import { speakerNumbers } from "@/modules/transcription/transcript";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import { purgeFiles } from "@/modules/files/file-trash";
import { sanitizeFileName } from "@/modules/files/upload-safety";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { textLocale } from "@/modules/i18n/i18n";
import { requireTokenAi } from "@/modules/ai/token-access";
import { aiJson } from "@/modules/ai/json";
import { aiStreamResponse } from "@/modules/ai/run";
import { resolveAi } from "@/modules/ai/resolve";
import { AI_REASON_TEXT } from "@/modules/shared/features";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { database } from "@/modules/databases/database-row";
import { readableDatabase } from "@/modules/database-model/visible-fields";
import { writableFields } from "@/modules/ai/actions";
import { validateCellPatch } from "@/modules/databases/database-operations";
import { recordingRoom } from "@/modules/notebooks/notebook-audio";
import { closeStaged, releaseStaged, reserveStaged, sweepStaged } from "@/modules/files/staging-quota";
import { htmlToMarkdown } from "@/modules/import-export/markdown";
import { meetingHtml } from "../document-model/meeting-schema";
import {
  MEETING_PRESETS,
  MEETING_TRACKS,
  askPrompt,
  meetingAttendees,
  meetingBusy,
  meetingProcessing,
  audioExtension,
  MEETING_CHUNK_SECONDS,
  MEETING_MAX_SECONDS,
  MEETING_TEXT,
  MIN_SUMMARY_SECONDS,
  isEdited,
  isMeetingPreset,
  markHallucinations,
  mergeLiveWindow,
  isMeetingLanguage,
  meetingLanguage,
  meetingLanguageSchema,
  meetingPrompt,
  meetingSummarySchema,
  overlapSeconds,
  pickMeetingLanguage,
  presetPrompt,
  removeEchoes,
  segmentHash,
  segmentId,
  segmentNodes,
  speakerLabel,
  summaryNodes,
  type MeetingLanguage,
  type MeetingPreset,
  type MeetingSegment,
  type MeetingTrack,
  type Person,
} from "./meeting-core";
import { MEETING_COPY, activeMembers, documentNode, findMeeting, partOf, segmentsOf, storedPageDocument } from "./meeting-store";
import { MEETING_LANGUAGES } from "@/modules/shared/meeting-languages";
import { isOneOf } from "@/modules/shared/is-one-of";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { publishUpload, readUpload, uploadsDir } from "@/modules/platform/storage";
import { DEFAULT_RESULT_SETTINGS, RESULT_MODES, RESULT_TYPES } from "@/modules/ai/results-core";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";

// ---- Workspace settings ----

// i18n-table: 1 – [German, English] pairs
const DEFAULT_CONSENT_TEXT = [
  "Diese Besprechung wird aufgezeichnet und transkribiert. Alle Teilnehmenden wurden informiert und sind einverstanden.",
  "This meeting is recorded and transcribed. Everyone taking part has been informed and agrees.",
] as const;
const meetingSettingsSchema = z.object({
  // The default instructions of new blocks.
  instructions: z.enum(MEETING_PRESETS).default("auto"),
  prompt: z.string().max(4000).default(""),
  // What happens to the audio once the transcript is there.
  retention: z.enum(["delete", "keep", "days"]).default("delete"),
  retentionDays: z.number().int().min(1).max(3650).default(30),
  // Recording only after confirming that everyone agreed.
  consentRequired: z.boolean().default(false),
  consentText: z.string().max(2000).default(""),
  // Names, acronyms and terms of the workspace, one per line or separated
  // by commas: the speech recognition's vocabulary (whisperPrompt).
  glossary: z.string().max(2000).default(""),
  // The languages the workspace's meetings are held in (#778): empty = the
  // transcript's language among all MEETING_LANGUAGES, one = always that
  // one (and the speech recognition's language hint, unless the instance
  // sets WHISPER_LANGUAGE), several = detected among those only. Kept in
  // the order of MEETING_LANGUAGES, without duplicates.
  languages: z
    .array(meetingLanguageSchema)
    .max(MEETING_LANGUAGES.length * 2)
    .default([])
    .transform((list) => MEETING_LANGUAGES.filter((l) => list.includes(l))),
  // Results from transcripts (#1317, modules/meetings/results.ts): off by default;
  // "button" offers them on the block and on recordings, "auto" prepares
  // them after processing and tells the person in the inbox – it never
  // writes. The kinds of results offered, and where tasks go by default.
  results: z
    .object({
      mode: z.enum(RESULT_MODES).catch("off").default("off"),
      types: z
        .array(z.string())
        .max(RESULT_TYPES.length * 2)
        .default([...RESULT_TYPES])
        .transform((list) => RESULT_TYPES.filter((t) => list.includes(t))),
      taskDatabaseId: z.uuid().nullable().catch(null).default(null),
    })
    .default({ ...DEFAULT_RESULT_SETTINGS, types: [...RESULT_TYPES] }),
});
type MeetingSettings = z.infer<typeof meetingSettingsSchema>;
// What the speech recognition gets from the workspace: the glossary and,
// with exactly one meeting language, that language (WHISPER_LANGUAGE of
// the instance goes first, modules/transcription/transcribe.ts).
type WhisperHints = { prompt: string; glossary?: string; language?: MeetingLanguage };
const whisperHints = (settings: Pick<MeetingSettings, "glossary" | "languages">): WhisperHints => ({
  prompt: whisperPrompt(settings.glossary),
  glossary: settings.glossary,
  ...(settings.languages.length === 1 && { language: settings.languages[0] }),
});

export async function meetingSettings(workspaceId: string): Promise<MeetingSettings> {
  const [row] = await orm.select({ meeting_settings: workspacesTable.meeting_settings }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId)).limit(1);
  const stored = parse<z.core.util.JSONType>(row?.meeting_settings, {});
  // A language no longer offered does not throw away the other settings.
  const parsed = meetingSettingsSchema.safeParse(
    z.util.isObject(stored) && Array.isArray(stored.languages) ? { ...stored, languages: stored.languages.filter(isMeetingLanguage) } : stored,
  );
  return parsed.success ? parsed.data : meetingSettingsSchema.parse({});
}
// Members read them (the block shows the consent text); owners change them.
export async function readMeetingSettings(user: Identity, workspaceId: string) {
  await requireMember(user, workspaceId);
  const settings = await meetingSettings(workspaceId);
  return {
    ...settings,
    defaultConsentText: ct(DEFAULT_CONSENT_TEXT[0], DEFAULT_CONSENT_TEXT[1]),
    transcription: transcriptionEnabled(),
    // The instance fixes the speech recognition's language (WHISPER_LANGUAGE):
    // a single meeting language then only applies to the summary.
    transcriptionLanguageFixed: !!process.env.WHISPER_LANGUAGE?.trim(),
    // The reader's minutes this month and longest recording (#817).
    ...(transcriptionEnabled() && !user.apiScope && { transcriptionQuota: await transcriptionQuota(user) }),
  };
}
export async function saveMeetingSettings(user: Identity, workspaceId: string, input: Parameters<typeof meetingSettingsSchema.parse>[0]) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  await requireMember(user, workspaceId, "owner");
  const next = meetingSettingsSchema.parse({ ...(await meetingSettings(workspaceId)), ...((z.util.isObject(input) || Array.isArray(input)) && input) });
  await orm.update(workspacesTable).set({ meeting_settings: JSON.stringify(next) }).where(eq(workspacesTable.id, workspaceId));
  await audit(user.id, "workspace.meetings", workspaceId, JSON.stringify({ retention: next.retention, days: next.retentionDays, consent: next.consentRequired, languages: next.languages, results: next.results.mode }));
  return await readMeetingSettings(user, workspaceId);
}

// ---- Rows ----

type MeetingSession = {
  n: number;
  offsetMs: number;
  durationMs: number;
  tracks: MeetingTrack[];
  parts: Partial<Record<MeetingTrack, number>>;
  mime: string;
  by: string;
  byName: string;
  at: number;
  // "text": a transcript given as text (API, MCP) instead of audio.
  kind?: "audio" | "text";
  state: "recording" | "uploaded" | "done" | "failed";
  // Transcribed in windows while recording (the recorder asks for it and
  // the person may, #817).
  live?: boolean;
  // Tracks the recorder's device recognises itself (#1481).
  device?: MeetingTrack[];
  // The longest this recording may be for the person who records (#817).
  limitMs?: number;
  // Transcribed again from the kept audio (retranscribe); corrected
  // passages stay unless `keepEdited` is false.
  source?: "kept";
  keepEdited?: boolean;
};
type KeptAudio = { session: number; track: MeetingTrack; fileId: string; mime: string };
type MeetingRow = {
  id: string;
  workspace_id: string;
  page_id: string;
  row_id: string | null;
  created_by: string | null;
  status: string;
  error: string | null;
  error_detail: string | null;
  sessions: string;
  duration_ms: number;
  audio: string;
  audio_until: number | null;
  consent_by: string | null;
  consent_at: number | null;
  created_at: number;
  updated_at: number;
  summarized_at: number | null;
  assignees_pending?: string | null;
};
const parse = <T>(text: string | null | undefined, fallback: T): T => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};
const sessionsOf = (row: MeetingRow) => parse<MeetingSession[]>(row.sessions, []);
const audioOf = (row: MeetingRow) => parse<KeptAudio[]>(row.audio, []);
const meetingRow = async (meetingId: string): Promise<MeetingRow | undefined> => (await orm.select().from(meetingsTable).where(eq(meetingsTable.id, meetingId)).limit(1))[0];
const setMeeting = async (meetingId: string, values: Partial<typeof meetingsTable.$inferInsert>) => {
  await orm.update(meetingsTable).set(values).where(eq(meetingsTable.id, meetingId));
};
// Raw: the whole page row, read as a Page.
const pageOf = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
const filesOf = async (audio: KeptAudio[], meetingPageId: string) => {
  if (!audio.length) return [];
  const files = await orm.select({ id: filesTable.id, page_id: filesTable.page_id }).from(filesTable).where(inArray(filesTable.id, audio.map((f) => f.fileId)));
  return files.map(({ id, page_id }) => ({ id, page_id: page_id ?? meetingPageId }));
};

const trackSchema = z.enum(MEETING_TRACKS);
const PROCESSING = "Die Besprechung wird gerade verarbeitet.";
const NO_AUDIO = "Für diese Besprechung ist kein Audio mehr gespeichert.";
const BLOCK_GONE = "Der Besprechungsblock wurde aus der Seite entfernt.";
const INCOMPLETE = "Die Aufnahme ist unvollständig.";
const NO_TRANSCRIPTION = "Transkription ist auf diesem Server nicht eingerichtet.";
const CONSENT_FIRST = "Bitte bestätige zuerst, dass alle Teilnehmenden der Aufnahme zugestimmt haben.";
const tooLong = (limitMs: number) => new HttpError(413, `Die Aufnahme ist zu lang: höchstens ${Math.round(limitMs / 60_000)} Minuten je Aufnahme.`);
const uuid = z.uuid();

// ---- Access ----

// The page (and record) of a block, checked for reading or for recording.
async function target(user: Identity, pageId: string, rowId: string | null, write: boolean): Promise<Page> {
  const page = rowId ? (await requireRow(user, pageId, rowId, write)).page : await requirePage(user, pageId, write);
  await requireUnlocked(user, page);
  if (!rowId && page.kind === "database") throw new HttpError(400, "Kein Dokument.");
  if (write) {
    if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
    // The server would hear the audio and write plaintext into the page.
    if (await isEncryptedPage(page)) throw new HttpError(409, "Besprechungsnotizen sind in verschlüsselten Bereichen nicht verfügbar.");
  }
  return page;
}
// Recording, transcription and the AI: not in the demo, tokens only with
// "KI und Transkription".
async function requireMeetingCaller(user: Identity) {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  await requireTokenAi(user);
}

// The page or record document as stored; a record without one gets it.
async function storedDocument(pageId: string, rowId: string | null) {
  if (rowId) {
    // Raw: the whole record row, which ensureRowDocument takes.
    const row = await one<Row>("SELECT * FROM rows WHERE id=? AND page_id=?", rowId, pageId);
    if (!row) throw new HttpError(404, "Datensatz nicht gefunden.");
    return await ensureRowDocument(row);
  }
  const stored = await storedPageDocument(pageId);
  if (!stored) throw new HttpError(404, "Dokument nicht gefunden.");
  return stored;
}
const readDocument = async (pageId: string, rowId: string | null) => documentNode(await storedDocument(pageId, rowId));

// The meeting of a block: created on first use, after checking that the
// document holds the block. A block copied to another page or record gets
// a new id from the editor (409 MEETING_COPY).
export async function ensureMeeting(user: Identity, input: { meetingId: string; pageId: string; rowId?: string | null }) {
  const meetingId = uuid.parse(input.meetingId),
    pageId = uuid.parse(input.pageId),
    rowId = input.rowId ? uuid.parse(input.rowId) : null;
  const page = await target(user, pageId, rowId, true);
  const existing = await meetingRow(meetingId);
  if (existing) {
    if (existing.page_id !== pageId || (existing.row_id || null) !== rowId) throw new HttpError(409, MEETING_COPY);
    return { row: existing, page };
  }
  // A new meeting: not in a workspace that switched meetings off (#836);
  // meetings that exist there go on as before.
  await requireModuleIn("meetings", page.workspace_id);
  if (!findMeeting(await readDocument(pageId, rowId), meetingId)) throw new HttpError(404, "Besprechung nicht gefunden.");
  const now = Date.now();
  await orm
    .insert(meetingsTable)
    .values({ id: meetingId, workspace_id: page.workspace_id, page_id: pageId, row_id: rowId, created_by: user.id, status: "new", sessions: "[]", audio: "[]", created_at: now, updated_at: now })
    .onConflictDoNothing({ target: meetingsTable.id });
  const row = (await meetingRow(meetingId))!;
  if (row.page_id !== pageId || (row.row_id || null) !== rowId) throw new HttpError(409, MEETING_COPY);
  return { row, page };
}
// A meeting the person may read (or change).
async function meetingFor(user: Identity, meetingId: string, write: boolean) {
  const row = await meetingRow(uuid.parse(meetingId));
  if (!row) throw new HttpError(404, "Besprechung nicht gefunden.");
  const page = await target(user, row.page_id, row.row_id, write);
  return { row, page };
}

// ---- Status ----

// A block nobody recorded with yet has no row: an empty status (the editor
// asks for every block it shows). Says nothing about other blocks – any
// unknown id answers the same.
export async function meetingStatusOrNew(user: Identity, meetingId: string) {
  const id = uuid.parse(meetingId);
  if (await meetingRow(id)) return await meetingStatus(user, id);
  return {
    id,
    pageId: null,
    rowId: null,
    status: "new",
    error: null,
    errorDetail: null,
    durationMs: 0,
    sessions: [],
    audio: [],
    audioUntil: null,
    summarizedAt: null,
    pendingAssignees: [],
    resultsReady: false,
    consentAt: null,
    consentRequired: false,
    transcription: transcriptionEnabled(),
  };
}
export async function meetingStatus(user: Identity, meetingId: string, options: { content?: boolean } = {}) {
  const { row, page } = await meetingFor(user, meetingId, false);
  const settings = await meetingSettings(row.workspace_id);
  const sessions = sessionsOf(row);
  const base = {
    id: row.id,
    pageId: row.page_id,
    rowId: row.row_id,
    status: row.status,
    error: row.error,
    // What went wrong, for the instance's administrators only.
    errorDetail: user.isAdmin ? row.error_detail || null : null,
    durationMs: Number(row.duration_ms) || 0,
    sessions: sessions.map((s) => ({ n: s.n, offsetMs: s.offsetMs, durationMs: s.durationMs, tracks: s.tracks, state: s.state, by: s.by, byName: s.byName, at: s.at })),
    audio: audioOf(row).map((a) => ({ session: a.session, track: a.track, url: `/api/files/${a.fileId}`, mime: a.mime })),
    audioUntil: row.audio_until,
    summarizedAt: row.summarized_at,
    // Who the summary gave a task to and is not told yet: the block offers
    // "Zuständige benachrichtigen" (confirmMeetingAssignees).
    pendingAssignees: await pendingAssignees(row),
    // Results prepared after processing for this person (#1317, "auto").
    resultsReady: !!(await one("SELECT 1 FROM ai_result_sets WHERE source=? AND user_id=?", `meeting:${row.id}`, user.id)),
    consentAt: row.consent_at,
    consentRequired: settings.consentRequired,
    transcription: transcriptionEnabled(),
  };
  if (!options.content) return base;
  // For API clients: the summary as Markdown and the transcript as text.
  const found = findMeeting(await readDocument(page.id, row.row_id), row.id);
  const summary = found ? partOf(found.node, "meetingSummary") : null;
  const agenda = found ? partOf(found.node, "meetingAgenda") : null;
  const markdown = (node: PMNode | undefined) =>
    node
      ? htmlToMarkdown(jsonHtml({ type: "doc", content: node.content.toJSON() }), { url: (url) => (/^(https?:|mailto:|\/)/i.test(url) ? url : null), linked: () => null }).trim()
      : "";
  return {
    ...base,
    title: found ? String(found.node.attrs.title || "") : "",
    summary: markdown(summary?.node),
    agenda: markdown(agenda?.node),
    transcript: found
      ? segmentsOf(found.node).map((s) => ({
          id: s.sid,
          start: s.start,
          end: s.end,
          speaker: s.speaker,
          track: s.track,
          session: s.session,
          text: s.text,
          hallucination: !!s.hallucination,
          edited: isEdited(s),
        }))
      : [],
  };
}

type MeetingDetails = Awaited<ReturnType<typeof meetingStatus>> & {
  title: string;
  summary: string;
  agenda: string;
  transcript: { id: string; start: number; end: number; speaker: string; track: MeetingTrack; session: number; text: string; hallucination: boolean; edited: boolean }[];
};
// What the browser reads (GET /api/meetings/{id}, the settings route).
export type MeetingStatusAnswer = Awaited<ReturnType<typeof meetingStatusOrNew>>;
export type MeetingSettingsAnswer = Awaited<ReturnType<typeof readMeetingSettings>>;
// The status with the summary (Markdown), agenda and transcript.
export async function meetingDetails(user: Identity, meetingId: string): Promise<MeetingDetails> {
  const details = await meetingStatus(user, meetingId, { content: true });
  if (!("transcript" in details)) throw new Error("Meeting content missing");
  return details;
}

// ---- Recording ----

const startInput = z.object({
  meetingId: z.uuid(),
  pageId: z.uuid(),
  rowId: z.uuid().nullable().optional(),
  tracks: z.array(trackSchema).min(1).max(2),
  mime: z.string().regex(/^(audio\/[\w.+-]+|text\/plain)$/).max(100).default("audio/webm"),
  consent: z.boolean().optional(),
  // The recorder's 30-second pieces: transcribe them while recording.
  live: z.boolean().optional(),
  // Recognised on the recorder's device (#1481): the own microphone only.
  device: z.array(z.literal("me")).max(1).optional(),
});
// A new recording session ("continue later" starts another one; its times
// continue after the earlier ones).
export async function startMeetingSession(user: Identity, input: Parameters<typeof startInput.parse>[0], kind: "audio" | "text" = "audio") {
  await requireMeetingCaller(user);
  const b = startInput.parse(input);
  if (kind === "audio" && !transcriptionEnabled()) throw new HttpError(501, NO_TRANSCRIPTION);
  if (new Set(b.tracks).size !== b.tracks.length || (b.tracks.includes("mixed") && b.tracks.length > 1)) throw new HttpError(400, "Ungültige Eingabe.");
  const { page } = await ensureMeeting(user, b);
  const settings = await meetingSettings(page.workspace_id);
  if (settings.consentRequired && !b.consent) throw new HttpError(428, CONSENT_FIRST);
  // The person's minutes and longest recording; live only where allowed (#817).
  if (kind === "audio") await assertMinutesLeft(user);
  const limits = kind === "audio" ? await transcriptionLimits(user) : null;
  return await transaction(async () => {
    await lockFor(`meeting:${b.meetingId}`);
    const row = (await meetingRow(b.meetingId))!;
    if (meetingProcessing(row.status)) throw new HttpError(409, PROCESSING);
    // Sessions that never finished (closed tab) are given up.
    const sessions = sessionsOf(row).filter((s) => s.state !== "recording");
    for (const s of sessionsOf(row))
      if (s.state === "recording") {
        await staged().remove(stagingDir(row.id, s.n));
        await releaseStaged("meetings", row.id, `${s.n}/`);
      }
    const offsetMs = sessions.reduce((sum, s) => sum + (s.state === "failed" && !s.durationMs ? 0 : s.durationMs), 0);
    if (offsetMs >= MEETING_MAX_SECONDS * 1000) throw new HttpError(413, "Die Besprechung hat die Höchstlänge erreicht.");
    const n = sessions.reduce((max, s) => Math.max(max, s.n), 0) + 1;
    const live = !!b.live && kind === "audio" && !!limits?.live;
    const limitMs = limits ? limits.recordingMaxMinutes * 60_000 : undefined;
    const session: MeetingSession = {
      n,
      offsetMs,
      durationMs: 0,
      tracks: b.tracks,
      parts: {},
      mime: b.mime.split(";")[0],
      by: user.id,
      byName: user.name,
      at: Date.now(),
      kind,
      state: "recording",
      ...(live && { live: true }),
      ...(!!b.device?.length && b.tracks.includes("me") && { device: b.device }),
      ...(limitMs !== undefined && { limitMs }),
    };
    sessions.push(session);
    await setMeeting(row.id, {
      sessions: JSON.stringify(sessions),
      status: "recording",
      error: null,
      error_detail: null,
      // Without consent now, the earlier one stays.
      ...(!!b.consent && { consent_by: user.id, consent_at: Date.now() }),
      updated_at: Date.now(),
    });
    if (b.consent) await audit(user.id, "meeting.consent", page.id, row.id);
    const left = MEETING_MAX_SECONDS * 1000 - offsetMs;
    return { session: n, offsetMs, maxMs: limitMs !== undefined ? Math.min(left, limitMs) : left, chunkSeconds: MEETING_CHUNK_SECONDS, live };
  }, user);
}

// The pieces wait in modules/files/staging.ts (the data folder, or the bucket in
// cluster mode, where each piece may reach another instance):
// <meeting>/<session>/<track>/<index>, next to them the live and transcript
// state of each track.
const staged = () => staging("meetings");
const stagingDir = (meetingId: string, session: number) => `${meetingId}/${session}`;
const trackDir = (meetingId: string, session: number, track: MeetingTrack) => `${stagingDir(meetingId, session)}/${track}`;
const readStaged = async (path: string) => (await staged().get(path))?.toString("utf8") ?? "";
// A live or transcript state kept next to the pieces: "" (start again)
// when it is missing or the storage fails (logged).
const readState = async (path: string) => {
  try {
    return await readStaged(path);
  } catch (error) {
    console.error("Besprechung: Zwischenablage nicht lesbar", path, errorMessage(error) || "Unknown error");
    return "";
  }
};
export const MEETING_CHUNK_BYTES = 5 * 1024 * 1024;
const MAX_PARTS = 1000;

async function stagedParts(meetingId: string, session: number, track: MeetingTrack) {
  return (await staged().list(trackDir(meetingId, session, track)))
    .map((o) => o.name)
    .filter((name) => /^\d+$/.test(name))
    .map(Number)
    .sort((a, b) => a - b);
}
// Meetings one person records at the same time (a session not added to
// for the longest meeting plus an hour no longer counts).
const MAX_OPEN_MEETINGS = 3;
function ownSession(row: MeetingRow, user: Identity, n: number) {
  const session = sessionsOf(row).find((s) => s.n === n);
  if (!session) throw new HttpError(404, "Aufnahme nicht gefunden.");
  if (session.by !== user.id) throw new HttpError(403, "Keine Berechtigung.");
  return session;
}

// One piece of a track. Sending a piece again replaces it (a retry).
export async function storeMeetingChunk(user: Identity, meetingId: string, input: { session: number; track: string; index: number }, bytes: Uint8Array) {
  await requireMeetingCaller(user);
  const { row, page } = await meetingFor(user, meetingId, true);
  const session = ownSession(row, user, input.session);
  const track = trackSchema.parse(input.track);
  if (session.state !== "recording" || !session.tracks.includes(track)) throw new HttpError(409, "Diese Aufnahme ist bereits abgeschlossen.");
  if (!Number.isInteger(input.index) || input.index < 0 || input.index >= MAX_PARTS) throw new HttpError(400, "Ungültige Eingabe.");
  if (!bytes.length || bytes.length > MEETING_CHUNK_BYTES) throw new HttpError(413, "Anfrage zu groß.");
  // The longest recording of the person (#817): the recorder's pieces are
  // MEETING_CHUNK_SECONDS long (an uploaded file's pieces are longer, so
  // this never refuses one too early; its length is checked when it is
  // transcribed).
  if (session.limitMs && input.index * MEETING_CHUNK_SECONDS * 1000 > session.limitMs + MEETING_CHUNK_SECONDS * 1000)
    throw tooLong(session.limitMs);
  // The meeting's length, the person's open recordings and the room (the
  // audio may stay, retention): counted with everything this person has
  // staged and recorded in one step per person, so parallel pieces and
  // other instances take turns (#494).
  await reserveStaged(user, {
    kind: "meetings",
    upload: row.id,
    part: `${session.n}/${track}/${input.index}`,
    bytes: bytes.length,
    maxOpen: MAX_OPEN_MEETINGS,
    staleAfter: MEETING_MAX_SECONDS * 1000 + 60 * 60_000,
    uploadMax: transcribeMaxBytes() * session.tracks.length,
    room: () => recordingRoom(user, page),
    noRoom: "Der Speicherplatz reicht für diese Aufnahme nicht aus.",
  });
  await staged().put(`${trackDir(row.id, session.n, track)}/${input.index}`, bytes);
  if (session.live && session.mime === "audio/webm" && liveEnabled() && !session.device?.includes(track)) scheduleLive(user, row.id, session.n, track, whisperHints(await meetingSettings(row.workspace_id)));
  return { ok: true, received: (await stagedParts(row.id, session.n, track)).length };
}
// Which pieces arrived (to resume after a lost connection).
export async function meetingChunks(user: Identity, meetingId: string, n: number) {
  const { row } = await meetingFor(user, meetingId, true);
  const session = ownSession(row, user, n);
  const received: Partial<Record<MeetingTrack, number[]>> = {};
  for (const track of session.tracks) received[track] = await stagedParts(row.id, session.n, track);
  return { session: session.n, state: session.state, received };
}

// The words of the own microphone as the recorder's device heard them
// (seconds in this recording), a sentence or two each.
const deviceSegments = z
  .array(z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().trim().min(1).max(5000) }))
  .max(5000)
  .refine((list) => list.reduce((sum, s) => sum + s.text.length, 0) <= 400_000);
const finishInput = z.object({
  session: z.number().int().min(1),
  parts: z.partialRecord(trackSchema, z.number().int().min(1).max(MAX_PARTS)),
  durationMs: z.number().min(0).max(MEETING_MAX_SECONDS * 1000 + 60_000),
  // The block's language for speaker names and the summary.
  language: meetingLanguageSchema.optional(),
  transcripts: z.object({ me: deviceSegments }).optional(),
});
// The session is complete: transcription and summary run in the background.
export async function finishMeetingSession(user: Identity, meetingId: string, input: Parameters<typeof finishInput.parse>[0]) {
  await requireMeetingCaller(user);
  const b = finishInput.parse(input);
  const { row } = await meetingFor(user, meetingId, true);
  const session = ownSession(row, user, b.session);
  if (session.state !== "recording") return await meetingStatus(user, row.id);
  if (session.limitMs && b.durationMs > session.limitMs + 5_000)
    throw tooLong(session.limitMs);
  for (const track of session.tracks) {
    const want = b.parts[track];
    const have = await stagedParts(row.id, session.n, track);
    if (!want || have.length !== want || have.some((n, i) => n !== i)) throw new HttpError(400, INCOMPLETE);
  }
  if (b.transcripts && session.device?.includes("me")) {
    const limit = b.durationMs / 1000;
    const segments = b.transcripts.me.map((s) => ({ start: Math.min(s.start, limit), end: Math.min(Math.max(s.start, s.end), limit), text: s.text }));
    await staged().put(transcriptFile(row.id, session.n, "me"), Buffer.from(JSON.stringify({ segments } satisfies TrackResult)));
  }
  await transaction(async () => {
    await lockFor(`meeting:${row.id}`);
    const current = (await meetingRow(row.id))!;
    const sessions = sessionsOf(current);
    const own = sessions.find((s) => s.n === session.n)!;
    own.parts = Object.fromEntries(own.tracks.map((t) => [t, b.parts[t]!]));
    own.durationMs = Math.round(Math.min(b.durationMs, MEETING_MAX_SECONDS * 1000 - own.offsetMs));
    own.state = "uploaded";
    await closeStaged("meetings", row.id, `${session.n}/`);
    await setMeeting(row.id, {
      sessions: JSON.stringify(sessions),
      duration_ms: sessions.reduce((sum, s) => sum + (s.state === "recording" ? 0 : s.durationMs), 0),
      status: "transcribing",
      error: null,
      error_detail: null,
      updated_at: Date.now(),
    });
  }, user);
  launchProcessing(user, row.id, b.language || languageOfLocale());
  return await meetingStatus(user, row.id);
}
// Processing again after an error (staged audio is kept until it worked).
export async function retryMeeting(user: Identity, meetingId: string, language?: string) {
  await requireMeetingCaller(user);
  const { row } = await meetingFor(user, meetingId, true);
  if (running().has(row.id)) return await meetingStatus(user, row.id);
  const sessions = sessionsOf(row);
  for (const s of sessions) if (s.state === "failed") s.state = "uploaded";
  await setMeeting(row.id, { sessions: JSON.stringify(sessions), status: "transcribing", error: null, error_detail: null, updated_at: Date.now() });
  launchProcessing(user, row.id, meetingLanguage(language || languageOfLocale()));
  return await meetingStatus(user, row.id);
}
// The request's language without its region ("en-US" → "en").
const languageOfLocale = (): MeetingLanguage => meetingLanguage(textLocale(contentLocale()));

// ---- Processing ----

const runtime: typeof globalThis & { flowplanMeetingJobs?: Map<string, Promise<void>> } = globalThis;
const running = () => (runtime.flowplanMeetingJobs ??= new Map());
function launchProcessing(user: Identity, meetingId: string, language: MeetingLanguage) {
  if (running().has(meetingId)) return;
  const job = processMeeting(user, meetingId, language)
    .catch((error) => console.error("Besprechung konnte nicht verarbeitet werden:", errorMessage(error) || "Unknown error"))
    .finally(() => running().delete(meetingId));
  running().set(meetingId, job);
}
// Tests wait for the background work.
export const meetingJob = (meetingId: string) => running().get(meetingId) ?? Promise.resolve();

async function setStatus(meetingId: string, status: string, error: string | null = null, detail: string | null = null) {
  await setMeeting(meetingId, { status, error: error ? error.slice(0, 500) : null, error_detail: detail ? detail.slice(0, 1000) : null, updated_at: Date.now() });
}
// The message people see and the detail administrators see.
function failure(error: Parameters<typeof errorMessage>[0], fallback: string) {
  if (error instanceof TranscribeError) return { message: error.message, detail: error.detail };
  if (error instanceof HttpError) return { message: error.message, detail: null };
  const withCode = z.object({ code: z.string() });
  const code = withCode.safeParse(error).data?.code || z.object({ cause: withCode }).safeParse(error).data?.cause.code;
  return { message: fallback, detail: `${code ? `${code}: ` : ""}${errorMessage(error) || "Unknown error"}` };
}
async function saveSession(meetingId: string, n: number, change: (s: MeetingSession) => void) {
  await transaction(async () => {
    await lockFor(`meeting:${meetingId}`);
    const row = await meetingRow(meetingId);
    if (!row) return;
    const sessions = sessionsOf(row);
    const s = sessions.find((x) => x.n === n);
    if (s) change(s);
    const total = sessions.reduce((sum, x) => sum + (x.state === "recording" ? 0 : x.durationMs), 0);
    await setMeeting(meetingId, { sessions: JSON.stringify(sessions), duration_ms: total, updated_at: Date.now() });
  });
}

// Changes one part of the block in the stored document (as an edit of
// `actor`), then the tasks are collected and open editors get the change.
// `notify` false: tasks it gives to people are stored (My tasks) without
// telling them (the AI summary, until a person confirms).
async function editPart(actor: Identity, row: MeetingRow, partName: string, change: (meeting: PMNode, part: PMNode) => PMNode[] | null, notify = true) {
  const page = await pageOf(row.page_id);
  let publish = () => {};
  let missing = false;
  await transaction(async () => {
    const changed = await rewriteDocument(row.page_id, row.row_id, actor.id, (doc) => {
      const found = findMeeting(doc, row.id);
      const part = found && partOf(found.node, partName);
      if (!found || !part) {
        missing = true;
        return null;
      }
      const nodes = change(found.node, part.node);
      if (!nodes) return null;
      const schema = rewriteSchema();
      const from = found.pos + 1 + part.offset;
      const replacement = schema.nodes[partName].create(part.node.attrs, Fragment.fromArray(nodes));
      return new Transform(doc).replaceWith(from, from + part.node.nodeSize, replacement).doc;
    });
    if (changed) {
      publish = changed.publish;
      await syncDocTasks(actor, page, row.row_id, changed.ydoc, notify);
      await recordPageEdit(actor, row.page_id);
    }
  }, actor);
  publish();
  if (missing) throw new HttpError(404, BLOCK_GONE);
}

// One track of a session as audio: put together from its pieces, or the
// kept file when it is transcribed again.
async function trackAudio(row: MeetingRow, session: MeetingSession, track: MeetingTrack) {
  if (session.source === "kept") {
    const kept = audioOf(row).find((a) => a.session === session.n && a.track === track);
    if (!kept) throw new HttpError(409, NO_AUDIO);
    // Through the storage layer: the file may live only in the bucket.
    const data = await readUpload(kept.fileId);
    if (!data) throw new HttpError(409, NO_AUDIO);
    return new Blob([new Uint8Array(data)], { type: kept.mime });
  }
  const parts: BlobPart[] = [];
  for (let i = 0; i < (session.parts[track] || 0); i++) {
    const piece = await staged().get(`${trackDir(row.id, session.n, track)}/${i}`);
    if (!piece) throw new HttpError(409, "Die Aufnahme ist unvollständig.");
    parts.push(new Uint8Array(piece));
  }
  return new Blob(parts, { type: session.mime });
}

// ---- Transcribing while recording ----

// Per track of a session that records live: which clusters of the WebM
// its pieces hold (modules/transcription/webm.ts), up to which piece it is transcribed, up to
// which time the transcript is final, the final segments (times in the
// track) – next to the pieces, so a restart goes on from there.
type LiveState = {
  header: number;
  tick: number;
  scanned: number;
  clusters: { chunk: number; offset: number; time: number }[];
  done: number;
  until: number;
  segments: TranscriptSegment[];
  errors: number;
  failed?: string;
  // Up to which time of the track the person's minutes are counted (#817):
  // the windows overlap, the overlap counts once.
  charged?: number;
};
const liveFile = (meetingId: string, n: number, track: MeetingTrack) => `${stagingDir(meetingId, n)}/${track}.live.json`;
const transcriptFile = (meetingId: string, n: number, track: MeetingTrack) => `${stagingDir(meetingId, n)}/${track}.transcript.json`;
const liveRuntime: typeof globalThis & { flowplanMeetingLive?: Map<string, { job: Promise<void>; again: boolean }> } = globalThis;
const liveJobs = () => (liveRuntime.flowplanMeetingLive ??= new Map());

// One live job per track at a time; pieces that arrive meanwhile make it
// run once more.
function scheduleLive(user: Identity, meetingId: string, n: number, track: MeetingTrack, hints: WhisperHints) {
  const key = `${meetingId}:${n}:${track}`;
  const current = liveJobs().get(key);
  if (current) {
    current.again = true;
    return;
  }
  const entry = { again: false, job: Promise.resolve() };
  entry.job = (async () => {
    do {
      entry.again = false;
      await liveStep(user, meetingId, n, track, false, hints).catch((error) => console.error("Besprechung: Live-Transkription fehlgeschlagen", errorMessage(error) || "Unknown error"));
    } while (entry.again);
  })().finally(() => liveJobs().delete(key));
  liveJobs().set(key, entry);
}
// Tests (and the processing) wait for the live work of a meeting.
export async function meetingLiveJob(meetingId: string) {
  await Promise.all([...liveJobs()].filter(([key]) => key.startsWith(`${meetingId}:`)).map(([, entry]) => entry.job));
}

// Transcribes the window from a little before `until` to the last piece
// that arrived in order; `final` also takes the window's last segment.
// Throws only when `final` (the caller then transcribes the whole track).
async function liveStep(user: Identity, meetingId: string, n: number, track: MeetingTrack, final: boolean, hints: WhisperHints): Promise<LiveState> {
  const file = liveFile(meetingId, n, track);
  const state = parse<LiveState | null>(await readState(file), null) ?? {
    header: 0,
    tick: 0.001,
    scanned: 0,
    clusters: [],
    done: -1,
    until: 0,
    segments: [],
    errors: 0,
  };
  const save = async () => {
    await staged().put(file, Buffer.from(JSON.stringify(state)));
  };
  if (state.failed) {
    if (final) throw new Error(state.failed);
    return state;
  }
  const have = await stagedParts(meetingId, n, track);
  let last = -1;
  while (have[last + 1] === last + 1) last++;
  if (last < 0 || (!final && last <= state.done)) {
    if (final && last < 0) throw new Error("no pieces");
    return state;
  }
  const piece = async (i: number) => {
    const data = await staged().get(`${trackDir(meetingId, n, track)}/${i}`);
    if (!data) throw new Error(`piece ${i} is missing`);
    return new Uint8Array(data);
  };
  const first = await piece(0);
  if (!state.header) {
    const head = webmHeader(first);
    if (!head) {
      state.failed = "the first piece has no WebM header";
      await save();
      if (final) throw new Error(state.failed);
      return state;
    }
    state.header = head.header.length;
    state.tick = head.tick;
    state.clusters = head.clusters.map((c) => ({ chunk: 0, ...c }));
    state.scanned = 1;
  }
  for (let i = state.scanned; i <= last; i++) {
    state.clusters.push(...webmClusters(await piece(i)).map((c) => ({ chunk: i, ...c })));
    state.scanned = i + 1;
  }
  // The window starts at the last cluster at least two seconds before
  // `until` (some context for the recogniser), at first at the start.
  const before = state.clusters.filter((c) => c.chunk <= last && c.time * state.tick <= state.until - 2);
  const start = state.until > 0 && before.length ? before[before.length - 1] : { chunk: 0, offset: state.header, time: 0 };
  const pieces: Uint8Array[] = [];
  for (let i = start.chunk; i <= last; i++) pieces.push(i === 0 ? first : await piece(i));
  const offset = start.time * state.tick;
  try {
    const heard = await transcribe(webmWindow(first.subarray(0, state.header), pieces, start.offset, start.chunk === 0), `besprechung-${n}-${track}-live.webm`, {
      ...hints,
      user,
      chargedUntil: Math.max(0, (state.charged ?? 0) - offset),
      checkLength: false,
    });
    const window = (heard.segments.length ? heard.segments : heard.text ? [{ start: 0, end: heard.duration ?? 0, text: heard.text }] : []).map((s) => ({
      ...s,
      start: s.start + offset,
      end: Math.max(s.end, s.start) + offset,
    }));
    const merged = mergeLiveWindow(state.segments, state.until, window, final);
    const quiet = !window.some((s) => s.start >= state.until - 0.3);
    state.segments = merged.committed;
    state.until = merged.until;
    // Nothing said in the window: the next one need not go back further.
    const lastCluster = state.clusters.filter((c) => c.chunk <= last).at(-1);
    if (quiet && !final && lastCluster) state.until = Math.max(state.until, lastCluster.time * state.tick - 2);
    state.done = last;
    state.errors = 0;
    state.charged = Math.max(state.charged ?? 0, offset + (heard.duration ?? heard.segments.at(-1)?.end ?? 0));
  } catch (error) {
    state.errors++;
    // A service that fails again and again: the whole track at the end.
    if (state.errors >= 3) state.failed = (error instanceof TranscribeError && error.detail) || errorMessage(error) || "Unknown error";
    await save();
    if (final) throw error;
    return state;
  }
  await save();
  return state;
}

// ---- Transcribing a session ----

type TrackResult = { segments: TranscriptSegment[]; duration?: number };
// One track's transcript: kept from an earlier attempt, from the live
// windows (their last one now), or the whole track.
async function trackTranscript(actor: Identity, row: MeetingRow, session: MeetingSession, track: MeetingTrack, hints: WhisperHints): Promise<TrackResult> {
  const cached = parse<TrackResult | null>(await readState(transcriptFile(row.id, session.n, track)), null);
  if (cached && Array.isArray(cached.segments)) return cached;
  let result: TrackResult | null = null;
  if (session.live && !session.source && session.mime === "audio/webm" && liveEnabled()) {
    await meetingLiveJob(row.id);
    try {
      result = { segments: (await liveStep(actor, row.id, session.n, track, true, hints)).segments };
    } catch (error) {
      console.error("Besprechung: Live-Transkription unvollständig, die ganze Spur wird transkribiert", errorMessage(error) || "Unknown error");
    }
  }
  if (!result) {
    // What live windows counted already is not counted again (#817);
    // audio transcribed again from the kept file counts in full.
    const live = session.live && !session.source ? parse<LiveState | null>(await readState(liveFile(row.id, session.n, track)), null) : null;
    const transcript = await transcribe(await trackAudio(row, session, track), `besprechung-${session.n}-${track}.${audioExtension(session.mime)}`, {
      ...hints,
      user: actor,
      chargedUntil: live?.charged ?? 0,
      // The kept audio of an earlier recording is not refused for its length.
      checkLength: !session.source,
    });
    result = {
      // A service without segments: the text as one passage.
      segments: transcript.segments.length
        ? transcript.segments
        : transcript.text
          ? [{ start: 0, end: transcript.duration ?? session.durationMs / 1000, text: transcript.text }]
          : [],
      ...(transcript.duration !== undefined && { duration: transcript.duration }),
    };
  }
  await staged().put(transcriptFile(row.id, session.n, track), Buffer.from(JSON.stringify(result)));
  return result;
}

// The transcript of one session as meeting segments: speaker names from
// the tracks, made-up lines marked, echoes of the call in the microphone
// dropped, times after the earlier sessions.
function sessionSegments(
  session: Pick<MeetingSession, "n" | "offsetMs" | "tracks" | "byName">,
  results: Partial<Record<MeetingTrack, TranscriptSegment[]>>,
  language: MeetingLanguage,
) {
  const split = session.tracks.includes("me") && session.tracks.includes("others");
  const offset = session.offsetMs / 1000;
  let me = markHallucinations(results.me || []);
  const others = markHallucinations(results.others || []);
  let echoes = 0;
  if (split && others.length) {
    const cleaned = removeEchoes(
      others.filter((s) => !s.hallucination),
      me,
    );
    me = cleaned.kept;
    echoes = cleaned.dropped;
  }
  const byTrack: [MeetingTrack, TranscriptSegment[]][] = [
    ["me", me],
    ["others", others],
    ["mixed", markHallucinations(results.mixed || [])],
  ];
  const segments: MeetingSegment[] = [];
  for (const [track, list] of byTrack) {
    const numbers = speakerNumbers(list);
    list.forEach((s, i) =>
      segments.push({
        sid: segmentId(session.n, track, i),
        start: s.start + offset,
        end: Math.max(s.end, s.start) + offset,
        text: s.text,
        speaker: speakerLabel(track, s.speaker, numbers, { me: session.byName, language, split }),
        track,
        session: session.n,
        ...(!!s.hallucination && { hallucination: true }),
        hash: segmentHash(s.text),
      }),
    );
  }
  segments.sort((a, b) => a.start - b.start || a.end - b.end);
  return { segments, echoes };
}
// "Name: text" lines of a transcript given as text → segments (no times).
function textSegments(text: string, session: number): MeetingSegment[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 5000)
    .map((line, i) => {
      const m = /^([^:\n]{1,60}):\s+(.+)$/.exec(line);
      return { sid: segmentId(session, "mixed", i), start: 0, end: 0, text: (m ? m[2] : line).slice(0, 5000), speaker: m ? m[1].trim() : "", track: "mixed" as const, session };
    });
}

// The segments of a session replace its earlier ones in the transcript;
// with `keepEdited` passages people corrected stay, and new segments at
// their time are left out.
function replaceSessionSegments(existing: MeetingSegment[], session: number, fresh: MeetingSegment[], keepEdited: boolean) {
  const others = existing.filter((s) => s.session !== session);
  const kept = keepEdited ? existing.filter((s) => s.session === session && isEdited(s)) : [];
  const used = new Set(kept.map((s) => s.sid));
  const added = fresh
    .filter((s) => !kept.some((k) => overlapSeconds(k, s) > 0))
    .map((s) => {
      let sid = s.sid;
      while (used.has(sid)) sid += "r";
      used.add(sid);
      return { ...s, sid };
    });
  return [...others, ...kept, ...added].sort((a, b) => a.start - b.start || a.end - b.end);
}

async function processMeeting(actor: Identity, meetingId: string, language: MeetingLanguage) {
  let row = await meetingRow(meetingId);
  if (!row) return;
  const settings = await meetingSettings(row.workspace_id);
  const hints = whisperHints(settings);
  for (const session of sessionsOf(row).filter((s) => s.state === "uploaded")) {
    let segments: MeetingSegment[];
    // Uploaded files come without a length: the transcript's counts.
    let heardSeconds = 0;
    try {
      if (session.kind === "text") {
        segments = textSegments(await readStaged(`${trackDir(row.id, session.n, "mixed")}/0`), session.n);
      } else {
        const results: Partial<Record<MeetingTrack, TranscriptSegment[]>> = {};
        // One track after the other; a finished one is kept when the next fails.
        for (const track of session.tracks) {
          const transcript = await trackTranscript(actor, row, session, track, hints);
          heardSeconds = Math.max(heardSeconds, transcript.duration ?? 0, ...transcript.segments.map((s) => s.end));
          results[track] = transcript.segments;
        }
        // The language of the speaker names: the transcript's own when clear
        // (among the workspace's meeting languages).
        const spoken = Object.values(results)
          .flat()
          .filter((s) => !s!.hallucination)
          .map((s) => s!.text)
          .join(" ")
          .slice(0, 5000);
        language = pickMeetingLanguage(spoken, { fallback: language, allowed: settings.languages });
        segments = sessionSegments(session, results, language).segments;
      }
      const keepEdited = session.source === "kept" && session.keepEdited !== false;
      await editPart(actor, row, "meetingTranscript", (meeting) => {
        const next = replaceSessionSegments(segmentsOf(meeting), session.n, segments, keepEdited);
        return segmentNodes(next).map((json) => rewriteSchema().nodeFromJSON(json));
      });
    } catch (error) {
      const { message, detail } = failure(error, "Die Transkription ist fehlgeschlagen.");
      if (!(error instanceof HttpError)) console.error("Besprechung: Transkription fehlgeschlagen", detail);
      await saveSession(row.id, session.n, (s) => (s.state = "failed"));
      await setStatus(row.id, "failed", message, detail);
      return;
    }
    await keepOrDropAudio(actor, row, session, settings);
    await saveSession(row.id, session.n, (s) => {
      s.state = "done";
      delete s.source;
      delete s.keepEdited;
      if (!s.durationMs && heardSeconds) s.durationMs = Math.round(Math.min(heardSeconds * 1000, MEETING_MAX_SECONDS * 1000 - s.offsetMs));
    });
  }
  row = (await meetingRow(meetingId))!;
  // The summary: at least a minute of audio, and the AI available.
  await setStatus(row.id, "summarizing");
  try {
    const result = await writeSummary(actor, row, { language });
    await fillRecordLogged(actor, row);
    await setStatus(row.id, "done", result.note);
    // "Automatically after processing" (#1317): suggestions prepared for
    // the person who recorded – nothing is written.
    if (settings.results.mode === "auto" && !result.note) {
      const { prepareWithMeetings } = await import("@/modules/meetings/results-proposal");
      await prepareWithMeetings({ meetingSettings, meetingResultsSource }, actor, row.workspace_id, { kind: "meeting", meetingId: row.id }).catch((error) => console.warn("Results of a meeting skipped", error instanceof Error ? error.message : error));
    }
  } catch (error) {
    const { message, detail } = failure(error, "Die Zusammenfassung ist fehlgeschlagen.");
    if (!(error instanceof HttpError)) console.error("Besprechung: Zusammenfassung fehlgeschlagen", detail);
    await fillRecordLogged(actor, row);
    // The transcript is there; only the summary is missing (can be redone).
    await setStatus(row.id, "done", message, detail);
  }
}

// After a successful transcript: the audio goes (default) or is kept as a
// file of the page, deleted after the workspace's number of days.
async function keepOrDropAudio(actor: Identity, row: MeetingRow, session: MeetingSession, settings: MeetingSettings) {
  try {
    // Transcribed again from the kept audio: it is kept already.
    if (settings.retention === "delete" || session.kind === "text" || session.source === "kept") return;
    const page = await pageOf(row.page_id);
    const kept: KeptAudio[] = [];
    for (const track of session.tracks) {
      const audio = Buffer.from(await (await trackAudio(row, session, track)).arrayBuffer());
      const fid = newId();
      const dir = uploadsDir();
      mkdirSync(dir, { recursive: true });
      const final = resolve(dir, fid),
        part = `${final}.part`;
      writeFileSync(part, audio);
      try {
        await transaction(async () => {
          await enforceQuota(page.workspace_id, audio.length);
          await enforceUserStorage(actor, audio.length);
          renameSync(part, final);
          onTransactionRollback(() => {
            try {
              renameSync(final, part);
            } catch (error) {
              console.error("Besprechung: Audio konnte nach dem Rollback nicht zurückbenannt werden", row.id, fid, errorMessage(error) || "Unknown error");
            }
          });
          // Cluster mode: into the bucket before it counts (modules/platform/storage.ts).
          await publishUpload(fid);
          const name = sanitizeFileName(`${ct("Besprechung", "Meeting")}-${session.n}-${track}.${audioExtension(session.mime)}`, `besprechung.${audioExtension(session.mime)}`);
          await orm.insert(filesTable).values({ id: fid, page_id: page.id, name, mime: session.mime, size: audio.length, created_by: actor.id });
        }, actor);
        kept.push({ session: session.n, track, fileId: fid, mime: session.mime });
      } catch (error) {
        // No room (or the file could not be stored): the transcript stays, the audio goes.
        if (!(error instanceof HttpError)) console.error("Besprechung: Audio konnte nicht behalten werden", row.id, session.n, track, errorMessage(error) || "Unknown error");
        if (existsSync(part)) await rm(part, { force: true });
      }
    }
    if (!kept.length) return;
    await transaction(async () => {
      await lockFor(`meeting:${row.id}`);
      const current = (await meetingRow(row.id))!;
      const audio = [...audioOf(current).filter((a) => a.session !== session.n), ...kept];
      const until = settings.retention === "days" ? Date.now() + settings.retentionDays * 86_400_000 : null;
      await setMeeting(row.id, { audio: JSON.stringify(audio), audio_until: until, updated_at: Date.now() });
    });
  } finally {
    await staged().remove(stagingDir(row.id, session.n));
    await releaseStaged("meetings", row.id, `${session.n}/`);
    // The meeting's folder once no session is staged any more.
    const left = await staged()
      .walk(row.id)
      .catch((error) => {
        console.error("Besprechung: Zwischenablage nicht lesbar", row.id, errorMessage(error) || "Unknown error");
        return [1];
      });
    if (!left.length) await staged().remove(row.id);
  }
}

// ---- Summary ----

const MAX_PROMPT_TRANSCRIPT = 180_000;
// What the model reads of the transcript: without what the recogniser
// made up, and of a long one the first part that fits the prompt.
function promptSegments(segments: MeetingSegment[]) {
  let size = 0;
  return segments.filter((s) => !s.hallucination).filter((s) => (size += s.text.length + 40) <= MAX_PROMPT_TRANSCRIPT);
}
const agendaText = (meeting: PMNode) => {
  const part = partOf(meeting, "meetingAgenda");
  return part ? part.node.textBetween(0, part.node.content.size, "\n", " ").trim() : "";
};
async function readers(page: Page, rowId: string | null): Promise<Person[]> {
  const people = await activeMembers(page.workspace_id);
  const out: Person[] = [];
  // Only who may read the page (and the record) becomes an owner.
  for (const p of people) if (await mayHear(p.id, page, rowId)) out.push(p);
  return out;
}
// The day the meeting took place: the block's date, else when it was made.
export const meetingDay = (meeting: PMNode, row: Pick<MeetingRow, "created_at">) => {
  const date = String(meeting.attrs.date || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date(Number(row.created_at) || Date.now()).toISOString().slice(0, 10);
};

// Writes the summary part from the transcript and the notes as they are
// now (people may add to them after the meeting); with fewer
// than MIN_SUMMARY_SECONDS of audio it says so instead. `instructions`
// overrides the block's own (re-generating with other instructions).
async function writeSummary(actor: Identity, row: MeetingRow, options: { language: MeetingLanguage; instructions?: MeetingPreset; prompt?: string }) {
  const page = await pageOf(row.page_id);
  const found = findMeeting(await readDocument(row.page_id, row.row_id), row.id);
  if (!found) throw new HttpError(404, BLOCK_GONE);
  // What the recogniser made up is no part of the meeting.
  const segments = segmentsOf(found.node).filter((s) => !s.hallucination);
  const sessions = sessionsOf(row);
  const textOnly = sessions.length > 0 && sessions.every((s) => s.kind === "text");
  const spoken = segments.map((s) => s.text).join(" ");
  // The transcript's language among the workspace's meeting languages
  // (#778), else the block's or the interface's.
  const language = pickMeetingLanguage(spoken.slice(0, 5000), { fallback: options.language, allowed: (await meetingSettings(row.workspace_id)).languages });
  const labels = MEETING_TEXT[language];
  const say = async (text: string) => {
    await editPart(actor, row, "meetingSummary", () => [rewriteSchema().nodeFromJSON({ type: "paragraph", content: [{ type: "text", text }] })]);
    await setMeeting(row.id, { assignees_pending: null });
    return { note: text };
  };
  if (!segments.length) return await say(labels.noSpeech);
  if (!textOnly && (Number(row.duration_ms) || 0) < MIN_SUMMARY_SECONDS * 1000) return await say(labels.tooShort);
  const ai = await resolveAi(actor, "summarize", { workspaceId: page.workspace_id });
  if (!ai.ok) return { note: AI_REASON_TEXT[ai.reason][0] };
  const used = promptSegments(segments);
  const instructions = options.instructions ?? (isMeetingPreset(found.node.attrs.instructions) ? found.node.attrs.instructions : "auto");
  const custom = options.prompt ?? String(found.node.attrs.prompt || "");
  const attendees = meetingAttendees(found.node.attrs.attendees)
    .map((a) => a.name.trim())
    .filter(Boolean);
  await setStatus(row.id, "summarizing");
  const summary = await aiJson(
    actor,
    "summarize",
    meetingPrompt({
      segments: used,
      agenda: agendaText(found.node),
      title: String(found.node.attrs.title || ""),
      date: String(found.node.attrs.date || ""),
      attendees,
      language,
      instructions: presetPrompt(instructions, custom),
      // Relative dates ("next Friday") count from the meeting's day (#1317).
      today: meetingDay(found.node, row),
    }),
    meetingSummarySchema,
    { workspaceId: page.workspace_id, pageId: page.id, rowId: row.row_id },
  );
  const { nodes } = summaryNodes(summary, used, { language, members: await readers(page, row.row_id) });
  // What the model wrote (and the transcript it read) chooses who gets a
  // task: they are not told until a person confirms (confirmMeetingAssignees).
  await editPart(actor, row, "meetingSummary", () => nodes.map((json) => rewriteSchema().nodeFromJSON(json)), false);
  const pending = await untoldAssignees(actor, row, summaryTasks(nodes));
  await setMeeting(row.id, { summarized_at: Date.now(), assignees_pending: pending.length ? JSON.stringify(pending) : null });
  return { note: null };
}

// ---- Telling the people the summary gave a task to ----

type SummaryTask = ReturnType<typeof extractTasks>[number];
const summaryTasks = (content: Parameters<typeof extractTasks>[0]["content"]) => extractTasks({ type: "doc", content });
// The stored task of the meeting's document given to `uid`.
const sameTask = (row: MeetingRow, uid: string, task: SummaryTask) =>
  and(
    eq(docTasksTable.page_id, row.page_id),
    eq(docTasksTable.row_id, row.row_id || ""),
    eq(docTasksTable.assignee, uid),
    eq(docTasksTable.text, task.text.slice(0, TASK_TEXT_MAX)),
  );
// The open tasks of the summary per person (not the one acting), whose
// task nobody has told them about yet (doc_tasks.assigned_at unset – a
// task they were told about already keeps its time).
async function untoldAssignees(actor: Identity, row: MeetingRow, tasks: SummaryTask[]) {
  const out: string[] = [];
  for (const task of tasks) {
    if (task.checked) continue;
    for (const uid of task.assignees) {
      if (uid === actor.id || out.includes(uid)) continue;
      const [stored] = await orm.select({ assigned_at: docTasksTable.assigned_at }).from(docTasksTable).where(sameTask(row, uid, task)).limit(1);
      if (stored && (stored.assigned_at === null || stored.assigned_at === undefined)) out.push(uid);
    }
  }
  return out;
}
const pendingIds = (row: MeetingRow) => parse<z.core.util.JSONType[]>(row.assignees_pending, []).filter((v): v is string => z.util.getParsedType(v) === "string");
async function pendingAssignees(row: MeetingRow) {
  const ids = pendingIds(row);
  if (!ids.length) return [];
  const people = await orm.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, ids));
  return ids.flatMap((uid) => people.filter((p) => p.id === uid).map((p) => ({ id: p.id, name: p.name })));
}

const assigneesInput = z.object({ notify: z.boolean() });
// "Zuständige benachrichtigen" below the summary: a person (never an API
// token or an agent acting on what it read) tells the people the summary
// gave a task to – those whose task is still open in the summary as it is
// now, who may still read the page and were not told since. `notify`
// false: nobody is told, the offer goes away.
export async function confirmMeetingAssignees(user: Identity, meetingId: string, input: Parameters<typeof assigneesInput.parse>[0]) {
  if (user.apiScope) throw new HttpError(403, "Das kann nur eine Person in K-Note bestätigen.");
  const b = assigneesInput.parse(input ?? {});
  const { row, page } = await meetingFor(user, meetingId, true);
  let told = 0;
  await transaction(async () => {
    await lockFor(`meeting:${row.id}`);
    const current = (await meetingRow(row.id))!;
    const pending = new Set(pendingIds(current));
    await setMeeting(row.id, { assignees_pending: null });
    if (!b.notify || !pending.size) return;
    const found = findMeeting(await readDocument(row.page_id, row.row_id), row.id);
    const part = found && partOf(found.node, "meetingSummary");
    if (!part) return;
    const tasks = summaryTasks(part.node.content.toJSON() || []);
    const untold = new Set(await untoldAssignees(user, current, tasks));
    const now = Date.now();
    for (const uid of pending) {
      if (!untold.has(uid) || !(await mayHear(uid, page, row.row_id))) continue;
      const theirs = tasks.filter((t) => !t.checked && t.assignees.includes(uid));
      for (const task of theirs)
        await orm
          .update(docTasksTable)
          .set({ assigned_at: now })
          .where(and(sameTask(row, uid, task), isNull(docTasksTable.assigned_at)));
      const title = page.title || "Ohne Titel";
      const body =
        theirs.length === 1
          ? `${user.name} hat dir eine Aufgabe in „${title}“ gegeben: ${theirs[0].text.slice(0, 120)}`
          : `${user.name} hat dir ${theirs.length} Aufgaben in „${title}“ gegeben: ${theirs.map((t) => t.text.slice(0, 60)).join("; ").slice(0, 240)}`;
      await orm.insert(notificationsTable).values({ id: newId(), user_id: uid, body, page_id: page.id, row_id: row.row_id, kind: "mention" });
      told++;
    }
  }, user);
  return { ...(await meetingStatus(user, row.id)), told };
}

// ---- Results (#1317, modules/meetings/results.ts) ----

type SummaryEntry = { text: string; assignee: string | null; due: string | null; reason: string | null; sid: string | null; start: number | null };
const DECISION_HEADINGS = new Set(Object.values(MEETING_TEXT).map((labels) => labels.decisions.toLowerCase()));
// A summary line's own words (without its source chips and its owner) and
// its first source.
function summaryLine(paragraph: PMNode | null | undefined) {
  let text = "",
    assignee: string | null = null,
    sid: string | null = null,
    start: number | null = null;
  paragraph?.forEach((node) => {
    if (node.isText) text += node.text || "";
    else if (node.type.name === "mention") assignee ||= String(node.attrs.userId || "") || null;
    else if (node.type.name === "meetingCite" && !sid) {
      sid = String(node.attrs.sid || "") || null;
      const at = Number(node.attrs.start);
      start = node.attrs.start !== null && node.attrs.start !== undefined && Number.isFinite(at) ? at : null;
    }
  });
  return { text: text.replace(/\s+/g, " ").trim(), assignee, sid, start };
}
// What the results of a meeting block are made from: its transcript, the
// tasks and decisions its summary has already (they are offered as they
// are – no second task list) and the day it took place. As the person:
// they must be able to change the page, and the AI to read it.
export async function meetingResultsSource(user: Identity, meetingId: string) {
  const { row, page } = await meetingFor(user, meetingId, true);
  const found = findMeeting(await readDocument(page.id, row.row_id), row.id);
  if (!found) throw new HttpError(404, "Der Besprechungsblock wurde aus der Seite entfernt.");
  const segments = segmentsOf(found.node).filter((s) => !s.hallucination);
  const summary = partOf(found.node, "meetingSummary")?.node;
  const tasks: SummaryEntry[] = [];
  const decisions: SummaryEntry[] = [];
  let section = "";
  summary?.forEach((node) => {
    if (node.type.name === "heading") {
      if (Number(node.attrs.level) <= 3) section = DECISION_HEADINGS.has(node.textContent.trim().toLowerCase()) ? "decisions" : "";
      return;
    }
    if (node.type.name === "taskList")
      node.forEach((item) => {
        if (item.attrs.checked) return;
        const line = summaryLine(item.firstChild);
        if (line.text) tasks.push({ ...line, due: /^\d{4}-\d{2}-\d{2}$/.test(String(item.attrs.due || "")) ? String(item.attrs.due) : null, reason: null });
      });
    if (node.type.name === "bulletList" && section === "decisions")
      node.forEach((item) => {
        const line = summaryLine(item.firstChild);
        let reason: string | null = null;
        item.forEach((child) => {
          if (child.type.name === "bulletList" && !reason) reason = child.firstChild?.textContent.trim() || null;
        });
        if (line.text) decisions.push({ ...line, assignee: null, due: null, reason });
      });
  });
  const agenda = partOf(found.node, "meetingAgenda")?.node;
  return {
    meetingId: row.id,
    page,
    rowId: row.row_id,
    ownerId: row.created_by,
    title: String(found.node.attrs.title || "") || page.title,
    date: meetingDay(found.node, row),
    segments,
    notes: agenda ? agenda.textBetween(0, agenda.content.size, "\n", " ").trim() : "",
    summarized: !!summary && (tasks.length > 0 || decisions.length > 0 || summary.textContent.trim().length > 0),
    tasks,
    decisions,
    pendingAssignees: pendingIds(row).length > 0,
  };
}
// Tasks of the summary that went into a database instead (results): they
// leave the summary's task list – one list of tasks, not two – and a line
// says where they are now. The earlier summary stays in the versions.
export async function moveSummaryTasks(user: Identity, meetingId: string, texts: string[], note: string) {
  const { row } = await meetingFor(user, meetingId, true);
  const gone = new Set(texts.map((t) => t.replace(/\s+/g, " ").trim().toLowerCase()));
  if (!gone.size) return;
  await editPart(user, row, "meetingSummary", (_meeting, part) => {
    const schema = rewriteSchema();
    const out: PMNode[] = [];
    let moved = false;
    part.forEach((node) => {
      if (node.type.name !== "taskList") {
        out.push(node);
        return;
      }
      const kept: PMNode[] = [];
      node.forEach((item) => {
        if (gone.has(summaryLine(item.firstChild).text.toLowerCase())) moved = true;
        else kept.push(item);
      });
      if (kept.length) out.push(node.type.create(node.attrs, Fragment.fromArray(kept)));
      if (kept.length !== node.childCount) out.push(schema.nodeFromJSON({ type: "paragraph", content: [{ type: "text", text: note }] }));
    });
    return moved ? out : null;
  });
}

const regenerateInput = z.object({
  instructions: z.enum(MEETING_PRESETS).optional(),
  prompt: z.string().max(4000).optional(),
  language: meetingLanguageSchema.optional(),
});
// The summary again (other instructions), without transcribing again.
export async function regenerateSummary(user: Identity, meetingId: string, input: Parameters<typeof regenerateInput.parse>[0]) {
  await requireMeetingCaller(user);
  const b = regenerateInput.parse(input ?? {});
  const { row } = await meetingFor(user, meetingId, true);
  if (meetingBusy(row.status)) throw new HttpError(409, PROCESSING);
  const ai = await resolveAi(user, "summarize", { workspaceId: row.workspace_id });
  if (!ai.ok) throw new HttpError(ai.reason === "no-provider" ? 409 : 403, AI_REASON_TEXT[ai.reason][0]);
  try {
    const result = await writeSummary(user, row, { language: meetingLanguage(b.language || languageOfLocale()), instructions: b.instructions, prompt: b.prompt });
    await setStatus(row.id, "done", result.note);
  } catch (error) {
    await setStatus(row.id, "done", error instanceof HttpError ? error.message : "Die Zusammenfassung ist fehlgeschlagen.");
    throw error;
  }
  return await meetingStatus(user, row.id);
}

// Transcribes the kept audio again (another model, a better glossary) and
// writes the summary anew; the earlier summary stays in the page's
// versions. Passages people corrected stay (and new segments at their time
// are left out) unless `force`. `dryRun` only counts them, so the editor
// can ask first ("N corrected passages").
const retranscribeInput = z.object({
  force: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  language: meetingLanguageSchema.optional(),
});
export async function retranscribeMeeting(user: Identity, meetingId: string, input: Parameters<typeof retranscribeInput.parse>[0]) {
  await requireMeetingCaller(user);
  const b = retranscribeInput.parse(input ?? {});
  const { row, page } = await meetingFor(user, meetingId, true);
  if (!transcriptionEnabled()) throw new HttpError(501, NO_TRANSCRIPTION);
  if (running().has(row.id) || meetingBusy(row.status)) throw new HttpError(409, PROCESSING);
  const kept = audioOf(row);
  const redo = sessionsOf(row).filter((s) => s.kind !== "text" && s.state === "done" && s.tracks.every((t) => kept.some((a) => a.session === s.n && a.track === t)));
  if (!redo.length) throw new HttpError(409, NO_AUDIO);
  const found = findMeeting(await readDocument(page.id, row.row_id), row.id);
  if (!found) throw new HttpError(404, BLOCK_GONE);
  const numbers = new Set(redo.map((s) => s.n));
  const edited = segmentsOf(found.node).filter((s) => numbers.has(s.session) && isEdited(s)).length;
  if (b.dryRun) return { ...(await meetingStatus(user, row.id)), edited, keepsEdited: !b.force, started: false };
  await transaction(async () => {
    await lockFor(`meeting:${row.id}`);
    const current = (await meetingRow(row.id))!;
    if (meetingBusy(current.status)) throw new HttpError(409, PROCESSING);
    const sessions = sessionsOf(current);
    for (const s of sessions)
      if (numbers.has(s.n)) {
        s.state = "uploaded";
        s.source = "kept";
        s.keepEdited = !b.force;
      }
    await setMeeting(row.id, { sessions: JSON.stringify(sessions), status: "transcribing", error: null, error_detail: null, updated_at: Date.now() });
    await audit(user.id, "meeting.retranscribe", page.id, row.id);
  }, user);
  // Nothing from an earlier attempt counts.
  for (const n of numbers) for (const track of MEETING_TRACKS) await staged().removeObject(transcriptFile(row.id, n, track));
  launchProcessing(user, row.id, meetingLanguage(b.language || languageOfLocale()));
  return { ...(await meetingStatus(user, row.id)), edited, keepsEdited: !b.force, started: true };
}

// "Frag diese Besprechung": a question about this block's transcript and
// agenda, answered as a text stream (like /api/ai/ask) with [S12] for the
// segments it relies on.
const askInput = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(20_000) })).max(20).default([]),
});
export async function askMeeting(user: Identity, meetingId: string, input: Parameters<typeof askInput.parse>[0], signal: AbortSignal) {
  await requireMeetingCaller(user);
  const b = askInput.parse(input);
  const { row, page } = await meetingFor(user, meetingId, false);
  const found = findMeeting(await readDocument(page.id, row.row_id), row.id);
  if (!found) throw new HttpError(404, "Besprechung nicht gefunden.");
  const used = promptSegments(segmentsOf(found.node));
  const prompt = askPrompt({
    segments: used,
    agenda: agendaText(found.node),
    title: String(found.node.attrs.title || ""),
    date: String(found.node.attrs.date || ""),
    question: b.question,
    history: b.history,
  });
  const response = await aiStreamResponse(user, "ask", prompt, { workspaceId: page.workspace_id, pageId: page.id, rowId: row.row_id, signal });
  // S-numbers → segment ids, so the answer's chips can open the passage.
  response.headers.set("X-Flowplan-Segments", Buffer.from(JSON.stringify(used.map((s) => s.sid))).toString("base64"));
  return response;
}

// ---- Record properties (a meeting inside a record of a database) ----

const NAMES = {
  date: /^(datum|date|termin|when|wann)$/i,
  attendees: /(teilnehm|attendee|participant|personen|people)/i,
  duration: /(dauer|duration|länge|length|minuten|minutes)/i,
  status: /^status$/i,
};
const DONE = /^(erledigt|done|abgeschlossen|completed|fertig|protokolliert|transkribiert)$/i;
// Date, attendees (person), duration (minutes) and status of the record,
// when the database has such properties the person may change.
async function fillRecordProperties(actor: Identity, row: MeetingRow) {
  if (!row.row_id) return;
  const page = await pageOf(row.page_id);
  const [record] = await orm
    .select({ id: rowsTable.id, version: rowsTable.version, cells: rowsTable.cells })
    .from(rowsTable)
    .where(and(eq(rowsTable.id, row.row_id), eq(rowsTable.page_id, page.id)))
    .limit(1);
  if (!record) return;
  const found = findMeeting(await readDocument(page.id, row.row_id), row.id);
  if (!found) return;
  const fields: Field[] = (await readableDatabase(actor, page, await database(page.id))).fields;
  const writable = new Set((await writableFields(actor, page)).map((f) => f.id));
  const usable = fields.filter((f) => writable.has(f.id));
  const cells = parse<Row["cells"]>(record.cells, {});
  const empty = (value: Row["cells"][string]) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  const patch: Record<string, string | number | string[]> = {};
  const date = String(found.node.attrs.date || "") || new Date(Number(row.created_at)).toISOString().slice(0, 10);
  const dateField = usable.find((f) => f.type === "date" && NAMES.date.test(f.name.trim())) || usable.find((f) => f.type === "date");
  if (dateField && empty(cells[dateField.id])) patch[dateField.id] = date;
  const people = meetingAttendees(found.node.attrs.attendees)
    .map((a) => a.id)
    .filter((v): v is string => z.util.getParsedType(v) === "string" && !!v);
  const attendeeField = usable.find((f) => f.type === "person" && NAMES.attendees.test(f.name));
  // The attendees who are members: all of them with "Mehrere Personen"
  // (#895), else the first one.
  if (attendeeField && people.length && empty(cells[attendeeField.id])) {
    const members: string[] = [];
    for (const uid of personIds(people))
      if (
        (await orm.select({ user_id: membersTable.user_id }).from(membersTable).where(and(eq(membersTable.workspace_id, page.workspace_id), eq(membersTable.user_id, uid))).limit(1))
          .length
      )
        members.push(uid);
    if (members.length) patch[attendeeField.id] = personCell(attendeeField, members);
  }
  const durationField = usable.find((f) => f.type === "number" && NAMES.duration.test(f.name));
  if (durationField) patch[durationField.id] = Math.max(1, Math.round((Number(row.duration_ms) || 0) / 60_000));
  const statusField = usable.find((f) => f.type === "select" && NAMES.status.test(f.name.trim()));
  const doneOption = statusField?.options?.find((o) => DONE.test(o.trim()));
  if (statusField && doneOption) patch[statusField.id] = doneOption;
  if (!Object.keys(patch).length) return;
  // Each property on its own: one that does not take the value is left out.
  const valid: Row["cells"] = {};
  for (const [key, value] of Object.entries(patch))
    try {
      Object.assign(valid, await validateCellPatch(actor, page, fields, { [key]: value }));
    } catch (error) {
      // A property that does not take the value is left out; anything else fails.
      if (!(error instanceof HttpError) && !(error instanceof z.ZodError)) throw error;
    }
  if (!Object.keys(valid).length) return;
  await registeredCommandRunner()(actor, { action: "row.update", pageId: page.id, rowId: record.id, version: record.version, cells: valid });
}
// After the transcript: a failure here leaves the meeting's status as it is.
const fillRecordLogged = (actor: Identity, row: MeetingRow) =>
  fillRecordProperties(actor, row).catch((failed) => console.error("Besprechung: Eigenschaften des Eintrags nicht gefüllt", row.id, errorMessage(failed) || "Unknown error"));

// ---- Audio retention ----

// Kept audio past its date, and pieces of recordings nobody finished.
export async function sweepMeetingAudio(now = Date.now()) {
  const due: MeetingRow[] = await orm.select().from(meetingsTable).where(and(isNotNull(meetingsTable.audio_until), lte(meetingsTable.audio_until, now)));
  for (const row of due) {
    const files = audioOf(row);
    const existing = await filesOf(files, row.page_id);
    await transaction(async () => {
      await purgeFiles(existing);
      await setMeeting(row.id, { audio: "[]", audio_until: null, updated_at: now });
    });
  }
  // Staged pieces older than a week (the browser keeps its own copy).
  const folders = await staged()
    .folders("")
    .catch((error) => {
      console.error("Besprechung: Zwischenablage nicht lesbar", errorMessage(error) || "Unknown error");
      return [];
    });
  for (const folder of folders)
    if (now - folder.at > 7 * 86_400_000 && !running().has(folder.name)) {
      await staged().remove(folder.name);
      await releaseStaged("meetings", folder.name);
    }
  await sweepStaged("meetings", now - 7 * 86_400_000);
  return due.length;
}
// Removes the kept audio of a meeting now (the block's settings).
export async function deleteMeetingAudio(user: Identity, meetingId: string) {
  const { row } = await meetingFor(user, meetingId, true);
  const files = audioOf(row);
  const existing = await filesOf(files, row.page_id);
  await transaction(async () => {
    await purgeFiles(existing);
    await setMeeting(row.id, { audio: "[]", audio_until: null, updated_at: Date.now() });
    await audit(user.id, "meeting.audio.delete", row.page_id, row.id);
  }, user);
  return await meetingStatus(user, row.id);
}

// The hourly sweep: on the leader only (one replica, process 1 of a host),
// and not while the instance is read-only for a move or restore (#896).
// Returns the first round (tests).
export function startMeetingWorker() {
  const timers: typeof globalThis & { flowplanMeetingTimer?: ReturnType<typeof setInterval> } = globalThis;
  if (timers.flowplanMeetingTimer) return;
  const tick = async () => {
    try {
      await leaderDuty("meeting-audio", async () => {
        if (await workersPaused()) return;
        await sweepMeetingAudio();
      });
    } catch (error) {
      console.error("Besprechungsaudio konnte nicht aufgeräumt werden", error);
    }
  };
  timers.flowplanMeetingTimer = setInterval(tick, 60 * 60_000);
  timers.flowplanMeetingTimer.unref();
  return tick();
}

// ---- API: a meeting from uploaded audio (POST /api/meetings, MCP) ----

export type MeetingUpload = {
  title?: string;
  pageId?: string;
  databaseId?: string;
  attendees?: string[];
  instructions?: string;
  prompt?: string;
  date?: string;
  consent?: boolean;
  language?: string;
  // Audio per track ("mixed": one file with everyone), or a transcript as text.
  audio?: Partial<Record<MeetingTrack, { data: Uint8Array; mime: string; name: string; durationMs?: number }>>;
  transcript?: string;
};

// Creates the block (at the end of a page, or as a new record of a
// database with the block as its document), stores the audio as one
// session and starts the processing. Answers with the meeting's id and
// where to ask for its status.
export async function createMeetingFromUpload(user: Identity, input: MeetingUpload) {
  await requireMeetingCaller(user);
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const tracks = Object.keys(input.audio || {}).filter((t): t is MeetingTrack => isOneOf(MEETING_TRACKS, t) && !!input.audio?.[t]);
  const text = input.transcript?.trim() || "";
  if (!tracks.length && !text) throw new HttpError(400, "Keine Aufnahme.");
  if (tracks.length && text) throw new HttpError(400, "Entweder Audio oder ein Transkript.");
  if (tracks.length && !transcriptionEnabled()) throw new HttpError(501, NO_TRANSCRIPTION);
  if (tracks.includes("mixed") && tracks.length > 1) throw new HttpError(400, "Ungültige Eingabe.");
  if (!!input.pageId === !!input.databaseId) throw new HttpError(400, "Bitte genau eine Seite oder Datenbank angeben.");
  const mimes = new Set(tracks.map((t) => input.audio![t]!.mime));
  if (mimes.size > 1) throw new HttpError(400, "Alle Spuren brauchen dasselbe Format.");
  for (const t of tracks) if (input.audio![t]!.data.length > transcribeMaxBytes()) throw new HttpError(413, "Die Aufnahme ist zu lang.");
  // Minutes used up this month (#817): refused before anything is created.
  if (tracks.length) await assertMinutesLeft(user);
  const title = (input.title || "").trim().slice(0, 300) || ct(MEETING_TEXT.de.title, MEETING_TEXT.en.title);
  const date = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : new Date().toISOString().slice(0, 10);
  const meetingId = newId();
  const instructions = isMeetingPreset(input.instructions) ? input.instructions : undefined;
  let pageId: string, rowId: string | null = null;
  const pageOrDb = await requirePage(user, uuid.parse(input.pageId || input.databaseId), true);
  // Not in a workspace that switched meetings off (#836).
  await requireModuleIn("meetings", pageOrDb.workspace_id);
  const settings = await meetingSettings(pageOrDb.workspace_id);
  if (settings.consentRequired && !input.consent) throw new HttpError(428, CONSENT_FIRST);
  const team = await activeMembers(pageOrDb.workspace_id);
  const attendees = (input.attendees || [])
    .map((a) => a.trim())
    .filter(Boolean)
    .slice(0, 100)
    .map((a) => {
      const wanted = a.toLowerCase();
      const member = team.find((m) => m.id === a || m.email.toLowerCase() === wanted || m.name.toLowerCase() === wanted);
      return member ? { id: member.id, name: member.name } : { name: a.slice(0, 200) };
    });
  const html = meetingHtml({ meetingId, title, date, attendees, instructions: instructions || settings.instructions, prompt: input.prompt ?? (instructions ? "" : settings.prompt) });
  if (input.pageId) {
    const page = await target(user, pageOrDb.id, null, true);
    if (page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
    const { appendHtmlToPage } = await import("@/modules/documents/append-html");
    await appendHtmlToPage(user, { pageId: page.id, html });
    pageId = page.id;
  } else {
    if (pageOrDb.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
    await requireUnlocked(user, pageOrDb);
    if (await isEncryptedPage(pageOrDb)) throw new HttpError(409, "Besprechungsnotizen sind in verschlüsselten Bereichen nicht verfügbar.");
    const fields = (await database(pageOrDb.id)).fields;
    const titleField = fields[0];
    const created = await registeredCommandRunner()(user, { action: "row.create", pageId: pageOrDb.id, cells: titleField ? { [titleField.id]: title } : {} });
    rowId = z.object({ id: z.string() }).parse(created).id;
    pageId = pageOrDb.id;
    const blockNode = rewriteSchema().nodeFromJSON(htmlJson(html)).child(0);
    // Raw: the whole record row, which ensureRowDocument takes.
    const record = await one<Row>("SELECT * FROM rows WHERE id=?", rowId);
    if (!record) throw new HttpError(404, "Datensatz nicht gefunden.");
    await ensureRowDocument(record);
    await transaction(async () => {
      const changed = await rewriteDocument(pageId, rowId, user.id, (doc) => {
        const empty = doc.childCount === 1 && doc.firstChild!.type.name === "paragraph" && !doc.firstChild!.content.size;
        return doc.type.create(doc.attrs, empty ? Fragment.from(blockNode) : doc.content.append(Fragment.from(blockNode)), doc.marks);
      });
      if (changed) {
        const page = await pageOf(pageId);
        await syncDocTasks(user, page, rowId, changed.ydoc);
        changed.publish();
      }
    }, user);
  }
  const started = await startMeetingSession(
    user,
    { meetingId, pageId, rowId, tracks: tracks.length ? tracks : ["mixed"], mime: tracks.length ? [...mimes][0] : "text/plain", consent: input.consent },
    tracks.length ? "audio" : "text",
  );
  const parts: Partial<Record<MeetingTrack, number>> = {};
  if (tracks.length)
    for (const t of tracks) {
      await staged().put(`${trackDir(meetingId, started.session, t)}/0`, input.audio![t]!.data);
      parts[t] = 1;
    }
  else {
    await staged().put(`${trackDir(meetingId, started.session, "mixed")}/0`, Buffer.from(text.slice(0, 400_000)));
    parts.mixed = 1;
  }
  const durationMs = tracks.length ? Math.max(...tracks.map((t) => input.audio![t]!.durationMs || 0)) : 0;
  await finishMeetingSession(user, meetingId, {
    session: started.session,
    parts,
    // Unknown length (no player on the server): the transcript's end counts.
    durationMs,
    language: isMeetingLanguage(input.language) ? input.language : undefined,
  });
  return { id: meetingId, pageId, rowId, status: "transcribing", statusUrl: `/api/meetings/${meetingId}` };
}
