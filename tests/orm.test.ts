// The query builder over the platform's database layer (modules/platform/orm.ts):
// Drizzle's PostgreSQL SQL runs through db.values/all/run, so joins read
// by position, writes count their rows, transactions are db.tx()'s, and on
// SQLite the statement is translated (numbered parameters, no row locks,
// no DEFAULT in VALUES).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { alias, bigint, pgTable, text } from "drizzle-orm/pg-core";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-orm-"));
const { database } = await import("../modules/platform/db-driver");
const { notificationParamIndex, notificationParamIndexes } = await import("../modules/platform/db");
const { notificationsTable } = await import("../modules/platform/db-schema/notifications");
const { orm, changes, param, sqliteText } = await import("../modules/platform/orm");

const probe = pgTable("orm_probe", {
  id: text("id").primaryKey(),
  parent: text("parent"),
  n: bigint("n", { mode: "number" }).notNull().default(sql`5`),
  note: text("note").default(sql`'none'`),
});
const db = database();
await db.exec("CREATE TABLE IF NOT EXISTS orm_probe (id text PRIMARY KEY, parent text, n bigint NOT NULL DEFAULT 5, note text DEFAULT 'none')");

test("values() gives rows as arrays, a column name that comes twice keeps both", async () => {
  await db.run("DELETE FROM orm_probe");
  await db.run("INSERT INTO orm_probe(id,parent,n) VALUES(?,?,?),(?,?,?)", "a", null, 1, "b", "a", 2);
  const rows = await db.values("SELECT c.id, p.id, c.n FROM orm_probe c JOIN orm_probe p ON p.id=c.parent");
  assert.deepEqual(rows, [["b", "a", 2]]);
  assert.deepEqual(await db.values("SELECT id FROM orm_probe WHERE id=?", "none"), []);
  // Also with a column called __proto__ (where all() builds no arrays).
  assert.deepEqual(await db.values(`SELECT 1 AS "__proto__", 2 AS id, 3 AS id`), [[1, 2, 3]]);
});

test("select, join with the same column names, count", async () => {
  await db.run("DELETE FROM orm_probe");
  await orm.insert(probe).values([
    { id: "a", parent: null, n: 1 },
    { id: "b", parent: "a", n: 2 },
  ]);
  const parent = alias(probe, "parent_probe");
  const joined = await orm.select({ child: probe.id, parent: parent.id, n: probe.n }).from(probe).innerJoin(parent, eq(parent.id, probe.parent));
  assert.deepEqual(joined, [{ child: "b", parent: "a", n: 2 }]);
  const full = await orm.select().from(probe).where(eq(probe.id, "a"));
  assert.deepEqual(full, [{ id: "a", parent: null, n: 1, note: "none" }]);
  const [{ count }] = await orm.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(probe);
  assert.equal(count, 2);
});

test("an insert without a value takes the column's default", async () => {
  await db.run("DELETE FROM orm_probe");
  await orm.insert(probe).values({ id: "d" });
  assert.deepEqual(await orm.select().from(probe), [{ id: "d", parent: null, n: 5, note: "none" }]);
});

test("upsert with excluded, returning, a counter and changes()", async () => {
  await db.run("DELETE FROM orm_probe");
  const upsert = (n: number) =>
    orm
      .insert(probe)
      .values({ id: "u", n })
      .onConflictDoUpdate({ target: probe.id, set: { n: sql`excluded.n` } })
      .returning({ id: probe.id, n: probe.n });
  assert.deepEqual(await upsert(1), [{ id: "u", n: 1 }]);
  assert.deepEqual(await upsert(7), [{ id: "u", n: 7 }]);
  assert.equal(await changes(orm.update(probe).set({ n: sql`${probe.n} + 1` }).where(eq(probe.id, "u"))), 1);
  assert.equal(await changes(orm.update(probe).set({ n: 0 }).where(eq(probe.id, "missing"))), 0);
  assert.deepEqual(await orm.select({ n: probe.n }).from(probe), [{ n: 8 }]);
  assert.equal(await changes(orm.delete(probe).where(and(eq(probe.id, "u"), eq(probe.n, 8)))), 1);
});

