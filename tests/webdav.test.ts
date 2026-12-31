// Folders as a network drive (#1663): lib/webdav*.ts behind a real HTTP
// server, spoken to as Finder, the Explorer, Word and rclone do.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { Identity } from "../lib/types";
import type { WebdavSettings } from "../lib/webdav-shared";
import { davRequest, webdavServer, type DavAnswer, type DavRequest } from "./helpers/webdav-server";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-webdav-"));
process.env.APP_URL = "http://flowplan.test";

const { all, one, run, id, transaction } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const { listFileVersions } = await import("../lib/file-versions");
const { storeUpload } = await import("../lib/page-upload");
const { uploadsDir } = await import("../lib/storage");
const { incomingDir } = await import("../lib/multipart-stream");
const { currentLock, lockFile, unlockFile } = await import("../lib/office-locks");
const { webdavRound, webdavSettings } = await import("../lib/webdav-passwords");
const { parseXml, XmlError } = await import("../lib/webdav-xml");
const { parseIf } = await import("../lib/webdav-locks");
const { pathSegments } = await import("../lib/webdav");
const handler = await import("../app/api/webdav/[[...path]]/handler");

await saveInstanceSettings({ webdav: true, maxUploadMb: 100 });
const server = await webdavServer(handler);
after(() => server.close());

type Person = Identity;
async function person(name: string): Promise<Person> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false } as unknown as Person;
}
const owner = await person("Olga"),
  editor = await person("Emil"),
  viewer = await person("Vera"),
  stranger = await person("Stefan");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await createWorkspace(stranger.id, "Anderswo");
const space = async (name: string, by = owner) => ((await command(by, { action: "space.create", workspaceId: wid, name, visibility: "team" })) as { id: string }).id;
const team = await space("Team"),
  other = await space("Archiv");
const page = async (title: string, { kind = "folder", parentId, spaceId = team, by = owner }: { kind?: string; parentId?: string; spaceId?: string; by?: Person } = {}) =>
  ((await command(by, { action: "page.create", workspaceId: wid, spaceId, title, kind, ...(parentId ? { parentId } : {}) })) as { id: string }).id;
const fileIn = async (pageId: string, name: string, data: string | Buffer, mime = "text/plain", by = owner) => {
  const file = { id: id(), name, mime, content: Buffer.from(data) };
  await storeUpload(by, { id: pageId, workspace_id: wid }, file);
  await run("UPDATE files SET in_folder=1 WHERE id=?", file.id);
  return file.id;
};

type Drive = (method: string, path: string, request?: DavRequest) => Promise<DavAnswer>;
const basic = (password: string, name = "x") => `Basic ${Buffer.from(`${name}:${password}`).toString("base64")}`;
async function drive(who: Person, scope: "read" | "write" = "write", spaces: string[] | null = null): Promise<Drive & { password: string; passwordId: string }> {
  const made = (await command(who, { action: "webdav.create", name: "Test", scope, spaces })) as { id: string; password: string };
  const send: Drive = (method, path, request = {}) => davRequest(server.port, method, `/api/webdav${path}`, { ...request, headers: { authorization: basic(made.password), ...request.headers } });
  return Object.assign(send, { password: made.password, passwordId: made.id });
}
const mine = await drive(owner);
const hrefs = (answer: DavAnswer) => [...answer.text.matchAll(/<d:response><d:href>([^<]*)<\/d:href>/g)].map((m) => decodeURIComponent(m[1]).replace("/api/webdav", ""));
const list = async (dav: Drive, path: string) => {
  const answer = await dav("PROPFIND", path, { headers: { depth: "1" } });
  assert.equal(answer.status, 207, answer.text);
  return hrefs(answer).slice(1);
};
const stored = (pageId: string) => all<{ id: string; name: string; size: number; version: number; mime: string }>("SELECT id,name,size,version,mime FROM files WHERE page_id=? AND in_folder=1 AND deleted_at IS NULL ORDER BY name", pageId);
const trashed = (fileId: string) => one<{ deleted_at: string | null }>("SELECT deleted_at FROM files WHERE id=?", fileId);
const to = (path: string, extra: Record<string, string> = {}) => ({ headers: { destination: `${server.url}/api/webdav${path}`, ...extra } });
const LOCK_BODY = (scope = "exclusive") => `<?xml version="1.0" encoding="utf-8" ?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:${scope}/></D:lockscope><D:locktype><D:write/></D:locktype><D:owner><D:href>PC\\olga</D:href></D:owner></D:lockinfo>`;
const takeLock = async (dav: Drive, path: string, depth = "0") => {
  const answer = await dav("LOCK", path, { headers: { depth, timeout: "Second-3600" }, body: LOCK_BODY() });
  return { answer, token: /^<(opaquelocktoken:[^>]+)>$/.exec(answer.headers["lock-token"]?.toString() || "")?.[1] ?? "" };
};
const versions = async (fileId: string) => (await listFileVersions(owner, fileId)).versions.length;

test("switched off nothing answers, and nobody makes an app password", async () => {
  await saveInstanceSettings({ webdav: false });
  for (const method of ["OPTIONS", "GET", "PROPFIND", "PUT"]) assert.equal((await mine(method, "/Team/")).status, 404);
  await assert.rejects(command(owner, { action: "webdav.create", name: "x", scope: "read", spaces: null }), /ausgeschaltet/);
  assert.equal((await bootstrap(owner, wid)).instance.webdav, undefined);
  await saveInstanceSettings({ webdav: true });
  assert.equal((await bootstrap(owner, wid)).instance.webdav, true);
});

