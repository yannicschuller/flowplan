// Protected pages (#950) and media reuse (#947) – what a second security
// review found: unlocking a space one cannot see, live streams outliving
// the unlock, names of protected files in the cover and Files-cell lists of
// open pages, and starter content from a space with protected pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createdResult } from "./helpers/created-result";
import { rejectionStatus } from "./helpers/rejection";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
const dir = mkdtempSync(join(tmpdir(), "flowplan-protected-second-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
const { all, id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { sessionUnlockKey } = await import("../modules/auth/auth");
const protection = await import("../modules/page-locks/protected-pages");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  member = await account("Max"),
  outsider = await account("Uwe");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, outsider.id, "editor");
const session = (user: Identity, key = "browser"): Identity => ({ ...user, unlockKey: sessionUnlockKey(`${user.id}-${key}`) });
const olga = session(owner),
  max = session(member),
  uwe = session(outsider);
const act = async <Input extends { action: string }>(input: Input, as: Identity = olga) => await api.command(as, input);
const status = async <T>(fn: () => T) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? "Missing rejection status";
  }
};
const team = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const create = async (input: { title: string; kind?: string; databaseKind?: string; parentId?: string }, as: Identity = olga) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, ...input }, as)).id;
const setHtml = async (pageId: string, html: string) => await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, pageId);
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
async function file(pageId: string, name: string, content: string, mime = "image/png") {
  const fid = id();
  writeFileSync(join(uploads, fid), content);
  await run(
    "INSERT INTO files(id,page_id,name,mime,size,created_by,sha256) VALUES(?,?,?,?,?,?,?)",
    fid,
    pageId,
    name,
    mime,
    Buffer.byteLength(content),
    owner.id,
    createHash("sha256").update(content).digest("hex"),
  );
  return fid;
}

const secret = await create({ title: "Gehaltsliste" });
await setHtml(secret, "<p>SECRET-BODY</p>");
const open = await create({ title: "Offen" });
const openDb = await create({ title: "Offene Tabelle", kind: "database", databaseKind: "empty" });
const secretPicture = await file(secret, "kuendigung-bernd.png", "SECRET-PICTURE");
const secretPdf = await file(secret, "abmahnung-bernd.pdf", "SECRET-PDF", "application/pdf");
// Linked to the open page before the secret page was marked (#947).
await act({ action: "media.use", pageId: open, fileId: secretPicture });
await act({ action: "media.use", pageId: open, fileId: secretPdf });
// A Files cell of an open database shows the PDF (its name comes from the page's file list).
await act({ action: "media.use", pageId: openDb, fileId: secretPdf });
await act({ action: "media.use", pageId: openDb, fileId: secretPicture });
await setHtml(open, `<p>x</p><img src="/api/files/${secretPicture}"><p><a href="/api/files/${secretPdf}">pdf</a></p>`);
await act({ action: "protection.set", spaceId: team, password: "geheim-123" });
await act({ action: "protection.page", pageId: secret, protected: true });
await act({ action: "protection.lock", spaceId: null });
const unlock = async (as: Identity, spaceId = team, password = "geheim-123") => await act({ action: "protection.unlock", spaceId, password }, as);

