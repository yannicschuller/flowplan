// Cluster mode (modules/platform/cluster, docs/architecture/database.md §14): the
// configuration check, the Redis client, and – with PostgreSQL – several
// instances as child processes on one database and one Redis: leader
// election and failover, heartbeats, live document updates between
// instances, rate limits shared across them, fencing of leader rounds.
//
// Redis: FLOWPLAN_TEST_REDIS_URL (a real one; CI's postgres job has one),
// else an in-process double (tests/helpers/fake-redis.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { onPostgres } from "./helpers/backend";
import { startFakeRedis } from "./helpers/fake-redis";
import { within } from "./helpers/within";
import { clusterConfigProblems, clusterMode, requireClusterConfig } from "../modules/platform/cluster/config";
import { RedisClient, encodeCommand, parseReply, parseRedisUrl, type RedisValue } from "../modules/platform/cluster/redis";
import { createPostgresDb, postgresPrepare, postgresTimeouts } from "../modules/platform/db-driver/postgres";
import { postgresSchema, postgresSessionUrl } from "../modules/platform/db-driver/context";
import type { JsonValue } from "../modules/shared/json-value";
import { z } from "zod";

const fake = process.env.FLOWPLAN_TEST_REDIS_URL ? null : await startFakeRedis();
const redisUrl = process.env.FLOWPLAN_TEST_REDIS_URL || fake!.url;
after(async () => {
  await fake?.close();
});

