// Editing office files over WOPI (#1664, modules/office/wopi.ts, modules/office/office-sessions.ts,
// modules/office/office-locks.ts, app/api/office, app/api/wopi): tokens for one file and
// one person, the rights asked again with every request, signatures, locks as
// the protocol wants them, one version per editing session, limits, new
// files. The office server is a small stand-in (tests/helpers/office-server.ts).
import { inRequestScope } from "./helpers/next-request";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { fakeOfficeServer, newProofPair, proofHeaders } from "./helpers/office-server";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-office-"));
process.env.APP_URL = "http://flowplan.test";
process.env.BETTER_AUTH_SECRET ||= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
for (const name of ["OFFICE_SERVER_INTERNAL_URL", "OFFICE_WOPI_URL", "OFFICE_ALLOW_PRIVATE"]) delete process.env[name];
const keys = { current: newProofPair(), old: newProofPair() };
const fake = await fakeOfficeServer({ keys });
process.env.OFFICE_SERVER_URL = fake.url;
after(() => fake.close());

const { all, one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { hash, sessionUnlockKey } = await import("../modules/auth/auth");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { listFileVersions, replaceFileContent } = await import("../modules/file-versions/file-versions");
const { listFolder } = await import("../modules/folders/folders");
const { blankOfficeFile } = await import("../modules/office/office-blank");
const { forgetDiscovery } = await import("../modules/office/office-server");
const { officeRound, TOKEN_MS } = await import("../modules/office/office-sessions");
const { lockFile, currentLock, LOCK_MS } = await import("../modules/office/office-locks");
const { storeUpload } = await import("../modules/files/page-upload");
const { uploadsDir } = await import("../modules/platform/storage");
const { incomingDir } = await import("../modules/files/multipart-stream");
const wopi = await import("../app/api/wopi/files/[id]/[[...path]]/handler");
const app = await import("../app/api/office/[action]/handler");
const names = await import("../app/api/files/[id]/name/handler");

type Person = Identity & { cookie: string; session: string };
async function person(name: string, groups: string[] = []): Promise<Person> {
  const uid = id(),
    cookie = `cookie-${uid}`;
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${name.replace(/\W/g, "")}-${uid}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires,created_at) VALUES(?,?,?,?,?)", hash(cookie), uid, JSON.stringify(groups), Date.now() + 86_400_000, Date.now());
  return { id: uid, name, email: "", disabled: 0, created_at: "", groups, isAdmin: false, unlockKey: sessionUnlockKey(hash(cookie)), cookie, session: hash(cookie) };
}
const owner = await person("Olga Öhm"),
  editor = await person("Emil"),
  viewer = await person("Vera"),
  stranger = await person("Stefan");
const wid = await createWorkspace(owner.id, "Office");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const folder = async (title = "Ordner", kind = "folder") => createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind })).id;
// Something an office server might save: a ZIP archive with a text of ours.
const content = (text: string) => Buffer.concat([blankOfficeFile("docx"), Buffer.from(text)]);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
async function document(pageId: string, name = "Plan.docx", data = content("first")) {
  const file = { id: id(), name, mime: DOCX, content: data };
  await storeUpload(owner, { id: pageId, workspace_id: wid }, file);
  await run("UPDATE files SET in_folder=1 WHERE id=?", file.id);
  return file.id;
}

