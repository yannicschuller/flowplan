import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity, Page, Row, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { beforeStatements } from "./helpers/statement-hook";
import { mcpClient, mcpJson } from "./helpers/mcp-response";
import { tokenResult } from "./helpers/token-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-related-for-rows-"));
const { id, run, one, all, database: connection } = await import("../modules/platform/db");
const { bootstrap, command, rows } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { relatedData, relatedForRows } = await import("../modules/database-model/related-data");
const { computedCells } = await import("../modules/database-model/database");
const { visibleFields } = await import("../modules/database-model/visible-fields");
const { queryDatabaseRows } = await import("../modules/databases/database-query");
const { rowRoleResolver, visibleRows } = await import("../modules/record-access/row-access");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const W = await import("../modules/mobile/mobile-widgets");
const { onPostgres, sqliteOnly } = await import("./helpers/backend");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const ana = await person("Ana"),
  ben = await person("Ben");
const wid = await createWorkspace(ana.id, "Related");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const setFields = async (pageId: string, fields: Field[]) => await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pageId);
async function database(title: string, fields: Field[], views: Partial<View>[] = []) {
  const pageId = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })).id;
  await setFields(pageId, fields);
  await run("UPDATE databases SET views=? WHERE page_id=?", JSON.stringify(views.map((v) => ({ filters: [], sorts: [], type: "table", ...v }))), pageId);
  return pageId;
}
async function record(pageId: string, cells: Row["cells"], position = 0, access = "inherit") {
  const rid = id();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,access) VALUES(?,?,?,?,?,?)", rid, pageId, JSON.stringify(cells), position, ana.id, access);
  return rid;
}
const pageOf = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
const title: Field = { id: "title", name: "Name", type: "text" };

const countries = await database("Countries", [title, { id: "vat", name: "VAT", type: "number" }]);
const customers = await database("Customers", [
  title,
  { id: "country", name: "Country", type: "relation", relationPage: countries },
  { id: "vat", name: "VAT", type: "rollup", relationField: "country", rollupField: "vat", aggregate: "sum" },
]);
const projects = await database("Projects", [
  title,
  { id: "budget", name: "Budget", type: "number" },
  { id: "salary", name: "Salary", type: "number", access: { read: "owners" } },
  { id: "customer", name: "Customer", type: "relation", relationPage: customers },
  { id: "vat", name: "VAT", type: "rollup", relationField: "customer", rollupField: "vat", aggregate: "sum" },
  { id: "gross", name: "Gross", type: "formula", formula: "Budget + VAT" },
]);
const tasks = await database("Tasks", [title]);
const taskFields: Field[] = [
  title,
  { id: "estimate", name: "Estimate", type: "number" },
  { id: "secret", name: "Secret", type: "text", access: { read: "owners" } },
  { id: "project", name: "Project", type: "relation", relationPage: projects },
  { id: "budget", name: "Budget", type: "rollup", relationField: "project", rollupField: "budget", aggregate: "sum" },
  { id: "names", name: "Names", type: "rollup", relationField: "project", rollupField: "title", aggregate: "show_original" },
  { id: "salary", name: "Salary", type: "rollup", relationField: "project", rollupField: "salary", aggregate: "sum" },
  { id: "gross", name: "Gross", type: "rollup", relationField: "project", rollupField: "gross", aggregate: "sum" },
  { id: "double", name: "Double", type: "formula", formula: "Gross * 2" },
  { id: "next", name: "Next", type: "relation", relationPage: tasks },
  { id: "later", name: "Later", type: "rollup", relationField: "next", rollupField: "estimate", aggregate: "sum" },
  { id: "laterGross", name: "Later gross", type: "rollup", relationField: "next", rollupField: "double", aggregate: "max" },
];
await setFields(tasks, taskFields);
const progressField: Field = { id: "progress", name: "Progress", type: "progress", parentField: "parent", doneField: "closed" };
const progressFields: Field[] = [
  { id: "parent", name: "Parent", type: "relation", relationPage: tasks, parent: true },
  { id: "closed", name: "Closed", type: "checkbox" },
  progressField,
];
const views: Partial<View>[] = [
  { id: "plain", name: "Plain", default: true },
  { id: "filtered", name: "Filtered", filters: [{ field: "estimate", op: "gte", value: "3" }] },
  { id: "sorted", name: "Sorted", sorts: [{ field: "estimate", direction: "desc" }] },
  { id: "rollup", name: "By rollup", sorts: [{ field: "gross", direction: "desc" }] },
  { id: "relation", name: "By relation", sorts: [{ field: "project", direction: "asc" }] },
];
await run("UPDATE databases SET views=? WHERE page_id=?", JSON.stringify(views.map((v) => ({ filters: [], sorts: [], type: "table", ...v }))), tasks);
const countryIds: string[] = [],
  customerIds: string[] = [],
  projectIds: string[] = [],
  taskIds: string[] = [];
