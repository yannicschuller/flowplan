// The outgoing queues (lib/queue-runs.ts): a call while a queue is worked
// off is not lost, one receiver that does not answer holds up nobody else,
// each receiver's messages keep their order, and nothing goes out twice.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-queue-runs-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE = "true";
const { run, one, all, id, transaction } = await import("../lib/db");
const { runQueue, wakeLanes } = await import("../lib/queue-runs");
const { createWorkspace, createPage } = await import("../lib/seed");
const { command } = await import("../lib/api");
const { createWebhook, dispatchWebhooks, emitWebhook, flushWebhooks } = await import("../lib/webhooks");
const M = await import("../lib/messengers");

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(what: string, ready: () => boolean | Promise<boolean>, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(10)) if (await ready()) return;
  assert.fail(`not in time: ${what}`);
}
async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const ana = await person("Ana");
// A receiver; `answer` null: it accepts and never answers.
async function receiver(answer: number | null) {
  const got: { title: string; at: number }[] = [];
  let open = 0;
  const server: Server = createServer((req, res) => {
    let body = "";
    open++;
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { data } = JSON.parse(body) as { data: { title?: string; cells?: { title?: string } } };
      got.push({ title: data.cells?.title ?? data.title ?? "", at: Date.now() });
      if (answer !== null)
        setTimeout(() => {
          open--;
          res.writeHead(204).end();
        }, answer);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => {
    server.close();
    server.closeAllConnections();
  });
  return { got, server, open: () => open, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/hook` };
}
async function workspace(name: string) {
  const wid = await createWorkspace(ana.id, name);
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const db = await createPage(wid, space, ana.id, name, "database");
  return { wid, add: (title: string) => command(ana, { action: "row.create", pageId: db, cells: { title } }) };
}

test("runQueue: one run at a time, a call during it looks once more", async () => {
  let release = () => {};
  let rounds = 0,
    most = 0,
    inside = 0;
  const round = async () => {
    rounds++;
    most = Math.max(most, ++inside);
    await new Promise<void>((resolve) => (release = resolve));
    inside--;
    return false;
  };
  const first = runQueue("test-again", round);
  const second = runQueue("test-again", round);
  void runQueue("test-again", round);
  assert.equal(second, first, "the caller waits for the run under way");
  release();
  await until("second round", () => rounds === 2);
  release();
  await first;
  assert.equal(rounds, 2, "both calls are one more round");
  assert.equal(most, 1);
  // Nothing left over: the next call starts a run of its own.
  const next = runQueue("test-again", round);
  release();
  await next;
  assert.equal(rounds, 3);
});

test("runQueue: goes on while more is due, ends a run that takes too long, survives an error", async () => {
  let due = 45;
  const first = runQueue("test-more", async () => --due > 0);
  await first;
  assert.ok(due > 0, "whoever waits does not wait for all of a long queue");
  await until("the rest", () => due === 0);
  let calls = 0;
  await runQueue("test-error", async () => {
    calls++;
    throw new Error("round");
  });
  await runQueue("test-error", async () => void calls++);
  assert.equal(calls, 2);
});

test("lanes: at most `atOnce` receivers, each only once at a time, in turn", async () => {
  const left = new Map([["a", 5], ["b", 1], ["c", 1], ["d", 1]]);
  const order: string[] = [];
  const now = new Set<string>();
  let most = 0;
  const queue = {
    name: "test-lanes",
    atOnce: 2,
    due: async () => [...left].filter(([, n]) => n > 0).map(([r]) => r),
    send: async (r: string) => {
      assert.ok(!now.has(r), "never twice at a time");
      now.add(r);
      most = Math.max(most, now.size);
      order.push(r);
      await wait(5);
      left.set(r, left.get(r)! - 1);
      now.delete(r);
    },
  };
  wakeLanes(queue);
  wakeLanes(queue);
  wakeLanes(queue);
  await until("all sent", () => [...left.values()].every((n) => n === 0));
  assert.equal(most, 2);
  assert.equal(order.length, 8);
  assert.ok(order.indexOf("d") < 5, `the others have their turn before a's backlog is done: ${order}`);
});

test("lanes: a receiver left alone is asked again by itself once the pause is over", async () => {
  const asked: number[] = [];
  let left = 2;
  const queue = {
    name: "test-pause",
    atOnce: 2,
    due: async () => (left ? ["a"] : []),
    send: async () => {
      asked.push(Date.now());
      if (asked.length === 1) return 150;
      left = 0;
    },
  };
  wakeLanes(queue);
  await until("the first attempt", () => asked.length === 1);
  await wait(20);
  wakeLanes(queue);
  await until("the second", () => asked.length === 2);
  assert.ok(asked[1] - asked[0] >= 140, `${asked[1] - asked[0]} ms`);
});

test("a receiver that never answers does not hold up the webhooks of others", async () => {
  const dead = await receiver(null),
    healthy = await receiver(0);
  const one1 = await workspace("Dead"),
    two = await workspace("Healthy");
  const hook = await createWebhook(ana, { workspaceId: one1.wid, url: dead.url, events: ["row.created"] });
  await createWebhook(ana, { workspaceId: two.wid, url: healthy.url, events: ["row.created"] });
  for (const title of ["1", "2", "3"]) await one1.add(title);
  await until("the first attempt", () => dead.got.length === 1);
  const start = Date.now();
  await two.add("hello");
  await until("the healthy one", () => healthy.got.length === 1, 3000);
  assert.ok(healthy.got[0].at - start < 2000);
  assert.equal(dead.got.length, 1, "one at a time to the same receiver");
  // The connection breaks: that attempt counts, the others wait untried.
  dead.server.closeAllConnections();
  const rows = () => all<{ attempts: number; next_at: number }>("SELECT attempts,next_at FROM webhook_deliveries WHERE webhook_id=? ORDER BY seq", hook.id);
  await until("the failure is noted", async () => (await rows())[0].attempts === 1);
  await until("the rest is put off", async () => (await rows()).every((r) => Number(r.next_at) > Date.now()));
  assert.deepEqual((await rows()).map((r) => r.attempts), [1, 0, 0]);
  // A new event does not overtake them while the receiver is left alone.
  await one1.add("4");
  await wait(100);
  assert.equal(dead.got.length, 1);
});

test("a receiver that restarts gets what waited in the order it happened", async () => {
  const target = await receiver(0);
  const { port } = target.server.address() as { port: number };
  await new Promise((done) => target.server.close(done));
  const ws = await workspace("Restart");
  const hook = await createWebhook(ana, { workspaceId: ws.wid, url: target.url, events: ["page.created"] });
  await transaction(async () => {
    for (const title of ["1", "2", "3"]) await emitWebhook(ws.wid, "page.created", { title });
  });
  await until("the first is noted, the rest put off", async () =>
    (await all<{ attempts: number; next_at: number }>("SELECT attempts,next_at FROM webhook_deliveries WHERE webhook_id=? ORDER BY seq", hook.id)).every((r, i) => Number(r.attempts) === (i ? 0 : 1) && Number(r.next_at) > Date.now()),
  );
  await new Promise<void>((done) => target.server.listen(port, "127.0.0.1", done));
  for (const seconds of [31, 61]) await flushWebhooks(Date.now() + seconds * 1000);
  assert.deepEqual(target.got.map((g) => g.title), ["1", "2", "3"]);
});

test("an event queued while another is being sent follows right after it, in order and once", async () => {
  const slow = await receiver(300);
  const ws = await workspace("Slow");
  await createWebhook(ana, { workspaceId: ws.wid, url: slow.url, events: ["row.created"] });
  await ws.add("first");
  await wait(100);
  await ws.add("second");
  await until("both", () => slow.got.length === 2, 3000);
  assert.ok(slow.got[1].at - slow.got[0].at < 1500);
  assert.deepEqual(slow.got.map((g) => g.title), ["first", "second"]);
  // More than one turn's worth, announced again and again meanwhile.
  const fast = await receiver(0);
  const bulk = await workspace("Bulk");
  await createWebhook(ana, { workspaceId: bulk.wid, url: fast.url, events: ["row.created"] });
  const titles = Array.from({ length: 45 }, (_, i) => String(i));
  for (const title of titles) {
    await bulk.add(title);
    dispatchWebhooks();
  }
  await until("all 45", () => fast.got.length >= 45);
  await wait(50);
  assert.deepEqual(fast.got.map((g) => g.title), titles);
});

test("an event leaves only once its change is stored", async () => {
  const target = await receiver(0);
  const ws = await workspace("Undone");
  await createWebhook(ana, { workspaceId: ws.wid, url: target.url, events: ["page.created"] });
  await assert.rejects(
    transaction(async () => {
      await emitWebhook(ws.wid, "page.created", { title: "undone" });
      await wait(50);
      throw new Error("no");
    }),
    /no/,
  );
  await transaction(async () => {
    await emitWebhook(ws.wid, "page.created", { title: "kept" });
    await wait(50);
    assert.equal(target.got.length, 0);
  });
  await until("the event", () => target.got.length === 1, 2000);
  await wait(50);
  assert.deepEqual(target.got.map((g) => g.title), ["kept"]);
});

test("chat apps: a message queued during a run goes out at once; a silent server keeps its own waiting", async () => {
  const wid = await createWorkspace(ana.id, "Chat");
  const ben = await person("Ben");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  const sent: { host: string; text: string }[] = [];
  let release: ((e: Error) => void) | null = null;
  M.setMessengerResolver(async () => ["203.0.113.10"]);
  M.setMessengerHttp(async (request) => {
    const host = new URL(request.url).hostname;
    sent.push({ host, text: request.body });
    if (host.startsWith("silent.") && !release) return await new Promise((_, reject) => (release = reject));
    await wait(host.startsWith("ntfy.") ? 100 : 0);
    return { status: 200, body: '{"ok":true}' };
  });
  await M.connectMessenger(ana, { service: "gotify", server: "https://silent.example.test", token: "abcdefghijkl" });
  await M.connectMessenger(ben, { service: "ntfy", server: "https://ntfy.example.test", topic: "ben" });
  const notify = (user: Identity, body: string) => run("INSERT INTO notifications(id,user_id,body,kind) VALUES(?,?,?,'mention')", id(), user.id, body);
  await notify(ana, "A1");
  await notify(ana, "A2");
  M.dispatchMessengers();
  await until("the silent server is asked", () => sent.length === 1);
  await notify(ben, "B1");
  M.dispatchMessengers();
  await until("the other target", () => sent.some((s) => s.text.includes("B1")), 2000);
  await notify(ben, "B2");
  M.dispatchMessengers();
  await until("the next one", () => sent.some((s) => s.text.includes("B2")), 2000);
  assert.deepEqual(sent.map((s) => s.host.split(".")[0]), ["silent", "ntfy", "ntfy"]);
  release!(new Error("Zeitüberschreitung."));
  const waiting = () => all<{ attempts: number; available_at: number }>("SELECT d.attempts,d.available_at FROM messenger_deliveries d JOIN messenger_targets t ON t.id=d.target_id WHERE t.user_id=? ORDER BY d.id", ana.id);
  await until("put off", async () => (await waiting()).every((d) => Number(d.available_at) > Date.now() + 5000));
  assert.deepEqual((await waiting()).map((d) => d.attempts), [1, 0]);
  assert.equal(sent.filter((s) => s.host.startsWith("silent.")).length, 1);
  // Silent once more, for longer: the first message stays the first.
  await run("UPDATE messenger_deliveries SET available_at=0 WHERE delivered_at IS NULL");
  M.setMessengerHttp(async () => {
    throw new Error("Zeitüberschreitung.");
  });
  await M.flushMessengerQueue();
  const [first, second] = await waiting();
  assert.deepEqual([Number(first.attempts), Number(second.attempts)], [2, 0]);
  assert.ok(Number(second.available_at) >= Number(first.available_at));
  M.setMessengerHttp(undefined);
});
