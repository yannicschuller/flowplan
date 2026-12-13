// Protected pages (#950) and media reuse (#947) together – what a security
// review found: the records of a protected database in search, files of a
// protected page or a PIN journal shown on an open page (media library
// links, reused uploads, merges, links made before the page was marked),
// merges and review marks on pages the session has not unlocked, and a
// passkey challenge taken twice by parallel requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createdResult } from "./helpers/created-result";
import { rejectionStatus } from "./helpers/rejection";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { tokenResult } from "./helpers/token-result";
const dir = mkdtempSync(join(tmpdir(), "flowplan-protected-review-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { processSearchIndex, searchWorkspace } = await import("../modules/search/search-index");
const { readableFile } = await import("../modules/files/file-access");
const { reusableFile } = await import("../modules/files/file-hashes");
const { duplicateGroups } = await import("../modules/whiteboards/file-duplicates");
const { publicFile } = await import("../modules/publishing/publication");
const { sessionUnlockKey } = await import("../modules/auth/auth");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  member = await account("Max"),
  reader = await account("Rita");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const session = (user: Identity): Identity => ({ ...user, unlockKey: sessionUnlockKey(`${user.id}-browser`) });
const olga = session(owner),
  max = session(member),
  rita = session(reader);
const token = (user: Identity): Identity => ({ ...user, apiScope: "read" });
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
const create = async (input: { title: string; kind?: string; databaseKind?: string; parentId?: string; parentRowId?: string }) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, ...input })).id;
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
const img = (fid: string) => `<p>x</p><img src="/api/files/${fid}">`;

// A protected page with a database and a picture; open pages; a journal with a PIN.
const secret = await create({ title: "Gehaltsliste" });
const below = await create({ title: "Darunter", parentId: secret });
const db = await create({ title: "Gehälter", kind: "database", parentId: secret, databaseKind: "empty" });
const titleField = (await api.database(db)).fields[0].id;
await act({ action: "row.create", pageId: db, cells: { [titleField]: "Kündigung Bernd" } });
const secretPicture = await file(secret, "lohn.png", "SECRET-PICTURE");
await setHtml(secret, img(secretPicture));
const open = await create({ title: "Offen" });
const board = await create({ title: "Pinnwand" });
// Linked before the page was marked: the open page shows the picture.
await act({ action: "media.use", pageId: board, fileId: secretPicture });
await setHtml(board, img(secretPicture));
const link = tokenResult(await act({ action: "share.create", pageId: board, name: "Extern", role: "viewer" }));
await act({ action: "protection.set", spaceId: team, password: "geheim-123" });
await act({ action: "protection.page", pageId: secret, protected: true });
await act({ action: "protection.lock", spaceId: null });
const journal = await create({ title: "Tagebuch", kind: "journal" });
const diaryPicture = await file(journal, "tagebuch.png", "DIARY-PICTURE");
await act({ action: "journal.lock", pageId: journal, pin: "471108" });
const unlock = async (as: Identity) => await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, as);
const lock = async (as: Identity) => await act({ action: "protection.lock", spaceId: null }, as);

test("search: the records of a protected database only for a session that unlocked it", async () => {
  while (await processSearchIndex()) {}
  const rows = async (as: Identity) => (await searchWorkspace(as, wid, "Kündigung")).filter((r) => r.id === db && r.rowId);
  assert.equal((await rows(max)).length, 0, "a locked session finds no record titles");
  assert.equal((await rows(token(member))).length, 0);
  // The protected page itself is still found by its title, locked or not.
  assert.ok((await searchWorkspace(max, wid, "Gehaltsliste")).some((r) => r.id === secret && !r.rowId));
  await unlock(max);
  assert.equal((await rows(max)).length, 1, "unlocked, its records are found by title");
  await lock(max);
});

test("a file of a protected page or a PIN journal is not used on an open page", async () => {
  await unlock(max);
  // Neither from the media library nor as a record or block …
  assert.equal(await status(() => act({ action: "media.use", pageId: open, fileId: secretPicture }, max)), 409);
  assert.equal(await status(() => act({ action: "media.toPage", pageId: open, fileId: secretPicture }, max)), 409);
  assert.equal(await one("SELECT 1 FROM file_links WHERE file_id=? AND page_id=?", secretPicture, open), undefined);
  // … but below the same protection it is.
  assert.equal(await status(() => act({ action: "media.use", pageId: below, fileId: secretPicture }, max)), 200);
  await lock(max);
  // The PIN journal's picture likewise (Olga entered the PIN when setting it).
  assert.equal(await status(() => act({ action: "media.use", pageId: open, fileId: diaryPicture })), 409);
});