test("sign-in: only with an app password that is valid", async () => {
  const open = await davRequest(server.port, "PROPFIND", "/api/webdav/", { headers: { depth: "0" } });
  assert.equal(open.status, 401);
  assert.match(open.headers["www-authenticate"]!, /^Basic realm="Flowplan"/);
  const options = await davRequest(server.port, "OPTIONS", "/api/webdav/");
  assert.equal(options.status, 200);
  assert.equal(options.headers.dav, "1, 2");
  assert.equal(options.headers["ms-author-via"], "DAV");
  assert.match(options.headers.allow!, /PROPFIND.*LOCK/);
  const windows = await davRequest(server.port, "OPTIONS", "/", { headers: { "user-agent": "Microsoft-WebDAV-MiniRedir/10.0.22631" } });
  assert.equal(windows.headers.dav, "1, 2");

  const at = (password: string) => davRequest(server.port, "PROPFIND", "/api/webdav/", { headers: { depth: "0", authorization: basic(password, "olga@example.test") } });
  const made = (await command(owner, { action: "webdav.create", name: "Laptop", scope: "write", spaces: null, days: 1 })) as { id: string; password: string; username: string; address: string };
  assert.equal(made.username, "olga@example.test");
  assert.equal(made.address, "http://flowplan.test/api/webdav/");
  assert.equal((await at(made.password)).status, 207);
  assert.equal((await at("wrong")).status, 401);
  assert.ok(!JSON.stringify(await all("SELECT * FROM webdav_passwords")).includes(made.password), "only a hash is kept");
  const shown = (await webdavSettings(owner)).passwords.find((p) => p.id === made.id)!;
  assert.ok(shown.lastUsedAt && shown.expiresAt);
  await run("UPDATE webdav_passwords SET expires_at=1 WHERE id=?", made.id);
  assert.equal((await at(made.password)).status, 401);
  await run("UPDATE webdav_passwords SET expires_at=NULL WHERE id=?", made.id);
  await run("UPDATE users SET disabled=1 WHERE id=?", owner.id);
  assert.equal((await at(made.password)).status, 401);
  await run("UPDATE users SET disabled=0 WHERE id=?", owner.id);
  await command(editor, { action: "webdav.revoke", id: made.id });
  assert.equal((await at(made.password)).status, 207, "only their own");
  await command(owner, { action: "webdav.revoke", id: made.id });
  assert.equal((await at(made.password)).status, 401);
  assert.equal((await mine("POST", "/Team/", { headers: { "x-flowplan-dav-method": "PROPFIND" } })).status, 405, "nobody names the method themselves");
});

test("app passwords: at most 20, never for an API token or a space of others", async () => {
  const make = (by: Person, spaces: string[] | null = null) => command(by, { action: "webdav.create", name: "n", scope: "read", spaces });
  await assert.rejects(make(stranger, [team]), /Bereich/);
  await assert.rejects(make({ ...owner, apiScope: "write" } as Person), /API-Token/);
  for (let i = 0; i < 20; i++) await make(stranger);
  await assert.rejects(make(stranger), /Höchstens 20/);
});

test("the tree: spaces, folders below, nothing else", async () => {
  const top = await page("Projekte");
  await page("Rom", { parentId: top });
  const note = await page("Notiz", { kind: "document" });
  await page("Unter einer Notiz", { parentId: note });
  await fileIn(top, "Plan.txt", "plan");
  await fileIn(top, "plan.txt", "PLAN");
  const secret = await space("Geheim");
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", secret);

  const spaces = await list(mine, "/");
  assert.ok(spaces.includes("/Team/") && spaces.includes("/Archiv/"));
  assert.ok(!spaces.some((s) => /Geheim/.test(s)));
  assert.equal((await mine("PROPFIND", "/Geheim/", { headers: { depth: "1" } })).status, 404);
  assert.deepEqual((await list(mine, "/Team/")).sort(), ["/Team/Projekte/", "/Team/Unter einer Notiz/"]);
  const inside = await list(mine, "/Team/Projekte/");
  assert.equal(inside.length, 3);
  assert.ok(inside.includes("/Team/Projekte/Rom/"));
  // Two files of one name: both are there and both can be read.
  const files = inside.filter((h) => !h.endsWith("/"));
  const contents = await Promise.all(files.map(async (h) => (await mine("GET", encodeURI(h))).text));
  assert.deepEqual(contents.sort(), ["PLAN", "plan"]);
  assert.equal((await mine("GET", "/team/PROJEKTE/PLAN.TXT")).status, 200, "whatever its case");

  assert.deepEqual(await list(await drive(stranger).catch(async () => ((await run("DELETE FROM webdav_passwords WHERE user_id=?", stranger.id)), await drive(stranger))), "/").then((l) => l.filter((h) => /^.(Team|Archiv).$/.test(h))), []);
  const chosen = await drive(owner, "write", [other]);
  assert.deepEqual(await list(chosen, "/"), ["/Archiv/"]);
  assert.equal((await chosen("PROPFIND", "/Team/", { headers: { depth: "1" } })).status, 404);
  assert.equal((await chosen("PUT", "/Team/Projekte/x.txt", { body: "x" })).status, 409);
});

test("PROPFIND: properties, depth, bodies that are none", async () => {
  const folder = await page("Eigenschaften");
  await fileIn(folder, "a & b.txt", "hello");
  const ask = (props: string, depth = "0", path = "/Team/Eigenschaften/a%20%26%20b.txt") => mine("PROPFIND", path, { headers: { depth }, body: `<?xml version="1.0"?><propfind xmlns="DAV:"><prop>${props}</prop></propfind>` });
  const one = await ask('<getcontentlength/><getetag/><resourcetype/><x:mood xmlns:x="urn:test"/>');
  assert.match(one.text, /<d:getcontentlength>5<\/d:getcontentlength>/);
  assert.match(one.text, /<d:getetag>&quot;[^&]+&quot;<\/d:getetag>/);
  assert.match(one.text, /<x:mood xmlns:x="urn:test"\/><\/d:prop><d:status>HTTP\/1.1 404/);
  assert.match(one.text, /<d:href>\/api\/webdav\/Team\/Eigenschaften\/a%20%26%20b\.txt<\/d:href>/);
  const infinite = await ask("<getetag/>", "infinity", "/Team/");
  assert.equal(infinite.status, 403);
  assert.match(infinite.text, /<d:propfind-finite-depth\/>/);
  assert.equal((await ask("<getetag/>", "7")).status, 400);
  const send = (body: string) => mine("PROPFIND", "/Team/", { headers: { depth: "0" }, body });
  assert.equal((await send("<propfind")).status, 400);
  assert.equal((await send('<!DOCTYPE p [<!ENTITY a SYSTEM "file:///etc/passwd">]><propfind xmlns="DAV:"><prop><a>&a;</a></prop></propfind>')).status, 400);
  assert.equal((await send(`<propfind xmlns="DAV:">${"<a>".repeat(60)}${"</a>".repeat(60)}</propfind>`)).status, 400);
  assert.equal((await send(" ".repeat(300_000))).status, 413);
  assert.doesNotMatch((await ask("<quota-available-bytes/>", "0", "/Team/")).text, /quota-available-bytes>\d/);
});

