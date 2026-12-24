// Links to collect files in a folder (#1661, modules/collect/collect-links.ts,
// modules/collect/collect-visits.ts, app/api/collect/): who may make them, every way
// they end, what a visitor learns (nothing), limits with files sent at
// once, kinds by content, subfolders, storage, the one notification per
// visit, and what stays of a visitor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { onPostgres } from "./helpers/backend";
import { createdResult } from "./helpers/created-result";
import { solvedProof } from "./helpers/form-proof";
import { mcpClient, mcpJson, type McpArguments } from "./helpers/mcp-response";
import { diagramPng as png } from "./helpers/png";
import { hasStatus, rejectionMessage } from "./helpers/rejection";
import type { CollectLink, CollectSent } from "../modules/collect/collect-config";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-collect-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
process.env.BETTER_AUTH_SECRET ||= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
const { all, one, run, id, migrateCollectLinks } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { sessionUnlockKey } = await import("../modules/auth/auth");
const { listCollectLinks, stateOf } = await import("../modules/collect/collect-links");
const { collectPage, collectRound, QUIET_MS } = await import("../modules/collect/collect-visits");
const { acceptsFile } = await import("../modules/collect/collect-types");
const { COLLECT_TEXTS, COLLECT_EMAIL_DAYS, COLLECT_STATES, collectOptions, readCollectOptions, COLLECT_DEFAULTS } = await import("../modules/collect/collect-config");
const { listFolder } = await import("../modules/folders/folders");
const { listFileVersions } = await import("../modules/file-versions/file-versions");
const { uploadPath, uploadsDir } = await import("../modules/platform/storage");
const route = await import("../app/api/collect/[token]/[[...path]]/handler");

const MB = 1024 * 1024,
  DAY = 86_400_000;
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false, unlockKey: sessionUnlockKey(uid) };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Collect");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string, parentId?: string, kind = "folder") =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind, ...(!!parentId && { parentId }) })).id;
const linkSchema = z.object({
  id: z.string(), url: z.string(), title: z.string(), intro: z.string(), state: z.enum(COLLECT_STATES), password: z.boolean(), expiresAt: z.number().nullable(), options: collectOptions,
  files: z.number(), bytes: z.number(), visits: z.number(), createdAt: z.number(), createdBy: z.object({ id: z.string(), name: z.string() }).nullable(),
}) satisfies z.ZodType<CollectLink>;
const SECRET_NAME = "Streng geheimer Ordner";
const make = async (extra: JsonMembers = {}, as = owner, pageId?: string) => {
  const folder = pageId ?? (await page(SECRET_NAME));
  const link = linkSchema.parse(await command(as, { action: "collect.create", pageId: folder, title: "Fotos vom Fest", ...extra }));
  return { folder, link, token: link.url.split("/").pop()! };
};
const change = async (as: Identity, folder: string, link: CollectLink, body: JsonMembers, action: "update" | "renew" = "update") => linkSchema.parse(await command(as, { action: `collect.${action}`, pageId: folder, id: link.id, ...body }));
const removeLink = (as: Identity, folder: string, link: CollectLink) => command(as, { action: "collect.delete", pageId: folder, id: link.id });