test("for update inside db.tx(): the platform's transaction, rolled back on a throw", async () => {
  await db.run("DELETE FROM orm_probe");
  await orm.insert(probe).values({ id: "t", n: 1 });
  await assert.rejects(
    db.tx(async () => {
      const [row] = await orm.select().from(probe).where(eq(probe.id, "t")).for("update");
      await orm.update(probe).set({ n: row.n + 1 }).where(eq(probe.id, "t"));
      throw new Error("undo");
    }),
    /undo/,
  );
  assert.deepEqual(await orm.select({ n: probe.n }).from(probe), [{ n: 1 }]);
  await db.tx(async () => {
    const [row] = await orm.select().from(probe).where(eq(probe.id, "t")).for("update");
    await orm.update(probe).set({ n: row.n + 1 }).where(eq(probe.id, "t"));
  });
  assert.deepEqual(await orm.select({ n: probe.n }).from(probe), [{ n: 2 }]);
});

test("Drizzle's own transaction is refused: db.tx() is the one to use", async () => {
  await assert.rejects(
    orm.transaction(async () => {}),
    /not supported/,
  );
});

test("parameters: booleans as 0/1, undefined as null, other types refused", () => {
  assert.equal(param(true), 1);
  assert.equal(param(false), 0);
  assert.equal(param(undefined), null);
  assert.ok(param(new Uint8Array([1])) instanceof Uint8Array);
  assert.throws(() => param({}), /Unsupported query parameter/);
  assert.throws(() => param(1n), /Unsupported query parameter/);
});

test("SQLite text: numbered parameters, outside strings and names", () => {
  assert.equal(sqliteText(`select "a$1" from "t" where "x" = $1 and "y" = '$2' and "z" in ($2, $10)`), `select "a$1" from "t" where "x" = ?1 and "y" = '$2' and "z" in (?2, ?10)`);
});

test("SQLite text: no row locks", () => {
  assert.equal(sqliteText(`select "id" from "t" where "id" = $1 for update`), `select "id" from "t" where "id" = ?1`);
  assert.equal(sqliteText(`select "id" from "t" for update skip locked`), `select "id" from "t"`);
  assert.equal(sqliteText(`select "id" from "t" for share of "t" nowait`), `select "id" from "t"`);
});

test("SQLite text: strings, quoted names and comments are not SQL", () => {
  // A quoted name that reads like a row lock stays.
  assert.equal(sqliteText(`select 1 as "wait for update of item"`), `select 1 as "wait for update of item"`);
  assert.equal(sqliteText(`select 'x for update'`), `select 'x for update'`);
  // An apostrophe in a comment does not open a string.
  assert.equal(sqliteText(`select $1 -- it's the id\nfrom "t" where "x" = $2`), `select ?1 -- it's the id\nfrom "t" where "x" = ?2`);
  assert.equal(sqliteText(`select /* don't $9 */ $1`), `select /* don't $9 */ ?1`);
  // A lock followed by a comment is still a trailing lock.
  assert.equal(sqliteText(`select "id" from "t" for update -- lock it`), `select "id" from "t"`);
  assert.equal(sqliteText(`select "id" from "t" for update /* lock */`), `select "id" from "t"`);
});

test("SQLite text: DEFAULT in VALUES leaves the column out", () => {
  assert.equal(
    sqliteText(`insert into "t" ("a", "b", "c") values ($1, default, coalesce($2, 'x,y')) on conflict ("a") do update set "b" = excluded."b" returning "a"`),
    `insert into "t" ("a", "c") values (?1, coalesce(?2, 'x,y')) on conflict ("a") do update set "b" = excluded."b" returning "a"`,
  );
  assert.equal(sqliteText(`insert into "t" ("a", "b") values ($1, default), ($2, default)`), `insert into "t" ("a") values (?1), (?2)`);
  assert.equal(sqliteText(`insert into "t" ("a", "b") values (default, default)`), `insert into "t" default values`);
  assert.throws(() => sqliteText(`insert into "t" ("a", "b") values ($1, default), (default, $2)`), /different columns per row/);
  // Several rows of nothing but defaults: SQLite's DEFAULT VALUES inserts one row.
  assert.throws(() => sqliteText(`insert into "t" ("a", "b") values (default, default), (default, default)`), /only defaults/);
  // Not an insert, or no default: unchanged.
  assert.equal(sqliteText(`update "t" set "default" = $1`), `update "t" set "default" = ?1`);
});

