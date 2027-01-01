// Copies of pages and spaces are made ready before the command's
// transaction (lib/copy-ahead.ts): the transaction takes the converted
// documents and the copied files, copies the state of a document that points
// to nothing copied, and makes anew whatever changed in between. A refusal
// or a rollback leaves no file behind. SQLite and PostgreSQL (DATABASE_URL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";
const data = mkdtempSync(join(tmpdir(), "flowplan-copy-ahead-"));
process.env.FLOWPLAN_DATA_DIR = data;
process.env.FLOWPLAN_WORKERS = "0";
const { id, run, one, all, transaction } = await import("../lib/db");
const { bootstrap, command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { storedDocument, stateHtml } = await import("../lib/document-server");
const { duplicateSpace } = await import("../lib/workspace-lifecycle");
const { duplicatePageTree, copyPlans } = await import("../lib/page-tree");
const { withCopiesAhead } = await import("../lib/copy-ahead");
const { HttpError } = await import("../lib/auth");
type Plans = NonNullable<ReturnType<typeof copyPlans.getStore>>;

const uploads = join(data, "uploads"),
  incoming = join(uploads, ".incoming");
mkdirSync(uploads, { recursive: true });
const leftovers = () => (existsSync(incoming) ? readdirSync(incoming) : []);
async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const ana = await person("ana"),
  ben = await person("ben");
const wid = await createWorkspace(ana.id, "Kopien");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const start = (await bootstrap(ana, wid)).spaces[0].id;
const newSpace = async (name: string, parentId?: string) => {
  const sid = ((await command(ana, { action: "space.create", workspaceId: wid, name })) as { id: string }).id;
  if (parentId) await run("UPDATE spaces SET parent_id=? WHERE id=?", parentId, sid);
  return sid;
};
const page = async (spaceId: string, title: string, kind = "document", parentId?: string) =>
  ((await command(ana, { action: "page.create", workspaceId: wid, spaceId, title, kind, ...(parentId ? { parentId } : {}) })) as { id: string }).id;
const write = async (pid: string, html: string) => {
  const stored = storedDocument(html);
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", stored.html, stored.state, pid);
  return stored;
};
const file = async (pid: string, text: string) => {
  const fid = id();
  writeFileSync(join(uploads, fid), text);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pid, "bild.png", "image/png", text.length, ana.id);
  return fid;
};
const row = async (pid: string, title: string, content: string) => {
  const rid = id();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,content) VALUES(?,?,?,0,?,?)", rid, pid, JSON.stringify({ title }), ana.id, content);
  return rid;
};
const document = async (pid: string) => (await one<{ html: string; state: Uint8Array }>("SELECT html,state FROM documents WHERE page_id=?", pid))!;
const htmlOf = (state: Uint8Array) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return stateHtml(doc);
};
const bytes = (state: Uint8Array) => Buffer.from(state).toString("base64");

