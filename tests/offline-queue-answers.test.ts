import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeChange, mergedKey, retryLater, updateAttempts, updateKey, type QueuedChange } from "../modules/offline/offline-queue";
import { createdResult } from "./helpers/created-result";
import type { Identity, Row } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-conflict-answer-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_PG_LOCK_TIMEOUT = "700";
const { inRequestScope } = await import("./helpers/next-request");
const { id, lockFor, one, run, transaction } = await import("../modules/platform/db");
const { rolledBackConflict } = await import("../modules/platform/db-driver");
const { bootstrap, command, database } = await import("../modules/api/api");
const { createSession, cookieName } = await import("../modules/auth/auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { IDEMPOTENCY_CODES, newIdempotencyKey } = await import("../modules/platform/idempotency-key");
const { enterContentLocale } = await import("../modules/platform/content-locale");
const general = await import("../app/api/[...path]/handler");
const postgres = !!process.env.DATABASE_URL;

const APP = "https://flowplan.example.test";
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "conflict", "conflict@example.test");
const owner: Identity = { id: uid, name: "conflict", email: "conflict@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(uid, "Conflicts");
enterContentLocale("de");
const spaceId = (await bootstrap(owner, wid)).spaces[0].id;
const { token } = await createSession(uid, [], undefined, {}, new Headers());
const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId, title: "Tasks", kind: "database" })).id;

async function post<Body extends { action: string }>(body: Body, key: string) {
  const req = new Request(`${APP}/api/command`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { origin: APP, cookie: `${cookieName}=${token}`, "content-type": "application/json", "Idempotency-Key": key },
  });
  return (await inRequestScope(req, () => general.POST(req, { params: Promise.resolve({ path: ["command"] }) }))).value;
}
const stored = async (rowId: string) => {
  const row = await one<{ cells: string; version: number }>("SELECT cells,version FROM rows WHERE id=?", rowId);
  return { title: JSON.parse(row!.cells).title, version: row!.version };
};

type Update = Extract<QueuedChange, { kind: "update" }>;
type Send = <Body extends { action: string }>(body: Body, key: string) => Promise<Response>;
const current = async (rowId: string) => {
  const row = await one<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE id=?", rowId);
  return { ...row!, cells: JSON.parse(row!.cells) };
};
const merged = async (change: Update) => {
  const next = mergeChange(change, await current(change.rowId));
  return "send" in next ? { action: "row.update", pageId, rowId: change.rowId, version: next.version, cells: next.send } : null;
};
const clients = {
  async before(change: Update, send: Send) {
    const key = change.key!;
    const { rowId, version, cells } = change;
    let answer = await send({ action: "row.update", pageId, rowId, version, cells }, key);
    if (answer.status === 409) {
      const next = await merged(change);
      if (!next) return "nothing to send";
      answer = await send(next, `${key.slice(0, 120)}-merged`);
    }
    return answer.ok ? "saved" : "discarded";
  },
  async now(change: Update, send: Send) {
    const [first, second] = updateAttempts(change, false);
    let answer = await send(first.command, first.key);
    if (second && answer.status === 409) answer = await send(second.command, second.key);
    if (answer.status === 409) {
      const next = await merged(change);
      if (!next) return "nothing to send";
      answer = await send(next, mergedKey(change.key!));
    }
    return answer.ok || (await answer.json()).code === IDEMPOTENCY_CODES.mismatch ? "saved" : "discarded";
  },
};

for (const [entry, makeKey] of [["an entry queued before this version", newIdempotencyKey], ["an entry queued by this version", updateKey]] as const)
  for (const first of ["before", "now"] as const)
    for (const second of ["before", "now"] as const)
      for (const other of [false, true])
        test(`${entry}, sent by the client ${first} and again by the client ${second}${other ? ", another property changed" : ""}: a value restored in between stays`, async () => {
          const rowId = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "Alpha", priority: null } })).id;
          const change: Update = { id: crypto.randomUUID(), kind: "update", pageId, rowId, version: 1, cells: { title: "Beta" }, base: { title: "Alpha" }, at: 0, key: makeKey() };
          if (other) await command(owner, { action: "row.update", pageId, rowId, version: 1, cells: { priority: "Hoch" } });
          assert.equal(await clients[first](change, post), "saved");
          const saved = await stored(rowId);
          assert.deepEqual(saved, { title: "Beta", version: other ? 3 : 2 });
          await command(owner, { action: "row.update", pageId, rowId, version: saved.version, cells: { title: "Alpha" } });
          const outcome = await clients[second](change, post);
          if (second === "now") assert.equal(outcome, "saved");
          assert.deepEqual(await stored(rowId), { title: "Alpha", version: saved.version + 1 });
        });