// The visitor, through the route.
let nextAddress = 1;
const newAddress = () => `198.51.${Math.floor(nextAddress / 250)}.${(nextAddress++ % 250) + 1}`;
type Visitor = { token: string; key?: string; cookie?: string; address: string };
type Answer<T> = { status: number; body: T & { error?: string }; headers: Headers };
async function ask<T = JsonMembers>(v: Visitor, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: Uint8Array<ArrayBuffer> | JsonMembers, origin = process.env.APP_URL!): Promise<Answer<T>> {
  const raw = body instanceof Uint8Array;
  const data = raw ? body : body && JSON.stringify(body);
  const headers = new Headers({ host: "flowplan.example.test", "x-forwarded-for": v.address });
  if (method !== "GET") headers.set("origin", origin);
  if (v.key) headers.set("x-collect-visit", v.key);
  if (v.cookie) headers.set("cookie", v.cookie);
  if (data !== undefined) {
    headers.set("content-type", raw ? "application/octet-stream" : "application/json");
    headers.set("content-length", String(Buffer.byteLength(data)));
  }
  const init = { method, headers, body: data, duplex: "half" } satisfies RequestInit & { duplex: "half" };
  const answer = await route[method](new Request(`${process.env.APP_URL}/api/collect/${v.token}/${path}`, init), { params: Promise.resolve({ token: v.token, path: path.split("?")[0].split("/") }) });
  const answered: T & { error?: string } = await answer.json();
  return { status: answer.status, body: answered, headers: answer.headers };
}
async function visitor(token: string, who: { name?: string; email?: string } = { name: "Ada" }, extra: Partial<Visitor> = {}): Promise<Visitor> {
  const v: Visitor = { token, address: newAddress(), ...extra };
  const linkId = (await one<{ id: string }>("SELECT id FROM collect_links WHERE token=?", token))!.id;
  const answer = await ask<{ visit: string }>(v, "POST", "visit", { ...who, proof: await solvedProof(`collect:${linkId}`) });
  assert.equal(answer.status, 200, answer.body.error);
  return { ...v, key: answer.body.visit };
}
async function send(v: Visitor, name: string, content: Buffer | string, type = "") {
  const bytes = new Uint8Array(Buffer.from(content));
  const start = await ask<CollectSent & { partSize: number }>(v, "POST", "files", { name, size: bytes.length, type });
  if (start.status !== 200) return start;
  for (let at = 0; at < bytes.length; at += start.body.partSize) {
    const part = await ask(v, "PUT", `files/${start.body.id}?offset=${at}`, bytes.subarray(at, at + start.body.partSize));
    assert.equal(part.status, 200, part.body.error);
  }
  return ask<CollectSent>(v, "POST", `files/${start.body.id}`, {});
}
const filesIn = (pageId: string) => all<{ id: string; name: string; mime: string; size: number }>("SELECT id,name,mime,size FROM files WHERE page_id=? AND deleted_at IS NULL ORDER BY created_at,name", pageId);
const onDisk = () => readdirSync(uploadsDir(), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length;
const notes = (who: Identity) => all<{ body: string; subtype: string; page_id: string }>("SELECT body,subtype,page_id FROM notifications WHERE user_id=? AND kind='guest'", who.id);

test("schema 221: the tables are made once, running it twice changes nothing", { skip: onPostgres && "SQLite's migration" }, () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE pages(id TEXT PRIMARY KEY); CREATE TABLE files(id TEXT PRIMARY KEY); INSERT INTO pages VALUES('p')");
  migrateCollectLinks(db);
  db.exec("INSERT INTO collect_links(id,token,page_id,title,created_at,updated_at) VALUES('l','t','p','x',1,1); INSERT INTO collect_visits(id,link_id,key_hash,created_at,last_at) VALUES('v','l','h',1,1)");
  migrateCollectLinks(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM collect_links").get()?.n, 1);
  db.exec("DELETE FROM collect_links");
  assert.equal(db.prepare("SELECT link_id FROM collect_visits").get()?.link_id, null, "who sent something stays with the file");
});

test("made, changed, paused, renewed and deleted by those who may share the folder", async () => {
  const { folder, link, token } = await make();
  assert.equal(link.state, "open");
  assert.match(token, /^[0-9a-f-]{36}$/);
  assert.deepEqual(link.options, COLLECT_DEFAULTS);
  await assert.rejects(change(viewer, folder, link, { title: "x" }), { status: 403 });
  await assert.rejects(listCollectLinks(viewer, folder), { status: 403 });
  await assert.rejects(listCollectLinks(stranger, folder), (e) => hasStatus(e, 403, 404));
  await assert.rejects(command(viewer, { action: "collect.create", pageId: folder, title: "x" }), { status: 403 });
  await assert.rejects(command(owner, { action: "collect.create", pageId: await page("Doc", undefined, "document"), title: "x" }), { status: 400 });
  await assert.rejects(command(owner, { action: "collect.create", pageId: folder, title: "  " }));
  await assert.rejects(command(owner, { action: "collect.create", pageId: folder, title: "x", options: { files: 0 } }));
  // Another folder's id does not reach the link.
  await assert.rejects(change(owner, await page("Other"), link, { title: "x" }), { status: 404 });
  const changed = await change(owner, folder, link, { title: "Neu", options: { files: 5 } });
  assert.deepEqual([changed.title, changed.options.files, changed.options.visitFiles, changed.options.name], ["Neu", 5, 5, "required"]);
  assert.equal((await change(owner, folder, link, { enabled: false })).state, "paused");
  assert.equal((await collectPage(token, undefined)).state, "closed");
  await change(owner, folder, link, { enabled: true });
  assert.equal((await collectPage(token, undefined)).state, "open");
  const renewed = await change(owner, folder, link, {}, "renew");
  assert.notEqual(renewed.url, link.url);
  assert.equal((await collectPage(token, undefined)).state, "closed");
  await removeLink(owner, folder, link);
  assert.deepEqual((await listCollectLinks(owner, folder)).links, []);
  assert.equal((await collectPage(renewed.url.split("/").pop(), undefined)).state, "closed");
});

test("every way a link ends reads the same, and the same as an address that never was", async () => {
  const closedOne = async (token: string) => {
    assert.deepEqual(await collectPage(token, undefined), { state: "closed" });
    const answer = await ask({ token, address: newAddress() }, "GET", "challenge");
    return [answer.status, answer.body];
  };
  const never = await closedOne(crypto.randomUUID());
  assert.deepEqual(never, [410, { error: COLLECT_TEXTS.closed }]);
  assert.deepEqual(await closedOne("not-a-token"), never);
  const ended = async (why: string, end: (at: { folder: string; link: CollectLink; token: string }) => Promise<void>, state: string | null, as = owner) => {
    const made = await make({}, as);
    const v = await visitor(made.token);
    await end(made);
    assert.deepEqual(await closedOne(made.token), never, why);
    // Somebody on the page already can't go on either.
    const late = await ask(v, "POST", "files", { name: "a.txt", size: 3 });
    assert.deepEqual([late.status, late.body], never, why);
    const row = await one<Parameters<typeof stateOf>[0]>("SELECT * FROM collect_links WHERE id=?", made.link.id);
    assert.equal(row ? (await stateOf(row)).state : null, state, why);
  };
  await ended("paused", async ({ folder, link }) => { await change(owner, folder, link, { enabled: false }); }, "paused");
  await ended("end", async ({ link }) => { await run("UPDATE collect_links SET expires_at=? WHERE id=?", Date.now() - 1, link.id); }, "ended");
  await ended("trash", async ({ folder }) => { await command(owner, { action: "page.delete", pageId: folder }); }, null);
  await ended("archive", async ({ folder }) => { await command(owner, { action: "page.archive", pageId: folder }); }, "folder");
  await ended("lock", async ({ folder }) => { await run("UPDATE pages SET locked=1 WHERE id=?", folder); }, "folder");
  await ended("encrypted space", async () => { await run("UPDATE spaces SET encrypted=1 WHERE id=?", team); }, "folder");
  await assert.rejects(command(owner, { action: "collect.create", pageId: await one<{ id: string }>("SELECT id FROM pages WHERE space_id=? AND kind='folder' AND deleted_at IS NULL AND archived_at IS NULL", team).then((p) => p!.id), title: "x" }), { status: 409 });
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", team);
  await ended("no longer an editor", async () => { await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, editor.id); }, "creator", editor);
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, editor.id);
  await ended("disabled account", async () => { await run("UPDATE users SET disabled=1 WHERE id=?", editor.id); }, "creator", editor);
  await run("UPDATE users SET disabled=0 WHERE id=?", editor.id);
  const { token } = await make();
  await setWorkspaceModules(owner, { workspaceId: wid, turnOff: ["publishing"] });
  assert.deepEqual(await closedOne(token), never);
  await assert.rejects(make(), (e) => hasStatus(e, 403, 409));
  await setWorkspaceModules(owner, { workspaceId: wid, turnOn: ["publishing"] });
  assert.equal((await collectPage(token, undefined)).state, "open");
});

