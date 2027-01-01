// #1561: what a device wrote and could not send goes out while its page is
// closed – once, as the account it belongs to, and never lost: the notes
// (lib/unsent.ts), the sender (lib/unsent-sender.ts) and what the server
// does with a store sent again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";
import { dropIfUnchanged, isDue, noteChange, readNote, refuse, unsentEntries, unsentKey, waitingPages, LOCKED_RETRY_MS, REFUSED_RETRY_MS, SETTLE_MS, SHOW_ONLINE_MS, type UnsentEntry } from "../lib/unsent";
import { oneRound, reasonOf, sendUnsent, type SendResult } from "../lib/unsent-sender";
import { otherAccount } from "../lib/account-header";

class Memory {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key = (i: number) => [...this.map.keys()][i] ?? null;
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}
const T0 = 1_000_000;
const note = (pageId: string, more = {}) => ({ kind: "document" as const, name: `flowplan:u1:${pageId}:page:g`, pageId, generation: "g", title: pageId, ...more });
const write = (store: Memory, pageId: string, writer: string, now = T0, user = "u1") => {
  const key = unsentKey(user, note(pageId).name, writer);
  noteChange(store, key, note(pageId), now);
  return key;
};
const round = (store: Memory, send: (e: UnsentEntry) => Promise<SendResult> | SendResult, options: { now?: number; force?: boolean; held?: (e: UnsentEntry) => boolean; user?: string } = {}) => {
  const kept: string[] = [];
  return sendUnsent({
    store,
    userId: options.user ?? "u1",
    now: () => options.now ?? T0 + 60_000,
    force: options.force,
    held: options.held ?? (() => false),
    send: async (e) => await send(e),
    sent: (e) => void kept.push(e.key),
  }).then((r) => ({ ...r, cleaned: kept }));
};

test("each writer has its own note; the first unsent change's time stays", () => {
  const store = new Memory();
  const a = write(store, "p1", "a", T0);
  write(store, "p1", "b", T0 + 10);
  write(store, "p1", "a", T0 + 500);
  assert.equal(unsentEntries(store, "u1").length, 2);
  assert.deepEqual([readNote(store.getItem(a))!.since, readNote(store.getItem(a))!.at], [T0, T0 + 500]);
  store.setItem(`${a}x`, "not json");
  assert.equal(unsentEntries(store, "u1").length, 2);
});

test("a change in the same millisecond is still a change", () => {
  const store = new Memory();
  write(store, "p1", "a", T0);
  const [read] = unsentEntries(store, "u1");
  write(store, "p1", "a", T0);
  assert.equal(dropIfUnchanged(store, read), false);
  assert.equal(unsentEntries(store, "u1").length, 1);
});

test("sent once: the note goes, the next round sends nothing", async () => {
  const store = new Memory();
  write(store, "p1", "a");
  const asked: string[] = [];
  const send = (e: UnsentEntry): SendResult => (asked.push(e.pageId), { done: true });
  assert.equal((await round(store, send)).cleaned.length, 1);
  await round(store, send);
  assert.deepEqual(asked, ["p1"]);
});

test("written in while it is sent: it stays and goes again", async () => {
  const store = new Memory();
  write(store, "p1", "a");
  const result = await round(store, () => {
    write(store, "p1", "a", T0 + 61_000);
    return { done: true };
  });
  assert.deepEqual([result.sent.length, result.cleaned.length], [0, 0]);
  assert.equal(unsentEntries(store, "u1").length, 1);
});

test("only this account's text, never one open here or just being typed", async () => {
  const store = new Memory();
  write(store, "mine", "a");
  write(store, "theirs", "a", T0, "u2");
  write(store, "open", "a");
  write(store, "typing", "a", T0 + 60_000 - SETTLE_MS + 1);
  const asked: string[] = [];
  await round(store, (e) => (asked.push(e.pageId), { done: true }), { held: (e) => e.pageId === "open" });
  assert.deepEqual(asked, ["mine"]);
  assert.deepEqual(unsentEntries(store, "u1").map((e) => e.pageId).sort(), ["open", "typing"]);
  assert.equal(unsentEntries(store, "u2").length, 1);
});