test("only a failure PostgreSQL has undone counts as a conflict to send again", () => {
  for (const code of ["40001", "40P01", "55P03"]) assert.equal(rolledBackConflict({ code }), true, code);
  for (const cause of [{ code: "40003" }, { code: "57014" }, { code: "08006" }, { code: "ECONNRESET" }, { code: "53100" }, { code: "23505" }, { errcode: 5 }, new Error("Connection terminated unexpectedly"), undefined])
    assert.equal(rolledBackConflict(cause), false, JSON.stringify(cause) || String(cause));
});

test("an edit that waited too long for its record answers 503, is not saved, and is saved once when it is sent again", { skip: !postgres }, async (t) => {
  t.mock.method(console, "error", () => {});
  const rowId = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "Alpha" } })).id;
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const other = transaction(async () => {
    await one("SELECT id FROM rows WHERE id=? FOR UPDATE", rowId);
    held.resolve();
    await release.promise;
  });
  await Promise.race([held.promise, other]);
  const body = { action: "row.update", pageId, rowId, version: 1, base: { title: "Alpha" }, cells: { title: "Beta" } };
  const key = newIdempotencyKey();
  const refused = await post(body, key).finally(() => release.resolve());
  await other;
  assert.equal(refused.status, 503);
  assert.equal(retryLater(refused.status), true);
  assert.match((await refused.json()).error, /gleich noch einmal/);
  assert.deepEqual(await stored(rowId), { title: "Alpha", version: 1 });

  assert.equal((await post(body, key)).status, 200);
  const again = await post(body, key);
  assert.equal(again.status, 200);
  assert.equal(again.headers.get("Idempotent-Replayed"), "true");
  assert.deepEqual(await stored(rowId), { title: "Beta", version: 2 });
});

test("an edit with a new tag that waits too long for the workspace's tags answers 503 and is saved when it is sent again", { skip: !postgres }, async (t) => {
  t.mock.method(console, "error", () => {});
  const { fields, views, version } = await database(pageId);
  await command(owner, { action: "database.update", pageId, version, views, fields: [...fields, { id: "topics", name: "Topics", type: "multiselect", options: [], tagOptions: true }] });
  const rowId = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "Tagged" } })).id;
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const other = transaction(async () => {
    await lockFor(`tags:${wid}`);
    held.resolve();
    await release.promise;
  });
  await Promise.race([held.promise, other]);
  const body = { action: "row.update", pageId, rowId, version: 1, base: { topics: null }, cells: { topics: ["Fresh"] } };
  const key = newIdempotencyKey();
  const refused = await post(body, key).finally(() => release.resolve());
  await other;
  assert.equal(refused.status, 503);
  assert.deepEqual(await stored(rowId), { title: "Tagged", version: 1 });
  assert.equal((await post(body, key)).status, 200);
  assert.deepEqual((await current(rowId)).cells.topics, ["Fresh"]);
});

for (const [name, extra, status] of [
  ["without a template", { templateId: null }, 503],
  ["with the database's template", {}, 500],
  ["with the values of a view's filter", { templateId: null, filterCells: { priority: "Hoch" } }, 500],
  ["with a record to match", { templateId: null, match: "title" }, 500],
] as const)
  test(`a new record ${name} that waits too long for its workspace's tags answers ${status} and is not made`, { skip: !postgres }, async (t) => {
    t.mock.method(console, "error", () => {});
    const { fields, views, version } = await database(pageId);
    if (!fields.some((f) => f.id === "labels"))
      await command(owner, { action: "database.update", pageId, version, views, fields: [...fields, { id: "labels", name: "Labels", type: "multiselect", options: [], tagOptions: true }] });
    const held = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const other = transaction(async () => {
      await lockFor(`tags:${wid}`);
      held.resolve();
      await release.promise;
    });
    await Promise.race([held.promise, other]);
    const rowId = crypto.randomUUID();
    const body = { action: "row.create", pageId, rowId, cells: { title: "New", labels: [`Fresh ${rowId}`] }, ...extra };
    const refused = await post(body, newIdempotencyKey()).finally(() => release.resolve());
    await other;
    assert.equal(refused.status, status);
    assert.equal(await one("SELECT id FROM rows WHERE id=?", rowId), undefined);
  });