test("a visitor learns nothing about the folder", async () => {
  const { folder, token } = await make({ intro: "Bitte alles." });
  await page("Unterordner Geheim", folder);
  const before = await visitor(token);
  assert.equal((await send(before, "rechnung.txt", "eins")).status, 200);
  const view = await collectPage(token, undefined);
  assert.ok(view.state === "open");
  assert.deepEqual(Object.keys(view.page).sort(), ["bytes", "email", "expiresAt", "fileBytes", "files", "intro", "name", "title", "types"]);
  const v = await visitor(token, { name: "Bob" });
  const second = await send(v, "rechnung.txt", "zwei");
  // Beside the one that has the name; the visitor reads their own name.
  assert.deepEqual([second.status, second.body.name], [200, "rechnung.txt"]);
  const list = await ask<{ files: CollectSent[] }>(v, "GET", "visit");
  assert.deepEqual(list.body.files, [{ id: second.body.id, name: "rechnung.txt", size: 4 }]);
  const stored = await filesIn(folder);
  assert.equal(stored.length, 2);
  assert.equal(new Set(stored.map((f) => f.name)).size, 2);
  const said = JSON.stringify([view, second.body, list.body]);
  for (const secret of [SECRET_NAME, "Geheim", folder, wid, owner.id, owner.name, ...stored.map((f) => f.id)]) assert.ok(!said.includes(secret), secret);
  // No address gives a file back, and nobody else's visit is reachable.
  assert.equal((await ask(v, "GET", `files/${second.body.id}`)).status, 410);
  assert.equal((await ask({ ...before, key: `${before.key!.split(".")[0]}.${v.key!.split(".")[1]}` }, "GET", "visit")).status, 410);
  assert.equal((await ask({ ...v, key: undefined }, "GET", "visit")).status, 410);
  const other = await make();
  assert.equal((await ask({ ...v, token: other.token }, "GET", "visit")).status, 410);
  // Only from our own page.
  assert.equal((await ask(v, "POST", "done", {}, "https://evil.example")).status >= 400, true);
});

