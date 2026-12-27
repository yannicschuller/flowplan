import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextRound } from "node:timers/promises";
import type { Identity } from "../modules/shared/types";
import { onPostgres } from "./helpers/backend";
import { mcpClient } from "./helpers/mcp-response";
import { inRequestScope } from "./helpers/next-request";
import { rejectionStatus } from "./helpers/rejection";
import { within } from "./helpers/within";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-turns-"));
const { database, id, run } = await import("../modules/platform/db");
const { poolStats } = await import("../modules/platform/db-driver");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { listChannels } = await import("../modules/chat/chat");
const { listChannelsInTurn, listsAtOnce, takeTurns } = await import("../modules/chat/list-turns");
const { shareConversations } = await import("../modules/mobile/mobile-chat-share");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { GET } = await import("../app/api/chat/[...path]/handler");
const noPool = !onPostgres && "SQLite has no pool, its lists take no turns";

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga");
const outsider = await account("Otto");
const chatOf = async (name: string) => {
  const workspaceId = await createWorkspace(owner.id, name);
  await command(owner, { action: "workspace.modules", workspaceId, turnOn: ["chat"] });
  await listChannels(owner, workspaceId);
  return workspaceId;
};
const large = await chatOf("Firma");
const small = await chatOf("Verein");
const session = id();
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(session).digest("hex"), owner.id, "[]", Date.now() + 3_600_000);
const passed = new AsyncLocalStorage<{ once: boolean }>();
const requests: Promise<Response>[] = [];
function request(workspaceId: string, signal?: AbortSignal) {
  const answer = ask(workspaceId, signal);
  requests.push(answer);
  return answer;
}
async function ask(workspaceId: string, signal?: AbortSignal) {
  const req = new Request(`http://localhost:3000/api/chat/channels?workspace=${workspaceId}`, { headers: { cookie: `flowplan_session=${session}` }, signal });
  return (await passed.run({ once: false }, () => inRequestScope(req, () => GET(req, { params: Promise.resolve({ path: ["channels"] }) })))).value;
}
async function rounds(n = 30) {
  for (let i = 0; i < n; i++) await nextRound();
}

const LIST = /^SELECT \* FROM chat_channels WHERE workspace_id=/;
async function whileListsHang(workspaceId: string, check: (hanging: (() => void)[], asked: string[]) => Promise<void>) {
  const db = database();
  const original = db.all;
  const hanging: (() => void)[] = [];
  const asked: string[] = [];
  let open = false;
  db.all = async (sql, ...params) => {
    if (LIST.test(sql)) {
      asked.push(String(params[0]));
      const reader = passed.getStore();
      if (!open && reader && !reader.once && params[0] === workspaceId) {
        reader.once = true;
        await new Promise<void>((resolve) => hanging.push(resolve));
      }
    }
    return await original(sql, ...params);
  };
  try {
    await check(hanging, asked);
  } finally {
    open = true;
    for (const go of hanging) go();
    db.all = original;
    await Promise.allSettled(requests.splice(0));
  }
}
async function until(what: string, done: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!done()) {
    if (performance.now() > deadline) throw new Error(`timed out: ${what}`);
    await nextRound();
  }
}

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

test("at most half of the pool, five at the most, and always one", () => {
  assert.deepEqual([1, 2, 3, 5, 9, 10, 11, 200].map(listsAtOnce), [1, 1, 2, 3, 5, 5, 5, 5]);
});

test("many lists at once leave database connections free for everybody else", { skip: noPool }, async () => {
  const lists = Promise.all(Array.from({ length: 40 }, () => listChannelsInTurn(owner, large)));
  const asked = await mostAsked(lists);
  assert.ok(asked > 0 && asked <= listsAtOnce(poolStats()!.size), `${asked} connections asked for`);
  assert.ok((await lists).every((list) => list.channels.length > 0));
});

test("lists that are refused do not keep the next ones waiting", async () => {
  const refused = await Promise.all(Array.from({ length: 30 }, () => listChannelsInTurn(outsider, large).then(() => 200, rejectionStatus)));
  assert.deepEqual([...new Set(refused)], [403]);
  assert.ok((await within(listChannelsInTurn(owner, large), 5000, "the next list")).channels.length);
});