const officeAnswer = z.looseObject({ error: z.string().optional() });
const officeSession = z.object({ mode: z.enum(["edit", "view"]), action: z.string(), origin: z.string(), token: z.string(), ttl: z.number() });
const madeFile = z.object({ id: z.string(), name: z.string(), mime: z.string() });
const officeCheck = z.object({ product: z.string(), signed: z.boolean() });
const savedFile = z.object({ LastModifiedTime: z.string() });
const fileState = z.object({ office: z.string().optional() });
const ask = async (who: Person | null, action: string, body: Record<string, string | boolean>, headers: Record<string, string> = {}) => {
  const sent = new Headers({ host: "flowplan.test", origin: "http://flowplan.test", "content-type": "application/json" });
  if (who) sent.set("cookie", `flowplan_session=${who.cookie}`);
  for (const [name, value] of Object.entries(headers)) sent.set(name, value);
  const req = new Request(`http://flowplan.test/api/office/${action}`, {
    method: "POST",
    headers: sent,
    body: JSON.stringify(body),
  });
  const { value } = await inRequestScope(req, () => app.POST(req, { params: Promise.resolve({ action }) }));
  return { status: value.status, body: officeAnswer.parse(await value.json()) };
};
const opened = async (who: Person, fileId: string, extra = {}) => {
  const answer = await ask(who, "open", { fileId, ...extra });
  assert.equal(answer.status, 200, answer.body.error);
  return officeSession.parse(answer.body);
};
type Sent = { method?: string; path?: string; token?: string; headers?: Record<string, string>; body?: Buffer | null; sign?: Parameters<typeof proofHeaders>[2] | null; at?: number; signedUrl?: string };
async function send(fileId: string, { method = "GET", path = "", token = "", headers = {}, body = null, sign = keys, at, signedUrl }: Sent) {
  const url = `http://flowplan.test/api/wopi/files/${fileId}${path}?access_token=${token}`;
  const init: RequestInit & { duplex?: "half" } = { method, headers: sign ? { ...proofHeaders(signedUrl ?? url, token, sign, at), ...headers } : headers };
  if (body) {
    init.body = new Uint8Array(body);
    init.duplex = "half";
  }
  const req = new Request(url, init);
  return await (method === "GET" ? wopi.GET : wopi.POST)(req, { params: Promise.resolve({ id: fileId, path: path ? path.slice(1).split("/") : undefined }) });
}
const info = async (fileId: string, token: string) => z.looseObject({}).parse(await (await send(fileId, { token })).json());
const overriding = (override: string, lock: string | undefined, extra: Record<string, string>) => {
  const headers = { "X-WOPI-Override": override, ...extra };
  return lock === undefined ? headers : { "X-WOPI-Lock": lock, ...headers };
};
const op = (fileId: string, token: string, override: string, lock?: string, extra: Record<string, string> = {}) =>
  send(fileId, { method: "POST", token, headers: overriding(override, lock, extra) });
const put = (fileId: string, token: string, text: string | Buffer, lock?: string, extra: Record<string, string> = {}) =>
  send(fileId, { method: "POST", path: "/contents", token, body: Buffer.isBuffer(text) ? text : content(text), headers: overriding("PUT", lock, extra) });
const read = async (fileId: string, token: string) => Buffer.from(await (await send(fileId, { token, path: "/contents" })).arrayBuffer());
const versions = async (fileId: string) => (await listFileVersions(owner, fileId)).versions;
async function upload(who: Identity, fileId: string, text: string) {
  const { writeFileSync, mkdirSync } = await import("node:fs");
  mkdirSync(incomingDir(uploadsDir()), { recursive: true });
  const path = join(incomingDir(uploadsDir()), id()),
    data = content(text);
  writeFileSync(path, data);
  return await replaceFileContent(who, fileId, { path, name: "Plan.docx", mime: DOCX, size: data.length });
}