for (let i = 0; i < 3; i++) countryIds.push(await record(countries, { title: `Country ${i}`, vat: 5 + i }, i));
for (let i = 0; i < 5; i++) customerIds.push(await record(customers, { title: `Customer ${i}`, country: [countryIds[i % 3]] }, i, i === 1 ? "private" : "inherit"));
for (let i = 0; i < 8; i++)
  projectIds.push(await record(projects, { title: `Project ${i}`, budget: i * 10, salary: 1000 + i, customer: [customerIds[i % 5]] }, i === 3 && !onPostgres ? 2 : i, i % 4 === 0 ? "private" : "inherit"));
for (let i = 0; i < 40; i++)
  taskIds.push(
    await record(
      tasks,
      {
        title: `Task ${i}`,
        estimate: i % 7,
        secret: `S-${i}`,
        project: [projectIds[(i * 3) % 8], projectIds[(i * 5) % 8], projectIds[2], projectIds[3]],
        next: i > 1 ? [taskIds[i - 1], taskIds[i - 2]] : [],
      },
      i,
      i % 6 === 5 ? "private" : "inherit",
    ),
  );
for (const [i, [closed, access]] of ([[true, "inherit"], [false, "inherit"], [true, "private"], [true, "inherit"]] as const).entries())
  await record(tasks, { title: `Part ${i}`, estimate: 1, secret: "S", parent: [taskIds[0]], closed }, 40 + i, access);
const page = await pageOf(tasks);
const now = new Date("2026-01-05T12:00:00Z");
const viewOf = (key: string): View => ({ name: "", type: "table", filters: [], sorts: [], ...views.find((v) => v.id === key), id: key });

type Params = Parameters<typeof all> extends [string, ...infer P] ? P : never;
async function watched<T>(work: () => Promise<T>, after?: { sql: RegExp; change: () => Promise<void> }) {
  const db = connection();
  const original = db.all.bind(db);
  let left = after;
  let read = 0;
  let counts = 0;
  const spy = mock.method(db, "all", async (sql: string, ...params: Params) => {
    const found = await original(sql, ...params);
    if (/count\(\*\)/.test(sql)) counts++;
    read += found.filter((r) => "cells" in r && r.cells !== null).length;
    if (left?.sql.test(sql)) {
      const { change } = left;
      left = undefined;
      await change();
    }
    return found;
  });
  try {
    return { result: await work(), read, counts };
  } finally {
    spy.mock.restore();
    if (after) assert.equal(left, undefined, "the change happened in between");
  }
}

test("the computed cells of a few records are those over the whole databases", async () => {
  for (const user of [ana, ben])
    for (const extra of [[], progressFields]) {
      await setFields(tasks, [...taskFields, ...extra]);
      const fields = await visibleFields(user, page, [...taskFields, ...extra]);
      const shown = await visibleRows(user, page, await rows(tasks));
      const whole = await relatedData(user, page);
      for (const few of [shown, shown.slice(0, 3), shown.slice(-1), []]) {
        const some = await relatedForRows(user, page, fields, few);
        for (const row of few)
          assert.deepEqual(computedCells(row, fields, some.related, some.relatedSchemas, now), computedCells(row, fields, whole.related, whole.relatedSchemas, now), `${user.name} ${String(row.cells.title)}`);
        if (extra.length && few.length === 3) assert.equal(computedCells(few[0], fields, some.related, some.relatedSchemas, now).progress, user === ana ? 3 / 4 : 2 / 3);
      }
    }
  await setFields(tasks, taskFields);
});