test("a password: asked for first, hashed, its guesses limited, its unlock for this link only", async () => {
  const { folder, link, token } = await make({ password: "sommerfest" });
  assert.equal(link.password, true);
  assert.ok(!(await one<{ password_hash: string }>("SELECT password_hash FROM collect_links WHERE id=?", link.id))!.password_hash.includes("sommerfest"));
  assert.deepEqual(await collectPage(token, undefined), { state: "password" });
  const v: Visitor = { token, address: newAddress() };
  assert.deepEqual([(await ask(v, "GET", "challenge")).status, (await ask(v, "POST", "visit", { name: "x" })).status], [401, 401]);
  assert.equal((await ask(v, "POST", "unlock", { password: "falsch" })).status, 401);
  const open = await ask(v, "POST", "unlock", { password: "sommerfest" });
  assert.equal(open.status, 200);
  const cookies = open.headers.getSetCookie();
  assert.ok(cookies.length && cookies.every((c) => /HttpOnly/i.test(c) && c.includes(`/collect/${token}`)), cookies.join("\n"));
  const cookie = cookies[0].split(";")[0];
  assert.equal((await collectPage(token, cookie.slice(cookie.indexOf("=") + 1))).state, "open");
  const inside = await visitor(token, { name: "Ada" }, { cookie });
  assert.equal((await send(inside, "a.txt", "abc")).status, 200);
  const other = await make({ password: "sommerfest" });
  assert.equal((await ask({ token: other.token, address: newAddress(), cookie }, "GET", "challenge")).status, 401);
  // Another password: the old unlock is worth nothing.
  await change(owner, folder, link, { password: "herbstfest" });
  assert.equal((await ask(inside, "GET", "visit")).status, 401);
  const guesser: Visitor = { token, address: newAddress() };
  let status = 0;
  for (let i = 0; i < 40 && status !== 429; i++) status = (await ask(guesser, "POST", "unlock", { password: `falsch${i}` })).status;
  assert.equal(status, 429);
});

test("the spam check, the name and the address", async () => {
  const { link, token } = await make({ options: { name: "required", email: "optional" } });
  const v: Visitor = { token, address: newAddress() };
  const proof = () => solvedProof(`collect:${link.id}`);
  assert.equal((await ask(v, "POST", "visit", { name: "Ada" })).status, 400);
  assert.equal((await ask(v, "POST", "visit", { name: "Ada", proof: await solvedProof("collect:other") })).status, 400);
  assert.equal((await ask(v, "POST", "visit", { name: "Ada", website: "http://x", proof: await proof() })).status, 400);
  assert.equal((await ask(v, "POST", "visit", { name: "Ada", proof: await solvedProof(`collect:${link.id}`, 100) })).status, 429);
  assert.deepEqual((await ask(v, "POST", "visit", { name: " \u202e ", proof: await proof() })).body.error, COLLECT_TEXTS.name);
  assert.deepEqual((await ask(v, "POST", "visit", { name: "Ada", email: "nein", proof: await proof() })).body.error, COLLECT_TEXTS.email);
  const once = await proof();
  assert.equal((await ask(v, "POST", "visit", { name: "Ada", email: "Ada@Example.test", proof: once })).status, 200);
  assert.equal((await ask(v, "POST", "visit", { name: "Ada", proof: once })).status, 400, "each solution once");
  const off = await make({ options: { name: "off", email: "off" } });
  await visitor(off.token, { name: "Ada", email: "ada@example.test" });
  const row = await one<{ name: string; email: string; key_hash: string }>("SELECT name,email,key_hash FROM collect_visits WHERE link_id=?", off.link.id);
  assert.deepEqual([row!.name, row!.email], ["", ""], "never kept unasked");
  assert.match(row!.key_hash, /^[0-9a-f]{64}$/);
});