test("no answer, signed out or another account: everything waits, nothing is refused", async () => {
  const store = new Memory();
  write(store, "p1", "a", T0);
  write(store, "p2", "a", T0 + 1);
  let asked = 0;
  await round(store, () => (asked++, { wait: true, all: true }));
  assert.equal(asked, 1);
  await round(store, () => {
    asked++;
    throw new TypeError("Failed to fetch");
  });
  assert.equal(asked, 2);
  assert.ok(unsentEntries(store, "u1").every((e) => !e.reason) && unsentEntries(store, "u1").length === 2);
  // The server failed at one page only: the other goes.
  await round(store, (e) => (e.pageId === "p1" ? { wait: true } : { done: true }));
  assert.deepEqual(unsentEntries(store, "u1").map((e) => e.pageId), ["p1"]);
  for (const status of [0, 401, 408, 429, 500, 502, 503]) assert.equal(reasonOf(status), "wait", String(status));
  assert.deepEqual([404, 403, 423, 413, 400].map(reasonOf), ["gone", "readonly", "locked", "large", "other"]);
});

test("refused for good: kept with its reason, told once, asked again rarely", async () => {
  const store = new Memory();
  write(store, "p1", "a");
  const now = T0 + 60_000;
  const first = await round(store, () => ({ refused: "gone" }), { now });
  assert.deepEqual(first.refused.map((e) => e.reason), ["gone"]);
  const [kept] = unsentEntries(store, "u1");
  assert.equal(kept.reason, "gone");
  assert.equal(isDue(kept, now + REFUSED_RETRY_MS - 1), false);
  assert.equal(isDue(kept, now + REFUSED_RETRY_MS), true);
  const again = await round(store, () => ({ refused: "gone" }), { now: now + 1, force: true });
  assert.equal(again.refused.length, 0);
  // Restored from the trash: it goes.
  await round(store, () => ({ done: true }), { now: now + 2, force: true });
  assert.equal(unsentEntries(store, "u1").length, 0);
  // Locked: asked again sooner. Writing in it again forgets the refusal.
  const key = write(store, "p2", "a");
  refuse(store, unsentEntries(store, "u1")[0], "locked", now);
  assert.equal(isDue(readNote(store.getItem(key))!, now + LOCKED_RETRY_MS), true);
  write(store, "p2", "a", now + 5);
  assert.equal(readNote(store.getItem(key))!.reason, undefined);
});

test("shown per page: at once offline, online only when a save takes long", () => {
  const store = new Memory();
  write(store, "p1", "a");
  write(store, "p1", "b", T0 + 5);
  write(store, "p2", "a", T0 + 9);
  const entries = unsentEntries(store, "u1");
  assert.equal(waitingPages(entries, T0 + 3000, true).length, 0);
  const offline = waitingPages(entries, T0 + 3000, false);
  assert.deepEqual(offline.map((p) => [p.pageId, p.keys.length, p.names.length]), [["p1", 2, 1], ["p2", 1, 1]]);
  assert.equal(waitingPages(entries, T0 + SHOW_ONLINE_MS + 10, true).length, 2);
});

test("the account a text belongs to is checked, when it is named", () => {
  assert.equal(otherAccount(new Headers(), "u1"), false);
  assert.equal(otherAccount(new Headers({ "x-flowplan-account": "u1" }), "u1"), false);
  assert.equal(otherAccount(new Headers({ "x-flowplan-account": "u2" }), "u1"), true);
});

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-unsent-"));
const { id, run, one } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { applyHtml } = await import("../lib/shared-live");
const { whiteboardItems } = await import("../lib/whiteboard");
const { HttpError } = await import("../lib/auth");
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@test.invalid");
const owner: Identity = { id: uid, name: "Owner", email: "owner@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Unsent"),
  boot = await bootstrap(owner, wid);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const act = async (body: Record<string, unknown>): Promise<any> => await command(owner, body);
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const status = async (body: Record<string, unknown>) =>
  await act(body).then(
    () => 200,
    (e) => (e instanceof HttpError ? e.status : 500),
  );
