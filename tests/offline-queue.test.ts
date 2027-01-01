import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Row } from "../lib/types";
import {
  alreadyApplied,
  answerKind,
  applyQueue,
  isSent,
  mergeChange,
  onlyTitle,
  queuedChange,
  recreatedCells,
  retryLater,
  takeOver,
  titleOutcome,
  waitingTitle,
  withoutConflict,
  withTitle,
  type Conflict,
  type QueuedChange,
} from "../lib/offline-queue";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-offline-queue-"),
);
const row = (id: string, cells: Record<string, unknown>, version = 1): Row => ({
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
  cells: Record<string, unknown>,
  base: Record<string, unknown>,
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

test("a sent change shows until the rows are as new as the server's answer", () => {
  const sent: QueuedChange = { ...update({ title: "Mein" }, { title: "Alt" }), sent: 4 };
  const shown = (r: Row) => applyQueue([r], [sent], "p").map((x) => x.cells.title);
  assert.deepEqual(shown(row("r", { title: "Alt" }, 3)), ["Mein"]);
  assert.deepEqual(shown(row("r", { title: "Mein" }, 4)), ["Mein"]);
  // Changed once more since: that one counts.
  assert.deepEqual(shown(row("r", { title: "Neuer" }, 5)), ["Neuer"]);
  // A change made meanwhile is made on the shown value.
  const next = queuedChange({ action: "row.update", pageId: "p", rowId: "r", version: 3, cells: { title: "Noch eins" } }, applyQueue([row("r", { title: "Alt" }, 3)], [sent], "p"), 1, "k");
  assert.deepEqual(next.kind === "update" && mergeChange(next, row("r", { title: "Mein" }, 4)), { send: { title: "Noch eins" }, version: 4 });
  assert.deepEqual([sent, next, { ...sent, sent: undefined }].map(isSent), [true, false, false]);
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

test("records created offline keep their id and repeats are harmless", async () => {
  const { id, run, one } = await import("../lib/db");
  const { command, bootstrap } = await import("../lib/api");
  const { createWorkspace } = await import("../lib/seed");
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
    (
      (await command(owner, {
        action: "page.create",
        workspaceId: wid,
        spaceId: boot.spaces[0].id,
        title,
        kind: "database",
      })) as { id: string }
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

test("a waiting change is made on the values the person saw, not on those shown when the sending failed", () => {
  const b = { action: "row.update", pageId: "p", rowId: "r", version: 3, base: { note: "Alt" }, cells: { note: "Meins" } };
  // A colleague's value arrived while the request was on its way.
  const change = queuedChange(b, [row("r", { note: "Fremd", other: 1 }, 4)], 5, "key-12345678") as Extract<QueuedChange, { kind: "update" }>;
  assert.deepEqual(change.base, { note: "Alt" });
  assert.deepEqual(change.snapshot, { note: "Fremd", other: 1 });
  assert.ok("conflict" in mergeChange(change, row("r", { note: "Fremd" }, 4)), "a conflict to decide, not overwritten");
  // Without them (an older caller): the shown ones.
  const { base: _, ...plain } = b;
  assert.deepEqual((queuedChange(plain, [row("r", { note: "Fremd" })], 5, "key-12345678") as typeof change).base, { note: "Fremd" });
});

test("what a closed window left on its way is taken over once, in order", () => {
  const change = (rowId: string, at: number, key: string) => queuedChange({ action: "row.delete", pageId: "p", rowId }, [], at, key);
  const queue = takeOver([change("a", 5, "key-a")], [change("c", 9, "key-c"), change("a", 6, "key-a"), change("b", 7, "key-b")]);
  assert.deepEqual(queue.map((c) => c.key), ["key-a", "key-b", "key-c"]);
});

test("a change the server is still working on waits; it is neither a conflict nor refused", () => {
  assert.equal(answerKind(409, { code: "idempotency_in_progress" }), "wait");
  assert.equal(answerKind(409, { code: undefined }), "refused", "a real conflict");
  assert.deepEqual([answerKind(404, null), answerKind(502, null), answerKind(503, {}), answerKind(429, {})], ["wait", "wait", "wait", "wait"]);
  assert.deepEqual([answerKind(200, {}), answerKind(200, null), answerKind(400, {}), answerKind(422, { code: "idempotency_key_reused" })], ["ok", "ok", "refused", "applied"]);
});

test("a key the server knows means the change was applied", () => {
  assert.deepEqual(["idempotency_key_reused", "idempotency_already_applied", "idempotency_in_progress", undefined].map(alreadyApplied), [true, true, false, false]);
});

test("a page's title the server did not take waits: one per page, sent unless somebody renamed the page", () => {
  assert.equal(onlyTitle({ action: "page.update", pageId: "p", patch: { title: "Neu" } }), "Neu");
  assert.equal(onlyTitle({ action: "page.update", pageId: "p", patch: { title: "Neu", icon: "x" } }), null);
  assert.equal(onlyTitle({ action: "row.update", pageId: "p", patch: { title: "Neu" } }), null);
  let queue = withTitle([], "p", "Ne", "Alt", 1, "k1");
  queue = withTitle(queue, "q", "Andere", "Q", 2, "k2");
  queue = withTitle(queue, "p", "Neu", "Ne", 3, "k3");
  assert.equal(queue.length, 2);
  assert.equal(waitingTitle(queue, "p"), "Neu");
  assert.equal(waitingTitle(queue, "r"), undefined);
  const change = queue.find((c) => c.pageId === "p");
  assert.ok(change?.kind === "title");
  assert.equal(titleOutcome(change, "Alt"), "send");
  assert.equal(titleOutcome(change, "Ne"), "send", "an own earlier title whose answer never came");
  assert.equal(titleOutcome(change, "Neu"), "done");
  assert.equal(titleOutcome(change, "Von Bea"), "changed");
  const rows = [row("r1", { title: "A" })];
  assert.equal(applyQueue(rows, queue, "p"), rows);
});
