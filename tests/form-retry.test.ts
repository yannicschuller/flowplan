// Call the real POST handler, discard the response after commit, then send a
// fresh Request. In particular each multipart body gets a different boundary.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Identity } from "../modules/shared/types";
import { solvedProof } from "./helpers/form-proof";
import { createdResult } from "./helpers/created-result";

const origin = "https://forms.example.test";
process.env.APP_URL = origin;
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "knote-form-retry-"));
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { formSettings } = await import("../modules/forms/forms");
const { POST } = await import("../app/api/forms/[token]/handler");

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
async function account(name: string) {
  const uid = id(), email = name + "@example.test", token = randomUUID();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, email);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", sha(token), uid, "[]", Date.now() + 3_600_000);
  return { user: { id: uid, name, email, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity, cookie: "flowplan_session=" + token };
}
const owner = await account("owner");
const viewer = await account("viewer");
const workspaceId = await createWorkspace(owner.user.id, "Forms");
const spaceId = (await bootstrap(owner.user, workspaceId)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", workspaceId, viewer.user.id, "viewer");
const act = <Input extends { action: string }>(body: Input) => command(owner.user, body);

async function form(anonymous = false) {
  const { id: pageId } = createdResult(await act({ action: "page.create", workspaceId, spaceId, kind: "database", databaseKind: "empty", title: "Feedback" }));
  const db = await database(pageId);
  await act({ action: "database.update", pageId, version: db.version, fields: [...db.fields, { id: "att", name: "Attachment", type: "files" }], views: db.views });
  await act({ action: "form.update", pageId, enabled: true, internal: !anonymous, anonymous, config: { portal: anonymous } });
  const token = (await formSettings(pageId))!.token;
  const count = async (sql: string, arg: string) => Number((await one<{ n: number }>(sql, arg))!.n);
  const counts = async () => ({
    rows: await count("SELECT count(*) n FROM rows WHERE page_id=?", pageId),
    files: await count("SELECT count(*) n FROM files WHERE page_id=?", pageId),
    submissions: await count("SELECT count(*) n FROM form_submissions WHERE form_token=?", token),
  });
  return { pageId, token, counts };
}

type Answer = { cookie?: string; title?: string; file?: File; proof?: Awaited<ReturnType<typeof solvedProof>> };
async function post(token: string, key: string, { cookie, title = "質問", file, proof }: Answer) {
  const payload = JSON.stringify({ cells: { title }, proof });
  const data = new FormData();
  if (file) {
    data.set("payload", payload);
    data.append("file:att", file);
  }
  const encoded = new Response(file ? data : payload);
  const body = await encoded.arrayBuffer();
  const headers = new Headers({
    origin,
    "Idempotency-Key": key,
    "Content-Length": String(body.byteLength),
    "Content-Type": file ? encoded.headers.get("Content-Type")! : "application/json",
  });
  if (cookie) headers.set("cookie", cookie);
  return POST(new Request(origin + "/api/forms/" + token, { method: "POST", headers, body }), { params: Promise.resolve({ token }) });
}

async function replay(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Idempotent-Replayed"), "true");
  assert.deepEqual(await response.json(), { ok: true });
}

async function receipt(token: string, key: string, userId: string | null) {
  const scope = "form:" + sha(JSON.stringify([token, userId]));
  const stored = await one<{ key: string; user_id: string | null; response: string; request_hash: string }>(
    "SELECT key,user_id,response,request_hash FROM idempotency_keys WHERE scope=? AND key=?",
    scope,
    sha(JSON.stringify([scope, key])),
  );
  assert.ok(stored);
  assert.equal(stored.user_id, userId);
  assert.deepEqual(JSON.parse(stored.response), { ok: true });
  return stored;
}

test("a lost JSON response can be recovered once per form and member, a new submit is distinct", async () => {
  const { token, counts } = await form();
  const key = randomUUID(), answer = { cookie: viewer.cookie };
  assert.equal((await post(token, "short", answer)).status, 400);
  assert.equal((await post(token, key, answer)).status, 200);
  await replay(await post(token, key, answer));
  assert.equal((await post(token, key, { ...answer, title: "Changed" })).status, 422);
  assert.deepEqual(await counts(), { rows: 1, files: 0, submissions: 1 });
  assert.equal((await post(token, randomUUID(), answer)).status, 200);
  assert.equal((await post(token, key, { cookie: owner.cookie })).status, 200);
  assert.deepEqual(await counts(), { rows: 3, files: 0, submissions: 3 });
  const other = await form();
  assert.equal((await post(other.token, key, answer)).status, 200);
  assert.deepEqual(await other.counts(), { rows: 1, files: 0, submissions: 1 });
});

test("multipart retry stores one file and compares content, name and MIME type", async () => {
  const { token, counts } = await form();
  const key = randomUUID();
  const send = (text = "abc", name = "note.txt", type = "text/plain") => post(token, key, { cookie: viewer.cookie, file: new File([text], name, { type }) });
  assert.equal((await send()).status, 200);
  await replay(await send());
  assert.equal((await send("xyz")).status, 422);
  assert.equal((await send("abc", "copy.txt")).status, 422);
  assert.equal((await send("abc", "note.txt", "application/octet-stream")).status, 422);
  assert.deepEqual(await counts(), { rows: 1, files: 1, submissions: 1 });
});

test("anonymous retry after logout neither consumes another proof nor reveals the ticket or account", async () => {
  const { token, pageId, counts } = await form(true);
  const key = randomUUID(), proof = await solvedProof(token);
  const file = new File(["abc"], "note.txt", { type: "text/plain" });
  const first = await post(token, key, { cookie: viewer.cookie, proof, file });
  assert.equal(first.status, 200);
  assert.ok((await first.json()).ticket);
  await replay(await post(token, key, { proof, file }));
  const next = randomUUID(), fresh = await solvedProof(token);
  await replay(await post(token, key, { proof: fresh, file }));
  assert.equal((await post(token, next, { proof, file })).status, 400);
  assert.deepEqual(await counts(), { rows: 1, files: 1, submissions: 1 });
  assert.equal((await one("SELECT created_by FROM rows WHERE page_id=?", pageId))?.created_by, null);
  assert.equal((await one("SELECT created_by FROM files WHERE page_id=?", pageId))?.created_by, null);
  const stored = await receipt(token, key, null);
  assert.equal((await post(token, next, { proof: fresh, file })).status, 200);
  assert.notEqual((await receipt(token, next, null)).request_hash, stored.request_hash);
  assert.deepEqual(await counts(), { rows: 2, files: 2, submissions: 2 });
});

test("identical answers and keys in separate forms leave distinct receipt hashes", async () => {
  const key = randomUUID();
  const receipts = [];
  for (const anonymous of [true, true, false]) {
    const { token } = await form(anonymous);
    const proof = anonymous ? await solvedProof(token) : undefined;
    const response = await post(token, key, { cookie: viewer.cookie, proof });
    assert.equal(response.status, 200);
    assert.equal(response.headers.has("Idempotent-Replayed"), false);
    receipts.push(await receipt(token, key, anonymous ? null : viewer.user.id));
  }
  assert.equal(new Set(receipts.map((r) => r.key)).size, 3);
  assert.equal(new Set(receipts.map((r) => r.request_hash)).size, 3);
});

test("replay still requires current workspace membership", async () => {
  const { token, counts } = await form();
  const member = await account("former"), key = randomUUID();
  await run("INSERT INTO members VALUES(?,?,?)", workspaceId, member.user.id, "viewer");
  assert.equal((await post(token, key, member)).status, 200);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", workspaceId, member.user.id);
  assert.equal((await post(token, key, member)).status, 403);
  assert.deepEqual(await counts(), { rows: 1, files: 0, submissions: 1 });
});

test("concurrent anonymous JSON retries after a rejected proof commit exactly one request", async () => {
  const { token, pageId, counts } = await form(true);
  const key = randomUUID();
  assert.equal((await post(token, key, {})).status, 400);
  assert.deepEqual(await counts(), { rows: 0, files: 0, submissions: 0 });

  const proof = await solvedProof(token);
  const responses = await Promise.all([post(token, key, { proof }), post(token, key, { proof })]);
  const original = responses.find((r) => !r.headers.has("Idempotent-Replayed"));
  const retried = responses.find((r) => r.headers.has("Idempotent-Replayed"));
  assert.ok(original && retried);
  assert.equal(original.status, 200);
  assert.ok((await original.json()).ticket);
  await replay(retried);
  assert.deepEqual(await counts(), { rows: 1, files: 0, submissions: 1 });
  assert.equal((await one("SELECT created_by FROM rows WHERE page_id=?", pageId))?.created_by, null);
});
