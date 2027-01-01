// A voice note turned into text as a job (lib/transcribe-job.ts): the page's
// own client against both routes and a transcription service that takes its
// time. The words come although the request ended long before, cancelling
// frees the service, and a lost job is asked for once more.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-transcribe-job-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.WHISPER_CONCURRENCY = "1";
const { inRequestScope } = await import("./helpers/next-request");
const { cookieName } = await import("../lib/auth");
const { run, one, all, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { personJobs } = await import("../lib/background-jobs");
const { transcribeRecording } = await import("../lib/transcribe-client");
const { staging } = await import("../lib/staging");
const { discardTranscribeUpload, storeTranscribeChunk } = await import("../lib/transcribe");
const main = await import("../app/api/[...path]/handler");
const long = await import("../app/api/transcribe/[...path]/handler");

// The service answers when the test says so; `gone`: given up by Flowplan.
const waiting: { res: ServerResponse; gone: boolean }[] = [];
const server = createServer((req, res) => {
  req.resume();
  const entry = { res, gone: false };
  res.on("close", () => (entry.gone = !res.writableFinished));
  req.on("end", () => waiting.push(entry));
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
process.env.WHISPER_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
server.unref();
const say = (entry: { res: ServerResponse }, text: string) => entry.res.setHeader("Content-Type", "application/json").end(JSON.stringify({ text, duration: 2, segments: [{ start: 0, end: 2, text }] }));
const until = async (check: () => boolean | Promise<boolean>) => {
  for (const end = Date.now() + 15_000; !(await check()); ) {
    if (Date.now() > end) assert.fail("took too long");
    await new Promise((done) => setTimeout(done, 20));
  }
};

const user = id(),
  session = randomBytes(16).toString("hex");
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user, user, "Ben", "ben@example.test");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(session).digest("hex"), user, "[]", Date.now() + 3600_000);
const workspace = await createWorkspace(user, "Team");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspace))!.id;
const pageId = await createPage(workspace, space, user, "Notes");

// The browser's requests reach the routes; `before` may answer instead.
let before: (path: string, init?: RequestInit) => Response | null | Promise<Response | null> = () => null;
const asked: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
  if (!String(input).startsWith("/api/")) return realFetch(input, init);
  init.signal?.throwIfAborted();
  const url = new URL(input, process.env.APP_URL);
  asked.push(`${init.method ?? "GET"} ${url.pathname}`);
  const instead = await before(url.pathname, init);
  if (instead) return instead;
  const headers: Record<string, string> = { ...(init.headers as object), cookie: `${cookieName}=${session}`, origin: process.env.APP_URL! };
  let body: Uint8Array | undefined;
  if (init.body) {
    const sent = new Response(init.body);
    body = new Uint8Array(await sent.arrayBuffer());
    headers["content-type"] ??= headers["Content-Type"] ?? sent.headers.get("content-type")!;
    headers["content-length"] = String(body.length);
  }
  const req = new Request(url, { method: init.method, signal: init.signal, headers, body: body as BodyInit });
  const path = url.pathname.slice("/api/".length).split("/");
  const handler = path[0] === "transcribe" && path.length > 1 ? long : main;
  const params = Promise.resolve({ path: handler === long ? path.slice(1) : path });
  const { value } = await inRequestScope(req, async () => (req.method === "GET" ? handler.GET(req, { params }) : handler.POST(req, { params })) as Promise<Response>);
  return value;
}) as typeof fetch;
after(() => void (globalThis.fetch = realFetch));
beforeEach(() => {
  waiting.length = asked.length = 0;
  before = () => null;
});
const note = (bytes = 4000) => new File([new Uint8Array(bytes)], "note.webm", { type: "audio/webm" });

test("the request answers at once, and the words come when they are there", async () => {
  const words = transcribeRecording(note(), pageId, { seconds: 2 });
  await until(() => waiting.length === 1);
  // The request is over, the service still at work.
  assert.equal(asked[0], "POST /api/transcribe");
  await until(() => asked.includes("GET /api/transcribe/job"));
  // Only the page shows it, not the app's list of running jobs.
  assert.deepEqual(await personJobs({ id: user }), []);
  // The connection is lost for a moment, then a proxy has no server behind it.
  let troubles = 0;
  before = (path) => {
    if (path !== "/api/transcribe/job" || troubles++ > 1) return null;
    if (troubles === 1) throw new TypeError("network");
    return new Response("<h1>502</h1>", { status: 502 });
  };
  say(waiting[0], "Milk and bread.");
  const data = await words;
  assert.equal(data.text, "Milk and bread.");
  assert.deepEqual(data.segments.map((s) => s.text), ["Milk and bread."]);
  assert.ok(troubles > 2);
});