// A space with pages that name each other, a picture, records with texts,
// and a sub-space.
async function example() {
  const sid = await newSpace("Quelle"),
    sub = await newSpace("Darunter", sid);
  const plain = await page(sid, "Ohne Verweise"),
    target = await page(sid, "Ziel"),
    linking = await page(sid, "Mit Verweisen"),
    table = await page(sid, "Tabelle", "database"),
    below = await page(sub, "Unten");
  await write(plain, "<p>Nur Text.</p>");
  await write(target, "<h2>Ziel</h2>");
  const picture = await file(linking, "PICTURE");
  const record = await row(table, "Eintrag", `<p><a href="#page=${target}">Ziel</a></p>`);
  await write(linking, `<p>Siehe <a href="#page=${target}">Ziel</a>.</p><p><img src="/api/files/${picture}"></p>`);
  await write(below, `<p><a href="#page=${below}">Ich</a></p>`);
  const version = (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", sid))!.version;
  return { sid, sub, plain, target, linking, table, below, picture, record, input: { action: "space.duplicate", workspaceId: wid, spaceId: sid, version, name: "Kopie", visibility: "team" } };
}
const copyOf = async (spaceId: string, title: string) => (await one<{ id: string }>("SELECT id FROM pages WHERE space_id=? AND title=?", spaceId, title))!.id;
const subOf = async (spaceId: string) => (await one<{ id: string }>("SELECT id FROM spaces WHERE parent_id=?", spaceId))!.id;

test("the transaction takes what was made ahead: documents, record texts, files", async () => {
  const e = await example();
  let plans!: Plans;
  const { id: copy, pages } = (await withCopiesAhead(ana, "space.duplicate", e.input, async () => {
    plans = copyPlans.getStore()!;
    // Everything that takes long is there before the transaction starts.
    assert.equal(leftovers().length, 1);
    return await transaction(async () => await duplicateSpace(ana, e.input), ana);
  })) as { id: string; pages: number };
  assert.equal(pages, 5);
  const [plain, target, linking, table] = await Promise.all(["Ohne Verweise", "Ziel", "Mit Verweisen", "Tabelle"].map((t) => copyOf(copy, t)));
  // Nothing to rewrite: the same state, not converted at all.
  const plan = plans.trees.get(e.sid)!;
  assert.equal(bytes((await document(plain)).state), bytes((await document(e.plain)).state));
  assert.deepEqual([...plan.documents.keys()], [(await document(linking)).html]);
  // Rewritten: the state made ahead (a new conversion has other client ids).
  const linked = await document(linking);
  assert.equal(bytes(linked.state), bytes(plan.documents.get(linked.html)!.state));
  assert.equal(htmlOf(linked.state), linked.html);
  assert.match(linked.html, new RegExp(`#page=${target}`));
  const picture = (await one<{ id: string }>("SELECT id FROM files WHERE page_id=?", linking))!.id;
  assert.match(linked.html, new RegExp(`/api/files/${picture}`));
  assert.ok(!linked.html.includes(e.picture) && !linked.html.includes(e.target));
  assert.equal(readFileSync(join(uploads, picture), "utf8"), "PICTURE");
  assert.equal(readFileSync(join(uploads, e.picture), "utf8"), "PICTURE");
  assert.deepEqual(leftovers(), []);
  // The record's text, and the sub-space with its page.
  const record = (await one<{ content: string }>("SELECT content FROM rows WHERE page_id=?", table))!;
  assert.match(record.content, new RegExp(`#page=${target}`));
  const below = await copyOf(await subOf(copy), "Unten");
  assert.match((await document(below)).html, new RegExp(`#page=${below}`));
});

test("what changes in between is copied as it is then", async () => {
  const e = await example();
  const { id: copy } = (await withCopiesAhead(ana, "space.duplicate", e.input, async () => {
    await write(e.linking, `<p>Neu: <a href="#page=${e.target}">Ziel</a></p>`);
    await write(e.plain, "<p>Auch neu.</p>");
    const late = await page(e.sid, "Später");
    await write(late, `<p><a href="#page=${e.linking}">Verweise</a></p>`);
    await run("UPDATE rows SET content=? WHERE id=?", `<p><a href="#page=${late}">Später</a></p>`, e.record);
    // Another content under the same file.
    const key = id();
    writeFileSync(join(uploads, key), "NEW PICTURE");
    await run("UPDATE files SET content_key=? WHERE id=?", key, e.picture);
    return await transaction(async () => await duplicateSpace(ana, e.input), ana);
  })) as { id: string };
  const [target, linking, late, table] = await Promise.all(["Ziel", "Mit Verweisen", "Später", "Tabelle"].map((t) => copyOf(copy, t)));
  assert.match((await document(linking)).html, new RegExp(`Neu: <a [^>]*#page=${target}`));
  assert.equal((await document(await copyOf(copy, "Ohne Verweise"))).html, "<p>Auch neu.</p>");
  assert.match((await document(late)).html, new RegExp(`#page=${linking}`));
  assert.match((await one<{ content: string }>("SELECT content FROM rows WHERE page_id=?", table))!.content, new RegExp(`#page=${late}`));
  for (const pid of [target, linking, late]) assert.equal(htmlOf((await document(pid)).state), (await document(pid)).html);
  const picture = (await one<{ id: string }>("SELECT id FROM files WHERE page_id=?", linking))!.id;
  assert.equal(readFileSync(join(uploads, picture), "utf8"), "NEW PICTURE");
  assert.deepEqual(leftovers(), []);
});

test("a page that goes in between is not named by the copies, although their texts did not change", async () => {
  const e = await example();
  const { id: copy } = (await withCopiesAhead(ana, "space.duplicate", e.input, async () => {
    assert.ok(copyPlans.getStore()!.trees.get(e.sid)!.texts.size);
    await run("UPDATE pages SET deleted_at=? WHERE id=?", "2026-01-01 00:00:00", e.target);
    return await transaction(async () => await duplicateSpace(ana, e.input), ana);
  })) as { id: string };
  const linking = await copyOf(copy, "Mit Verweisen"),
    table = await copyOf(copy, "Tabelle");
  assert.match((await document(linking)).html, new RegExp(`#page=${e.target}`));
  assert.match((await one<{ content: string }>("SELECT content FROM rows WHERE page_id=?", table))!.content, new RegExp(`#page=${e.target}`));
});

test("a page with what is below it, and a selection, through the commands", async () => {
  const root = await page(start, "Wurzel"),
    child = await page(start, "Kind", "document", root),
    other = await page(start, "Zweite");
  const picture = await file(child, "CHILD");
  await write(root, `<p><a href="#page=${child}">Kind</a></p>`);
  await write(child, `<p><img src="/api/files/${picture}"></p>`);
  await write(other, `<p><a href="#page=${root}">bleibt</a></p>`);
  const check = async (copy: string) => {
    const below = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=?", copy))!.id;
    assert.match((await document(copy)).html, new RegExp(`#page=${below}`));
    const shown = (await one<{ id: string }>("SELECT id FROM files WHERE page_id=?", below))!.id;
    assert.match((await document(below)).html, new RegExp(`/api/files/${shown}`));
    assert.equal(readFileSync(join(uploads, shown), "utf8"), "CHILD");
  };
  await check(((await command(ana, { action: "page.duplicate", pageId: root })) as { id: string }).id);
  const { created } = (await command(ana, { action: "pages.bulk", workspaceId: wid, operation: "duplicate", pageIds: [root, child, other] })) as { created: string[] };
  assert.equal(created.length, 2);
  await check(created[0]);
  // Not copied along: the link of the second page stays.
  assert.match((await document(created[1])).html, new RegExp(`#page=${root}`));
  assert.deepEqual(leftovers(), []);
});

test("a refusal and a rollback leave nothing behind", async () => {
  const e = await example();
  const files = readdirSync(uploads).length,
    pages = Number((await one<{ n: number }>("SELECT count(*) n FROM pages"))!.n);
  const unchanged = async () => {
    assert.deepEqual(leftovers(), []);
    assert.equal(readdirSync(uploads).length, files);
    assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM pages"))!.n), pages);
  };
  const status = (code: number) => (error: unknown) => error instanceof HttpError && error.status === code;
  await assert.rejects(command(ana, { ...e.input, version: e.input.version + 1 }), status(409));
  await unchanged();
  // Ben only reads: nothing is made ready for him either.
  await withCopiesAhead(ben, "page.duplicate", { pageId: e.linking }, async () => assert.deepEqual([...copyPlans.getStore()!.trees.keys(), ...leftovers()], []));
  await assert.rejects(command(ben, { action: "page.duplicate", pageId: e.linking }), status(403));
  await unchanged();
  await assert.rejects(
    withCopiesAhead(ana, "page.duplicate", { pageId: e.linking }, async () => {
      assert.equal(leftovers().length, 1);
      return await transaction(async () => {
        const source = (await all("SELECT * FROM pages WHERE id=?", e.linking))[0];
        await duplicatePageTree(ana, source as never);
        throw new Error("over");
      }, ana);
    }),
    /over/,
  );
  await unchanged();
});

test("a file that could not be copied ahead is copied by the command", async () => {
  const e = await example();
  let plans!: Plans;
  const copyFile = fsPromises.copyFile;
  fsPromises.copyFile = async () => {
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  };
  syncBuiltinESMExports();
  let made: { id: string };
  try {
    made = (await withCopiesAhead(ana, "space.duplicate", e.input, async () => {
      plans = copyPlans.getStore()!;
      return await transaction(async () => await duplicateSpace(ana, e.input), ana);
    })) as { id: string };
  } finally {
    fsPromises.copyFile = copyFile;
    syncBuiltinESMExports();
  }
  assert.equal(plans.trees.get(e.sid)!.files.size, 0);
  const picture = (await one<{ id: string }>("SELECT id FROM files WHERE page_id=?", await copyOf(made.id, "Mit Verweisen")))!.id;
  assert.equal(readFileSync(join(uploads, picture), "utf8"), "PICTURE");
  assert.deepEqual(leftovers(), []);
});
