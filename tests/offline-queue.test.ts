import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Row } from "../modules/shared/types";
import {
  applyQueue,
  changeBase,
  mergeChange,
  recreatedCells,
  retryLater,
  mergedKey,
  queuedAsSent,
  updateAttempts,
  updateCommand,
  updateKey,
  waitsBehind,
  withoutConflict,
  type Conflict,
  type QueuedChange,
} from "../modules/offline/offline-queue";
import { isIdempotencyKey, newIdempotencyKey } from "../modules/platform/idempotency-key";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-offline-queue-"),
);
const row = (id: string, cells: Row["cells"], version = 1): Row => ({
  id,
  page_id: "p",
  cells,
  position: 0,
  created_at: "",
  updated_at: "",
  created_by: "",
  updated_by: "",
  version,
});
const update = (
  cells: Row["cells"],
  base: Row["cells"],
): Extract<QueuedChange, { kind: "update" }> => ({
  id: "c",
  kind: "update",
  pageId: "p",
  rowId: "r",
  version: 1,
  cells,
  base,
  at: 0,
});

test("waiting changes show in the rows of their database", () => {
  const rows = [row("a", { title: "A" }), row("b", { title: "B" })];
  const queue: QueuedChange[] = [
    {
      id: "1",
      kind: "update",
      pageId: "p",
      rowId: "a",
      version: 1,
      cells: { title: "A2" },
      base: { title: "A" },
      at: 1,
    },
    { id: "2", kind: "delete", pageId: "p", rowId: "b", at: 2 },
    {
      id: "3",
      kind: "create",
      pageId: "p",
      rowId: "c",
      cells: { title: "C" },
      at: 3,
    },
    { id: "4", kind: "create", pageId: "other", rowId: "d", cells: {}, at: 4 },
  ];
  assert.deepEqual(
    applyQueue(rows, queue, "p").map((r) => [r.id, r.cells.title]),
    [
      ["a", "A2"],
      ["c", "C"],
    ],
  );
});

test("a server that is briefly unreachable keeps the waiting changes", () => {
  // The proxy while the app restarts, a timeout, a rate limit: sent again.
  for (const status of [408, 429, 502, 503, 504]) assert.equal(retryLater(status), true, String(status));
  // A final answer: the change is discarded with a notice.
  for (const status of [400, 403, 404, 409, 413, 422, 423, 500]) assert.equal(retryLater(status), false, String(status));
});

test("resolving a conflict keeps the conflicts found meanwhile", () => {
  const conflict = (id: string): Conflict => ({ change: { ...update({ title: id }, { title: "Alt" }), id }, current: null, fields: ["title"] });
  const first = conflict("a"),
    meanwhile = conflict("b");
  // The list when the person clicked, then a flush added another one.
  const shown = [first],
    now = [...shown, meanwhile];
  assert.deepEqual(withoutConflict(now, first), [meanwhile]);
  assert.deepEqual(withoutConflict(shown, first), []);
});

test("changes merge with foreign edits of other fields and report conflicts", () => {
  // Someone else changed another field: only the own field is sent.
  assert.deepEqual(
    mergeChange(
      update({ title: "Mein" }, { title: "Alt" }),
      row("r", { title: "Alt", status: "Neu" }, 3),
    ),
    { send: { title: "Mein" }, version: 3 },
  );
  // The same value on both sides needs nothing.
  assert.deepEqual(
    mergeChange(
      update({ title: "X" }, { title: "Alt" }),
      row("r", { title: "X" }, 2),
    ),
    { skip: true },
  );
  // The same field changed differently is a conflict with the current value.
  const both = mergeChange(
    update({ title: "Mein", note: "n" }, { title: "Alt", note: "" }),
    row("r", { title: "Fremd", note: "" }, 2),
  );
  assert.ok("conflict" in both);
  assert.deepEqual(both.conflict.fields, ["title"]);
  assert.deepEqual(both.conflict.current, { title: "Fremd" });
  // A record deleted elsewhere is a conflict without current values.
  const gone = mergeChange(
    update({ title: "Mein" }, { title: "Alt" }),
    undefined,
  );
  assert.ok("conflict" in gone && gone.conflict.current === null);
});

