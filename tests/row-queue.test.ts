// Quick edits of one record (#104): they run in order and the later one
// carries the version the earlier save produced.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRowChanges, createRowQueue, currentVersion, rowVersionKey } from "../lib/row-queue";
import { idempotencyKeyOf } from "../lib/idempotency-key";

test("changes of one record run one after the other and know they follow", async () => {
  const run = createRowQueue();
  const log: string[] = [];
  const slow = run("a", async (fresh) => {
    log.push(`start1 ${fresh}`);
    await new Promise((r) => setTimeout(r, 20));
    log.push("end1");
    return 1;
  });
  const next = run("a", async (fresh) => {
    log.push(`start2 ${fresh}`);
    return 2;
  });
  const other = run("b", async (fresh) => {
    log.push(`other ${fresh}`);
    return 3;
  });
  assert.deepEqual(await Promise.all([slow, next, other]), [1, 2, 3]);
  assert.deepEqual(log, ["start1 false", "other false", "end1", "start2 true"]);
});

test("a failed change does not block the next one", async () => {
  const run = createRowQueue();
  const failed = run("a", async () => {
    throw new Error("no");
  });
  await assert.rejects(failed);
  assert.equal(await run("a", async () => "ok"), "ok");
});

test("the newer version of the record wins, never an older one", () => {
  assert.equal(currentVersion(3, 4), 4);
  assert.equal(currentVersion(3, 3), 3);
  assert.equal(currentVersion(3, 2), 3);
  assert.equal(currentVersion(3, undefined), 3);
});

test("the newest of several known versions wins", () => {
  assert.equal(currentVersion(3, 2, 5), 5);
  assert.equal(currentVersion(3, undefined, undefined), 3);
});

test("which property of a command holds the record's version", () => {
  assert.equal(rowVersionKey({ action: "row.update", rowId: "a", version: 1 }), "version");
  // row.move and row.schedule carry the database's version in `version`.
  assert.equal(rowVersionKey({ action: "row.move", rowId: "a", version: 9, rowVersion: 1 }), "rowVersion");
  assert.equal(rowVersionKey({ action: "row.schedule", rowId: "a", version: 9, rowVersion: 1 }), "rowVersion");
  assert.equal(rowVersionKey({ action: "row.move", rowId: "a", version: 9 }), null);
  assert.equal(rowVersionKey({ action: "comment.create", rowId: "a" }), null);
  assert.equal(rowVersionKey({ action: "row.update", version: 1 }), null);
});

// #104: the title is saved, the status follows at once – before the page
// was reloaded, or with a reload that answered late with the old record.
test("a change carries the version the server answered the previous one with", async () => {
  const changes = createRowChanges();
  const sent: Record<string, unknown>[] = [];
  let server = 1;
  const send = async (body: Record<string, unknown>) => {
    sent.push(body);
    await new Promise((r) => setTimeout(r, 5));
    if (body.version !== server) throw new Error("Datensatz wurde geändert.");
    return { ok: true, rowVersion: ++server };
  };
  // The shown data stays at version 1 the whole time.
  const shown = () => 1;
  const title = changes.run({ action: "row.update", rowId: "r", version: 1, cells: { title: "test" } }, shown, send);
  const status = changes.run({ action: "row.update", rowId: "r", version: 1, cells: { status: "In Arbeit" } }, shown, send);
  assert.deepEqual(await Promise.all([title, status]), [
    { ok: true, rowVersion: 2 },
    { ok: true, rowVersion: 3 },
  ]);
  // Later, with nothing waiting any more, still the answered version.
  await changes.run({ action: "row.update", rowId: "r", version: 1, cells: { priority: "Hoch" } }, shown, send);
  assert.deepEqual(
    sent.map((b) => b.version),
    [1, 2, 3],
  );
  assert.equal(changes.known("r"), 4);
});

test("row.move keeps the database's version and gets the record's", async () => {
  const changes = createRowChanges();
  const sent: Record<string, unknown>[] = [];
  const send = async (body: Record<string, unknown>) => {
    sent.push(body);
    return { ok: true, rowVersion: ((body.action === "row.move" ? body.rowVersion : body.version) as number) + 1 };
  };
  await changes.run({ action: "row.update", rowId: "r", version: 4, cells: {} }, () => 4, send);
  await changes.run({ action: "row.move", rowId: "r", version: 17, rowVersion: 4, viewId: "v" }, () => 4, send);
  assert.deepEqual(sent[1], { action: "row.move", rowId: "r", version: 17, rowVersion: 5, viewId: "v" });
});