test("leftover (a): only who may read the space or one of its protected pages may try its password", async () => {
  // A private space of Olga's with a protection password and a protected page.
  const hidden = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Vorstand", private: true })).id;
  await act({ action: "protection.set", spaceId: hidden, password: "vorstand-1" });
  const board = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: hidden, title: "Protokolle" })).id;
  await act({ action: "protection.page", pageId: board, protected: true });
  await act({ action: "protection.lock", spaceId: null });
  // Uwe, a member of the workspace, cannot see the space: he hears the same
  // as for a space that does not exist, right password or wrong, and no
  // attempt is counted.
  const missing = await status(() => unlock(uwe, id(), "vorstand-1"));
  assert.equal(missing, 404);
  assert.equal(await status(() => unlock(uwe, hidden, "falsch-123")), missing);
  assert.equal(await status(() => unlock(uwe, hidden, "vorstand-1")), missing);
  assert.equal(await status(() => protection.unlockSpaceWithPasskey(uwe, hidden)), missing);
  assert.equal(await one("SELECT 1 FROM login_failures WHERE key=?", protection.protectionAttemptKey(uwe, hidden)), undefined);
  assert.equal(await protection.spaceUnlocked(uwe, hidden), false);
  // Shared one protected page of it, he may unlock with the password.
  await run(
    "INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)",
    board,
    outsider.id,
    "",
    "viewer",
    "page",
    wid,
  );
  assert.equal(await status(() => unlock(uwe, hidden, "vorstand-1")), 200);
  assert.ok(await protection.spaceUnlocked(uwe, hidden));
  // Readers of the space as before.
  assert.equal(await status(() => unlock(max)), 200);
  await act({ action: "protection.lock", spaceId: null }, uwe);
  await act({ action: "protection.lock", spaceId: null }, max);
});

test("leftover (b): live streams of a protected page end with the unlock – on Sperren and on expiry", async (t) => {
  const { guardUnlockedStream } = await import("../modules/page-locks/unlock-streams");
  await unlock(max);
  const open = async (as: Identity) => {
    const shield = await protection.streamProtection(as, secret);
    assert.ok(shield, "the stream depends on the unlock");
    const got: string[] = [];
    let revoked = 0;
    const recheck = t.mock.method(shield, "recheck");
    const guard = guardUnlockedStream({ ...shield, send: (chunk) => got.push(chunk), revoke: () => revoked++ });
    return { guard, got, revoked: () => revoked, recheck };
  };
  const a = await open(max);
  a.guard.send("change-1");
  assert.deepEqual(a.got, ["change-1"]);
  // "Sperren" closes it at once – nothing sent afterwards arrives.
  await act({ action: "protection.lock", spaceId: team }, max);
  assert.equal(a.revoked(), 1);
  a.guard.send("SECRET-CHANGE-2");
  assert.deepEqual(a.got, ["change-1"]);

  // The unlock runs out: the next change is not delivered and the stream closes.
  await unlock(max);
  const b = await open(max);
  b.guard.send("change-1");
  await run("UPDATE space_unlocks SET until=? WHERE space_id=?", Date.now() - 1, team);
  // The guard still believes the unlock lasts; tell it the time is up.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + protection.PROTECT_UNLOCK_MS + 1000 });
  try {
    b.guard.send("SECRET-AFTER-EXPIRY");
    await b.recheck.mock.calls[0].result;
  } finally {
    t.mock.timers.reset();
  }
  assert.deepEqual(b.got, ["change-1"]);
  assert.equal(b.revoked(), 1);

  // An unlock renewed meanwhile lets the change through, in order.
  await unlock(max);
  const c = await open(max);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + protection.PROTECT_UNLOCK_MS + 1000 });
  try {
    await run("UPDATE space_unlocks SET until=? WHERE space_id=?", Date.now() + 60_000, team);
    c.guard.send("change-1");
    c.guard.send("change-2");
    await c.recheck.mock.calls[0].result;
  } finally {
    t.mock.timers.reset();
  }
  assert.deepEqual(c.got, ["change-1", "change-2"]);
  assert.equal(c.revoked(), 0);
  c.guard.forget();
  // A new password locks every session: their streams close.
  const d = await open(max);
  await act({ action: "protection.set", spaceId: team, password: "geheim-456", current: "geheim-123" });
  assert.equal(d.revoked(), 1);
  await act({ action: "protection.set", spaceId: team, password: "geheim-123", current: "geheim-456" });
  await act({ action: "protection.lock", spaceId: null });
  await act({ action: "protection.lock", spaceId: null }, max);

  // The document and board streams use the guard.
  const handler = readFileSync(join(import.meta.dirname, "..", "app/api/[...path]/handler.ts"), "utf8");
  for (const marker of ['path[0] === "documents" && path[1] === "live"', 'path[0] === "whiteboards" && path[2] === "cursors"']) {
    const at = handler.indexOf(marker);
    assert.ok(at >= 0, marker);
    const block = handler.slice(at, handler.indexOf("return new Response(stream", at));
    assert.match(block, /streamProtection\(user, (pageId|page\.id)\)/, marker);
    assert.match(block, /guardUnlockedStream\(/, marker);
    assert.match(block, /guard\?\.forget\(\)/, marker);
  }
});

