import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextRound } from "node:timers/promises";
import type { Identity } from "../modules/shared/types";
import { onPostgres } from "./helpers/backend";
import { rejectionStatus } from "./helpers/rejection";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-turns-"));
const { id, one, run, transaction } = await import("../modules/platform/db");
const { poolStats } = await import("../modules/platform/db-driver");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { listChannels } = await import("../modules/chat/chat");
const { takeTurns } = await import("../modules/chat/list-turns");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga");
const outsider = await account("Otto");
const workspace = await createWorkspace(owner.id, "Firma");
await command(owner, { action: "workspace.modules", workspaceId: workspace, turnOn: ["chat"] });
await listChannels(owner, workspace);

async function mostAsked(work: Promise<unknown>) {
  let most = 0;
  let open = true;
  const done = work.finally(() => (open = false));
  while (open) {
    const pool = poolStats();
    if (pool) most = Math.max(most, pool.total - pool.idle + pool.waiting);
    await nextRound();
  }
  await done;
  return most;
}

test("many lists at once leave database connections free for everybody else", { skip: !onPostgres && "SQLite has no pool" }, async () => {
  const lists = Promise.all(Array.from({ length: 40 }, () => listChannels(owner, workspace)));
  const asked = await mostAsked(lists);
  assert.ok(asked > 0 && asked <= poolStats()!.size / 2, `${asked} connections asked for`);
  assert.ok((await lists).every((list) => list.channels.length > 0));
});

test("lists that are refused do not keep the next ones waiting", async () => {
  const refused = await Promise.all(Array.from({ length: 30 }, () => listChannels(outsider, workspace).then(() => 200, rejectionStatus)));
  assert.deepEqual([...new Set(refused)], [403]);
  const started = performance.now();
  assert.ok((await listChannels(owner, workspace)).channels.length);
  assert.ok(performance.now() - started < 5000);
});

test("lists inside transactions do not wait for lists that need the connection they hold", async () => {
  const started = performance.now();
  const inside = Array.from({ length: onPostgres ? 10 : 1 }, () =>
    transaction(async () => {
      await one("SELECT 1 x");
      return (await listChannels(owner, workspace)).channels.length;
    }),
  );
  const counts = await Promise.all([...Array.from({ length: 20 }, async () => (await listChannels(owner, workspace)).channels.length), ...inside]);
  assert.ok(counts.every((n) => n > 0));
  assert.ok(performance.now() - started < 9000);
});

test("work takes turns in the order it came, and a failure passes the turn on", async () => {
  const turn = takeTurns(2, 60_000);
  let running = 0;
  let most = 0;
  const order: number[] = [];
  const results = await Promise.allSettled(
    Array.from({ length: 9 }, (_, i) =>
      turn(async () => {
        most = Math.max(most, ++running);
        order.push(i);
        await nextRound();
        running--;
        if (i % 3 === 0) throw new Error("failed");
        return i;
      }),
    ),
  );
  assert.equal(most, 2);
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(results.filter((r) => r.status === "rejected").length, 3);
});

test("nobody waits longer than the limit for work that hangs", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = takeTurns(1, 10_000);
  let release = () => {};
  const hanging = turn(() => new Promise<void>((resolve) => (release = resolve)));
  await nextRound();
  let done = false;
  const next = turn(async () => {
    done = true;
  });
  await nextRound();
  t.mock.timers.tick(9_999);
  await nextRound();
  assert.equal(done, false);
  t.mock.timers.tick(1);
  await next;
  assert.equal(done, true);
  release();
  await hanging;
  assert.equal(await turn(async () => "free"), "free");
});