test("SQLite text: dollar-quoted strings and nested comments are not SQL", () => {
  assert.equal(sqliteText(`select $$ $1 $$, $t$ $2 $t$, $1`), `select $$ $1 $$, $t$ $2 $t$, ?1`);
  assert.equal(sqliteText(`select /* a /* b */ $2 */ $1`), `select /* a /* b */ $2 */ ?1`);
  assert.equal(sqliteText(`select E'\\' $3 ', $1`), `select E'\\' $3 ', ?1`);
});

test("SQLite text: a row lock before a semicolon goes, one inside the statement is refused", () => {
  assert.equal(sqliteText(`select "id" from "t" where "id" = $1 for update;`), `select "id" from "t" where "id" = ?1;`);
  assert.equal(sqliteText(`select "id" from "t" for update skip locked ; -- done`), `select "id" from "t";`);
  assert.throws(() => sqliteText(`select * from (select "id" from "t" for update) "s"`), /row lock that is not at the end/);
  // Words in strings and comments are not a lock.
  assert.equal(sqliteText(`select 'for update' from "t" /* for share */ where "x" = $1`), `select 'for update' from "t" /* for share */ where "x" = ?1`);
});

test("SQLite text: rows of an insert with DEFAULT are found past newlines and comments", () => {
  assert.equal(sqliteText(`insert into "t" ("a", "b") values ($1, default),\n($2, default)`), `insert into "t" ("a") values (?1), (?2)`);
  assert.equal(sqliteText(`insert into "t" ("a", "b")\nvalues ($1, /* , ) */ default) -- x\n, ($2, default) returning "a"`), `insert into "t" ("a") values (?1), (?2) returning "a"`);
  assert.throws(() => sqliteText(`insert into "t" ("a", "b") values (default, default),\n(default, default)`), /only defaults/);
  assert.throws(() => sqliteText(`insert into "t" ("a", "b") values (default, default) /* , */ , (default, default)`), /only defaults/);
  // A row list that goes on with something other than a row.
  assert.throws(() => sqliteText(`insert into "t" ("a", "b") values ($1, default), $2`), /cannot translate/);
  // "default" only in a string: no rewrite.
  assert.equal(sqliteText(`insert into "t" ("a") values ('default')`), `insert into "t" ("a") values ('default')`);
});

test("the recipient of a notification inserted through the query builder is found", () => {
  assert.equal(notificationParamIndex(`insert into "notifications" ("id", "user_id", "body", "seq") values ($1, $2, $3, default)`), 1);
  assert.equal(notificationParamIndex(`insert into "notifications" ("id", "body", "user_id") values (?1, ?2, ?3)`), 2);
  assert.equal(notificationParamIndex(`insert into "notifications" ("id", "user_id") values ($1, default)`), -1);
});

test("every row's recipient of a notification insert, read by the depth of the parentheses", () => {
  assert.deepEqual(notificationParamIndexes(`insert into "notifications" ("id", "body", "user_id") values ($1, coalesce($2, $3), $4)`), [3]);
  assert.equal(notificationParamIndex(`insert into "notifications" ("id", "body", "user_id") values ($1, coalesce($2, $3), $4)`), 3);
  assert.deepEqual(notificationParamIndexes(`insert into "notifications" ("id", "user_id", "body") values ($1, $2, $3), ($4, $5, $6)`), [1, 4]);
  assert.deepEqual(notificationParamIndexes("INSERT INTO notifications(id,body,user_id) VALUES(?,coalesce(?,?),?),(?,'a,b',?)"), [3, 5]);
  // A recipient that is not a plain parameter is not followed, the other rows' are.
  assert.deepEqual(notificationParamIndexes("INSERT INTO notifications(id,user_id) VALUES(?,'fixed'),(?,?)"), [2]);
});