test("opening: the address of the office server, a token for this person, only its hash is kept", async () => {
  const file = await document(await folder());
  const session = await opened(owner, file, { dark: true });
  assert.equal(session.mode, "edit");
  assert.equal(session.origin, fake.url);
  assert.ok(session.action.startsWith(`${fake.url}/browser/abc123/cool.html?WOPISrc=${encodeURIComponent(`http://flowplan.test/api/wopi/files/${file}`)}`));
  assert.ok(!session.action.includes(session.token), "the token goes in the form, not in the address");
  assert.ok(session.ttl > Date.now() + TOKEN_MS - 60_000 && session.ttl <= Date.now() + TOKEN_MS);
  const rows = await all<{ id: string }>("SELECT * FROM office_tokens WHERE file_id=?", file);
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows).includes(session.token));
  assert.equal(rows[0].id, hash(session.token));

  const i = await info(file, session.token);
  assert.equal(i.BaseFileName, "Plan.docx");
  assert.equal(i.UserFriendlyName, "Olga Öhm");
  assert.equal(i.UserId, owner.id);
  assert.equal(i.UserCanWrite, true);
  assert.equal(i.Size, content("first").length);
  assert.equal(i.PostMessageOrigin, "http://flowplan.test");
  assert.deepEqual([i.SupportsLocks, i.SupportsUpdate, i.UserCanNotWriteRelative, i.SupportsRename, i.UserCanRename], [true, true, true, false, false]);
  assert.ok(!JSON.stringify(i).includes("@example.test"), "no e-mail address goes to the office server");
  assert.deepEqual(await read(file, session.token), content("first"));
  const contents = await send(file, { token: session.token, path: "/contents" });
  assert.equal(contents.headers.get("x-wopi-itemversion"), "1");
  assert.equal(contents.headers.get("cache-control"), "private, no-store");
  assert.equal((await send(file, { token: session.token, path: "/contents", headers: { "X-WOPI-MaxExpectedSize": "10" } })).status, 412);
});