test("a waiting change is sent with the values it was made on", () => {
  const change = { ...update({ status: "Done" }, { status: null }), snapshot: { title: "A" } };
  const sent = { action: "row.update", pageId: "p", rowId: "r", version: 1, cells: { status: "Done" } };
  assert.deepEqual(updateCommand(change), { ...sent, base: { status: null } });
  const { base: _, ...old } = JSON.parse(JSON.stringify(change));
  assert.equal(JSON.stringify(updateCommand(old)), JSON.stringify(sent));
});

test("a long old value goes along only when the first request of a record is refused", () => {
  const key = updateKey();
  const short = { ...update({ note: "b" }, { note: "a" }), key };
  assert.deepEqual(updateAttempts(short, false), [{ key, command: updateCommand(short) }]);
  const long = { ...update({ note: "b" }, { note: "a".repeat(9000) }), key };
  const attempts = updateAttempts(long, false);
  assert.equal(attempts.length, 2);
  assert.ok(!JSON.stringify(attempts[0]).includes("base"));
  assert.deepEqual(attempts[1], { key, command: updateCommand(long) });
  assert.deepEqual(updateAttempts(long, true), [{ key, command: updateCommand(long) }]);
  const { base: _, ...old } = JSON.parse(JSON.stringify(long));
  assert.equal(updateAttempts(old, false).length, 1);
});

test("an edit that waits after a failed attempt keeps the values it was made on", () => {
  const cells = { note: "Mine", tags: ["a"] };
  const submitted = { note: "Old", tags: null };
  const leftThePage = undefined;
  const optimistic = row("r", { note: "Mine", tags: ["a"], place: "Hamburg" }, 2);
  const colleague = row("r", { note: "Theirs", tags: ["b"] }, 2);
  for (const shown of [leftThePage, optimistic, colleague]) assert.deepEqual(changeBase(cells, submitted, shown), submitted);
  const beforeSending = row("r", { note: "Old", place: "Berlin" });
  assert.deepEqual(changeBase(cells, undefined, beforeSending), submitted);
  assert.deepEqual(changeBase(cells, { note: "Older" }, beforeSending), { note: "Older", tags: null });
  assert.deepEqual(changeBase(cells, undefined, undefined), { note: null, tags: null });
});

test("every request for a waiting edit goes under one key, or under the two the previous version used", () => {
  const own = updateKey();
  assert.ok(isIdempotencyKey(own));
  assert.notEqual(own, updateKey());
  assert.equal(mergedKey(own), own);
  const change = { ...update({ note: "b" }, { note: "a" }), key: newIdempotencyKey() };
  for (const sentBefore of [false, true])
    assert.deepEqual(updateAttempts(change, sentBefore), [
      { key: change.key, command: { ...updateCommand(change), base: undefined } },
      { key: `${change.key}-merged`, command: updateCommand(change) },
    ]);
});

test("records created offline keep their id and repeats are harmless", async () => {
  const { id, run, one } = await import("../modules/platform/db");
  const { command, bootstrap } = await import("../modules/api/api");
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    "o",
    "o@example.com",
  );
  const owner: Identity = {
    id: uid,
    name: "o",
    email: "o@example.com",
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
  const wid = await createWorkspace(owner.id, "Offline"),
    boot = await bootstrap(owner, wid);
  const db = async (title: string) =>
    createdResult(
      await command(owner, {
        action: "page.create",
        workspaceId: wid,
        spaceId: boot.spaces[0].id,
        title,
        kind: "database",
      }),
    ).id;
  const pid = await db("A"),
    other = await db("B");
  const rid = crypto.randomUUID();
  const create = async (pageId: string) =>
    await command(owner, {
      action: "row.create",
      pageId,
      rowId: rid,
      cells: { title: "Offline" },
      templateId: null,
    });
  assert.deepEqual(await create(pid), { id: rid });
  assert.deepEqual(await create(pid), { id: rid });
  assert.equal(
    Number((await one("SELECT count(*) n FROM rows WHERE id=?", rid))?.n),
    1,
  );
  await assert.rejects(
    async () => await create(other),
    (e: any) => e.status === 409,
  );
});