test("the XML reader takes no document type, no unknown entity, no half element", () => {
  for (const bad of ["", "<a>", "<a></b>", "<a/><b/>", "x<a/>", "<a>&x;</a>", "<!DOCTYPE a><a/>", "<p:a/>", '<a xmlns:p=""/>', "<a>&#0;</a>"]) assert.throws(() => parseXml(bad), XmlError, bad);
  const root = parseXml('\ufeff<?xml version="1.0"?><!-- c --><D:a xmlns:D="DAV:" b="1>2"><c xmlns="urn:x">1 &lt; <![CDATA[2<]]></c></D:a>');
  assert.deepEqual([root.ns, root.name, root.children[0].ns, root.children[0].text], ["DAV:", "a", "urn:x", "1 < 2<"]);
});

test("the If header", () => {
  assert.deepEqual(parseIf('<http://x/a> (<opaquelocktoken:1> ["e"]) (Not <DAV:no-lock>)'), [
    { resource: "http://x/a", conditions: [{ not: false, token: "opaquelocktoken:1" }, { not: false, etag: '"e"' }] },
    { resource: "http://x/a", conditions: [{ not: true, token: "DAV:no-lock" }] },
  ]);
  for (const bad of ["", "()", "(<a>", "abc", "(<a> x)"]) assert.equal(parseIf(bad), null, bad);
});

test("addresses that lead nowhere else", async () => {
  await page("Wege");
  for (const path of ["/Team/Wege/%2e%2e%2f%2e%2e%2fetc%2fpasswd", "/Team/Wege/a%2Fb.txt", "/Team/Wege/a%00b", "/Team/%E0%A4%A"]) assert.equal((await mine("PUT", path, { body: "x" })).status, 400, path);
  assert.throws(() => pathSegments("/api/webdav/Team/%2e%2e"));
  assert.deepEqual(pathSegments("/api/webdav//Team///a%20b/"), ["Team", "a b"]);
  assert.equal((await mine("PUT", "/Team/../../files/x", { body: "x" })).status === 201, false);
  await mine("PUT", "/Team/Wege/a.txt", { body: "a" });
  assert.equal((await mine("MOVE", "/Team/Wege/a.txt", { headers: { destination: "http://elsewhere.test/other/a.txt" } })).status, 502);
  assert.equal((await mine("MOVE", "/Team/Wege/a.txt", { headers: { destination: "https://behind-a-proxy.test/api/webdav/Team/Wege/b.txt" } })).status, 201);
});

test("PUT: new, over it a version, in chunks, with conditions", async () => {
  const folder = await page("Schreiben");
  const first = await mine("PUT", "/Team/Schreiben/Notiz.txt", { body: "one" });
  assert.equal(first.status, 201);
  assert.match(first.headers.etag!, /^".+"$/);
  const second = await mine("PUT", "/Team/Schreiben/notiz.TXT", { body: "two", chunked: true });
  assert.equal(second.status, 204);
  const files = await stored(folder);
  assert.deepEqual(files.map((f) => [f.name, f.version, f.mime]), [["Notiz.txt", 2, "text/plain"]]);
  const got = await mine("GET", "/Team/Schreiben/Notiz.txt");
  assert.equal(got.text, "two");
  assert.equal(got.headers.etag, second.headers.etag);
  // A large one in chunks, byte for byte.
  const large = Buffer.alloc(12 * 1024 * 1024, "flowplan ");
  assert.equal((await mine("PUT", "/Team/Schreiben/gro%C3%9F.bin", { body: large, chunked: true })).status, 201);
  assert.ok((await mine("GET", "/Team/Schreiben/gro%C3%9F.bin")).body.equals(large));
  const part = await mine("GET", "/Team/Schreiben/gro%C3%9F.bin", { headers: { range: "bytes=9-16" } });
  assert.deepEqual([part.status, part.text], [206, "flowplan"]);

  assert.equal((await mine("PUT", "/Team/Schreiben/Notiz.txt", { headers: { "if-none-match": "*" }, body: "x" })).status, 412);
  assert.equal((await mine("PUT", "/Team/Schreiben/Notiz.txt", { headers: { "if-match": first.headers.etag! }, body: "x" })).status, 412);
  assert.equal((await mine("PUT", "/Team/Schreiben/Notiz.txt", { headers: { "if-match": second.headers.etag! }, body: "three" })).status, 204);
  assert.equal((await mine("GET", "/Team/Schreiben/Notiz.txt", { headers: { "if-none-match": second.headers.etag! } })).status, 200);
  assert.equal((await mine("GET", "/Team/Schreiben/Notiz.txt", { headers: { "if-none-match": (await mine("HEAD", "/Team/Schreiben/Notiz.txt")).headers.etag! } })).status, 304);

  assert.equal((await mine("PUT", "/Team/Gibt es nicht/a.txt".replaceAll(" ", "%20"), { body: "x" })).status, 409);
  assert.equal((await mine("PUT", "/Team/lose.txt", { body: "x" })).status, 403);
  assert.equal((await mine("PUT", "/lose.txt", { body: "x" })).status, 403);
  assert.equal((await mine("PUT", "/Team/Schreiben", { body: "x" })).status, 405);
  assert.equal((await mine("PUT", "/Team/Schreiben/a.txt", { headers: { "content-range": "bytes 0-1/5" }, body: "x" })).status, 400);
  // Two at once under a new name are one file.
  await Promise.all(["a", "b", "c"].map((body) => mine("PUT", "/Team/Schreiben/Zugleich.txt", { body })));
  assert.equal((await stored(folder)).filter((f) => f.name.startsWith("Zugleich")).length, 1);
  assert.deepEqual(readdirSync(incomingDir(uploadsDir())), [], "nothing is left over");
});

