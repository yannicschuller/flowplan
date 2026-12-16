// Voice rooms and video clips (calls package, schema 187): a channel can be
// a voice room – its call always open, never announced, its people listed
// under the channel (modules/chat/chat-rules.ts, modules/chat/chat.ts, modules/chat/chat-calls.ts);
// a clip is an uploaded video with the rights and the quota of its page or
// conversation, registered by who uploaded it, transcribed only by a local
// Whisper and never in an encrypted space (modules/calls/clips.ts); the recorder's
// format, file name and picture-in-picture (modules/files/clip-media.ts).
import { parsedJson } from "../modules/shared/json-value";
import { z } from "zod";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tcpAddress } from "./helpers/tcp-address";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clips-"));
delete process.env.CALLS_WHISPER_URL;
delete process.env.WHISPER_URL;
const { id, one, run, db, migrateVoiceRoomsAndClips, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const clips = await import("../modules/calls/clips");
const media = await import("../modules/files/clip-media");
const rules = await import("../modules/chat/chat-rules");
const { acceptUpload } = await import("../modules/databases/upload-request");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const { setUserLimits, userBytes } = await import("../modules/admin/user-limits");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => z.record(z.string(), parsedJson.optional()).parse(await api.command(as, input));
const status = async <Result>(fn: () => Result) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return z.looseObject({ status: z.number().optional() }).parse(e).status ?? (z.instanceof(Error).parse(e).name === "ZodError" ? 400 : String(e));
  }
};
const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat", "calls"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const general = async (as: Identity) => (await chat.listChannels(as, wid)).channels.find((c) => c.general && c.spaceId === team)!;

const fields = (entries: Record<string, string>) => {
  const map = new Map(Object.entries(entries));
  return { get: (n: string) => map.get(n), has: (n: string) => map.has(n) };
};
let counter = 0;
async function upload(as: Identity, target: Record<string, string>, name = "Clip.webm", type = "video/webm", size = 2000) {
  const path = join(process.env.FLOWPLAN_DATA_DIR!, `incoming-${++counter}`);
  // A WebM header, then filler: what the browser's recorder sends.
  const content = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(size - 4, counter % 250)]);
  writeFileSync(path, content);
  return z.looseObject({ id: z.string(), url: z.string() }).parse(await acceptUpload(as, fields(target), { name, type, path, size, head: content.subarray(0, 64) }));
}

// ---- Schema ----

test("schema 187: chat_channels.voice and video_clips", () => {
  assert.ok(SCHEMA_VERSION >= 187);
  const d = db();
  const columns = (table: string) => z.array(z.looseObject({ name: z.string() })).parse(d.prepare(`PRAGMA table_info(${table})`).all()).map((c) => c.name);
  assert.ok(columns("chat_channels").includes("voice"));
  assert.deepEqual(columns("video_clips").sort(), ["created_at", "created_by", "file_id", "seconds", "source", "transcript", "tried_at"]);
  // Running it again changes nothing.
  assert.doesNotThrow(() => migrateVoiceRoomsAndClips(d));
});

// ---- Voice rooms ----

test("the rules of a voice room: one click in, starting follows the call rule, never announced", () => {
  const voice = rules.channelRules({ voice: 1 });
  const plain = rules.channelRules({});
  assert.equal(voice.voice, true);
  assert.equal(plain.voice, false);
  const member = { base: true, editor: false, admin: false };
  const reader = { base: false, editor: false, admin: false };
  assert.equal(rules.mayEnterVoiceRoom(voice, member, false), true);
  assert.equal(rules.mayEnterVoiceRoom(plain, member, false), false, "not a voice room");
  // Nobody in it: starting its call follows the call rule …
  assert.equal(rules.mayEnterVoiceRoom(rules.channelRules({ voice: 1, call_rule: "editors" }), member, false), false);
  assert.equal(rules.mayEnterVoiceRoom(rules.channelRules({ voice: 1, call_rule: "none" }), { base: true, editor: true, admin: true }, false), false);
  assert.equal(rules.mayEnterVoiceRoom(voice, reader, false), false);
  // … joining a running one does not.
  assert.equal(rules.mayEnterVoiceRoom(rules.channelRules({ voice: 1, call_rule: "none" }), reader, true), true);
  assert.equal(rules.announcesCall(voice), false);
  assert.equal(rules.announcesCall(plain), true);
});