test("too many visits from one address", async () => {
  const { link, token } = await make();
  const v: Visitor = { token, address: newAddress() };
  let status = 200;
  for (let i = 0; i < 35 && status !== 429; i++) status = (await ask(v, "POST", "visit", { name: "Ada", proof: await solvedProof(`collect:${link.id}`) })).status;
  assert.equal(status, 429);
  assert.equal((await ask({ token, address: newAddress() }, "GET", "challenge")).status, 200, "nobody else");
});

test("limits hold for files sent at once, per visit and for the link", async () => {
  const { folder, link, token } = await make({ options: { files: 5, visitFiles: 3 } });
  const v = await visitor(token);
  const starts = await Promise.all(Array.from({ length: 8 }, (_, i) => ask<{ id: string }>(v, "POST", "files", { name: `a${i}.txt`, size: 4 })));
  assert.equal(starts.filter((s) => s.status === 200).length, 3);
  assert.ok(starts.filter((s) => s.status !== 200).every((s) => s.status === 413 && s.body.error === COLLECT_TEXTS.visit));
  const [one_, two] = starts.filter((s) => s.status === 200).map((s) => s.body.id);
  // Cancelled: the place is free again.
  assert.equal((await ask(v, "DELETE", `files/${one_}`)).status, 200);
  const other = await visitor(token, { name: "Bob" });
  const all_ = await Promise.all([v, other, other, other, other].map((who, i) => send(who, `b${i}.txt`, "vier")));
  assert.equal(all_.filter((s) => s.status === 200).length, 3, "2 are held, 5 fit");
  assert.equal((await filesIn(folder)).length, 3);
  assert.equal((await ask(v, "PUT", `files/${two}?offset=0`, new Uint8Array(Buffer.from("vier")))).status, 200);
  // The same file finished twice at once is one file.
  const twice = await Promise.all([0, 1].map(() => ask(v, "POST", `files/${two}`, {})));
  assert.ok(twice.some((t) => t.status === 200));
  assert.equal((await filesIn(folder)).length, 4);
  assert.equal((await ask(v, "POST", `files/${two}`, {})).status, 200, "asked again after a lost answer");
  const row = (await one<{ files: number; bytes: number }>("SELECT files,bytes FROM collect_links WHERE id=?", link.id))!;
  assert.deepEqual([Number(row.files), Number(row.bytes)], [4, 16]);
});

test("a full link: closed to new visitors, whoever is there can finish", async () => {
  const { folder, token } = await make({ options: { files: 1 } });
  const v = await visitor(token);
  assert.equal((await send(v, "a.txt", "abc")).status, 200);
  assert.equal((await collectPage(token, undefined)).state, "closed");
  assert.equal((await listCollectLinks(owner, folder)).links[0].state, "full");
  assert.deepEqual([(await ask(v, "GET", "visit")).status, (await ask(v, "POST", "done", {})).status], [200, 200]);
  assert.deepEqual((await send(v, "b.txt", "abc")).body.error, COLLECT_TEXTS.visit);
});

test("sizes: per file, per visit, empty, and more than was said", async () => {
  const { token } = await make({ options: { visitMb: 2, fileMb: 1 } });
  const v = await visitor(token);
  assert.deepEqual((await ask(v, "POST", "files", { name: "a.txt", size: MB + 1 })).body.error, COLLECT_TEXTS.large);
  assert.deepEqual((await ask(v, "POST", "files", { name: "a.txt", size: 0 })).body.error, COLLECT_TEXTS.empty);
  assert.equal((await ask(v, "POST", "files", { name: "a.txt", size: MB })).status, 200);
  assert.equal((await ask(v, "POST", "files", { name: "b.txt", size: MB })).status, 200);
  assert.deepEqual((await ask(v, "POST", "files", { name: "c.txt", size: 1 })).body.error, COLLECT_TEXTS.visit);
  const w = await visitor((await make()).token);
  const small = (await ask<{ id: string }>(w, "POST", "files", { name: "a.txt", size: 3 })).body.id;
  assert.ok((await ask(w, "PUT", `files/${small}?offset=0`, new Uint8Array(100))).status >= 400);
  assert.ok((await ask(w, "POST", `files/${small}`, {})).status >= 400, "not all there");
});