test("the shown data wins once it caught up or moved on, not when it is older", async () => {
  const changes = createRowChanges();
  const sent: unknown[] = [];
  const send = async (body: Record<string, unknown>) => {
    sent.push(body.version);
    return { ok: true, rowVersion: (body.version as number) + 1 };
  };
  await changes.run({ action: "row.update", rowId: "r", version: 1, cells: {} }, () => 1, send);
  assert.equal(changes.known("r"), 2);
  // Someone else changed the record twice since: the reload shows 4.
  await changes.run({ action: "row.update", rowId: "r", version: 4, cells: {} }, () => 4, send);
  // A late reload shows the record as it was before: the answer wins.
  await changes.run({ action: "row.update", rowId: "r", version: 2, cells: {} }, () => 2, send);
  assert.deepEqual(sent, [1, 4, 5]);
});

// E.g. a restored version of the database took the record back.
test("after a refusal the next change starts from the shown data", async () => {
  const changes = createRowChanges();
  const sent: unknown[] = [];
  const send = async (body: Record<string, unknown>) => {
    sent.push(body.version);
    if (body.cells && (body.cells as { fail?: boolean }).fail) throw new Error("no");
    return { ok: true, rowVersion: 9 };
  };
  await changes.run({ action: "row.update", rowId: "r", version: 1, cells: {} }, () => 1, send);
  await assert.rejects(changes.run({ action: "row.update", rowId: "r", version: 1, cells: { fail: true } }, () => 1, send));
  assert.equal(changes.known("r"), undefined);
  await changes.run({ action: "row.update", rowId: "r", version: 1, cells: {} }, () => 1, send);
  assert.deepEqual(sent, [1, 9, 1]);
});

test("commands of other kinds pass unchanged and unqueued", async () => {
  const changes = createRowChanges();
  const body = { action: "comment.create", rowId: "r", body: "Hallo" };
  let got: unknown;
  await changes.run(body, () => 1, async (b) => (got = b));
  assert.equal(got, body);
});

// #608: a record created with an id of the browser's opens at once; what is
// done to it meanwhile waits for the creation, and goes with a refused one.
test("changes of a record being created wait for its creation", async () => {
  const changes = createRowChanges();
  const log: string[] = [];
  let finish: (value: unknown) => void = () => {};
  const send = async (body: Record<string, unknown>) => {
    log.push(String(body.action));
    if (body.action === "row.create") return new Promise((resolve) => (finish = resolve));
    return { ok: true, rowVersion: 2 };
  };
  const created = changes.run({ action: "row.create", rowId: "n", cells: {} }, () => undefined, send);
  assert.equal(changes.creating("n"), true);
  const title = changes.run({ action: "row.update", rowId: "n", version: 1, cells: { title: "A" } }, () => 1, send);
  const comment = changes.run({ action: "comment.create", rowId: "n", body: "Hallo" }, () => 1, send);
  // Another record is not held up.
  await changes.run({ action: "comment.create", rowId: "other", body: "x" }, () => 1, send);
  assert.deepEqual(log, ["row.create", "comment.create"]);
  finish({ id: "n" });
  assert.deepEqual(await created, { id: "n" });
  await title;
  await comment;
  assert.deepEqual(log, ["row.create", "comment.create", "row.update", "comment.create"]);
  assert.equal(changes.creating("n"), false);
});

test("a refused creation takes the changes made meanwhile along", async () => {
  const changes = createRowChanges();
  const log: string[] = [];
  const send = async (body: Record<string, unknown>) => {
    log.push(String(body.action));
    if (body.action === "row.create") throw new Error("Keine Berechtigung");
    return { ok: true };
  };
  const created = changes.run({ action: "row.create", rowId: "n", cells: {} }, () => undefined, send);
  const title = changes.run({ action: "row.update", rowId: "n", version: 1, cells: { title: "A" } }, () => 1, send);
  const removed = changes.run({ action: "row.delete", rowId: "n" }, () => 1, send);
  await assert.rejects(created, /Keine Berechtigung/);
  assert.equal(await title, null);
  assert.equal(await removed, null);
  assert.deepEqual(log, ["row.create"]);
});

test("changes without an answer are known, also those waiting behind another, each with the key it is sent with", async () => {
  const changes = createRowChanges();
  const keys: (string | undefined)[] = [];
  let finish: (value: unknown) => void = () => {};
  const send = (body: Record<string, unknown>) => {
    keys.push(idempotencyKeyOf(body));
    return new Promise<unknown>((done) => (finish = done));
  };
  const first = changes.run({ action: "row.update", pageId: "p", rowId: "r", version: 1, cells: { a: "1" } }, () => 1, send);
  const second = changes.run({ action: "row.update", pageId: "p", rowId: "r", version: 1, cells: { b: "2" } }, () => 1, send);
  // A move is no typed text: not kept.
  void changes.run({ action: "row.move", rowId: "other", rowVersion: 1 }, () => 1, async () => null);
  const open = changes.unsent();
  assert.deepEqual(open.map((u) => u.body.cells), [{ a: "1" }, { b: "2" }]);
  finish({ rowVersion: 2 });
  await first;
  await open[0].done;
  assert.deepEqual(changes.unsent().map((u) => u.body.cells), [{ b: "2" }]);
  // Sent with the newer version, and still as the same change.
  assert.equal(keys.length, 2);
  assert.ok(keys[0] && keys[1] && keys[0] !== keys[1]);
  assert.deepEqual(open.map((u) => idempotencyKeyOf(u.body)), keys);
  finish(null);
  await second;
  await open[1].done;
  assert.deepEqual(changes.unsent(), []);
});