test("a notification insert of several rows tells every recipient", async (t) => {
  const holder: typeof globalThis & { flowplanNotificationHook?: (userId: string) => void } = globalThis;
  const nudge = holder.flowplanNotificationHook;
  assert.ok(nudge, "the live nudge of new notifications is registered");
  const hooks = Object.assign(holder, { flowplanNotificationHook: nudge });
  for (const uid of ["u1", "u2"]) await db.run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", uid, uid, uid, `${uid}@example.test`);
  const nudges = t.mock.method(hooks, "flowplanNotificationHook");
  try {
    await orm.insert(notificationsTable).values([
      { id: "n1", user_id: "u1", body: "a" },
      { id: "n2", user_id: "u2", body: "b" },
    ]);
  } finally {
    nudges.mock.restore();
  }
  const told = nudges.mock.calls.map((call) => call.arguments[0]);
  assert.deepEqual(told.sort(), ["u1", "u2"]);
});

test("a notification insert's rows are found past comments, dollar-quoted and E-strings", () => {
  // A ")" in the first row's comment does not end the row; a comment between rows does not end the list.
  assert.deepEqual(notificationParamIndexes("INSERT INTO notifications(id,user_id,body) VALUES(?,?,? /* ) */), -- next\n(?,?,?)"), [1, 4]);
  assert.deepEqual(notificationParamIndexes("INSERT INTO notifications(id,user_id,body) VALUES(? /* ?, ) */,?,?) /* , */ ,(?,?,?)"), [1, 4]);
  assert.deepEqual(notificationParamIndexes(`insert into "notifications" ("id", "user_id", "body") values ($1, $2, $$a ) b$$), ($3, $4, $5)`), [1, 3]);
  assert.deepEqual(notificationParamIndexes(`insert into "notifications" ("id", "user_id", "body") values ($1, $2, $t$ '), ( $t$), ($3, $4, $5)`), [1, 3]);
  assert.deepEqual(notificationParamIndexes(`insert into "notifications" ("id", "user_id", "body") values ($1, $2, E'it\\'s )'), ($3, $4, $5)`), [1, 3]);
  // A recipient with a comment around it is still the parameter.
  assert.deepEqual(notificationParamIndexes("INSERT INTO notifications(id,user_id,body) VALUES(?, /* who */ ? -- them\n, ?)"), [1]);
});

test("a two-row notification insert with a comment, run as SQL, tells both recipients", async (t) => {
  const holder: typeof globalThis & { flowplanNotificationHook?: (userId: string) => void } = globalThis;
  const nudge = holder.flowplanNotificationHook;
  assert.ok(nudge, "the live nudge of new notifications is registered");
  const hooks = Object.assign(holder, { flowplanNotificationHook: nudge });
  for (const uid of ["u3", "u4"]) await db.run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", uid, uid, uid, `${uid}@example.test`);
  const nudges = t.mock.method(hooks, "flowplanNotificationHook");
  try {
    await db.run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,? /* ) */), -- next\n(?,?,?)", "n3", "u3", "a", "n4", "u4", "b");
    // PostgreSQL: a dollar-quoted body with a ")" in it.
    if (db.backend === "postgres") await db.run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,$$ ) $$), (?,?,'b')", "n5", "u4", "n6", "u3");
  } finally {
    nudges.mock.restore();
  }
  const told = nudges.mock.calls.map((call) => call.arguments[0]);
  assert.deepEqual(told, db.backend === "postgres" ? ["u3", "u4", "u4", "u3"] : ["u3", "u4"]);
});

test("a failing statement throws the database's own error, without the bound values", async () => {
  const secret = "token-7f3a9c";
  const missing = pgTable("orm_missing_table", { id: text("id") });
  const direct: unknown = await db.all("SELECT id FROM orm_missing_table WHERE id=?", secret).catch((e) => e);
  const built: unknown = await orm.select().from(missing).where(eq(missing.id, secret)).catch((e) => e);
  assert.ok(direct instanceof Error);
  assert.ok(built instanceof Error);
  assert.equal(built.constructor, direct.constructor);
  assert.equal(built.message.includes(secret), false);
  assert.equal(built.message, direct.message);
});