test("kinds of files by what is in them; a refusal leaves nothing on disk", async () => {
  const { folder, link, token } = await make({ options: { types: ["image"] } });
  const v = await visitor(token);
  assert.equal((await ask(v, "POST", "files", { name: "a.exe", size: 5 })).status, 415);
  const before = onDisk();
  const fake = await send(v, "bild.png", "MZ this is no picture", "image/png");
  assert.deepEqual([fake.status, fake.body.error], [415, COLLECT_TEXTS.type]);
  assert.equal(onDisk(), before);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM collect_files WHERE visit_id=?", v.key!.split(".")[0]))!.n), 0);
  assert.equal((await send(v, "bild.png", png(40, 40), "image/png")).status, 200);
  assert.deepEqual((await filesIn(folder)).map((f) => f.mime), ["image/png"]);
  assert.equal(Number((await one<{ files: number }>("SELECT files FROM collect_links WHERE id=?", link.id))!.files), 1);
  // Scripts follow today's upload rules: stored, never as something a browser runs.
  const any = await make();
  const w = await visitor(any.token);
  assert.equal((await send(w, "seite.html", "<script>alert(1)</script>", "image/png")).status, 200);
  assert.ok((await filesIn(any.folder)).every((f) => f.mime !== "image/png"));
  const path = uploadPath((await filesIn(folder))[0].id);
  assert.ok(existsSync(path) && statSync(path).size === png(40, 40).length && readFileSync(path).length);
  assert.equal(await acceptsFile([], "x.bin", path), true);
  assert.equal(await acceptsFile(["pdf"], "x.pdf", path), false);
  assert.equal(await acceptsFile(["pdf"], "x.png", path), false);
});

test("a subfolder per person: by the name, never into one that exists, never a path", async () => {
  const { folder, token } = await make({ options: { subfolders: true } });
  const existing = await page("Ada", folder);
  const a = await visitor(token, { name: "ada" });
  await Promise.all([send(a, "1.txt", "eins"), send(a, "2.txt", "zwei"), send(a, "3.txt", "drei")]);
  const below = () => all<{ id: string; title: string }>("SELECT id,title FROM pages WHERE parent_id=? AND deleted_at IS NULL ORDER BY title", folder);
  assert.deepEqual((await below()).map((p) => p.title), ["Ada", "ada (2)"]);
  assert.equal((await filesIn(existing)).length, 0);
  assert.equal((await filesIn(folder)).length, 0);
  assert.equal((await filesIn((await below())[1].id)).length, 3);
  const b = await visitor(token, { name: "ada" });
  await send(b, "1.txt", "eins");
  const c = await visitor(token, { name: "../../etc/passwd" });
  assert.equal((await send(c, "../../x/böse.txt", "eins")).status, 200);
  const now = await below();
  assert.equal(now.length, 4);
  assert.ok(now.some((p) => p.title === "ada (3)"));
  assert.ok(now.every((p) => !/[/\\]/.test(p.title)), JSON.stringify(now));
  for (const p of now) for (const f of await filesIn(p.id)) assert.ok(!/[/\\]/.test(f.name), f.name);
  // Moved to the trash meanwhile: a new one, nothing lands in the trash.
  const gone = now.find((p) => p.title === "ada (3)")!;
  await command(owner, { action: "page.delete", pageId: gone.id });
  assert.equal((await send(b, "2.txt", "zwei")).status, 200);
  assert.equal((await filesIn(gone.id)).filter((f) => f.name.startsWith("2")).length, 0);
});

test("full storage: a sentence without numbers, nothing kept", async () => {
  const { folder, token } = await make();
  const v = await visitor(token);
  const { saveStorageLimit } = limitStorage();
  await saveStorageLimit(1);
  const before = onDisk();
  const big = Buffer.alloc(2 * MB, 65);
  const refused = await send(v, "gross.txt", big);
  assert.deepEqual([refused.status, refused.body.error], [413, COLLECT_TEXTS.room]);
  assert.equal(onDisk(), before);
  assert.equal((await filesIn(folder)).length, 0);
  await saveStorageLimit(null);
  assert.equal((await send(v, "gross.txt", big)).status, 200);
});
// The workspace's own storage limit, as an administrator sets it.
function limitStorage() {
  return {
    saveStorageLimit: async (mb: number | null) => {
      await run("UPDATE workspaces SET quota_mb=? WHERE id=?", mb, wid);
    },
  };
}