const newPage = async (title: string, kind: string) => (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind, title })).id as string;

test("a document's whole store sent twice, beside what others wrote: every text once", async () => {
  const pageId = await newPage("Twice", "document");
  const open = async () => {
    const data = (await pageData(owner, pageId)) as { state: string; generation: string };
    const doc = new Y.Doc();
    if (data.state) Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
    return { doc, sync: () => act({ action: "document.sync", pageId, generation: data.generation, update: b64(Y.encodeStateAsUpdate(doc)) }) };
  };
  const start = await open();
  applyHtml(start.doc, "<p>Anfang</p>");
  await start.sync();
  const offline = await open(),
    other = await open();
  applyHtml(offline.doc, "<p>Anfang</p><p>Unterwegs</p>");
  applyHtml(other.doc, "<p>Anfang</p><p>Im Büro</p>");
  await other.sync();
  await offline.sync();
  await offline.sync();
  const { html } = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!;
  for (const text of ["Anfang", "Unterwegs", "Im Büro"]) assert.equal(html.split(text).length, 2, `${text}: ${html}`);
  // Deleted: refused as gone, and taken again once restored.
  await act({ action: "page.delete", pageId });
  assert.equal(reasonOf(await status({ action: "document.sync", pageId, generation: "x", update: "" })), "gone");
  await act({ action: "page.restore", pageId });
  await offline.sync();
});

test("a whiteboard's changes since the last answer, sent twice: the element once", async () => {
  const pageId = await newPage("Board", "whiteboard");
  const board = ((await pageData(owner, pageId)) as { whiteboard: { state: string; generation: string } }).whiteboard;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(board.state, "base64"));
  const since = Y.encodeStateVector(doc);
  doc.getMap("items").set("n1", new Y.Map(Object.entries({ type: "note", x: 0, y: 0, w: 100, h: 100, text: "Unterwegs" })));
  const update = b64(Y.encodeStateAsUpdate(doc, since));
  await act({ action: "whiteboard.sync", pageId, generation: board.generation, update });
  await act({ action: "whiteboard.sync", pageId, generation: board.generation, update });
  const row = (await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", pageId))!;
  const saved = new Y.Doc();
  Y.applyUpdate(saved, row.state);
  assert.deepEqual(whiteboardItems(saved).map((i) => i.id), ["n1"]);
  assert.equal(await status({ action: "whiteboard.sync", pageId, generation: "older", update }), 409);
});

// #1249: "Jetzt senden" pressed while the app's own look at what is due ran:
// the press got that round's end, and what had been refused stayed unsent.
test("„Jetzt senden“ during a round of what is due comes after it, not instead", async () => {
  const log: string[] = [];
  const ends: (() => void)[] = [];
  const send = oneRound(async (_user, force) => {
    log.push(force ? "all" : "due");
    await new Promise<void>((done) => ends.push(done));
  });
  const step = () => new Promise((r) => setTimeout(r, 5));
  const due = send("u");
  await step();
  const pressed = send("u", true);
  // Whatever else asks meanwhile is part of the press's round.
  const later = send("u");
  const again = send("u", true);
  await step();
  assert.deepEqual(log, ["due"]);
  ends[0]();
  await due;
  await step();
  assert.deepEqual(log, ["due", "all"]);
  ends[1]();
  await Promise.all([pressed, later, again]);
  // Nothing runs any more: the next one starts anew, also after a failure.
  const failing = oneRound(async () => Promise.reject(new Error("no")));
  await failing("u", true);
  await failing("u");
  void send("u");
  await step();
  assert.deepEqual(log, ["due", "all", "due"]);
  ends[2]();
});