test("a channel becomes a voice room on creation and in its settings; its call is never announced", async () => {
  const room = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "lounge", voice: true }));
  const listed = async (as: Identity) => (await chat.listChannels(as, wid)).channels.find((c) => c.id === room.id)!;
  assert.equal((await listed(vera)).rules.voice, true);
  assert.deepEqual((await listed(vera)).voicePeople, []);
  // A channel admin switches it off and on; an editor who is no admin may not.
  const other = createdResult(await act(olga, { action: "chat.channel.create", spaceId: team, name: "plaudern" }));
  assert.equal((await chat.listChannels(ed, wid)).channels.find((c) => c.id === other.id)!.rules.voice, false);
  assert.equal(await status(() => act(ed, { action: "chat.channel.update", channelId: other.id, voice: true })), 403);
  await act(olga, { action: "chat.channel.update", channelId: other.id, voice: true });
  assert.equal((await chat.listChannels(ed, wid)).channels.find((c) => c.id === other.id)!.rules.voice, true);
  await act(olga, { action: "chat.channel.update", channelId: other.id, voice: false });
  assert.equal((await chat.listChannels(ed, wid)).channels.find((c) => c.id === other.id)!.rules.voice, false);
  // People in its call are listed under it (in the order they joined) –
  // gone again when the call ends; the room stays.
  const callId = id();
  await run("INSERT INTO calls(id,workspace_id,context_kind,context_id,started_by,started_at) VALUES(?,?,'channel',?,?,?)", callId, wid, room.id, ed.id, Date.now());
  await run("INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at) VALUES(?,?,?,?,?)", callId, vera.id, "c1", 2, Date.now());
  await run("INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at) VALUES(?,?,?,?,?)", callId, ed.id, "c2", 1, Date.now());
  assert.deepEqual((await listed(olga)).voicePeople, [
    { id: ed.id, name: "Ed" },
    { id: vera.id, name: "Vera" },
  ]);
  // Ed is in it: announcing its call is refused – no message, nobody rung.
  assert.equal(await status(() => act(ed, { action: "chat.send", channelId: room.id, text: "Kommt rein", call: true })), 409);
  assert.notEqual(localizedMessage(chat.CHAT_TEXTS.voiceAnnounce, "en"), chat.CHAT_TEXTS.voiceAnnounce);
  // The text chat stays.
  assert.equal(await status(() => act(vera, { action: "chat.send", channelId: room.id, text: "Bin gleich da" })), 200);
  await run("DELETE FROM calls WHERE id=?", callId);
  assert.deepEqual((await listed(olga)).voicePeople, []);
  assert.equal((await listed(olga)).rules.voice, true);
});

// ---- Clips ----

test("recorder: WebM where the browser makes it, MP4 on Safari; the file name; the camera in the corner", () => {
  const chrome = new Set(["video/webm;codecs=vp9,opus", "video/webm", "video/mp4"]);
  const safari = new Set(["video/mp4"]);
  assert.equal(media.pickClipType((t) => chrome.has(t)), "video/webm;codecs=vp9,opus");
  assert.equal(media.pickClipType((t) => safari.has(t)), "video/mp4");
  assert.equal(media.pickClipType(() => false), "");
  assert.equal(media.pickClipType(() => {
    throw new Error("old browser");
  }), "");
  assert.equal(media.clipExtension("video/mp4;codecs=avc1"), "mp4");
  assert.equal(media.clipExtension("video/webm;codecs=vp8,opus"), "webm");
  assert.equal(media.clipBaseType("video/webm;codecs=vp8,opus"), "video/webm");
  assert.equal(media.clipFileName(new Date(2026, 11, 7, 9, 5), "video/mp4"), "Clip 2026-12-07 09-05.mp4");
  assert.deepEqual(media.pipRect({ width: 1920, height: 1080 }, { width: 1280, height: 720 }), { x: 1920 - 480 - 22, y: 1080 - 270 - 22, width: 480, height: 270 });
  // A camera without a size yet: 4:3.
  assert.equal(media.pipRect({ width: 1000, height: 1000 }, { width: 0, height: 0 }).height, 188);
  assert.deepEqual(media.compositeSize({ width: 3840, height: 2160 }), { width: 1920, height: 1080 });
  assert.deepEqual(media.compositeSize({ width: 1279, height: 721 }), { width: 1280, height: 722 });
  assert.equal(media.clipTime(65), "1:05");
  assert.equal(media.clipLeft(290), 10);
  assert.equal(media.CLIP_MAX_SECONDS, 300);
  assert.deepEqual([...media.CLIP_SPEEDS], [1, 1.25, 1.5, 2]);
});