// #1249: a record ticked off and "Alle wieder öffnen" pressed before the
// reloaded page was there: the command carried the version from before the
// tick and was refused as a conflict.
test("a command on several records waits for their changes and carries the versions those led to", async () => {
  const changes = createRowChanges();
  const server = new Map([["a", 1], ["b", 1], ["c", 7]]);
  const sent: Record<string, unknown>[] = [];
  const send = async (body: Record<string, unknown>) => {
    sent.push(body);
    await new Promise((r) => setTimeout(r, 5));
    if (body.action === "rows.bulk") {
      const rows = body.rows as { id: string; version: number }[];
      if (rows.some((r) => server.get(r.id) !== r.version)) throw new Error("Mindestens ein ausgewählter Eintrag wurde geändert.");
      for (const r of rows) server.set(r.id, r.version + 1);
      return { count: rows.length };
    }
    const id = body.rowId as string;
    if (body.version !== server.get(id)) throw new Error("Datensatz wurde geändert.");
    server.set(id, (body.version as number) + 1);
    return { ok: true, rowVersion: server.get(id) };
  };
  const tick = (rowId: string, done: boolean) => changes.run({ action: "row.update", rowId, version: 1, cells: { done } }, () => 1, send);
  const bulk = (rows: { id: string; version: number }[]) =>
    changes.run({ action: "rows.bulk", operation: "update", rows, cells: { done: false } }, () => undefined, send);
  const rows = [{ id: "a", version: 1 }, { id: "b", version: 1 }, { id: "c", version: 7 }];
  // Both still on their way, then a change behind the command: all in order.
  const all = await Promise.all([tick("a", true), tick("b", true), bulk(rows), tick("a", true)]);
  assert.deepEqual(all[2], { count: 3 });
  assert.deepEqual(sent[2].rows, [{ id: "a", version: 2 }, { id: "b", version: 2 }, { id: "c", version: 7 }]);
  assert.deepEqual([...server], [["a", 4], ["b", 3], ["c", 8]]);
  // Once more, with nothing waiting and the page still not reloaded.
  assert.deepEqual(await bulk(rows), { count: 3 });
});

test("a record someone else changed still refuses a command on several records", async () => {
  const changes = createRowChanges();
  const sent: unknown[] = [];
  const send = async (body: Record<string, unknown>) => {
    sent.push(body.rows);
    throw new Error("Mindestens ein ausgewählter Eintrag wurde geändert.");
  };
  // Shown meanwhile with version 5: the command keeps the one it was chosen with.
  const rows = [{ id: "a", version: 1 }];
  await assert.rejects(changes.run({ action: "rows.bulk", operation: "delete", rows }, () => 5, send), /geändert/);
  assert.deepEqual(sent, [rows]);
});

test("records whose creation was refused are not part of a command on several", async () => {
  const changes = createRowChanges();
  const sent: unknown[] = [];
  const send = async (body: Record<string, unknown>) => {
    if (body.action === "row.create") throw new Error("Keine Berechtigung");
    sent.push(body.rows);
    return { count: 1 };
  };
  const created = changes.run({ action: "row.create", rowId: "n", cells: {} }, () => undefined, send);
  const bulk = (rows: { id: string; version: number }[]) => changes.run({ action: "rows.bulk", operation: "delete", rows }, () => undefined, send);
  const both = bulk([{ id: "n", version: 1 }, { id: "a", version: 3 }]);
  await assert.rejects(created);
  await both;
  assert.equal(await bulk([{ id: "n", version: 1 }]), null);
  assert.deepEqual(sent, [[{ id: "a", version: 3 }]]);
});

// #2087: a pressed button's automations see what was typed before it.
test("a pressed button waits for the record's edits, the next edit carries its version", async () => {
  const changes = createRowChanges();
  const sent: Record<string, unknown>[] = [];
  let server = 1;
  const send = async (body: Record<string, unknown>) => {
    await new Promise((r) => setTimeout(r, 5));
    sent.push(body);
    return { ok: true, rowVersion: ++server };
  };
  const shown = () => 1;
  await Promise.all([
    changes.run({ action: "row.update", rowId: "r", version: 1, cells: { checked: true } }, shown, send),
    changes.run({ action: "row.button", rowId: "r", fieldId: "b" }, shown, send),
    changes.run({ action: "row.update", rowId: "r", version: 1, cells: { title: "x" } }, shown, send),
  ]);
  assert.deepEqual(sent.map((b) => [b.action, b.version]), [["row.update", 1], ["row.button", undefined], ["row.update", 3]]);
});