test("more than 500 links, some to records of other databases: only records of the linked database count", async () => {
  const parts = await database("Parts", [title, { id: "n", name: "N", type: "number" }]);
  const hub = await database("Hub", [
    title,
    { id: "parts", name: "Parts", type: "relation", relationPage: parts },
    { id: "count", name: "Count", type: "rollup", relationField: "parts", aggregate: "count" },
    { id: "sum", name: "Sum", type: "rollup", relationField: "parts", rollupField: "n", aggregate: "sum" },
  ]);
  const links: string[] = [];
  for (let i = 0; i < 1203; i++) links.push(await record(parts, { title: `Part ${i}`, n: 1 }, i, i === 700 ? "private" : "inherit"));
  const foreign = [taskIds[0], projectIds[0], id()];
  await record(hub, { title: "All", parts: [...links.slice(0, 600), ...foreign, ...links.slice(600), links[0]] }, 0);
  await record(hub, { title: "Some", parts: [...links.slice(200, 500), ...foreign, ...links.slice(500, 798)] }, 1);
  const root = await pageOf(hub);
  for (const [user, index, n] of [[ana, 0, 1203], [ben, 0, 1202], [ana, 1, 598], [ben, 1, 597]] as const) {
    const fields = await visibleFields(user, root, JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", hub))!.fields));
    const row = (await visibleRows(user, root, await rows(hub)))[index];
    const { result: some, read } = await watched(() => relatedForRows(user, root, fields, [row]));
    assert.equal(read, index ? 600 : 1203);
    assert.equal(some.related[parts].length, n);
    assert.ok(some.related[parts].every((r) => r.page_id === parts), "no record of another database");
    const whole = await relatedData(user, root);
    const cells = computedCells(row, fields, some.related, some.relatedSchemas, now);
    assert.deepEqual(cells, computedCells(row, fields, whole.related, whole.relatedSchemas, now));
    assert.deepEqual([cells.count, cells.sum], [n, n]);
  }
});

test("linked records are looked up by their id, also with statistics from when the table was small", async () => {
  const [task] = await rows(tasks);
  const lookups: [string, Params][] = [];
  const db = connection();
  const original = db.all.bind(db);
  const spy = mock.method(db, "all", (sql: string, ...params: Params) => {
    if (/json_/.test(sql)) lookups.push([sql, params]);
    return original(sql, ...params);
  });
  try {
    await relatedForRows(ana, page, taskFields, [task]);
  } finally {
    spy.mock.restore();
  }
  assert.ok(lookups.length >= 3, String(lookups.length));
  for (const [sql] of lookups) assert.doesNotMatch(sql, /page_id\s*=/);
  if (onPostgres) return;
  await db.exec("ANALYZE rows");
  await run("UPDATE sqlite_stat1 SET stat='10 1' WHERE idx='sqlite_autoindex_rows_1'");
  await db.exec("ANALYZE sqlite_schema");
  try {
    for (const [sql, params] of lookups) {
      const plan = (await all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params)).map((p) => p.detail).join(" | ");
      assert.match(plan, /SEARCH rows USING INDEX sqlite_autoindex_rows_1 \(id=\?\)/, plan);
    }
  } finally {
    await db.exec("ANALYZE rows");
  }
});

test("a record reached on many ways is worked on once", async () => {
  const layers = await database("Layers", [title]);
  const fields: Field[] = [
    title,
    { id: "down", name: "Down", type: "relation", relationPage: layers },
    ...Array.from({ length: 6 }, (_, i): Field => ({ id: `level${i}`, name: `Level ${i}`, type: "rollup", relationField: "down", rollupField: i ? `level${i - 1}` : "title", aggregate: i ? "sum" : "count" })),
  ];
  await setFields(layers, fields);
  let below: string[] = [];
  for (let layer = 0; layer < 6; layer++) {
    const own: string[] = [];
    for (let i = 0; i < 4; i++) own.push(await record(layers, { title: `${layer}.${i}`, down: below }, layer * 4 + i));
    below = own;
  }
  const root = await pageOf(layers);
  const all_ = await rows(layers);
  const top = all_.filter((r) => below.includes(r.id));
  const known = new Set(all_.map((r) => r.id));
  let reads = 0;
  const isArray = Array.isArray;
  const spy = mock.method(Array, "isArray", (value: string[]) => {
    const yes = isArray(value);
    if (yes && value.length === 4 && known.has(value[0])) reads++;
    return yes;
  });
  let some: Awaited<ReturnType<typeof relatedForRows>>;
  try {
    some = await relatedForRows(ana, root, fields, top);
  } finally {
    spy.mock.restore();
  }
  assert.equal(some.related[layers].length, 20);
  assert.ok(reads <= 4 * 21, `${reads} relation cells read`);
});