test("a transcript only with a local service, never in an encrypted space or without the AI", () => {
  assert.equal(clips.clipTranscriptPlan({ local: true, encrypted: false, aiOff: false }), "pending");
  assert.equal(clips.clipTranscriptPlan({ local: false, encrypted: false, aiOff: false }), "none");
  assert.equal(clips.clipTranscriptPlan({ local: true, encrypted: true, aiOff: false }), "none");
  assert.equal(clips.clipTranscriptPlan({ local: true, encrypted: false, aiOff: true }), "none");
  assert.equal(clips.clipSecondsAllowed(300), true);
  assert.equal(clips.clipSecondsAllowed(304), true);
  assert.equal(clips.clipSecondsAllowed(400), false);
  assert.equal(clips.clipSecondsAllowed(Number.NaN), false);
});

test("a clip in a conversation: the uploader registers it, the conversation's readers see it; nothing is sent without a local Whisper", async () => {
  const g = await general(ed);
  const file = await upload(ed, { purpose: "chat", channelId: g.id });
  assert.equal(await status(() => clips.registerClip(vera, { fileId: file.id, seconds: 12, source: "camera" })), 404, "not sent yet: only Ed reads it");
  assert.equal(await status(() => clips.registerClip(ed, { fileId: file.id, seconds: 900, source: "camera" })), 400);
  const view = await clips.registerClip(ed, { fileId: file.id, seconds: 12.4, source: "both" });
  assert.deepEqual(view, { fileId: file.id, seconds: 12, source: "both", transcript: "none", text: null });
  // Once: again answers the same.
  assert.equal((await clips.registerClip(ed, { fileId: file.id, seconds: 30, source: "camera" })).seconds, 12);
  const sent = z.looseObject({ message: z.looseObject({ attachments: z.array(z.looseObject({ id: z.string(), clip: z.literal(true).optional() })) }) }).parse(await act(ed, { action: "chat.send", channelId: g.id, text: "", attachments: [file.id] })).message;
  assert.deepEqual(sent.attachments.map((a) => [a.id, a.clip]), [[file.id, true]]);
  assert.equal((await clips.clipInfo(vera, file.id)).transcript, "none");
  // Someone else's video, or no video at all, is no clip.
  const text = await upload(ed, { purpose: "chat", channelId: g.id }, "notiz.txt", "text/plain");
  assert.equal(await status(() => clips.registerClip(ed, { fileId: text.id, seconds: 3, source: "camera" })), 400);
  const veras = await upload(vera, { purpose: "chat", channelId: g.id });
  await act(vera, { action: "chat.send", channelId: g.id, text: "Von mir", attachments: [veras.id] });
  assert.equal(await status(() => clips.registerClip(ed, { fileId: veras.id, seconds: 3, source: "camera" })), 403);
  assert.notEqual(localizedMessage(clips.CLIP_TEXTS.notOwn, "en"), clips.CLIP_TEXTS.notOwn);
});