test("limits: size and storage", async () => {
  await page("Grenzen");
  await saveInstanceSettings({ maxUploadMb: 1 });
  const big = Buffer.alloc(1024 * 1024 + 1, 1);
  assert.equal((await mine("PUT", "/Team/Grenzen/a.bin", { body: big })).status, 413);
  assert.equal((await mine("PUT", "/Team/Grenzen/a.bin", { body: big, chunked: true })).status, 413);
  await saveInstanceSettings({ maxUploadMb: 100 });
  await run("UPDATE workspaces SET quota_mb=1 WHERE id=?", wid);
  const full = await mine("PUT", "/Team/Grenzen/a.bin", { body: big });
  assert.equal(full.status, 507);
  assert.match(full.text, /<s:message>/);
  const quota = await (await drive(editor))("PROPFIND", "/Archiv/", { headers: { depth: "0" }, body: '<propfind xmlns="DAV:"><prop><quota-available-bytes/><quota-used-bytes/></prop></propfind>' });
  assert.match(quota.text, /<d:quota-available-bytes>0<.*<d:quota-used-bytes>\d+</);
  await run("UPDATE workspaces SET quota_mb=NULL WHERE id=?", wid);
  assert.deepEqual(readdirSync(incomingDir(uploadsDir())), []);
});

test("a photo loses its location, and is as long as it was sent", async () => {
  const folder = await page("Fotos");
  const photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#fa0" } })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "48/1 8/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "11/1 34/1 0/1" } })
    .toBuffer();
  const answer = await mine("PUT", "/Team/Fotos/a.jpg", { body: photo });
  assert.equal(answer.status, 201);
  const [file] = await stored(folder);
  assert.deepEqual([file.mime, file.size], ["image/jpeg", photo.length]);
  const kept = (await mine("GET", "/Team/Fotos/a.jpg")).body;
  assert.equal(kept.length, photo.length);
  assert.equal((await sharp(kept).metadata()).width, 64);
  assert.ok(!kept.includes(Buffer.from("48/1")));
});

test("rights: viewers, read-only passwords, protected and locked pages", async () => {
  const folder = await page("Rechte");
  const file = await fileIn(folder, "a.txt", "a");
  const changes = async (dav: Drive, path = "/Team/Rechte") => {
    const all = [
      await dav("PUT", `${path}/a.txt`, { body: "x" }),
      await dav("PUT", `${path}/new.txt`, { body: "x" }),
      await dav("DELETE", `${path}/a.txt`),
      await dav("DELETE", `${path}/`),
      await dav("MKCOL", `${path}/neu`),
      await dav("MOVE", `${path}/a.txt`, to(`${path}/b.txt`)),
      await dav("COPY", `${path}/a.txt`, to(`${path}/b.txt`)),
      (await takeLock(dav, `${path}/a.txt`)).answer,
    ];
    return all.map((a) => a.status);
  };
  const looks = await drive(viewer);
  assert.equal((await looks("GET", "/Team/Rechte/a.txt")).text, "a");
  assert.deepEqual([...new Set(await changes(looks))], [403]);
  const readOnly = await drive(owner, "read");
  assert.equal((await readOnly("GET", "/Team/Rechte/a.txt")).text, "a");
  assert.deepEqual([...new Set(await changes(readOnly))], [403]);
  assert.equal((await readOnly("OPTIONS", "/")).headers.dav, "1");
  await run("UPDATE pages SET locked=1 WHERE id=?", folder);
  assert.deepEqual([...new Set(await changes(mine))], [403], "a locked page");
  await run("UPDATE pages SET locked=0 WHERE id=?", folder);
  assert.deepEqual((await stored(folder)).map((f) => [f.id, f.version]), [[file, 1]]);
  const nobody = await drive(stranger);
  assert.equal((await nobody("GET", "/Team/Rechte/a.txt")).status, 404);
});

test("DELETE is the trash", async () => {
  const folder = await page("Weg"),
    below = await page("Darin", { parentId: folder });
  const file = await fileIn(folder, "a.txt", "a");
  await fileIn(below, "b.txt", "b");
  assert.equal((await mine("DELETE", "/Team/Weg/a.txt")).status, 204);
  assert.ok((await trashed(file))?.deleted_at);
  assert.equal((await mine("DELETE", "/Team/Weg/a.txt")).status, 404);
  const hidden = await page("Nur in der App", { kind: "document", parentId: below });
  const refused = await mine("DELETE", "/Team/Weg/");
  assert.equal(refused.status, 403);
  assert.match(refused.text, /Seiten, die hier nicht zu sehen sind/);
  await command(owner, { action: "page.delete", pageId: hidden });
  assert.equal((await mine("DELETE", "/Team/Weg/")).status, 204);
  assert.ok((await one<{ deleted_at: string | null }>("SELECT deleted_at FROM pages WHERE id=?", folder))?.deleted_at);
  assert.equal((await mine("DELETE", "/Team/")).status, 403);
  assert.equal((await mine("DELETE", "/")).status, 403);
});

test("MKCOL", async () => {
  assert.equal((await mine("MKCOL", "/Team/Neu/")).status, 201);
  assert.equal((await mine("MKCOL", "/Team/Neu/Tiefer")).status, 201);
  assert.equal((await mine("MKCOL", "/Team/Neu")).status, 405);
  assert.equal((await mine("MKCOL", "/Team/Fehlt/Tiefer")).status, 409);
  assert.equal((await mine("MKCOL", "/Team/Mit", { body: "<x/>" })).status, 415);
  assert.equal((await mine("MKCOL", "/Neuer%20Bereich")).status, 403);
  assert.deepEqual(await list(mine, "/Team/Neu"), ["/Team/Neu/Tiefer/"]);
});