test("a database of 150,000 records is read whole without an overflow", async () => {
  const fields: Field[] = [title, progressField];
  const large = await database("Large", fields);
  await record(large, { title: "First" });
  const root = await pageOf(large);
  const [first] = await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=?", large);
  const db = connection();
  const original = db.all.bind(db);
  const many = Array.from({ length: 150_000 }, (_, i) => ({ ...first, id: `large-${i}`, position: i }));
  const spy = mock.method(db, "all", async (sql: string, ...params: Params) => (/^SELECT \* FROM rows WHERE page_id=\?$/.test(sql) && params[0] === large ? many : await original(sql, ...params)));
  try {
    const { related } = await relatedForRows(ana, root, fields, [{ ...first, cells: {} }]);
    assert.equal(related[large].length, 150_000);
  } finally {
    spy.mock.restore();
  }
});

test("a failure while a linked database is read is no missing right", async () => {
  const [row] = await rows(tasks);
  await run("UPDATE databases SET fields='{' WHERE page_id=?", countries);
  try {
    await assert.rejects(() => relatedForRows(ana, page, taskFields, [row]), SyntaxError);
  } finally {
    await setFields(countries, [title, { id: "vat", name: "VAT", type: "number" }]);
  }
  const lost: Field[] = [title, { id: "gone", name: "Gone", type: "relation", relationPage: id() }, { id: "n", name: "N", type: "rollup", relationField: "gone", aggregate: "count" }];
  const few = await relatedForRows(ana, page, lost, [row]);
  assert.equal(computedCells(row, lost, few.related, few.relatedSchemas, now).n, "#ACCESS");
});

test("a page of a view: the same records, cells and total as without a limit", async () => {
  for (const extra of [[], progressFields]) {
    const stored = [...taskFields, ...extra];
    await setFields(tasks, stored);
    for (const user of [ana, ben])
      for (const fields of [stored, await visibleFields(user, page, stored)])
        for (const v of views) {
          const whole = await queryDatabaseRows(user, page, fields, viewOf(v.id!), { now });
          assert.equal(whole.total, whole.rows.length);
          for (const [offset, limit] of [[0, 5], [5, 5], [0, 200], [30, 20], [100, 5], [0, 0]]) {
            const got = await queryDatabaseRows(user, page, fields, viewOf(v.id!), { now, offset, limit });
            const label = `${user.name} ${v.id} ${offset} ${limit}`;
            assert.equal(got.total, whole.total, label);
            assert.deepEqual(got.rows, whole.rows.slice(offset, offset + limit), label);
            if (extra.length && v.id === "plain" && offset === 0 && limit === 5) assert.equal(got.rows[0].cells.progress, user === ana ? 3 / 4 : 2 / 3);
          }
        }
  }
  await setFields(tasks, taskFields);
});

test("a page of an unsorted view reads its records and what they link to, not the databases", async () => {
  const plain = taskFields.filter((f) => !["next", "later", "laterGross"].includes(f.id));
  await setFields(tasks, plain);
  const { read } = await watched(() => queryDatabaseRows(ana, page, plain, viewOf("plain"), { now, limit: 2 }));
  await setFields(tasks, taskFields);
  assert.ok(read <= 2 + 8 + 5 + 3, `${read} records read`);
});

test("related data the caller has read is used as it is", async () => {
  const whole = await relatedData(ana, page);
  const related = { ...whole, related: { ...whole.related, [projects]: [] } };
  const got = await queryDatabaseRows(ana, page, taskFields, viewOf("plain"), { now, limit: 3, related });
  for (const row of got.rows) assert.equal(row.cells.budget, computedCells(row, taskFields, related.related, related.relatedSchemas, now).budget);
  assert.notDeepEqual(got.rows.map((r) => r.cells.budget), (await queryDatabaseRows(ana, page, taskFields, viewOf("plain"), { now, limit: 3 })).rows.map((r) => r.cells.budget));
});