test("a link made before the page was marked opens nothing outside the protection", async () => {
  // Rita never unlocked; the board she reads still shows the picture.
  assert.equal(await status(() => readableFile(rita, secretPicture)), 423);
  assert.equal(await status(() => readableFile(token(member), secretPicture)), 423);
  // Nor through the board's share link.
  assert.equal(await status(() => publicFile(link.token, secretPicture)), 404);
  // Unlocked, through the page itself as before.
  await unlock(rita);
  assert.equal(await status(() => readableFile(rita, secretPicture)), 200);
  await lock(rita);
});

test("an upload is not swapped for a protected page's file", async () => {
  await unlock(max);
  const same = { sha256: createHash("sha256").update("SECRET-PICTURE").digest("hex"), name: "lohn.png", size: Buffer.byteLength("SECRET-PICTURE") };
  assert.equal(await reusableFile(max, { id: open, workspace_id: wid }, same), null);
  assert.equal((await reusableFile(max, { id: below, workspace_id: wid }, same))?.id, secretPicture);
  await lock(max);
});

test("merging: no protected file onto an open page, no locked page rewritten", async () => {
  // An open logo, also shown below the protected page; a copy elsewhere.
  const logoPage = await create({ title: "Logos" }),
    other = await create({ title: "Anderswo" });
  const logo = await file(logoPage, "logo.png", "LOGO");
  await setHtml(logoPage, img(logo));
  await unlock(olga);
  await act({ action: "media.use", pageId: below, fileId: logo });
  await setHtml(below, img(logo));
  await lock(olga);
  const logoCopy = await file(other, "logo.png", "LOGO");
  await setHtml(other, img(logoCopy));
  // Locked, Max may not rewrite the protected page's content.
  const group = (await duplicateGroups(max, wid)).exact.find((g) => g.files.some((f) => f.id === logo));
  assert.equal(group?.canMerge, false);
  assert.ok(group?.blockers?.some((b) => b.pageId === below && b.reason === "locked"));
  assert.equal(await status(() => act({ action: "files.merge", fileIds: [logo, logoCopy], keepId: logoCopy }, max)), 403);
  assert.ok((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", below))!.html.includes(logo));
  // Unlocked, keeping the protected page's file would show it on an open page.
  const copy = await file(open, "lohn.png", "SECRET-PICTURE");
  await setHtml(open, img(copy));
  await unlock(max);
  assert.equal(await status(() => act({ action: "files.merge", fileIds: [secretPicture, copy], keepId: secretPicture }, max)), 409);
  assert.ok((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", open))!.html.includes(copy));
  // Keeping the open copy is fine: the protected page shows an open file.
  assert.equal(await status(() => act({ action: "files.merge", fileIds: [secretPicture, copy], keepId: copy }, max)), 200);
  await lock(max);
});

test("a passkey challenge answers once, also to parallel requests", async () => {
  const { createSign, generateKeyPairSync, randomBytes } = await import("node:crypto");
  const { isoCBOR } = await import("@simplewebauthn/server/helpers");
  const auth = await import("../modules/auth/local-auth");
  // A software authenticator that, like most platform passkeys, keeps no counter.
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  assert.ok(jwk.x && jwk.y);
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
  const credential = randomBytes(16).toString("base64url");
  await run("INSERT INTO passkeys(id,user_id,public_key,counter,transports,name,created_at) VALUES(?,?,?,?,?,?,?)", credential, member.id, Buffer.from(cose), 0, "[]", "Touch ID", Date.now());
  const assertion = (challenge: string) => {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: "https://flowplan.example.test", crossOrigin: false }));
    const authenticatorData = Buffer.concat([createHash("sha256").update("flowplan.example.test").digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 0])]);
    const signer = createSign("SHA256");
    signer.update(Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]));
    return {
      id: credential,
      rawId: credential,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        authenticatorData: authenticatorData.toString("base64url"),
        signature: signer.sign(privateKey).toString("base64url"),
        userHandle: null,
      },
    };
  };
  const { options, token: challengeToken } = await auth.passkeyUnlockOptions(member.id, "de");
  const answer = assertion(options.challenge);
  const results = await Promise.all([1, 2, 3].map(() => auth.passkeyUnlock(member.id, challengeToken, answer)));
  assert.equal(results.filter(Boolean).length, 1, "one confirmation, one unlock");
});

test("uploads to a locked protected page or database are refused", async () => {
  const { acceptUpload, checkUploadStart } = await import("../modules/databases/upload-request");
  const fields = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
  const incoming = (content: string) => {
    const path = join(uploads, `incoming-${id()}`);
    writeFileSync(path, content);
    return { name: "notiz.txt", type: "text/plain", path, size: Buffer.byteLength(content), head: Buffer.from(content) };
  };
  const rows = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", db))!.n);
  const before = await rows();
  for (const [pageId, purpose] of [[secret, ""], [below, "cover"], [db, "record"], [journal, ""]] as const) {
    const input = fields({ pageId, ...(!!purpose && { purpose }) });
    assert.equal(await status(() => acceptUpload(max, input, incoming("hallo"))), 423, `${purpose || "file"} ${pageId}`);
    assert.equal(await status(() => checkUploadStart(max, input, { size: 5, type: "text/plain" })), 423);
  }
  assert.equal(await rows(), before);
  await unlock(max);
  assert.equal(await status(() => acceptUpload(max, fields({ pageId: secret }), incoming("hallo"))), 200);
  await lock(max);
});