test("MOVE and COPY of files", async () => {
  const a = await page("Quelle"),
    b = await page("Ziel");
  const file = await fileIn(a, "a.txt", "content");
  assert.equal((await mine("MOVE", "/Team/Quelle/a.txt", to("/Team/Ziel/b.md"))).status, 201);
  assert.deepEqual((await stored(b)).map((f) => [f.id, f.name, f.mime]), [[file, "b.md", "text/markdown"]], "the same file with its new name");
  assert.equal((await mine("COPY", "/Team/Ziel/b.md", to("/Team/Quelle/b.md"))).status, 201);
  const [copy] = await stored(a);
  assert.notEqual(copy.id, file);
  await mine("PUT", "/Team/Quelle/b.md", { body: "changed" });
  assert.equal((await mine("COPY", "/Team/Quelle/b.md", to("/Team/Ziel/b.md", { overwrite: "F" }))).status, 412);
  assert.equal((await mine("COPY", "/Team/Quelle/b.md", to("/Team/Ziel/b.md"))).status, 204);
  assert.equal((await mine("GET", "/Team/Ziel/b.md")).text, "changed");
  assert.equal(await versions(file), 2);
  // Moved onto another one: its next version, the source in the trash.
  assert.equal((await mine("PUT", "/Team/Quelle/b.md", { body: "again" })).status, 204);
  assert.equal((await mine("MOVE", "/Team/Quelle/b.md", to("/Team/Ziel/b.md"))).status, 204);
  assert.equal((await mine("GET", "/Team/Ziel/b.md")).text, "again");
  assert.equal(await versions(file), 3);
  assert.ok((await trashed(copy.id))?.deleted_at);
  // Only the case.
  assert.equal((await mine("MOVE", "/Team/Ziel/b.md", to("/Team/Ziel/B.md"))).status, 201);
  assert.equal((await stored(b))[0].name, "B.md");
  assert.equal((await mine("MOVE", "/Team/Ziel/B.md", to("/Team/Ziel/B.md"))).status, 403);
  assert.equal((await mine("MOVE", "/Team/Ziel/B.md", to("/Team/Fehlt/B.md"))).status, 409);
});

test("MOVE and COPY of folders", async () => {
  const a = await page("Baum"),
    deep = await page("Ast", { parentId: a });
  await fileIn(a, "1.txt", "1");
  await fileIn(deep, "2.txt", "2");
  assert.equal((await mine("COPY", "/Team/Baum/", to("/Archiv/Kopie/"))).status, 201);
  assert.deepEqual(await list(mine, "/Archiv/Kopie/"), ["/Archiv/Kopie/Ast/", "/Archiv/Kopie/1.txt"]);
  assert.equal((await mine("GET", "/Archiv/Kopie/Ast/2.txt")).text, "2");
  assert.equal((await mine("COPY", "/Team/Baum/", to("/Archiv/Leer/", { depth: "0" }))).status, 201);
  assert.deepEqual(await list(mine, "/Archiv/Leer/"), []);
  assert.equal((await mine("MOVE", "/Team/Baum/", to("/Team/Baum/Ast/Kreis"))).status, 403);
  assert.equal((await mine("MOVE", "/Team/Baum/Ast", to("/Archiv/Zweig/"))).status, 201);
  assert.equal((await one<{ title: string; space_id: string }>("SELECT title,space_id FROM pages WHERE id=?", deep))?.title, "Zweig");
  assert.equal((await mine("GET", "/Archiv/Zweig/2.txt")).text, "2");
  assert.equal((await mine("MOVE", "/Archiv/Zweig/", to("/Archiv/Leer/", { overwrite: "F" }))).status, 412);
  assert.equal((await mine("MOVE", "/Archiv/Zweig/", to("/Archiv/Leer/"))).status, 204);
  assert.deepEqual(await list(mine, "/Archiv/Leer/"), ["/Archiv/Leer/2.txt"]);
  assert.equal((await mine("MOVE", "/Archiv/", to("/Anders/"))).status, 403);
  // Onto the folder it lies in: refused, nothing in it is touched.
  const outer = await page("Hülle"),
    inner = await page("Kern", { parentId: outer });
  await fileIn(outer, "bleibt.txt", "b");
  await fileIn(inner, "innen.txt", "i");
  for (const method of ["MOVE", "COPY"]) {
    assert.equal((await mine(method, "/Team/H%C3%BClle/Kern/", to("/Team/H%C3%BClle/"))).status, 403);
    assert.equal((await mine(method, "/Team/H%C3%BClle/Kern/innen.txt", to("/Team/H%C3%BClle"))).status, 403);
  }
  assert.deepEqual(await list(mine, "/Team/H%C3%BClle/"), ["/Team/Hülle/Kern/", "/Team/Hülle/bleibt.txt"]);
  // A name Flowplan cannot keep: refused before anything is made.
  assert.equal((await mine("COPY", "/Team/H%C3%BClle/Kern/", to("/Archiv/%20Kern/"))).status, 403);
});

test("locks: only with the token", async () => {
  const folder = await page("Schloss");
  await fileIn(folder, "a.txt", "a");
  const emil = await drive(editor);
  const { answer, token } = await takeLock(mine, "/Team/Schloss/a.txt");
  assert.equal(answer.status, 200);
  assert.match(answer.text, /<d:timeout>Second-3\d{3}<\/d:timeout>/);
  const held = { if: `(<${token}>)` };
  assert.equal((await takeLock(emil, "/Team/Schloss/a.txt")).answer.status, 423);
  assert.equal((await emil("PUT", "/Team/Schloss/a.txt", { body: "x" })).status, 423);
  assert.equal((await emil("PUT", "/Team/Schloss/a.txt", { headers: held, body: "x" })).status, 423, "a token of others opens nothing");
  assert.equal((await mine("PUT", "/Team/Schloss/a.txt", { body: "x" })).status, 423);
  assert.equal((await emil("DELETE", "/Team/Schloss/")).status, 423);
  assert.equal((await mine("PUT", "/Team/Schloss/a.txt", { headers: held, body: "b" })).status, 204);
  assert.equal((await mine("PUT", "/Team/Schloss/a.txt", { headers: held, body: "c" })).status, 204);
  assert.equal(await versions((await stored(folder))[0].id), 2, "the saves under one lock are one version");
  assert.equal((await mine("PUT", "/Team/Schloss/a.txt", { headers: { if: "(<opaquelocktoken:none>)" }, body: "x" })).status, 412);
  assert.match((await mine("PROPFIND", "/Team/Schloss/a.txt", { headers: { depth: "0" } })).text, new RegExp(token));
  assert.equal((await mine("LOCK", "/Team/Schloss/a.txt", { headers: { ...held, timeout: "Second-60" } })).status, 200);
  assert.equal((await mine("UNLOCK", "/Team/Schloss/a.txt", { headers: { "lock-token": "<opaquelocktoken:00000000-0000-0000-0000-000000000000>" } })).status, 409);
  assert.equal((await emil("UNLOCK", "/Team/Schloss/a.txt", { headers: { "lock-token": `<${token}>` } })).status, 403);
  assert.equal((await mine("UNLOCK", "/Team/Schloss/a.txt", { headers: { "lock-token": `<${token}>` } })).status, 204);
  assert.equal((await emil("PUT", "/Team/Schloss/a.txt", { body: "x" })).status, 204);

  // A folder with all in it.
  const all = await takeLock(mine, "/Team/Schloss/", "infinity");
  assert.equal(all.answer.status, 200);
  assert.equal((await emil("PUT", "/Team/Schloss/neu.txt", { body: "x" })).status, 423);
  assert.equal((await mine("PUT", "/Team/Schloss/neu.txt", { headers: { if: `<${server.url}/api/webdav/Team/Schloss/> (<${all.token}>)` }, body: "x" })).status, 201);
  assert.equal((await takeLock(emil, "/Team/Schloss/a.txt")).answer.status, 423);
  // Over after its time, and with its password.
  await webdavRound(Date.now() + 3_700_000);
  assert.equal((await emil("PUT", "/Team/Schloss/neu.txt", { body: "y" })).status, 204);
  const short = await drive(owner);
  assert.equal((await takeLock(short, "/Team/Schloss/a.txt")).answer.status, 200);
  await command(owner, { action: "webdav.revoke", id: short.passwordId });
  assert.equal((await emil("PUT", "/Team/Schloss/a.txt", { body: "z" })).status, 204);
  // Shared ones stand beside each other.
  const shared = (dav: Drive) => dav("LOCK", "/Team/Schloss/a.txt", { headers: { depth: "0" }, body: LOCK_BODY("shared") });
  assert.deepEqual([(await shared(mine)).status, (await shared(emil)).status], [200, 200]);
  assert.equal((await takeLock(emil, "/Team/Schloss/a.txt")).answer.status, 423);
});