test("a clip counts towards the workspace's quota and the person's storage, and is refused over them", async () => {
  const g = await general(ed);
  const bytes = await workspaceBytes(wid);
  const mine = await userBytes(ed.id);
  await upload(ed, { purpose: "chat", channelId: g.id }, "Clip.webm", "video/webm", 5000);
  assert.equal(await workspaceBytes(wid), bytes + 5000);
  assert.equal(await userBytes(ed.id), mine + 5000);
  // The person's storage full: refused.
  await setUserLimits(ed.id, { storageMb: 1 });
  assert.equal(await status(() => upload(ed, { purpose: "chat", channelId: g.id }, "Clip.webm", "video/webm", 1024 * 1024)), 413);
  await setUserLimits(ed.id, {});
  // The workspace's quota full: refused.
  await run("UPDATE workspaces SET quota_mb=1 WHERE id=?", wid);
  assert.equal(await status(() => upload(ed, { purpose: "chat", channelId: g.id }, "Clip.webm", "video/webm", 1024 * 1024)), 413);
  await run("UPDATE workspaces SET quota_mb=NULL WHERE id=?", wid);
});

// A local Whisper (CALLS_WHISPER_URL): the clip goes there, the transcript
// comes back into file_texts, the player and the searches show it.
let server: Server | null = null;
after(() => server?.close());
// The round the registration kicked, or one of our own: until it is done.
async function settled(fileId: string) {
  await clips.transcribePendingClips();
  await clips.clipRoundDone();
  const row = await one<{ transcript: string }>("SELECT transcript FROM video_clips WHERE file_id=?", fileId);
  if (row?.transcript === "pending") throw new Error("the transcript did not come");
  return row?.transcript;
}

test("with a local Whisper: the transcript in the background, findable in the chat and on the page", async () => {
  const seen: string[] = [];
  server = createServer((req, res) => {
    let size = 0;
    req.on("data", (chunk: Buffer) => (size += chunk.length));
    req.on("end", () => {
      seen.push(`${req.method} ${req.url} ${size > 1000}`);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ text: "Hier zeige ich das neue Dashboard", segments: [{ start: 0, end: 3, text: "Hier zeige ich das neue Dashboard" }] }));
    });
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", () => done()));
  const port = tcpAddress(server.address()).port;
  process.env.CALLS_WHISPER_URL = `http://127.0.0.1:${port}`;
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["ai"] });
  try {
    const g = await general(ed);
    const file = await upload(ed, { purpose: "chat", channelId: g.id });
    assert.equal((await clips.registerClip(ed, { fileId: file.id, seconds: 3, source: "camera" })).transcript, "pending");
    await act(ed, { action: "chat.send", channelId: g.id, text: "Schau mal", attachments: [file.id] });
    await settled(file.id);
    assert.deepEqual(seen, ["POST /v1/audio/transcriptions true"], "once, though the registration kicked a round too");
    const view = await clips.clipInfo(vera, file.id);
    assert.equal(view.transcript, "done");
    assert.equal(view.text, "Hier zeige ich das neue Dashboard");
    // The chat's search finds the message by its clip's words.
    const found = await chat.searchChat(vera, wid, "neue dashboard");
    assert.ok(found.results.some((r) => r.channelId === g.id));
    // On a page: the page's file, its transcript searchable with the page.
    const page = createdResult(await act(ed, { action: "page.create", workspaceId: wid, spaceId: team, title: "Demo" }));
    const onPage = await upload(ed, { pageId: page.id });
    await clips.registerClip(ed, { fileId: onPage.id, seconds: 4, source: "screen" });
    await settled(onPage.id);
    assert.equal((await clips.clipInfo(vera, onPage.id)).text, "Hier zeige ich das neue Dashboard");
    assert.equal((await one<{ status: string }>("SELECT status FROM file_texts WHERE file_id=?", onPage.id))?.status, "transcript");
    assert.ok(await one("SELECT 1 x FROM search_dirty WHERE page_id=? AND row_id=?", page.id, `f:${onPage.id}`), "the page is indexed again");
    // An encrypted space: nothing goes to the service.
    const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" })).id;
    const secret = createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: vault, title: "Geheim" }));
    const encrypted = await upload(olga, { pageId: secret.id });
    await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
    assert.equal((await clips.registerClip(olga, { fileId: encrypted.id, seconds: 4, source: "camera" })).transcript, "none");
    await clips.transcribePendingClips();
    assert.equal(seen.length, 2);
  } finally {
    delete process.env.CALLS_WHISPER_URL;
  }
});