test("leftover (c): the cover list and the Files-cell list of an open page leave out protected files", async () => {
  const data = await api.pageData(max, open);
  const table = await api.pageData(max, openDb);
  assert.ok("files" in table && Array.isArray(table.files));
  const text = JSON.stringify({ images: data.images, tableImages: table.images, files: table.files });
  assert.ok(!text.includes("kuendigung-bernd"), "the picture's name is not listed");
  assert.ok(!text.includes("abmahnung-bernd"), "the PDF's name is not listed");
  assert.ok(!text.includes(secretPicture) && !text.includes(secretPdf));
  // On the protected page itself (unlocked) they are listed as before.
  await unlock(olga);
  const own = await api.pageData(olga, secret);
  assert.ok(own.images.some((f) => f.name === "kuendigung-bernd.png"));
  // A database below the protected page lists them, under the same lock.
  const inside = await create({ title: "Geheime Tabelle", kind: "database", databaseKind: "empty", parentId: secret });
  await act({ action: "media.use", pageId: inside, fileId: secretPdf });
  const insideData = await api.pageData(olga, inside);
  assert.ok("files" in insideData && insideData.files.some((f) => f.name === "abmahnung-bernd.pdf"));
  await act({ action: "protection.lock", spaceId: null });
});

test("leftover (d): starter content from a space with protected pages copies the open pages only", async () => {
  const { copyStarterContent } = await import("../modules/workspaces/starter-content");
  await unlock(olga);
  const child = await create({ title: "Unter Gehaltsliste", parentId: secret });
  await setHtml(child, "<p>SECRET-CHILD</p>");
  await act({ action: "protection.lock", spaceId: null });
  const newcomer = await account("Nora");
  const nwid = await createWorkspace(newcomer.id, "Nora", false, false);
  const nsid = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", nwid))!.id;
  const { instanceSettings } = await import("../modules/instance/instance-settings");
  const settings = { ...await instanceSettings(), starterSpace: team, starterBy: owner.id };
  const { transaction } = await import("../modules/platform/db");
  assert.equal(await transaction(async () => await copyStarterContent(settings, { ...newcomer, groups: [], isAdmin: false }, nwid, nsid)), true);
  const titles = (await all<{ title: string }>("SELECT title FROM pages WHERE space_id=?", nsid)).map((p) => p.title);
  assert.ok(titles.includes("Offen"), titles.join(","));
  assert.ok(!titles.includes("Gehaltsliste") && !titles.includes("Unter Gehaltsliste"), titles.join(","));
  const html = (await all<{ html: string }>("SELECT d.html FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.space_id=?", nsid)).map((d) => d.html).join("");
  assert.ok(!html.includes("SECRET-BODY") && !html.includes("SECRET-CHILD"));
});

test("finding: the tab's page cache keeps nothing of an unlocked protected page or a page below it", async () => {
  const { pageCachePolicy } = await import("../modules/shared/swr-cache");
  await unlock(olga);
  const below = await create({ title: "Darunter", parentId: secret });
  const unlocked = await api.pageData(olga, secret);
  assert.ok("protection" in unlocked && unlocked.protection, "the server marks the open protected page");
  assert.equal(pageCachePolicy(unlocked), "none");
  assert.equal(pageCachePolicy(await api.pageData(olga, below)), "none");
  // Open pages are kept as before.
  assert.equal(pageCachePolicy(await api.pageData(olga, open)), "persist");
  await act({ action: "protection.lock", spaceId: null });
});