test("a record deleted elsewhere comes back whole (#1412)", () => {
  const fields = [
    { id: "title", type: "text" },
    { id: "status", type: "select" },
    { id: "notes", type: "text" },
    { id: "made", type: "created_at" },
    { id: "secret", type: "text" },
    { id: "link", type: "relation" },
  ] as const;
  const change = {
    ...update({ status: "Done" }, { status: "Open" }),
    snapshot: { title: "Order 7", status: "Open", notes: "Call first", made: "x", secret: "s", link: ["r2"] },
  };
  assert.deepEqual(recreatedCells(change, null, [...fields], ["secret"]), { title: "Order 7", status: "Done", notes: "Call first", link: ["r2"] });
  // The second attempt keeps only values that stand on their own.
  assert.deepEqual(recreatedCells(change, null, [...fields], ["secret"], true), { title: "Order 7", status: "Done", notes: "Call first" });
  // Queued before snapshots: the offline copy's record, else what is known.
  const old = update({ status: "Done" }, { status: "Open" });
  assert.deepEqual(recreatedCells(old, { title: "Order 7", status: "Open" }, [...fields]), { title: "Order 7", status: "Done" });
  assert.deepEqual(recreatedCells(old, null, [...fields]), { status: "Done" });
});

test("a change of a record waits behind the ones of the same record still in the queue", () => {
  const change = update({ status: "Done" }, { status: "Open" });
  const { pageId, rowId } = change;
  const behind = [
    { action: "row.update", pageId, rowId, cells: { status: "Open" } },
    { action: "row.delete", pageId, rowId },
    { action: "row.schedule", pageId, rowId },
    { action: "rows.bulk", operation: "update", pageId, rows: [{ id: "other" }, { id: rowId }] },
  ];
  for (const command of behind) {
    assert.equal(waitsBehind([change], command), true, command.action);
    assert.equal(waitsBehind([], command), false, command.action);
    assert.equal(waitsBehind([change], { ...command, pageId: "elsewhere" }), false, command.action);
  }
  for (const command of [
    { action: "row.update", pageId, rowId: "other" },
    { action: "row.create", pageId, rowId },
    { action: "row.move", pageId, rowId },
    { action: "rows.bulk", operation: "duplicate", pageId, rows: [{ id: rowId }] },
    { action: "rows.bulk", operation: "update", pageId, rows: [{ id: "other" }] },
    { action: "page.update", pageId },
  ])
    assert.equal(waitsBehind([change], command), false, command.action);
  const created: QueuedChange = { id: "c", kind: "create", pageId, rowId, cells: {}, at: 0 };
  assert.equal(waitsBehind([created], behind[0]), true);
  assert.equal(waitsBehind([{ ...created, sent: true }], behind[0]), false);
});

test("a command counts as queued as sent only when the queue keeps all of it", () => {
  const record = { pageId: "p", rowId: "r" };
  for (const command of [
    { action: "row.update", ...record, version: 1, cells: {}, base: {} },
    { action: "row.delete", ...record },
    { action: "row.create", ...record, cells: {}, templateId: null, createdAt: 1, timeZone: "UTC", documentGeneration: "g" },
    { action: "capture.record", ...record, title: "", text: "" },
    { action: "rows.bulk", operation: "update", rows: [], cells: {} },
  ])
    assert.equal(queuedAsSent(command), true, command.action);
  for (const command of [
    { action: "row.update", ...record, databaseVersion: 1 },
    { action: "row.create", ...record },
    { action: "row.create", ...record, templateId: "t" },
    { action: "row.create", ...record, templateId: null, filterCells: {} },
    { action: "row.create", ...record, templateId: null, match: "title" },
    { action: "row.create", ...record, templateId: null, notes: [] },
    { action: "capture.record", ...record, url: "https://example.test" },
    { action: "capture.record", ...record, article: "<p>Text</p>" },
    { action: "capture.record", ...record, templateId: null },
  ])
    assert.equal(queuedAsSent(command), false, JSON.stringify(command));
});