test("who may open: readers only to look at, strangers and other origins not at all, never an API token", async () => {
  const page = await folder(),
    file = await document(page);
  const look = await opened(viewer, file);
  assert.equal(look.mode, "view");
  assert.equal((await info(file, look.token)).UserCanWrite, false);
  assert.equal((await read(file, look.token)).length, content("first").length);
  for (const refused of [await op(file, look.token, "LOCK", "a"), await put(file, look.token, "x")]) assert.equal(refused.status, 404);
  assert.equal((await op(file, look.token, "GET_LOCK")).status, 200);
  // Opened to look at by someone who may edit: it stays that way.
  const reading = await opened(owner, file, { view: true });
  assert.equal((await info(file, reading.token)).UserCanWrite, false);
  assert.equal((await op(file, reading.token, "LOCK", "a")).status, 404);

  assert.equal((await ask(null, "open", { fileId: file })).status, 401);
  assert.ok([403, 404].includes((await ask(stranger, "open", { fileId: file })).status));
  assert.equal((await ask(owner, "open", { fileId: file }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await ask(owner, "open", { fileId: id() })).status, 404);
  const { openOfficeFile } = await import("../modules/office/office-sessions");
  await assert.rejects(openOfficeFile({ ...owner, apiScope: "write" }, owner.session, file, { origin: "x", language: "de" }), { status: 403 });
  // A format the office server only shows, and one it does not know.
  const old = await document(page, "Alt.doc"),
    other = await document(page, "Tabelle.csv");
  assert.equal((await opened(owner, old)).mode, "view");
  assert.equal((await ask(owner, "open", { fileId: other })).status, 415);
});

test("a token opens its file and nothing else; damaged, foreign and ended ones open nothing", async () => {
  const page = await folder(),
    [a, b] = [await document(page, "A.docx"), await document(page, "B.docx")];
  const { token } = await opened(owner, a);
  assert.equal((await send(a, { token })).status, 200);
  for (const path of ["", "/contents"]) assert.equal((await send(b, { token, path })).status, 401, "another file of the same person");
  assert.equal((await op(b, token, "LOCK", "x")).status, 401);
  assert.equal((await put(b, token, "x", "x")).status, 401);
  for (const bad of ["", "x", `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, hash(token), `${token}%00`]) assert.equal((await send(a, { token: bad })).status, 401, bad);
  assert.equal((await send("nope", { token })).status, 404);
  assert.equal((await send(a, { token, path: "/other" })).status, 404);
  await run("UPDATE office_tokens SET expires_at=? WHERE id=?", Date.now() - 1, hash(token));
  assert.equal((await send(a, { token })).status, 401, "after its time");
});

test("signatures: required where the office server signs, for this address, not older than 20 minutes, new keys are read once", async () => {
  const page = await folder(),
    [file, second] = [await document(page), await document(page, "Zwei.docx")];
  const { token } = await opened(owner, file);
  const other = newProofPair();
  assert.equal((await send(file, { token, sign: null })).status, 500, "without a signature");
  assert.equal((await send(file, { token, sign: { current: other } })).status, 500);
  assert.equal((await send(file, { token, at: Date.now() - 21 * 60_000 })).status, 500, "replayed later");
  assert.equal((await send(file, { token, signedUrl: `http://flowplan.test/api/wopi/files/${second}?access_token=${token}` })).status, 500);
  assert.equal((await send(file, { token, sign: { current: other, old: keys.current } })).status, 200, "while the keys rotate");
  assert.equal((await send(file, { method: "POST", path: "/contents", token, sign: null, body: content("evil"), headers: { "X-WOPI-Override": "PUT" } })).status, 500);
  assert.ok(await one("SELECT 1 FROM security_events WHERE kind='office.proof'"));

  // The office server got new keys: read again, once a minute at most.
  const before = fake.options.keys;
  const fresh = { current: newProofPair() };
  fake.options.keys = fresh;
  const holder: typeof globalThis & { flowplanOffice?: Map<string, { at: number }> } = globalThis;
  const state = holder.flowplanOffice;
  assert.ok(state);
  for (const entry of state.values()) entry.at = Date.now() - 2 * 60_000;
  assert.equal((await send(file, { token, sign: fresh })).status, 200);
  const asked = fake.asked.length;
  assert.equal((await send(file, { token, sign: { current: other } })).status, 500);
  assert.equal(fake.asked.length, asked);
  // One without keys signs nothing and is still served, by its token.
  fake.options.keys = null;
  forgetDiscovery();
  assert.equal((await send(file, { token, sign: null })).status, 200);
  fake.options.keys = before;
  forgetDiscovery();
});

test("the rights of this moment, with every request", async () => {
  const page = await folder(),
    file = await document(page);
  const { token } = await opened(editor, file);
  const canWrite = async () => (await info(file, token)).UserCanWrite;
  const status = async () => (await send(file, { token })).status;
  assert.equal((await op(file, token, "LOCK", "L")).status, 200);
  assert.equal(await canWrite(), true);

  // The page is locked, then archived: to read only, and nothing is saved.
  for (const [set, unset] of [["locked=1", "locked=0"], ["archived_at='2026-01-01T00:00:00Z'", "archived_at=NULL"]]) {
    await run(`UPDATE pages SET ${set} WHERE id=?`, page);
    assert.equal(await canWrite(), false, set);
    assert.equal((await put(file, token, "no", "L")).status, 404, set);
    assert.equal((await op(file, token, "REFRESH_LOCK", "L")).status, 404, set);
    await run(`UPDATE pages SET ${unset} WHERE id=?`, page);
  }
  assert.equal(await canWrite(), true);
  // Made a reader, then removed from the workspace.
  await run("UPDATE members SET role='viewer' WHERE user_id=?", editor.id);
  assert.equal(await canWrite(), false);
  assert.equal((await put(file, token, "no", "L")).status, 404);
  await run("DELETE FROM members WHERE user_id=?", editor.id);
  assert.equal(await status(), 404);
  assert.equal((await send(file, { token, path: "/contents" })).status, 404);
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  assert.equal(await status(), 200);
  // The file, then the folder in the trash.
  await run("UPDATE files SET deleted_at='2026-01-01 00:00:00' WHERE id=?", file);
  assert.equal(await status(), 404);
  await run("UPDATE files SET deleted_at=NULL WHERE id=?", file);
  await run("UPDATE pages SET deleted_at='2026-01-01 00:00:00' WHERE id=?", page);
  assert.equal(await status(), 404);
  await run("UPDATE pages SET deleted_at=NULL WHERE id=?", page);
  // The account disabled, the session ended.
  await run("UPDATE users SET disabled=1 WHERE id=?", editor.id);
  assert.equal(await status(), 401);
  await run("UPDATE users SET disabled=0 WHERE id=?", editor.id);
  assert.equal(await status(), 200);
  await run("UPDATE sessions SET expires=? WHERE token=?", Date.now() - 1, editor.session);
  assert.equal(await status(), 401);
  await run("UPDATE sessions SET expires=? WHERE token=?", Date.now() + 86_400_000, editor.session);
  // The office server taken out of the settings.
  process.env.OFFICE_SERVER_URL = "off";
  assert.equal(await status(), 404);
  assert.equal((await ask(owner, "open", { fileId: file })).status, 404);
  assert.equal((await bootstrap(owner, wid)).instance?.office?.own, true, "Flowplan's own editors step in");
  process.env.OFFICE_SERVER_URL = fake.url;
  assert.equal(await status(), 200);
  assert.deepEqual(await read(file, token), content("first"), "nothing of the refused saves arrived");
});

test("a file moved to another folder goes on; to one the person may only read, not", async () => {
  const [from, to, closed] = [await folder("Von"), await folder("Nach"), await folder("Zu")];
  const file = await document(from);
  const { token } = await opened(editor, file);
  await op(file, token, "LOCK", "L");
  await command(owner, { action: "file.move", fileIds: [file], targetId: to });
  assert.equal((await put(file, token, "moved", "L")).status, 200);
  await run("UPDATE pages SET locked=1 WHERE id=?", closed);
  await run("UPDATE files SET page_id=? WHERE id=?", closed, file);
  assert.equal((await put(file, token, "too late", "L")).status, 404);
  assert.deepEqual(await read(file, token), content("moved"));
});

test("not for encrypted spaces, protected pages and journals with a PIN", async () => {
  const page = await folder("Geschützt"),
    file = await document(page);
  const { token } = await opened(owner, file);
  await run("UPDATE pages SET protected_at='2026-01-01T00:00:00Z' WHERE id=?", page);
  assert.equal((await send(file, { token })).status, 404, "closed for this session");
  assert.ok([404, 423].includes((await ask(owner, "open", { fileId: file })).status));
  // Open for this session: what was begun can be saved, nothing new opens.
  await run("INSERT INTO space_unlocks(session_key,space_id,user_id,until) VALUES(?,?,?,?)", owner.unlockKey!, team, owner.id, Date.now() + 60_000);
  assert.equal((await send(file, { token })).status, 200);
  const shut = await ask(owner, "open", { fileId: file });
  assert.equal(shut.status, 409);
  assert.match(shut.body.error!, /geschützten Seiten/);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", page);

  await run("UPDATE spaces SET encrypted=1 WHERE id=?", team);
  try {
    assert.equal((await send(file, { token })).status, 404);
    assert.equal((await ask(owner, "open", { fileId: file })).status, 409);
    assert.equal((await ask(owner, "new", { pageId: page, kind: "document", name: "x" })).status, 409);
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", team);
  }
  assert.equal((await send(file, { token })).status, 200);
});

test("locks: every answer of the protocol", async () => {
  const file = await document(await folder());
  const { token } = await opened(owner, file);
  const answer = async (override: string, lock?: string, extra?: Record<string, string>) => {
    const r = await op(file, token, override, lock, extra);
    return [r.status, r.headers.get("x-wopi-lock")];
  };
  assert.deepEqual(await answer("GET_LOCK"), [200, ""]);
  assert.deepEqual(await answer("UNLOCK", "A"), [409, ""]);
  assert.deepEqual(await answer("REFRESH_LOCK", "A"), [409, ""]);
  assert.deepEqual(await answer("LOCK", "B", { "X-WOPI-OldLock": "A" }), [409, ""]);
  assert.deepEqual(await answer("LOCK", "A"), [200, null]);
  assert.deepEqual(await answer("LOCK", "A"), [200, null], "again: refreshed");
  assert.deepEqual(await answer("GET_LOCK"), [200, "A"]);
  assert.deepEqual(await answer("LOCK", "B"), [409, "A"]);
  assert.deepEqual(await answer("REFRESH_LOCK", "B"), [409, "A"]);
  assert.deepEqual(await answer("REFRESH_LOCK", "A"), [200, null]);
  assert.deepEqual(await answer("UNLOCK", "B"), [409, "A"]);
  assert.deepEqual(await answer("LOCK", "B", { "X-WOPI-OldLock": "C" }), [409, "A"]);
  assert.deepEqual(await answer("LOCK", "B", { "X-WOPI-OldLock": "A" }), [200, null], "unlock and relock");
  assert.deepEqual(await answer("GET_LOCK"), [200, "B"]);
  assert.deepEqual(await answer("UNLOCK", "B"), [200, null]);
  assert.deepEqual(await answer("GET_LOCK"), [200, ""]);
  for (const bad of [undefined, "", "x".repeat(1025)]) assert.equal((await answer("LOCK", bad))[0], 400);
  assert.equal((await answer("LOCK", "x".repeat(1024)))[0], 200);
  // 30 minutes from the last request that keeps it.
  await run("DELETE FROM office_locks WHERE file_id=?", file);
  const at = Date.now();
  await lockFile(file, "A", at);
  assert.equal((await currentLock(file, at + LOCK_MS - 1))?.lock_id, "A");
  assert.equal(await currentLock(file, at + LOCK_MS), null);
  assert.deepEqual(await lockFile(file, "B", at + LOCK_MS), { ok: true }, "an expired lock holds nobody up");
  // Several people under one lock, as the office servers do it.
  const other = await opened(editor, file);
  assert.equal((await op(file, other.token, "LOCK", "B")).status, 200);
  for (const never of ["PUT_RELATIVE", "RENAME_FILE", "DELETE", ""]) assert.equal((await op(file, token, never, "B")).status, 501, never);
  const at100 = await Promise.all(["P", "Q", "R"].map((l) => op(file, token, "LOCK", l)));
  assert.deepEqual(at100.map((r) => r.status), [409, 409, 409]);
});

test("saving: only under the lock, one version per editing session", async () => {
  const file = await document(await folder());
  const { token } = await opened(owner, file),
    second = await opened(editor, file);
  let refused = await put(file, token, "a");
  assert.deepEqual([refused.status, refused.headers.get("x-wopi-lock")], [409, ""], "not locked");
  await op(file, token, "LOCK", "S1");
  refused = await put(file, token, "a", "S2");
  assert.deepEqual([refused.status, refused.headers.get("x-wopi-lock")], [409, "S1"]);
  for (const [who, text] of [[token, "a"], [second.token, "b"], [token, "c"]]) {
    const saved = await put(file, who, text, "S1");
    assert.equal(saved.status, 200, text);
    assert.equal(savedFile.parse(await saved.json()).LastModifiedTime, (await info(file, token)).LastModifiedTime);
  }
  let list = await versions(file);
  assert.equal(list.length, 2, "three saves by two people are one version");
  assert.deepEqual(await read(file, token), content("c"));
  // The same content again changes nothing.
  const before = (await info(file, token)).Version;
  assert.equal((await put(file, token, "c", "S1")).status, 200);
  assert.equal((await info(file, token)).Version, before);
  // The next session is the next version.
  await op(file, token, "UNLOCK", "S1");
  await op(file, second.token, "LOCK", "S3");
  assert.equal((await put(file, second.token, "d", "S3")).status, 200);
  list = await versions(file);
  assert.equal(list.length, 3);
  assert.equal(list[0].createdBy?.id, editor.id);
  assert.equal(readdirSync(incomingDir(uploadsDir())).filter((n) => n.startsWith("office-")).length, 0, "nothing is left behind");
});

test("a new version uploaded while the file is open is never lost", async () => {
  const file = await document(await folder());
  const { token } = await opened(owner, file);
  await op(file, token, "LOCK", "S");
  await put(file, token, "typed 1", "S");
  // Saved a second ago, so the upload carries a time of its own.
  await run("UPDATE files SET content_at=content_at-1000 WHERE id=?", file);
  const known = String((await info(file, token)).LastModifiedTime);
  await upload(editor, file, "uploaded");
  // Collabora says which content it works on, and is told.
  const told = await put(file, token, "typed 2", "S", { "X-COOL-WOPI-Timestamp": known });
  assert.equal(told.status, 409);
  assert.deepEqual(await told.json(), { COOLStatusCode: 1010 });
  assert.deepEqual(await read(file, token), content("uploaded"));
  // The person decides for theirs (or OnlyOffice, which cannot ask, saves):
  // the uploaded one stays an earlier version.
  assert.equal((await put(file, token, "typed 2", "S")).status, 200);
  assert.equal((await put(file, token, "typed 3", "S")).status, 200);
  assert.deepEqual(await read(file, token), content("typed 3"));
  const list = await versions(file);
  assert.deepEqual(list.map((v) => v.createdBy?.id), [owner.id, editor.id, owner.id, owner.id], "typed 3, uploaded, typed 1, first");
});

test("limits: size, quota, storage, and no empty or foreign content", async () => {
  const file = await document(await folder());
  const { token } = await opened(owner, file);
  await op(file, token, "LOCK", "S");
  for (const bad of [Buffer.alloc(0), Buffer.from("<html>"), Buffer.from("PK")]) assert.equal((await put(file, token, bad.length ? bad : Buffer.from(" "), "S")).status, 400);
  const empty = await send(file, { method: "POST", path: "/contents", token, headers: { "X-WOPI-Override": "PUT", "X-WOPI-Lock": "S" } });
  assert.equal(empty.status, 400, "an empty body never empties a file");
  assert.equal((await send(file, { method: "POST", path: "/contents", token, body: content("x"), headers: { "X-WOPI-Override": "PUT_RELATIVE", "X-WOPI-Lock": "S" } })).status, 501);
  const big = Buffer.concat([content("big"), Buffer.alloc(1.5 * 1024 * 1024, 7)]);
  await saveInstanceSettings({ maxUploadMb: 1 });
  assert.equal((await put(file, token, big, "S")).status, 413, "larger than an upload may be");
  await saveInstanceSettings({ maxUploadMb: 50 });
  await run("UPDATE users SET limits=? WHERE id=?", JSON.stringify({ storageMb: 1 }), owner.id);
  assert.equal((await put(file, token, big, "S")).status, 413, "the person's storage");
  await run("UPDATE users SET limits=NULL WHERE id=?", owner.id);
  assert.deepEqual(await read(file, token), content("first"));
  assert.equal((await put(file, token, big, "S")).status, 200);
  assert.equal(readdirSync(incomingDir(uploadsDir())).filter((n) => n.startsWith("office-")).length, 0);
});

test("new files: named, stored in the folder, filled by the first editing session", async () => {
  const page = await folder("Neu");
  const answer = await ask(owner, "new", { pageId: page, kind: "document", name: "Protokoll" });
  assert.equal(answer.status, 200, answer.body.error);
  const made = madeFile.parse(answer.body);
  assert.equal(made.name, "Protokoll.docx");
  assert.equal(made.mime, DOCX);
  const again = madeFile.parse((await ask(editor, "new", { pageId: page, kind: "document", name: "Protokoll.docx" })).body);
  assert.notEqual(again.name, "Protokoll.docx");
  assert.match(again.name, /^Protokoll.+\.docx$/);
  await saveInstanceSettings({ officeNewFormat: "odf" });
  assert.equal(madeFile.parse((await ask(owner, "new", { pageId: page, kind: "sheet", name: "../Haus/halt" })).body).name.endsWith(".ods"), true);
  await saveInstanceSettings({ officeNewFormat: "ooxml" });
  assert.equal((await listFolder(owner, page)).files.length, 3);
  assert.equal((await ask(viewer, "new", { pageId: page, kind: "document", name: "x" })).status, 403);
  assert.equal((await ask(owner, "new", { pageId: page, kind: "exe", name: "x" })).status, 400);
  assert.equal((await ask(owner, "new", { pageId: await folder("Doc", "document"), kind: "document", name: "x" })).status, 400);

  const { token } = await opened(owner, made.id);
  await op(made.id, token, "LOCK", "S");
  await put(made.id, token, "written", "S");
  assert.equal((await versions(made.id)).length, 1, "the empty content is no version");
  await op(made.id, token, "UNLOCK", "S");
  await op(made.id, token, "LOCK", "T");
  await put(made.id, token, "more", "T");
  assert.equal((await versions(made.id)).length, 1 + 1, "but every later session is one");
});

test("what the app learns: the formats, whether this file can be edited, the connection test for administrators", async () => {
  const page = await folder(),
    file = await document(page);
  const boot = await bootstrap(owner, wid);
  assert.deepEqual(boot.instance?.office?.edit, ["docx", "xlsx", "pptx", "odt", "ods", "odp"]);
  assert.ok(!JSON.stringify(boot.instance).includes(fake.url), "not the address");
  const state = async (who: Person, fileId = file) => {
    const req = new Request(`http://flowplan.test/api/files/${fileId}/name`, { headers: { host: "flowplan.test", cookie: `flowplan_session=${who.cookie}` } });
    const { value } = await inRequestScope(req, () => names.GET(req, { params: Promise.resolve({ id: fileId }) }));
    return fileState.parse(await value.json()).office;
  };
  assert.equal(await state(owner), "edit");
  assert.equal((await listFolder(owner, page)).office, true);
  assert.equal(await state(viewer), "view");
  assert.equal(await state(owner, await document(page, "x.csv")), undefined);
  await run("UPDATE pages SET protected_at='2026-01-01T00:00:00Z' WHERE id=?", page);
  await run("INSERT INTO space_unlocks(session_key,space_id,user_id,until) VALUES(?,?,?,?) ON CONFLICT(session_key,space_id) DO UPDATE SET until=excluded.until", owner.unlockKey!, team, owner.id, Date.now() + 60_000);
  assert.equal(await state(owner), undefined);
  assert.equal((await listFolder(owner, page)).office, undefined);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", page);

  assert.equal((await ask(owner, "test", {})).status, 403);
  const { adminGroup } = await import("../modules/auth/auth");
  const admin = await person("Ada", [adminGroup()]);
  const found = await ask(admin, "test", {});
  assert.equal(found.status, 200, found.body.error);
  assert.deepEqual(officeCheck.parse(found.body), { product: "collabora", signed: true });
});

test("cleaned up: ended tokens and locks, those of a deleted account, session or file", async () => {
  const page = await folder(),
    [file, gone] = [await document(page), await document(page, "Weg.docx")];
  const leaving = await person("Lea");
  await run("INSERT INTO members VALUES(?,?,?)", wid, leaving.id, "editor");
  const kept = await opened(owner, file),
    theirs = await opened(leaving, file),
    old = await opened(editor, file);
  await op(file, kept.token, "LOCK", "S");
  await opened(owner, gone);
  await run("DELETE FROM files WHERE id=?", gone);
  assert.equal(await one("SELECT 1 FROM office_tokens WHERE file_id=?", gone), undefined);
  await run("DELETE FROM sessions WHERE token=?", leaving.session);
  assert.equal((await send(file, { token: theirs.token })).status, 401, "signed out");
  await run("UPDATE office_tokens SET expires_at=1 WHERE id=?", hash(old.token));
  await officeRound();
  assert.deepEqual((await all<{ id: string }>("SELECT id FROM office_tokens WHERE file_id=?", file)).map((r) => r.id), [hash(kept.token)]);
  assert.ok(await currentLock(file));
  await officeRound(Date.now() + LOCK_MS + 1);
  assert.equal(await one("SELECT 1 FROM office_locks WHERE file_id=?", file), undefined);
});