test("the total counts the records the person sees, also with a change in between", async () => {
  const board = await database("Board", [title]);
  for (let i = 0; i < 4; i++) await record(board, { title: `B ${i}` }, i, i === 1 ? "private" : i === 2 ? "readonly" : "inherit");
  const root = await pageOf(board);
  const ask = (user: Identity, options: Parameters<typeof queryDatabaseRows>[4]) => queryDatabaseRows(user, root, [title], viewOf("plain"), options);
  assert.equal((await ask(ben, { limit: 10 })).total, 3);
  assert.equal((await ask(ana, { limit: 10 })).total, 4);
  assert.equal((await ask(ben, { limit: 1, offset: 9 })).total, 3, "past the end");
  assert.equal((await ask(ben, { countOnly: true })).total, 3);
  const [hidden] = await all<{ id: string }>("SELECT id FROM rows WHERE page_id=? AND access='private'", board);
  await run("INSERT INTO row_grants VALUES(?,?,'','viewer')", hidden.id, ben.id);
  assert.deepEqual([(await ask(ben, { limit: 10 })).total, (await ask(ben, { limit: 10 })).rows.length], [4, 4]);
  await run("DELETE FROM row_grants WHERE row_id=?", hidden.id);
  assert.deepEqual(await ask(ben, { limit: 10, role: null }), { total: 0, rows: [] });
  assert.deepEqual(await ask(ben, { countOnly: true, role: null }), { total: 0, rows: [] });
  const secret = await watched(() => ask(ben, { limit: 10 }), { sql: /FROM rows/, change: async () => { await record(board, { title: "New secret" }, 0.5, "private"); } });
  assert.deepEqual([secret.result.total, secret.result.rows.length], [3, 3]);
  for (const sql of [/FROM rows/, /count\(\*\)/]) {
    const { result } = await watched(() => ask(ben, { limit: 100 }), { sql, change: async () => { await record(board, { title: "New" }, 0.7); } });
    assert.equal(result.total, result.rows.length, String(sql));
  }
});

test("a page and its total come from one statement, also when the page is empty", async () => {
  const board = await database("Empty", [title]);
  const root = await pageOf(board);
  for (const user of [ana, ben])
    for (const [before, offset, limit] of [[0, 0, 10], [2, 0, 10], [2, 1, 10], [1, 1, 10], [1, 5, 10], [3, 4, 10], [2, 0, 0], [2, 1, 0], [0, 0, 0], [3, 1, undefined], [1, 5, undefined]] as const) {
      await run("DELETE FROM rows WHERE page_id=?", board);
      for (let i = 0; i < before; i++) await record(board, { title: `Old ${i}` }, i);
      const change = async () => { await record(board, { title: "New" }, before); };
      const { result, counts } = await watched(() => queryDatabaseRows(user, root, [title], viewOf("plain"), { offset, limit }), { sql: /count\(\*\)/, change });
      const label = `${user.name} ${before} ${offset} ${limit}`;
      assert.equal(result.total, before, label);
      assert.equal(result.rows.length, Math.min(limit ?? before, Math.max(0, before - offset)), label);
      assert.equal(counts, 1, label);
    }
});

test("private records are looked up and counted by their own index, also when none was private at the last ANALYZE", { skip: sqliteOnly }, async () => {
  const board = await database("Open", [title]);
  for (let i = 0; i < 3; i++) await record(board, { title: `O ${i}` }, i);
  const root = await pageOf(board);
  const db = connection();
  await db.exec("ANALYZE rows");
  await run("DELETE FROM sqlite_stat1 WHERE idx='rows_restricted'");
  await run("UPDATE sqlite_stat1 SET stat='60 10 1 1' WHERE idx='rows_page_position'");
  await db.exec("ANALYZE sqlite_schema");
  const asked: [string, Params][] = [];
  const original = db.all.bind(db);
  const spy = mock.method(db, "all", (sql: string, ...params: Params) => {
    if (/access<>'inherit'/.test(sql)) asked.push([sql, params]);
    return original(sql, ...params);
  });
  try {
    for (const options of [{ limit: 2 }, { limit: 2, offset: 1 }, { countOnly: true }]) await queryDatabaseRows(ben, root, [title], viewOf("plain"), options);
    spy.mock.restore();
    assert.equal(asked.length, 6);
    for (const [sql, params] of asked) {
      const plan = (await all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params)).map((p) => p.detail).join(" | ");
      assert.match(plan, /rows_restricted/, `${sql}: ${plan}`);
    }
  } finally {
    spy.mock.restore();
    await db.exec("ANALYZE rows");
  }
});