test("a burst of one workspace: another workspace's list takes the next place, sharing and MCP take none", { skip: noPool }, async () => {
  const places = listsAtOnce(poolStats()!.size);
  await whileListsHang(large, async (hanging, asked) => {
    const burst = Array.from({ length: places + 10 }, () => request(large));
    await until("the first lists", () => hanging.length === places);
    await rounds();
    assert.equal(hanging.length, places);

    const other = request(small);
    await rounds();
    assert.ok(!asked.includes(small));
    hanging.shift()!();
    const answer = await within(other, 5000, "the list of the other workspace");
    assert.equal(answer.status, 200);

    const { call } = mcpClient(handleMcpMessage);
    assert.equal((await within(call({ ...owner, apiScope: "read" }, "list_chat_channels", { workspaceId: small }), 5000, "the MCP tool")).error, false);
    const shared = await within(shareConversations(owner, "en"), 5000, "the share target");
    assert.deepEqual(new Set(shared.conversations.map((c) => c.workspaceId)), new Set([large, small]));
    assert.equal(hanging.length, places);
    let answered = 0;
    for (const list of burst) list.then(() => answered++, () => answered++);
    await until("the rest of the burst", () => {
      hanging.shift()?.();
      return answered === burst.length;
    });
    assert.ok((await Promise.all(burst)).every((r) => r.status === 200));
  });
});

test("a request that is gone leaves the line and reads nothing", { skip: noPool }, async () => {
  const places = listsAtOnce(poolStats()!.size);
  await whileListsHang(large, async (hanging, asked) => {
    const burst = Array.from({ length: places }, () => request(large));
    await until("the first lists", () => hanging.length === places);
    const tab = new AbortController();
    const gone = request(small, tab.signal);
    await rounds();
    tab.abort();
    assert.equal((await within(gone, 5000, "the request that is gone")).status, 499);
    for (const go of hanging) go();
    await within(Promise.all(burst), 5000, "the lists that ran");
    await rounds();
    assert.ok(!asked.includes(small));
  });
});

test("the workspaces share the places, each in the order its lists came", async () => {
  const turn = takeTurns(2, 60_000);
  const order: string[] = [];
  let running = 0;
  let most = 0;
  const work = (name: string) => async () => {
    order.push(name);
    most = Math.max(most, ++running);
    await nextRound();
    running--;
    if (name === "a3") throw new Error("failed");
  };
  const results = await Promise.allSettled(["a1", "a2", "a3", "a4", "a5", "a6", "b1", "b2", "c1"].map((name) => turn(name[0], work(name))));
  assert.equal(most, 2);
  assert.deepEqual(order.slice(0, 4), ["a1", "a2", "b1", "c1"]);
  assert.deepEqual(order.filter((name) => name[0] === "a"), ["a1", "a2", "a3", "a4", "a5", "a6"]);
  assert.ok(order.indexOf("b2") < order.indexOf("a5"), order.join(" "));
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
});

test("nobody waits longer than the limit for work that hangs", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = takeTurns(1, 10_000);
  let release = () => {};
  const hanging = turn("a", () => new Promise<void>((resolve) => (release = resolve)));
  await nextRound();
  let done = false;
  const next = turn("a", async () => {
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
  assert.equal(await turn("a", async () => "free"), "free");
});

test("work whose caller is gone never runs, and its timer is cleared", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = takeTurns(1, 10_000);
  let release = () => {};
  const first = turn("a", () => new Promise<void>((resolve) => (release = resolve)));
  await nextRound();
  let ran = 0;
  const work = async () => {
    ran++;
  };
  const caller = new AbortController();
  const waiting = turn("a", work, caller.signal).then(() => 200, rejectionStatus);
  await nextRound();
  caller.abort();
  assert.equal(await waiting, 499);
  t.mock.timers.tick(20_000);
  await nextRound();
  release();
  await first;
  assert.equal(await turn("a", work, caller.signal).then(() => 200, rejectionStatus), 499);
  assert.equal(ran, 0);
  assert.equal(await turn("a", async () => "free"), "free");
});

test("work whose caller goes in the moment its turn comes never runs, and the place is free again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = takeTurns(1, 10_000);
  let release = () => {};
  const first = turn("a", () => new Promise<void>((resolve) => (release = resolve)));
  await nextRound();
  let ran = 0;
  const caller = new AbortController();
  const waiting = turn(
    "a",
    async () => {
      ran++;
    },
    caller.signal,
  ).then(() => 200, rejectionStatus);
  await nextRound();
  t.mock.timers.tick(10_000);
  caller.abort();
  assert.equal(await waiting, 499);
  assert.equal(ran, 0);
  release();
  await first;
  assert.equal(await turn("b", async () => "free"), "free");
});