test("a long recording: how far it has gone up, then the same", async () => {
  const shares: number[] = [];
  const words = transcribeRecording(note(9 * 1024 * 1024), pageId, { onProgress: (share) => shares.push(share) });
  await until(() => waiting.length === 1);
  assert.deepEqual(shares.map((s) => Math.round(s * 100)), [0, 33, 67, 100]);
  say(waiting[0], "A long meeting.");
  assert.equal((await words).text, "A long meeting.");
});

test("what the service refuses is said, and asked for only once", async () => {
  const words = transcribeRecording(note(), pageId);
  await until(() => waiting.length === 1);
  waiting[0].res.writeHead(500).end("broken");
  await assert.rejects(words, /Transkription fehlgeschlagen|Transcription failed/);
  assert.equal(asked.filter((a) => a === "POST /api/transcribe").length, 1);
});

test("cancelling ends the work on the server: the service and its place in the queue are free", async () => {
  const stop = new AbortController();
  const words = transcribeRecording(note(), pageId, { signal: stop.signal });
  await until(() => waiting.length === 1);
  // Another one waits for the only place.
  const next = transcribeRecording(note(), pageId);
  await until(() => asked.filter((a) => a === "GET /api/transcribe/job").length > 1);
  assert.equal(waiting.length, 1);
  stop.abort();
  await assert.rejects(words, { name: "AbortError" });
  await until(() => waiting.length === 2);
  assert.equal(waiting[0].gone, true);
  say(waiting[1], "The next one.");
  assert.equal((await next).text, "The next one.");
  const rows = await all<{ status: string }>("SELECT status FROM background_jobs WHERE user_id=? AND status='running'", user);
  assert.deepEqual(rows, []);
});

test("cancelled while a long recording goes up: none of it stays on the server", async () => {
  const staged = async () => (await all("SELECT part FROM staged_uploads WHERE user_id=? AND kind='transcribe'", user)).length;
  for (let i = 0; i < 4; i++) {
    const stop = new AbortController();
    const words = transcribeRecording(note(9 * 1024 * 1024), pageId, { signal: stop.signal, onProgress: (share) => share > 0 && stop.abort() });
    await assert.rejects(words, { name: "AbortError" });
    await until(async () => (await staged()) === 0);
  }
  assert.deepEqual(await staging("transcribe").folders(""), []);
  assert.equal(waiting.length, 0);
  // Of somebody else: neither stopped nor read.
  const theirs = id(),
    ada = { id: id() } as never;
  await storeTranscribeChunk({ id: user } as never, { uploadId: theirs, pageId, index: 0 }, new Uint8Array(10));
  assert.equal(await discardTranscribeUpload(ada, theirs), false);
  assert.equal(await staged(), 1);
  assert.equal(await discardTranscribeUpload({ id: user } as never, theirs), true);
});

test("lost with a restart: the recording goes up once more", async () => {
  const words = transcribeRecording(note(), pageId);
  await until(() => waiting.length === 1);
  // The process that had it is gone: its row stays behind.
  await run("UPDATE background_jobs SET boot='earlier', updated_at=0 WHERE user_id=? AND status='running'", user);
  await until(() => asked.filter((a) => a === "POST /api/transcribe").length === 2);
  say(waiting[0], "Of the first.");
  await until(() => waiting.length === 2);
  say(waiting[1], "Said again.");
  assert.equal((await words).text, "Said again.");
});

test("without `job` the words are the answer, as for everybody who calls the API", async () => {
  const form = new FormData();
  form.set("pageId", pageId);
  form.set("file", note());
  const answer = fetch("/api/transcribe", { method: "POST", body: form });
  await until(() => waiting.length === 1);
  say(waiting[0], "Right away.");
  const response = await answer;
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "Right away.");
});