test("an empty page shows nothing added after the person lost the database", async () => {
  const board = await database("Left", [title]);
  const root = await pageOf(board);
  for (const [before, offset] of [[0, 0], [1, 1], [1, 5]]) {
    await run("DELETE FROM rows WHERE page_id=?", board);
    for (let i = 0; i < before; i++) await record(board, { title: `Old ${i}` }, i);
    const change = async () => {
      await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, ben.id);
      for (let i = 0; i < 6; i++) await record(board, { title: `After ${i}` }, before + i);
    };
    try {
      const { result } = await watched(() => queryDatabaseRows(ben, root, [title], viewOf("plain"), { offset, limit: 10 }), { sql: /count\(\*\)/, change });
      assert.deepEqual(result, { total: before, rows: [] }, `${before} ${offset}`);
      assert.deepEqual(await queryDatabaseRows(ben, root, [title], viewOf("plain"), { offset, limit: 10 }), { total: 0, rows: [] });
    } finally {
      await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
    }
  }
});

test("a record made private in between stays with who made it, and is hidden from the others", async () => {
  const board = await database("Own", [title]);
  const own = await record(board, { title: "Ben's" }, 0);
  await record(board, { title: "Ana's" }, 1);
  await run("UPDATE rows SET created_by=? WHERE id=?", ben.id, own);
  await run("UPDATE rows SET created_by=NULL WHERE id=?", await record(board, { title: "Nobody's" }, 2, "private"));
  const root = await pageOf(board);
  const { result } = await watched(() => queryDatabaseRows(ben, root, [title], viewOf("plain"), { limit: 10 }), {
    sql: /FROM rows/,
    change: async () => { await run("UPDATE rows SET access='private' WHERE page_id=?", board); },
  });
  assert.deepEqual([result.total, result.rows.map((r) => r.id)], [1, [own]]);
  const visible = await visibleRows(ben, root, await rows(board));
  assert.deepEqual(visible.map((r) => r.id), [own]);
  for (const options of [{ limit: 10 }, {}, { countOnly: true }]) assert.equal((await queryDatabaseRows(ben, root, [title], viewOf("plain"), options)).total, 1);
  assert.equal((await queryDatabaseRows(ben, root, [title], viewOf("plain"), { limit: 10, role: "viewer" })).rows[0].role, "viewer");
  assert.equal((await queryDatabaseRows(ana, root, [title], viewOf("plain"), { limit: 10 })).total, 3);
});

test("an unfiltered view shows and counts the records rowRoleResolver() lets each role see", async () => {
  const board = await database("Rights", [title]);
  let position = 0;
  for (const access of ["inherit", "readonly", "private"])
    for (const creator of [ana.id, ben.id, null])
      for (const grant of [null, "viewer", "editor"]) {
        const rid = await record(board, { title: `${access} ${grant}` }, position++, access);
        await run("UPDATE rows SET created_by=? WHERE id=?", creator, rid);
        if (grant) await run("INSERT INTO row_grants VALUES(?,?,'',?)", rid, ben.id, grant);
      }
  const root = await pageOf(board);
  const stored = await rows(board);
  for (const role of ["owner", "editor", "viewer", null] as const) {
    const resolve = await rowRoleResolver(ben, root, role);
    const expected = stored.flatMap((r) => { const own = resolve(r); return own ? [[r.id, own]] : []; });
    assert.equal(expected.length, role === "owner" ? 27 : role ? 25 : 0);
    const ask = (options: Parameters<typeof queryDatabaseRows>[4]) => queryDatabaseRows(ben, root, [title], viewOf("plain"), { role, ...options });
    for (const [offset, limit] of [[0, 100], [0, 7], [20, 7], [50, 7], [0, undefined], [20, undefined]] as const) {
      const got = await ask({ offset, limit });
      const label = `${role} ${offset} ${limit}`;
      assert.equal(got.total, expected.length, label);
      assert.deepEqual(got.rows.map((r) => [r.id, r.role]), expected.slice(offset, limit === undefined ? undefined : offset + limit), label);
    }
    assert.equal((await ask({ countOnly: true })).total, expected.length, String(role));
  }
});

const pinnedData = z.object({ total: z.number(), items: z.array(z.object({ id: z.string(), title: z.string(), values: z.array(z.string()) })) });
async function pinned(user: Identity, viewId: string, max: number) {
  const [answer] = (await W.widgetsData(user, { widgets: [{ kind: "pinned", config: { mode: "page", pageId: tasks, viewId, properties: ["gross", "salary", "names"], max } }] })).widgets;
  assert.ok(answer.ok, JSON.stringify(answer));
  return pinnedData.parse(answer.data);
}