test("no template of a protected page: copies stay protected", async () => {
  await unlock(max);
  for (const pageId of [secret, below, db])
    assert.equal(await status(() => act({ action: "template.save", pageId, name: "Vorlage" }, max)), 409);
  assert.equal(await status(() => act({ action: "template.save", pageId: open, name: "Vorlage" }, max)), 200);
  await lock(max);
});

test("a sub-space's pages go to its parent only unlocked, never under a password of someone else's choosing", async () => {
  // Max owns a space; Olga's sub-space in it has a password only she knows.
  const department = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Abteilung" }, max)).id;
  const sub = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Personal", parentId: department })).id;
  await act({ action: "protection.set", spaceId: sub, password: "nur-olga-1" });
  const file = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sub, title: "Akte" })).id;
  await setHtml(file, "<p>SECRET-FILE</p>");
  await act({ action: "protection.page", pageId: file, protected: true });
  await lock(olga);
  // As the parent's owner Max manages the sub-space, but cannot change its password.
  assert.equal(await status(() => act({ action: "protection.set", spaceId: sub, password: "von-max-123", current: "geraten-123" }, max)), 403);
  const space = (await one<{ version: number; name: string }>("SELECT version,name FROM spaces WHERE id=?", sub))!;
  assert.equal(await status(() => act({ action: "space.delete", spaceId: sub, version: space.version, confirmName: space.name, pagesTo: "parent" }, max)), 423);
  assert.equal((await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", file))!.space_id, sub);
  // Unlocked, into a parent without a password: refused as page.move is.
  await act({ action: "protection.unlock", spaceId: sub, password: "nur-olga-1" });
  assert.equal(await status(() => act({ action: "space.delete", spaceId: sub, version: space.version, confirmName: space.name, pagesTo: "parent" })), 409);
  await lock(olga);
});

test("a record's protected sub-pages move with it only unlocked", async () => {
  const other = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Max' Bereich" }, max)).id;
  await act({ action: "protection.set", spaceId: other, password: "von-max-123" }, max);
  const target = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: other, title: "Ziel", kind: "database", databaseKind: "empty" }, max)).id;
  const source = await create({ title: "Kontakte", kind: "database", databaseKind: "empty" });
  const field = (await api.database(source)).fields[0].id;
  const row = createdResult(await act({ action: "row.create", pageId: source, cells: { [field]: "Bernd" } })).id;
  const notes = await create({ title: "Notizen", parentId: source, parentRowId: row });
  await setHtml(notes, "<p>SECRET-NOTES</p>");
  await unlock(olga);
  await act({ action: "protection.page", pageId: notes, protected: true });
  await lock(olga);
  await lock(max);
  assert.equal(await status(() => act({ action: "rows.transfer", pageId: source, rowIds: [row], targetPageId: target, mode: "move" }, max)), 423);
  assert.equal((await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", notes))!.space_id, team);
  // Unlocked (he knows the team's password), as page.move would allow.
  await unlock(max);
  assert.equal(await status(() => act({ action: "rows.transfer", pageId: source, rowIds: [row], targetPageId: target, mode: "move" }, max)), 200);
  await lock(max);
});

test("a protected page in the trash is deleted for good only unlocked", async () => {
  await unlock(olga);
  const gone = await create({ title: "Alt", parentId: secret });
  await act({ action: "page.delete", pageId: gone });
  await lock(olga);
  assert.equal(await status(() => act({ action: "page.purge", pageId: gone }, max)), 423);
  await act({ action: "trash.empty", workspaceId: wid }, max);
  assert.ok(await one("SELECT 1 FROM pages WHERE id=?", gone), "emptying the trash leaves it");
  await unlock(max);
  assert.equal(await status(() => act({ action: "page.purge", pageId: gone }, max)), 200);
  assert.equal(await one("SELECT 1 FROM pages WHERE id=?", gone), undefined);
  await lock(max);
});

test("a review mark needs the page unlocked", async () => {
  assert.equal(await status(() => act({ action: "page.review", pageId: secret, everyDays: 30 }, max)), 423);
  await unlock(max);
  assert.equal(await status(() => act({ action: "page.review", pageId: secret, everyDays: 30 }, max)), 200);
  await lock(max);
});