test("the office editor and a network drive keep out of each other's way", async () => {
  const folder = await page("Büro");
  const file = await fileIn(folder, "a.docx", "a", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.deepEqual(await lockFile(file, "office-lock"), { ok: true });
  const path = "/Team/B%C3%BCro/a.docx";
  for (const [method, extra] of [["PUT", { body: "x" }], ["DELETE", {}], ["MOVE", to("/Team/B%C3%BCro/b.docx")]] as const) assert.equal((await mine(method, path, extra)).status, 423, method);
  assert.equal((await takeLock(mine, path)).answer.status, 423);
  assert.equal((await mine("DELETE", "/Team/B%C3%BCro/")).status, 423);
  assert.equal((await mine("GET", path)).status, 200);
  await unlockFile(file, "office-lock");
  assert.equal((await takeLock(mine, path)).answer.status, 200);
  const refused = await lockFile(file, "office-lock");
  assert.deepEqual(refused, { ok: false, current: "flowplan-webdav" });
  assert.equal(await currentLock(file), null);
});

test("as the Windows Explorer copies a file", async () => {
  const folder = await page("Explorer");
  const agent = { "user-agent": "Microsoft-WebDAV-MiniRedir/10.0.22631", translate: "f" };
  const path = "/Team/Explorer/Bericht.docx";
  assert.equal((await mine("PROPFIND", path, { headers: { ...agent, depth: "0" } })).status, 404);
  assert.equal((await mine("PUT", path, { headers: agent, body: "" })).status, 201);
  const lock = await mine("LOCK", path, { headers: { ...agent, timeout: "Second-3600" }, body: LOCK_BODY() });
  assert.equal(lock.status, 200);
  const held = { ...agent, if: `(${lock.headers["lock-token"]})` };
  const patch = (prop: string) => `<?xml version="1.0" encoding="utf-8" ?><D:propertyupdate xmlns:D="DAV:" xmlns:Z="urn:schemas-microsoft-com:"><D:set><D:prop>${prop}</D:prop></D:set></D:propertyupdate>`;
  const times = patch("<Z:Win32CreationTime>Thu, 01 Jan 2026 10:00:00 GMT</Z:Win32CreationTime><Z:Win32FileAttributes>00000000</Z:Win32FileAttributes>");
  assert.match((await mine("PROPPATCH", path, { headers: held, body: times })).text, /Win32CreationTime.*HTTP\/1.1 200 OK/);
  assert.equal((await mine("HEAD", path, { headers: agent })).headers["content-length"], "0");
  assert.equal((await mine("PUT", path, { headers: held, body: "the content" })).status, 204);
  assert.match((await mine("PROPPATCH", path, { headers: held, body: times })).text, /200 OK/);
  assert.equal((await mine("UNLOCK", path, { headers: { ...agent, "lock-token": lock.headers["lock-token"]!.toString() } })).status, 204);
  const [file] = await stored(folder);
  assert.deepEqual([file.name, file.size, await versions(file.id)], ["Bericht.docx", 11, 1], "one file, one version");
  assert.match((await mine("PROPPATCH", path, { headers: agent, body: patch("<D:getetag>x</D:getetag>") })).text, /403 Forbidden/);
  // A name Windows cannot write is shown as it can.
  await fileIn(folder, "Was: nun?.txt", "nun");
  const shown = hrefs(await mine("PROPFIND", "/Team/Explorer/", { headers: { ...agent, depth: "1" } })).find((h) => /nun/.test(h))!;
  assert.doesNotMatch(shown, /[:?]/);
  assert.equal((await mine("GET", encodeURI(shown), { headers: agent })).text, "nun");
});

test("as Finder copies and what it leaves beside the files", async () => {
  const folder = await page("Finder");
  const agent = { "user-agent": "WebDAVFS/3.0.0 (03008000) Darwin/24.0.0 (arm64)" };
  for (const name of ["Foto.txt", "._Foto.txt"]) {
    const path = `/Team/Finder/${name}`;
    assert.equal((await mine("PUT", path, { headers: agent, body: "" })).status, 201, name);
    const { answer, token } = await takeLock((m, p, r) => mine(m, p, { ...r, headers: { ...agent, ...r?.headers } }), path);
    assert.equal(answer.status, 200, name);
    assert.equal((await mine("PUT", path, { headers: { ...agent, if: `(<${token}>)`, "x-expected-entity-length": "7" }, body: "content", chunked: true })).status, 204, name);
    assert.equal((await mine("UNLOCK", path, { headers: { ...agent, "lock-token": `<${token}>` } })).status, 204);
    assert.equal((await mine("GET", path)).text, "content");
    assert.equal((await mine("PROPFIND", path, { headers: { depth: "0" } })).status, 207);
  }
  assert.equal((await mine("PUT", "/Team/.DS_Store", { body: "x" })).status, 201, "in a space too");
  assert.equal((await mine("PUT", "/.DS_Store", { body: "x" })).status, 201);
  const [photo, ...more] = await stored(folder);
  assert.deepEqual([photo.name, await versions(photo.id), more.length], ["Foto.txt", 1, 0]);
  assert.deepEqual(await list(mine, "/Team/Finder/"), ["/Team/Finder/Foto.txt"]);
  // Too large to keep, taken all the same.
  assert.equal((await mine("PUT", "/Team/Finder/._gross", { body: Buffer.alloc(5 * 1024 * 1024) })).status, 201);
  assert.equal((await mine("GET", "/Team/Finder/._gross")).status, 404);
  assert.equal((await mine("DELETE", "/Team/Finder/._Foto.txt")).status, 204);
  assert.equal((await mine("GET", "/Team/Finder/._Foto.txt")).status, 404);
  assert.equal((await (await drive(editor))("GET", "/Team/.DS_Store")).status, 404, "only for the person");
  // Cut off on the way: Finder says how much it would have been.
  assert.equal((await mine("PUT", "/Team/Finder/Halb.txt", { headers: { ...agent, "x-expected-entity-length": "10" }, body: "half", chunked: true })).status, 400);
  assert.equal((await mine("GET", "/Team/Finder/Halb.txt")).status, 404);
});

test("a program that saves by moving files keeps the file and its versions", async () => {
  const folder = await page("Sichern");
  const file = await fileIn(folder, "Plan.txt", "old");
  const at = (name: string) => `/Team/Sichern/${encodeURIComponent(name)}`;
  // Word: the new one beside it, the old one aside, the new one in its place.
  assert.equal((await mine("PUT", at("~$Plan.txt"), { body: "owner" })).status, 201);
  assert.equal((await mine("PUT", at("~WRD0001.tmp"), { body: "new" })).status, 201);
  assert.equal((await mine("MOVE", at("Plan.txt"), to(at("~WRL0002.tmp")))).status, 201);
  assert.equal((await mine("GET", at("Plan.txt"))).status, 404);
  assert.equal((await mine("GET", at("~WRL0002.tmp"))).text, "old");
  assert.ok((await list(mine, "/Team/Sichern/")).includes("/Team/Sichern/~WRL0002.tmp"));
  assert.equal((await stored(folder)).find((f) => f.id === file)?.name, "Plan.txt", "in the app it never left");
  assert.equal((await mine("MOVE", at("~WRD0001.tmp"), to(at("Plan.txt")))).status, 201);
  assert.equal((await mine("GET", at("Plan.txt"))).text, "new");
  assert.equal((await mine("GET", at("~WRL0002.tmp"))).text, "old");
  assert.equal((await mine("DELETE", at("~WRL0002.tmp"))).status, 204);
  assert.equal((await mine("DELETE", at("~$Plan.txt"))).status, 204);
  assert.deepEqual((await stored(folder)).map((f) => [f.id, f.name, f.version]), [[file, "Plan.txt", 2]]);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", folder))!.n), 1, "no leftovers in the trash");
  // An editor with a backup: moved to "Plan.txt~", written anew.
  assert.equal((await mine("MOVE", at("Plan.txt"), to(at("Plan.txt~")))).status, 201);
  assert.equal((await mine("PUT", at("Plan.txt"), { body: "newer" })).status, 201);
  assert.equal((await stored(folder))[0].version, 3);
  // Undone, or really deleted.
  assert.equal((await mine("MOVE", at("Plan.txt"), to(at("x.tmp")))).status, 201);
  assert.equal((await mine("MOVE", at("x.tmp"), to(at("Plan.txt")))).status, 201);
  assert.equal((await mine("GET", at("Plan.txt"))).text, "newer");
  await mine("MOVE", at("Plan.txt"), to(at("x.tmp")));
  assert.equal((await mine("DELETE", at("x.tmp"))).status, 204);
  assert.ok((await trashed(file))?.deleted_at);
});

test("rename onto the original (vim, rclone, most others) is its next version", async () => {
  const folder = await page("Umbenennen");
  const file = await fileIn(folder, "Plan.txt", "old");
  assert.equal((await mine("PUT", "/Team/Umbenennen/Plan.txt.partial", { body: "new" })).status, 201);
  assert.equal((await mine("MOVE", "/Team/Umbenennen/Plan.txt.partial", to("/Team/Umbenennen/Plan.txt"))).status, 204);
  assert.deepEqual((await stored(folder)).map((f) => [f.id, f.version, f.mime]), [[file, 2, "text/plain"]]);
  assert.equal(await versions(file), 2);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", folder))!.n), 1);
});

test("names are kept as they were sent, or refused", async () => {
  const folder = await page("Namen");
  const at = (name: string) => `/Team/Namen/${encodeURIComponent(name)}`;
  for (const name of [".gitignore", "50 % & mehr #1.txt", "Übung.txt"]) assert.equal((await mine("PUT", at(name), { body: "a" })).status, 201, name);
  assert.equal((await mine("PUT", at(".gitignore"), { body: "b" })).status, 204);
  assert.equal((await mine("MOVE", at("Übung.txt"), to(at(".übung")))).status, 201);
  assert.equal((await mine("GET", at("U\u0308bung.txt"))).status, 404);
  assert.equal((await mine("GET", at(".u\u0308bung"))).status, 200, "however its accents are composed");
  assert.deepEqual((await stored(folder)).map((f) => f.name).sort(), [".gitignore", ".übung", "50 % & mehr #1.txt"].sort());
  assert.equal((await mine("MKCOL", at(".git"))).status, 201);
  for (const name of ["a\\b.txt", " a.txt", `${"x".repeat(201)}.txt`]) {
    assert.equal((await mine("PUT", at(name), { body: "a" })).status, 403, name);
    assert.equal((await mine("MKCOL", at(name))).status, 403, name);
  }
});

test("another workspace: copied, not moved", async () => {
  const second = await createWorkspace(owner.id, "Verein");
  const there = ((await command(owner, { action: "space.create", workspaceId: second, name: "Team", visibility: "team" })) as { id: string }).id;
  await command(owner, { action: "page.create", workspaceId: second, spaceId: there, title: "Ablage", kind: "folder" });
  assert.ok((await list(mine, "/")).includes("/Team (Verein)/"), "a second space of one name says where it is");
  const folder = await page("Hier");
  await fileIn(folder, "a.txt", "a");
  const away = "/Team%20(Verein)/Ablage/";
  assert.equal((await mine("MOVE", "/Team/Hier/a.txt", to(`${away}a.txt`))).status, 403);
  assert.equal((await mine("COPY", "/Team/Hier/a.txt", to(`${away}a.txt`))).status, 201);
  assert.equal((await mine("COPY", "/Team/Hier/", to(`${away}Hier/`))).status, 201);
  assert.equal((await mine("GET", `${away}Hier/a.txt`)).text, "a");
  // The target is there already: what is refused leaves it alone.
  assert.equal((await mine("MOVE", "/Team/Hier/", to(`${away}Hier/`))).status, 403);
  assert.deepEqual(await list(mine, `${away}Hier/`), ["/Team (Verein)/Ablage/Hier/a.txt"]);
  assert.equal((await one<{ workspace_id: string }>("SELECT p.workspace_id FROM files f JOIN pages p ON p.id=f.page_id WHERE p.title='Ablage'"))?.workspace_id, second);
});

test("while the instance is moving everything can be read and nothing changed", async () => {
  await fileIn(await page("Umzug"), "a.txt", "a");
  await run("INSERT INTO instance_settings(key,value) VALUES('instanceMove',?)", JSON.stringify({ readOnlyAt: Date.now() }));
  const refused = await mine("PUT", "/Team/Umzug/a.txt", { body: "x" });
  assert.equal(refused.status, 403);
  assert.match(refused.text, /Umzugs schreibgeschützt/);
  assert.equal((await mine("GET", "/Team/Umzug/a.txt")).text, "a");
  await run("DELETE FROM instance_settings WHERE key='instanceMove'");
});

test("a folder with thousands of files answers at once", async () => {
  const folder = await page("Viele");
  await transaction(async () => {
    for (let i = 0; i < 3000; i++) await run("INSERT INTO files(id,page_id,name,mime,size,in_folder,created_at) VALUES(?,?,?,'text/plain',1,1,'2026-01-02 03:04:05')", `many-${i}`, folder, `${i}.txt`);
  });
  const started = performance.now();
  assert.equal((await list(mine, "/Team/Viele/")).length, 3000);
  assert.ok(performance.now() - started < 4000, `${performance.now() - started} ms`);
});

test("wrong passwords are counted, the right one still opens", async () => {
  const from = (authorization: string) => davRequest(server.port, "PROPFIND", "/api/webdav/", { headers: { depth: "0", authorization, "x-forwarded-for": "203.0.113.9" } });
  let last = 0;
  for (let i = 0; i < 40 && last !== 429; i++) last = (await from(basic(`wrong-${i}`))).status;
  assert.equal(last, 429);
  assert.equal((await from(basic(mine.password))).status, 207);
});

test("the settings name what is chosen", async () => {
  const settings: WebdavSettings = await webdavSettings(owner);
  assert.equal(settings.on, true);
  assert.ok(settings.spaces.some((s) => s.id === team && s.workspace === "Firma"));
  assert.ok(settings.passwords.some((p) => p.spaces?.[0] === "Archiv"), JSON.stringify(settings.passwords));
  assert.ok(!JSON.stringify(settings).includes("token_hash"));
});

// #1996: the administration sees per person how many there are and when one
// was last used, never the passwords, and takes them all away.
test("the security overview counts app passwords per person and revokes them", async () => {
  const { securityAction, securityOverview } = await import("../lib/security-admin");
  const paula = await person("Paula"),
    admin = { ...(await person("Admin")), isAdmin: true } as Person;
  await run("INSERT INTO members VALUES(?,?,?)", wid, paula.id, "editor");
  const first = await drive(paula),
    second = await drive(paula, "read"),
    others = await drive(editor);
  const old = await drive(paula);
  await run("UPDATE webdav_passwords SET expires_at=?,last_used_at=? WHERE id=?", Date.now() - 1000, Date.now() + 99_000, old.passwordId);
  const of = async (who: Person) => (await securityOverview(Date.now(), admin)).appPasswords.find((p) => p.userId === who.id);
  // The expired one opens nothing and does not count.
  assert.deepEqual(await of(paula), { userId: paula.id, owner: "Paula", email: "paula@example.test", count: 2, lastUsedAt: null });
  const used = Date.now() - 5000;
  await run("UPDATE webdav_passwords SET last_used_at=? WHERE id=?", used, second.passwordId);
  assert.equal((await of(paula))!.lastUsedAt, used);
  const told = JSON.stringify((await securityOverview(Date.now(), admin)).appPasswords);
  const { token_hash } = (await one<{ token_hash: string }>("SELECT token_hash FROM webdav_passwords WHERE id=?", first.passwordId))!;
  for (const secret of [first.password, second.password, token_hash, first.passwordId]) assert.ok(!told.includes(secret));

  assert.equal((await first("PROPFIND", "/")).status, 207);
  const after = await securityAction(admin, { action: "webdav.revoke", userId: paula.id }, new Headers());
  assert.ok(!after.appPasswords.some((p) => p.userId === paula.id));
  assert.equal((await first("PROPFIND", "/")).status, 401);
  // Gone in the person's own settings too, and nobody else's touched.
  assert.deepEqual((await webdavSettings(paula)).passwords, []);
  assert.equal((await others("PROPFIND", "/")).status, 207);
  const event = await one<{ actor_id: string; detail: string }>("SELECT actor_id,detail FROM security_events WHERE kind='account.webdav_revoked' AND actor_id=?", admin.id);
  assert.equal(event?.detail, `by an administrator ${paula.id} (3)`);
  await assert.rejects(securityAction(admin, { action: "webdav.revoke", userId: "x" }, new Headers()));
});