test("the start page's list: its records, and how many there are", async () => {
  for (const user of [ana, ben])
    for (const v of views) {
      const whole = await queryDatabaseRows(user, page, taskFields, viewOf(v.id!), {});
      const got = await pinned(user, v.id!, 4);
      const label = `${user.name} ${v.id}`;
      assert.equal(got.total, whole.total, label);
      assert.ok(got.total > 4, label);
      assert.deepEqual(got.items.map((i) => i.id), whole.rows.slice(0, 4).map((r) => r.id), label);
      assert.deepEqual(got.items.map((i) => i.title), whole.rows.slice(0, 4).map((r) => r.cells.title), label);
      for (const [i, item] of got.items.entries()) assert.equal(Number(item.values[0]), whole.rows[i].cells.gross, label);
    }
  assert.deepEqual((await pinned(ben, "plain", 4)).items.flatMap((i) => i.values).filter((v) => /\d,?\d{3}/.test(v)), []);
  assert.ok((await pinned(ana, "plain", 4)).items.flatMap((i) => i.values).some((v) => /^\d,\d{3}$/.test(v)));
});

test("the start page's list after the person lost the database, also while it is read", async () => {
  const widget = async () => (await W.widgetsData(ben, { widgets: [{ kind: "pinned", config: { mode: "page", pageId: tasks, viewId: "plain", max: 4 } }] })).widgets[0];
  const leave = async () => { await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, ben.id); };
  let left = false;
  const stop = beforeStatements(async (sql) => {
    if (left || !/from "databases"/.test(sql)) return;
    left = true;
    await leave();
  });
  try {
    const during = await widget();
    assert.ok(left);
    assert.ok(during.ok, JSON.stringify(during));
    const { total, items } = pinnedData.parse(during.data);
    assert.deepEqual({ total, items }, { total: 0, items: [] });
  } finally {
    stop();
  }
  const after = await widget();
  assert.deepEqual([after.ok, after.status], [false, 404]);
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.ok((await widget()).ok);
});

test("MCP: get_record and query_database give the same values, those of the whole databases", async () => {
  const { call } = mcpClient(handleMcpMessage);
  const values = z.object({ properties: z.record(z.string(), z.json()) });
  const list = z.object({ total: z.number(), records: z.array(values.extend({ id: z.string() })) });
  for (const who of [ana, ben]) {
    const { token } = tokenResult(await command(who, { action: "token.create", name: "MCP", scope: "read" }));
    const user = (await identityFromApiToken(`Bearer ${token}`))!;
    const fields = await visibleFields(who, page, taskFields);
    const whole = await relatedData(who, page);
    const shown = await visibleRows(who, page, await rows(tasks));
    for (const limit of [3, 200]) {
      const found = mcpJson(await call(user, "query_database", { databaseId: tasks, limit }), list);
      assert.equal(found.total, shown.length);
      assert.equal(found.records.length, Math.min(limit, shown.length));
      for (const entry of found.records) {
        const row = shown.find((r) => r.id === entry.id)!;
        const cells = computedCells(row, fields, whole.related, whole.relatedSchemas, now);
        assert.equal(entry.properties.Gross, cells.gross);
        assert.equal(entry.properties["Later gross"] ?? null, cells.laterGross ?? null);
        assert.equal(entry.properties.Salary, cells.salary);
        assert.equal("Secret" in entry.properties, who === ana);
        const single = mcpJson(await call(user, "get_record", { databaseId: tasks, recordId: entry.id }), values);
        assert.deepEqual(single.properties, entry.properties);
      }
    }
  }
  const bens = (await identityFromApiToken(`Bearer ${tokenResult(await command(ben, { action: "token.create", name: "MCP 2", scope: "read" })).token}`))!;
  assert.ok((await call(bens, "get_record", { databaseId: tasks, recordId: taskIds[5] })).error, "a private record");
});

test("get_record reads the record's links, not the databases", async () => {
  const plain = taskFields.filter((f) => !["next", "later", "laterGross"].includes(f.id));
  await setFields(tasks, plain);
  const { token } = tokenResult(await command(ana, { action: "token.create", name: "MCP", scope: "read" }));
  const user = (await identityFromApiToken(`Bearer ${token}`))!;
  const { call } = mcpClient(handleMcpMessage);
  const { read } = await watched(() => call(user, "get_record", { databaseId: tasks, recordId: taskIds[0] }));
  await setFields(tasks, taskFields);
  assert.ok(read <= 8 + 5 + 3, `${read} records read`);
});