// The keys every instance must share (else each generates its own).
const KEYS = { FLOWPLAN_SECRETS_KEY: "k", WEB_PUSH_PUBLIC_KEY: "p", WEB_PUSH_PRIVATE_KEY: "q" };
test("cluster mode needs PostgreSQL, Redis, S3 and shared keys – and says what is missing", () => {
  assert.equal(clusterMode({}), false);
  assert.equal(clusterMode({ FLOWPLAN_CLUSTER: "1" }), true);
  assert.equal(clusterMode({ FLOWPLAN_MODE: "cluster" }), true);
  // Off: nothing is required (the single container as always).
  assert.equal(requireClusterConfig({ DATABASE_URL: "" }), false);
  const problems = clusterConfigProblems({ FLOWPLAN_CLUSTER: "1", DATABASE_URL: "./data/flowplan.sqlite" });
  assert.equal(problems.length, 5);
  assert.match(problems[0], /DATABASE_URL must point to PostgreSQL/);
  assert.match(problems[1], /REDIS_URL is missing/);
  assert.match(problems[2], /S3_BUCKET/);
  assert.match(problems[3], /FLOWPLAN_ENCRYPTION_KEY or FLOWPLAN_SECRETS_KEY/);
  assert.match(problems[4], /WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY/);
  assert.throws(() => requireClusterConfig({ FLOWPLAN_CLUSTER: "1", DATABASE_URL: "postgres://x/y", S3_BUCKET: "b", ...KEYS }), /cannot start:\n {2}- REDIS_URL is missing/);
  const ready = { FLOWPLAN_CLUSTER: "1", DATABASE_URL: "postgres://x/y", REDIS_URL: "redis://r:6379", S3_BUCKET: "b" };
  assert.equal(requireClusterConfig({ ...ready, ...KEYS }), true);
  assert.match(clusterConfigProblems({ ...ready, ...KEYS, REDIS_URL: "http://r" })[0], /redis:\/\//);
  // Either key for stored secrets, also as a file; both push keys.
  assert.deepEqual(clusterConfigProblems({ ...ready, ...KEYS, FLOWPLAN_SECRETS_KEY: "", FLOWPLAN_ENCRYPTION_KEY: "e" }), []);
  assert.deepEqual(clusterConfigProblems({ ...ready, ...KEYS, FLOWPLAN_SECRETS_KEY: "", FLOWPLAN_ENCRYPTION_KEY_FILE: "/run/secrets/key" }), []);
  assert.deepEqual(clusterConfigProblems({ ...ready, ...KEYS, FLOWPLAN_SECRETS_KEY: "", FLOWPLAN_SECRETS_KEY_FILE: "/run/secrets/key" }), []);
  assert.match(clusterConfigProblems({ ...ready, ...KEYS, FLOWPLAN_SECRETS_KEY: "" }).join(), /FLOWPLAN_ENCRYPTION_KEY or FLOWPLAN_SECRETS_KEY/);
  assert.throws(() => requireClusterConfig({ ...ready, ...KEYS, WEB_PUSH_PRIVATE_KEY: "" }), /WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY are missing/);
});

test("pool limits come from the environment, with the bridge's 10 s lock timeout by default", () => {
  assert.deepEqual(postgresTimeouts({}), { statementTimeout: 120_000, lockTimeout: 10_000, idleInTransactionTimeout: 60_000, connectTimeout: 30_000 });
  assert.equal(postgresTimeouts({ FLOWPLAN_PG_LOCK_TIMEOUT: "0" }).lockTimeout, 0);
  assert.throws(() => postgresTimeouts({ FLOWPLAN_PG_STATEMENT_TIMEOUT: "soon" }), /milliseconds/);
});

test("PgBouncer: FLOWPLAN_PG_PREPARE=off sends statements unnamed; DATABASE_SESSION_URL for the session connection", async () => {
  assert.equal(postgresPrepare({}), true);
  assert.equal(postgresPrepare({ FLOWPLAN_PG_PREPARE: "on" }), true);
  for (const off of ["off", "OFF", "false", "0", "no"]) assert.equal(postgresPrepare({ FLOWPLAN_PG_PREPARE: off }), false);
  assert.throws(() => postgresPrepare({ FLOWPLAN_PG_PREPARE: "sometimes" }), /on or off/);
  // The session connection (LISTEN, the leader lock, pg_dump): its own URL, else DATABASE_URL.
  assert.equal(postgresSessionUrl({}), null);
  assert.equal(postgresSessionUrl({ DATABASE_URL: "./data/flowplan.sqlite", DATABASE_SESSION_URL: "postgres://s/db" }), null);
  assert.equal(postgresSessionUrl({ DATABASE_URL: "postgres://bouncer:6432/db" }), "postgres://bouncer:6432/db");
  assert.equal(postgresSessionUrl({ DATABASE_URL: "postgres://bouncer:6432/db", DATABASE_SESSION_URL: "postgres://server:5432/db" }), "postgres://server:5432/db");
  assert.throws(() => postgresSessionUrl({ DATABASE_URL: "postgres://bouncer:6432/db", DATABASE_SESSION_URL: "redis://x" }), /DATABASE_SESSION_URL/);
  if (!onPostgres) return;
  // Unprepared: the same statement twice on one connection, no name on the server.
  const unprepared = createPostgresDb(process.env.DATABASE_URL!, { schema: postgresSchema(), max: 1, prepare: false });
  const named = createPostgresDb(process.env.DATABASE_URL!, { schema: postgresSchema(), max: 1 });
  try {
    for (const db of [unprepared, named]) for (let i = 0; i < 2; i++) assert.equal((await db.one<{ n: number }>("SELECT 1+? AS n", i))!.n, 1 + i);
    const names = async (db: typeof named) => Number((await db.one<{ n: number }>("SELECT COUNT(*) n FROM pg_prepared_statements"))!.n);
    assert.equal(await names(unprepared), 0);
    assert.ok((await names(named)) >= 1);
  } finally {
    await unprepared.pool.end();
    await named.pool.end();
  }
});

test("liveness answers without the database; readiness checks it and turns 503 while stopping; FLOWPLAN_READY_REQUIRE", async () => {
  const { readinessRequires } = await import("../modules/platform/cluster/health");
  assert.deepEqual([...readinessRequires({})].sort(), ["database", "objectStorage", "redis"]);
  assert.deepEqual([...readinessRequires({ FLOWPLAN_READY_REQUIRE: "database, objectStorage" })], ["database", "objectStorage"]);
  const live = (await import("../app/api/health/live/handler")).GET();
  assert.equal(live.status, 200);
  const { GET: ready } = await import("../app/api/health/ready/handler");
  const { openingState, startOpening } = await import("../modules/platform/db-driver");
  assert.equal(openingState().state, "pending");
  let answer = await ready(new Request("http://localhost/api/health/ready"));
  // A cold PostgreSQL opening can outlast the first probe's two-second wait.
  if (openingState().state === "running") {
    assert.equal(answer.status, 503);
    assert.deepEqual(await answer.json(), { service: "flowplan", status: "error", checks: { opening: "error" } });
    await startOpening();
    answer = await ready(new Request("http://localhost/api/health/ready"));
  }
  assert.equal(openingState().state, "done");
  assert.equal(answer.status, 200);
  // The opening steps (schema, data steps) are done before it counts as ready.
  assert.deepEqual(await answer.json(), { service: "flowplan", status: "ok", checks: { opening: "ok", database: "ok" } });
  // Stopping: open live streams are closed, readiness says so.
  const { onShutdown, stopInstance } = await import("../modules/platform/cluster/runtime");
  let closed = 0;
  onShutdown(() => closed++);
  await stopInstance("test");
  assert.equal(closed, 1);
  const stopping = await ready(new Request("http://localhost/api/health/ready"));
  assert.equal(stopping.status, 503);
  assert.equal((await stopping.json()).status, "stopping");
});

test("the Redis protocol: commands out, replies in – also split across packets", () => {
  assert.equal(encodeCommand(["SET", "k", "vä"]).toString(), "*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$3\r\nvä\r\n");
  const reply = Buffer.from("*4\r\n+OK\r\n:42\r\n$-1\r\n$5\r\nhällo\r\n".replace("$5", `$${Buffer.byteLength("hällo")}`));
  assert.deepEqual(parseReply(reply)?.value, ["OK", 42, null, "hällo"]);
  // Incomplete: nothing yet, whatever the cut.
  for (let cut = 1; cut < reply.length; cut++) assert.equal(parseReply(reply.subarray(0, cut)), null, `cut at ${cut}`);
  const error = parseReply(Buffer.from("-ERR wrong\r\n"))!.value;
  assert.ok(error instanceof Error && error.message === "ERR wrong");
  assert.deepEqual(parseRedisUrl("rediss://user:p%40ss@cache.example:6380/2"), { host: "cache.example", port: 6380, tls: true, username: "user", password: "p@ss", db: 2 });
  assert.throws(() => parseRedisUrl("http://x"), /redis:\/\//);
});

test("the Redis client: commands, pub/sub, and a reconnect after the connection drops", async () => {
  const client = new RedisClient(redisUrl);
  const subscriber = new RedisClient(redisUrl, { subscriber: true });
  try {
    assert.equal(await client.command("PING"), "PONG");
    const key = `flowplan-test:${randomBytes(4).toString("hex")}`;
    assert.equal(await client.command("HSET", key, "a", "1"), 1);
    assert.deepEqual(await client.command("HGETALL", key), ["a", "1"]);
    await client.command("HDEL", key, "a");
    const received: string[] = [];
    let heard = Promise.withResolvers<void>();
    await subscriber.subscribe(`${key}:channel`, (message) => {
      received.push(message);
      heard.resolve();
    });
    assert.equal(await subscriber.command("PING"), "PONG");
    assert.equal(await client.command("PUBLISH", `${key}:channel`, "hello"), 1);
    await within(heard.promise, 5000, "the subscriber heard hello");
    assert.deepEqual(received.slice(0, 1), ["hello"]);
    if (fake) {
      // Connections drop (a Redis restart): commands work again, the
      // subscriber subscribes again.
      fake.dropConnections();
      let pong: RedisValue = null;
      for (let i = 0; i < 100 && pong !== "PONG"; i++) {
        const [reply] = await Promise.allSettled([client.command("PING")]);
        pong = reply.status === "fulfilled" ? reply.value : null;
      }
      assert.equal(pong, "PONG");
      let resubscribed = false;
      for (let i = 0; i < 100 && !resubscribed; i++) {
        const [reply] = await Promise.allSettled([subscriber.command("PING")]);
        resubscribed = reply.status === "fulfilled" && reply.value === "PONG";
      }
      assert.ok(resubscribed);
      received.length = 0;
      heard = Promise.withResolvers<void>();
      assert.equal(await client.command("PUBLISH", `${key}:channel`, "again"), 1, "resubscribed after the drop");
      await within(heard.promise, 5000, "the subscriber heard again");
      assert.ok(received.includes("again"), "resubscribed after the drop");
    }
  } finally {
    await client.close();
    await subscriber.close();
  }
});

/* ---------- Several instances (child processes) ---------- */

type Instance = {
  child: ChildProcessWithoutNullStreams;
  messages: Record<string, JsonValue | undefined>[];
  leader: boolean;
  send: (command: Record<string, JsonValue | undefined>) => Promise<Record<string, JsonValue | undefined>>;
  waitFor: (pred: (m: Record<string, JsonValue | undefined>) => boolean, ms?: number) => Promise<Record<string, JsonValue | undefined>>;
};
const instances: Instance[] = [];
after(() => {
  for (const i of instances) i.child.kill("SIGKILL");
});
const prefix = `flowplan-test-${randomBytes(4).toString("hex")}:`;
let requests = 0;
function startInstance(name: string, extra: Record<string, string> = {}): Instance {
  const child = spawn(process.execPath, ["--import", "tsx", "tests/helpers/cluster-instance.ts"], {
    env: {
      ...process.env,
      FLOWPLAN_CLUSTER: "1",
      REDIS_URL: redisUrl,
      FLOWPLAN_REDIS_PREFIX: prefix,
      FLOWPLAN_INSTANCE_ID: name,
      FLOWPLAN_LEADER_INTERVAL: "300",
      ...extra,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const instance: Instance = {
    child,
    messages: [],
    leader: false,
    send: async (command) => {
      const id = ++requests;
      child.stdin.write(`${JSON.stringify({ ...command, id })}\n`);
      return instance.waitFor((m) => m.id === id);
    },
    waitFor: (pred, ms = 15_000) =>
      new Promise((resolve, reject) => {
        const found = instance.messages.find(pred);
        if (found) return resolve(found);
        const timer = setTimeout(() => reject(new Error(`${name}: timed out; got ${JSON.stringify(instance.messages.slice(-5))}`)), ms);
        const check = () => {
          const hit = instance.messages.find(pred);
          if (hit) {
            clearTimeout(timer);
            child.stdout.off("line", check);
            resolve(hit);
          }
        };
        child.stdout.on("line", check);
      }),
  };
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const message = JSON.parse(line);
      const leader = z.boolean().safeParse(message.leader);
      if (leader.success) instance.leader = leader.data;
      instance.messages.push(message);
      child.stdout.emit("line");
    } catch {}
  });
  child.stderr.on("data", (chunk) => {
    const text = String(chunk);
    if (!/ExperimentalWarning|trace-warnings/.test(text)) process.stderr.write(`[${name}] ${text}`);
  });
  instances.push(instance);
  return instance;
}
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Loading the code takes a slow CI machine more than 10 s: not part of what
// the tests measure.
const started = (instance: Instance) => instance.waitFor((m) => m.started === true, 45_000);
async function oneLeader(list: Instance[], ms = 10_000) {
  await Promise.all(list.map(started));
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const leaders = list.filter((i) => i.leader);
    if (leaders.length === 1) {
      // Still one a little later (no second one coming up).
      await settle(700);
      if (list.filter((i) => i.leader).length === 1) return list.find((i) => i.leader)!;
    }
    await settle(100);
  }
  throw new Error(`no single leader: ${list.map((i) => i.leader).join(",")}`);
}

const needsPostgres = !onPostgres && "needs DATABASE_URL=postgres://… (the leader lock is a PostgreSQL advisory lock)";

test("two instances: one leader, heartbeats of both, live updates and rate limits across them, failover", { skip: needsPostgres, timeout: 90_000 }, async () => {
  const a = startInstance("instance-a");
  const b = startInstance("instance-b");
  const leader = await oneLeader([a, b]);
  const follower = leader === a ? b : a;

  // Heartbeats: each sees both.
  let seen: string[] = [];
  for (let i = 0; i < 50 && seen.length < 2; i++) {
    seen = z.array(z.looseObject({ id: z.string() })).parse((await a.send({ op: "instances" })).instances).map((x) => x.id).sort();
    if (seen.length < 2) await settle(200);
  }
  assert.deepEqual(seen, ["instance-a", "instance-b"]);

  // A document update stored through one instance reaches an editor
  // connected to the other (server-sent event of its hub).
  const key = `page-${randomBytes(3).toString("hex")}::gen`;
  await b.send({ op: "watch", key });
  await b.waitFor((m) => z.string().includes('"ready"').safeParse(m.event).success);
  await settle(200);
  await a.send({ op: "publish", key, update: "AAEC" });
  const event = await b.waitFor((m) => z.string().includes("AAEC").safeParse(m.event).success);
  assert.match(z.string().parse(event.event), /"type":"update","update":"AAEC"/);
  // Who else has the document open counts across instances
  // (modules/platform/live-audience.ts): b's editor alone, then a's arrives.
  assert.ok(b.messages.some((m) => m.event === 'data: {"type":"audience","others":false}'));
  await a.send({ op: "watch", key, client: "tab-on-a" });
  await a.waitFor((m) => m.event === 'data: {"type":"audience","others":true}');
  await b.waitFor((m) => m.event === 'data: {"type":"audience","others":true}');

  // A limit of 6 per minute holds across both: at most one more (the
  // action of the second instance in flight when it learns of it).
  const limitKey = `test-limit-${randomBytes(3).toString("hex")}`;
  let allowed = 0;
  for (let i = 0; i < 6; i++) allowed += (await a.send({ op: "allow", key: limitKey, max: 6, window: 60_000 })).allowed ? 1 : 0;
  assert.equal(allowed, 6);
  await settle(200);
  for (let i = 0; i < 6; i++) allowed += (await b.send({ op: "allow", key: limitKey, max: 6, window: 60_000 })).allowed ? 1 : 0;
  assert.ok(allowed <= 7, `allowed ${allowed} of 12 (limit 6)`);
  assert.ok(allowed >= 6);

  // The leader stops gracefully: the other takes over within a round.
  const stopping = Date.now();
  await leader.send({ op: "stop" });
  await follower.waitFor((m) => m.leader === true, 10_000);
  assert.ok(Date.now() - stopping < 5000, `took over after ${Date.now() - stopping} ms`);

  // A third instance joins; the new leader is killed outright (no
  // goodbye): PostgreSQL frees the lock with its connection, and the third
  // takes over.
  const c = startInstance("instance-c");
  await started(c);
  await settle(1500);
  assert.equal(c.leader, false, "the lock is held");
  follower.child.kill("SIGKILL");
  await c.waitFor((m) => m.leader === true, 15_000);
  await c.send({ op: "stop" });
});

test("fencing: a round of a leader that lost its connection blocks the next leader's round of that duty; terms only rise", { skip: needsPostgres, timeout: 90_000 }, async () => {
  const { default: pg } = await import("pg");
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  try {
    // Names of this run only: the connection is found by them.
    const tag = randomBytes(3).toString("hex");
    const a = startInstance(`fence-a-${tag}`);
    const b = startInstance(`fence-b-${tag}`);
    const first = await oneLeader([a, b]);
    const firstName = first === a ? `fence-a-${tag}` : `fence-b-${tag}`;
    const before = Number((await first.send({ op: "term" })).term);
    assert.ok(before >= 1, "the leader has a term");
    // A long round starts on the leader …
    const long = first.send({ op: "duty", name: "probe", ms: 5000 });
    await first.waitFor((m) => m.dutyStarted === "probe");
    // … which then loses its session connection (the leader lock goes with
    // it); its round goes on, holding the duty's lock on the other one.
    await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1", [`flowplan-session:${firstName}`]);
    // A new term: whoever leads now (the other one, or the same after a
    // reconnect) has a higher one.
    let leader: Instance | null = null;
    let term = before;
    for (let i = 0; i < 100 && term <= before; i++) {
      await settle(100);
      for (const instance of [a, b]) {
        const t = Number((await instance.send({ op: "term" })).term);
        if (t > before) [leader, term] = [instance, t];
      }
    }
    assert.ok(leader && term > before, `term ${term} after ${before}`);
    // While the old round runs, the same duty runs nowhere else …
    assert.equal((await a.send({ op: "duty", name: "probe", ms: 10 })).ran, false);
    assert.equal((await b.send({ op: "duty", name: "probe", ms: 10 })).ran, false);
    // … other duties do, on the leader only.
    assert.equal((await leader!.send({ op: "duty", name: "other", ms: 10 })).ran, true);
    const follower = leader === a ? b : a;
    assert.equal((await follower.send({ op: "duty", name: "other", ms: 10 })).ran, false);
    // The old round ends normally; then the duty is free for the leader.
    assert.equal((await long).ran, true);
    assert.equal((await leader!.send({ op: "duty", name: "probe", ms: 10 })).ran, true);
    // A stopping instance starts no rounds and waits for its running ones.
    const last = leader!.send({ op: "duty", name: "last", ms: 800 });
    await leader!.waitFor((m) => m.dutyStarted === "last");
    const stopped = leader!.send({ op: "stop" });
    assert.equal((await last).ran, true, "finished before the stop");
    await stopped;
    // (Its earlier {leader:true} may still be in the messages: ask.)
    let next = 0;
    for (let i = 0; i < 150 && !next; i++) {
      next = Number((await follower.send({ op: "term" })).term) || 0;
      if (!next) await settle(100);
    }
    assert.ok(next > term, `the next leader's term is higher again (${next} after ${term})`);
    await follower.send({ op: "stop" });
  } finally {
    await admin.end();
  }
});

test("Redis away for a while: nothing fails, live updates between instances resume once it is back", { skip: needsPostgres, timeout: 90_000 }, async () => {
  // A Redis of this test only, so it can go away and come back on its port.
  let redis = await startFakeRedis();
  const port = redis.port;
  const url = redis.url;
  const tag = randomBytes(3).toString("hex");
  const a = startInstance(`redis-a-${tag}`, { REDIS_URL: url });
  const b = startInstance(`redis-b-${tag}`, { REDIS_URL: url });
  try {
    await oneLeader([a, b]);
    const key = `page-${tag}::gen`;
    await b.send({ op: "watch", key });
    await b.waitFor((m) => z.string().includes('"ready"').safeParse(m.event).success);
    await settle(300);
    await a.send({ op: "publish", key, update: "AAE1" });
    await b.waitFor((m) => z.string().includes("AAE1").safeParse(m.event).success);
    // Gone: publishing still answers (the update itself is in PostgreSQL;
    // the other instance's browsers fetch it with their next check).
    await redis.close();
    await settle(300);
    assert.equal((await a.send({ op: "publish", key, update: "AAE2" })).ok, true);
    await settle(500);
    assert.ok(!b.messages.some((m) => z.string().includes("AAE2").safeParse(m.event).success), "lost while Redis was away");
    // Back on the same address: both reconnect and subscribe again.
    redis = await startFakeRedis(port);
    let arrived = false;
    for (let i = 0; i < 60 && !arrived; i++) {
      await a.send({ op: "publish", key, update: `AAE3${i}` });
      await settle(250);
      arrived = b.messages.some((m) => z.string().regex(/AAE3\d+/).safeParse(m.event).success);
    }
    assert.ok(arrived, "live updates flow again");
  } finally {
    for (const i of [a, b]) i.child.kill("SIGKILL");
    await Promise.allSettled([redis.close()]);
  }
});