test("one notification per visit: when it is done, or once it is quiet", async () => {
  const { folder, token } = await make({ options: { followers: true } });
  await run("INSERT INTO page_follows(page_id,user_id,created_at) VALUES(?,?,?)", folder, viewer.id, Date.now());
  await collectRound(Date.now() + QUIET_MS + 1000);
  const start = (await notes(owner)).length;
  const v = await visitor(token);
  await send(v, "a.txt", "eins");
  await send(v, "b.txt", "zwei");
  assert.equal((await notes(owner)).length, start);
  await ask(v, "POST", "done", {});
  const [note] = (await notes(owner)).slice(-1);
  assert.equal((await notes(owner)).length, start + 1);
  assert.equal(note.subtype, "files_collected");
  assert.match(note.body, /Ada hat 2 Dateien geschickt/);
  assert.equal((await notes(viewer)).length, 1);
  assert.equal((await notes(stranger)).length, 0);
  await ask(v, "POST", "done", {});
  await collectRound();
  assert.equal((await notes(owner)).length, start + 1, "nothing new");
  // Without "done": after ten quiet minutes, once.
  await send(v, "c.txt", "drei");
  await collectRound(Date.now());
  assert.equal((await notes(owner)).length, start + 1);
  await Promise.all([collectRound(Date.now() + QUIET_MS + 1000), collectRound(Date.now() + QUIET_MS + 1000)]);
  assert.equal((await notes(owner)).length, start + 2);
});

test("who sent a file: for those who edit the folder; the address goes after 90 days, the name with the file", async () => {
  const { folder, link, token } = await make({ options: { email: "required" } });
  const v = await visitor(token, { name: "Ada", email: "ada@example.test" });
  await send(v, "a.txt", "eins");
  const listing = (as: Identity, query: Parameters<typeof listFolder>[2] = {}) => listFolder(as, folder, query);
  const [file] = (await listing(owner)).files;
  assert.deepEqual([file.sentBy, file.createdBy], [{ name: "Ada", email: "ada@example.test" }, null]);
  const seen = await listing(viewer);
  assert.deepEqual(seen.files[0].sentBy, { name: "", email: "" });
  assert.ok(!JSON.stringify(seen).includes("ada@"));
  assert.deepEqual([(await listing(owner, { person: "sent" })).files.length, (await listing(owner, { person: owner.id })).files.length, (await listing(owner)).sent], [1, 0, true]);
  const versions = await listFileVersions(owner, file.id);
  assert.ok(!JSON.stringify(versions).includes(owner.id), "not the link's owner as the one who uploaded it");
  await removeLink(owner, folder, link);
  assert.equal((await listing(owner)).files[0].sentBy!.name, "Ada", "deleting the link leaves who sent it");
  await collectRound(Date.now() + (COLLECT_EMAIL_DAYS + 1) * DAY);
  assert.deepEqual((await listing(owner)).files[0].sentBy, { name: "Ada", email: "" });
  await run("DELETE FROM files WHERE id=?", file.id);
  await collectRound(Date.now() + 2 * DAY);
  assert.equal(await one("SELECT 1 FROM collect_visits WHERE id=?", v.key!.split(".")[0]), undefined);
});

test("the content archive brings back who sent a file, a viewer's names nobody", async () => {
  const { exportArchive, importArchive, readZip } = await import("../modules/import-export/archive");
  const { link, token } = await make({ options: { email: "optional", subfolders: true } });
  const v = await visitor(token, { name: "Grace", email: "grace@example.test" });
  await send(v, "a.txt", "eins");
  await send(v, "b.txt", "zwei");
  const manifest = async (as: Identity) => (await readZip(await exportArchive(as, wid))).get("flowplan.json")!.toString();
  assert.ok((await manifest(owner)).includes("grace@example.test"));
  assert.ok(!(await manifest(viewer)).includes("grace@example.test"));
  assert.ok(!(await manifest(owner)).includes(token) && !(await manifest(owner)).includes(link.id), "the links stay behind");
  const target = await createWorkspace(owner.id, "Archiv");
  await importArchive(owner, target, await exportArchive(owner, wid));
  const rows = await all<{ name: string; email: string; link_id: null; files: number; told: number }>(
    "SELECT DISTINCT v.name,v.email,v.link_id,v.files,v.told FROM collect_visits v JOIN collect_files c ON c.visit_id=v.id JOIN files f ON f.id=c.file_id JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=? AND v.name='Grace'",
    target,
  );
  assert.deepEqual(rows.map((r) => [r.email, r.link_id, Number(r.files), Number(r.told)]), [["grace@example.test", null, 2, 2]]);
});

test("accounts: a merge moves the links, deleting the account ends them", async () => {
  const { mergeAccounts } = await import("../modules/auth/account-merge");
  const { deleteAccount } = await import("../modules/auth/account-deletion");
  const admin = { ...owner, isAdmin: true };
  const twin = await user("Twin"),
    one_ = await user("One");
  for (const who of [twin, one_]) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, "editor");
  const { link, token } = await make({}, twin);
  await mergeAccounts(admin, twin.id, one_.id);
  assert.equal((await one<{ created_by: string }>("SELECT created_by FROM collect_links WHERE id=?", link.id))!.created_by, one_.id);
  assert.equal((await collectPage(token, undefined)).state, "open");
  await run("UPDATE users SET disabled=1 WHERE id=?", one_.id);
  await deleteAccount(admin, one_.id);
  assert.equal(await one("SELECT 1 FROM collect_links WHERE id=?", link.id), undefined);
});

test("MCP: made, listed, changed and deleted; no end said is 30 days", async () => {
  const { handleMcpMessage } = await import("../modules/mcp/mcp");
  const { localizedMessage } = await import("../modules/i18n/i18n-errors");
  const client = mcpClient(handleMcpMessage);
  const answered = (name: string, input: McpArguments, as = owner) => client.call({ ...as, apiScope: "write" }, name, input);
  const call = async (name: string, input: McpArguments) => mcpJson(await answered(name, input), linkSchema);
  const listed = async (pageId: string) => mcpJson(await answered("list_collect_links", { pageId }), z.object({ links: z.array(linkSchema) })).links;
  const folder = await page("MCP");
  const link = await call("create_collect_link", { pageId: folder, title: "Belege", types: ["pdf"], visitFiles: 4 });
  assert.ok(Math.abs(link.expiresAt! - Date.now() - 30 * DAY) < 60_000);
  assert.deepEqual([link.options.types, link.options.visitFiles, link.options.files, link.password], [["pdf"], 4, COLLECT_DEFAULTS.files, false]);
  const paused = await call("update_collect_link", { pageId: folder, linkId: link.id, paused: true, endsAt: null, newAddress: true });
  assert.deepEqual([paused.state, paused.expiresAt, paused.title, paused.url === link.url], ["paused", null, "Belege", false]);
  assert.equal((await listed(folder)).length, 1);
  const refused = await answered("list_collect_links", { pageId: folder }, viewer);
  await assert.rejects(listCollectLinks(viewer, folder), (e) => hasStatus(e, 403) && refused.error && refused.text === localizedMessage(rejectionMessage(e), "en"));
  assert.equal((await answered("delete_collect_link", { pageId: folder, linkId: link.id })).error, false);
  assert.equal((await listed(folder)).length, 0);
});

test("listed with everything shared and for administrators, who can end it; reported and taken down", async () => {
  const { sharingOverview } = await import("../modules/workspaces/sharing-overview");
  const { securityAction, securityOverview } = await import("../modules/auth/security-admin");
  const reports = await import("../modules/publishing/content-reports");
  const admin = { ...owner, isAdmin: true };
  const { folder, link, token } = await make({ password: "geheim-genug" }, editor);
  const listed = async (as: Identity) => (await sharingOverview(as)).rows.filter((p) => p.pageId === folder).flatMap((p) => p.shares.filter((s) => s.kind === "collect"));
  const [seen] = await listed(editor);
  assert.deepEqual([seen.id, seen.name, seen.open, seen.password, seen.by], [link.id, "Fotos vom Fest", true, true, "Editor"]);
  assert.deepEqual(await listed(viewer), []);
  const overview = JSON.stringify(await securityOverview(Date.now(), admin));
  assert.ok(overview.includes(link.id.slice(0, 12)) && !overview.includes(token));
  await securityAction(admin, { action: "share.revoke", id: link.id.slice(0, 12) }, new Headers());
  assert.equal((await collectPage(token, undefined)).state, "closed");
  const bad = await make();
  await reports.submitReport({ collect: bad.token, reason: "fraud", explanation: "Falscher Name.", name: "Nina", email: "nina@example.test", goodFaith: true }, new Headers({ "x-forwarded-for": newAddress() }));
  const report = (await one<{ id: string }>("SELECT id FROM content_reports WHERE target='collect'"))!;
  await reports.decideReport(admin, { id: report.id, decision: "restricted", note: "Betrug" });
  assert.equal((await collectPage(bad.token, undefined)).state, "closed");
});

test("options read from the database never open more than they say", () => {
  assert.deepEqual(readCollectOptions("{broken"), COLLECT_DEFAULTS);
  assert.deepEqual(readCollectOptions(null), COLLECT_DEFAULTS);
});
