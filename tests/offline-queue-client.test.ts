import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { createdResult } from "./helpers/created-result";
import { installBrowser, openClient, setOnline } from "./helpers/offline-client";
import { installWorker } from "./helpers/offline-worker";
import type { Field, FieldType, Identity, Row } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-queue-client-"));
process.env.APP_URL = "https://flowplan.test";
const { inRequestScope } = await import("./helpers/next-request");
await import("../modules/api/data-steps");
const { id, one, run } = await import("../modules/platform/db");
const { bootstrap, command, database } = await import("../modules/api/api");
const { createSession, cookieName } = await import("../modules/auth/auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { applyQueue, queuedChange, sendingKey } = await import("../modules/offline/offline-queue");
const { openList } = await import("../modules/offline/offline-lists");
const general = await import("../app/api/[...path]/handler");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await person("owner");
const me = await person("me");
const wid = await createWorkspace(owner.id, "Queue");
await run("INSERT INTO members VALUES(?,?,?)", wid, me.id, "editor");
const spaceId = (await bootstrap(owner, wid)).spaces[0].id;
const { token } = await createSession(me.id, [], undefined, {}, new Headers());

type Fault = "proxy" | "failed" | "lost" | "old server" | "no JSON";
let faults: (Fault | undefined)[] = [];
let readFault: Fault | undefined;
let refused = false;
let reads: ("one record" | "whole database")[] = [];
let duringRead: (() => Promise<void>) | undefined;
let afterQueue: ((answer: Response) => Promise<Response>) | undefined;
let pending = 0;
async function route(request: Request) {
  const headers = new Headers(request.headers);
  headers.set("cookie", `${cookieName}=${token}`);
  headers.set("origin", "https://flowplan.test");
  const post = request.method === "POST";
  const req = new Request(request.url, { method: request.method, headers, body: post ? await request.text() : undefined });
  const params = { params: Promise.resolve({ path: new URL(request.url).pathname.replace("/api/", "").split("/") }) };
  return (await inRequestScope(req, () => (post ? general.POST(req, params) : general.GET(req, params)))).value;
}
async function answered(request: Request, fault: Fault | undefined) {
  if (fault === "proxy") return new Response("<html></html>", { status: 502 });
  if (fault === "failed") return Response.json({ error: "Fehler" }, { status: 500 });
  if (fault === "no JSON") return new Response("<html></html>");
  const answer = await route(request);
  if (fault === "lost") throw new TypeError("Failed to fetch");
  return answer;
}
async function network(request: Request) {
  if (request.method === "POST") {
    const answer = await answered(request, faults.shift());
    refused = [404, 409].includes(answer.status);
    return answer;
  }
  const { pathname, search, searchParams } = new URL(request.url);
  if (!refused) {
    const answer = await route(request);
    return afterQueue && !search && /^\/api\/pages\/[^/]+$/.test(pathname) ? await afterQueue(answer) : answer;
  }
  const single = searchParams.has("row");
  reads.push(single ? "one record" : "whole database");
  refused = single && ["old server", "no JSON", "failed"].includes(readFault ?? "");
  if (single && readFault === "old server") return Response.json({ error: "Ansicht nicht gefunden." }, { status: 404 });
  const answer = await answered(request, readFault === "old server" ? undefined : readFault);
  if (single && !readFault) refused = (await answer.clone().json()).rows.length === 0;
  await duringRead?.();
  return answer;
}
const worker = installWorker(network);
after(installBrowser(async (request) => {
  pending++;
  return await worker.fetch(request).finally(() => pending--);
}, worker.caches));
async function quiet() {
  for (let calm = 0; calm < 20; calm = pending ? 0 : calm + 1) await setImmediate();
}
const { useOfflineQueue } = await import("../modules/offline/ui/offline-queue");

const page = async (fields: Field[]) => {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId, title: "T", kind: "database" })).id;
  const { version, views } = await database(pageId);
  await command(owner, { action: "database.update", pageId, version, views, fields });
  return pageId;
};
const get = async (path: string) => {
  const response = await route(new Request(`https://flowplan.test/api/pages/${path}`));
  const body: { rows?: Row[]; error?: string } = await response.json();
  return { status: response.status, rows: body.rows ?? [] };
};
const same = async (pageId: string, rowId: string) => {
  const [one, whole] = [await get(`${pageId}/rows?row=${rowId}`), await get(pageId)];
  const found = [one, whole].map(({ rows }) => rows.filter((row) => row.id === rowId).map(({ cells, version }) => ({ cells, version })));
  assert.deepEqual(found[0], found[1]);
  assert.equal(one.rows.length, found[0].length);
  return found[0].at(0);
};

const values = {
  text: "Text", number: 1.5, date: "2026-01-02", select: "a", multiselect: ["a", "b"], checkbox: true, url: "https://example.test", email: "a@example.test", phone: "+49 1", checklist: [{ id: "c1", text: "A", checked: true }],
  person: me.id, relation: ["r1", "r2"], rollup: "", formula: "", created_at: "", updated_at: "", created_by: "", updated_by: "", files: [{ url: "/api/files/x", name: "x.png" }], id: 7, progress: 40, time: 90, sprint: "s1", aliases: ["B"], sla: "ok", last_contact: "2026-01-02", next_step: "2026-01-03",
} satisfies Record<FieldType, Row["cells"][string]>;
const everyType = Object.entries(values).map(([type, value]) => ({ field: { id: `f_${type}`, name: type, type }, value }));
test("one record read alone has the version and cells of the whole database, for every property type", async () => {
  const pageId = await page([{ id: "title", name: "T", type: "text" }]);
  const stored = [{ id: "title", name: "T", type: "text" }, ...everyType.map(({ field }) => field), { id: "secret", name: "Secret", type: "text", access: { read: "owners" } }];
  const view = { id: "v", name: "V", type: "table", filters: [], sorts: [{ field: "f_number", direction: "desc" }], filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "title", op: "eq", value: "nothing" }] } };
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(stored), JSON.stringify([view]), pageId);
  const filled = Object.fromEntries(everyType.map(({ field, value }) => [field.id, value]));
  const rowOf = async (cells: Row["cells"], access = "inherit") => {
    const rowId = id();
    await run("INSERT INTO rows(id,page_id,cells,position,created_by,access,version) VALUES(?,?,?,?,?,?,?)", rowId, pageId, JSON.stringify(cells), 1, owner.id, access, 3);
    return rowId;
  };
  assert.deepEqual(await same(pageId, await rowOf({ title: "Full", ...filled, secret: "hidden" })), { cells: { title: "Full", ...filled }, version: 3 });
  assert.deepEqual(await same(pageId, await rowOf({ title: "Never set" })), { cells: { title: "Never set" }, version: 3 });
  const empty = { title: "", ...Object.fromEntries(everyType.map(({ field }, i) => [field.id, ["", null, []][i % 3]])) };
  assert.deepEqual((await same(pageId, await rowOf(empty)))?.cells, empty);
  assert.ok(await same(pageId, await rowOf({ title: "Read only" }, "readonly")));
  assert.equal(await same(pageId, await rowOf({ title: "Private" }, "private")), undefined);
  const deleted = await rowOf({ title: "Deleted" });
  await command(owner, { action: "row.delete", pageId, rowId: deleted });
  assert.equal(await same(pageId, deleted), undefined);
  const elsewhere = createdResult(await command(owner, { action: "row.create", pageId: await page([{ id: "title", name: "T", type: "text" }]), cells: { title: "Elsewhere" } })).id;
  assert.equal(await same(pageId, elsewhere), undefined);
});

type Cells = Record<string, string>;
type Step = { mine: Cells; faults?: Fault[] } | { theirs: Cells } | { online: boolean; faults?: Fault[]; read?: Fault } | "reload" | "delete" | "their delete" | "private" | "secret" | "new record";
type End = { cells: Cells | null; screen?: Cells | null; reads?: number; whole?: number; asked?: (Cells | null)[]; notices?: number; waiting?: number };
const offline: Step = { online: false };
const back: Step = { online: true };
const behind: Step[] = [offline, { mine: { p: "1" } }, { theirs: { q: "2" } }];
const scenarios: [string, Step[], End][] = [
  ["offline edits of one record arrive in order", [offline, { mine: { p: "1" } }, { mine: { p: "2", q: "3" } }, { mine: { p: "A" } }, "reload", back], { cells: { p: "A", q: "3" }, reads: 2 }],
  ["a colleague's other property stays", [...behind, back], { cells: { p: "1", q: "2" }, reads: 1 }],
  ["a colleague's value of the same property is asked about", [offline, { mine: { p: "1" } }, { theirs: { p: "2" } }, back], { cells: { p: "2", q: "A" }, reads: 1, asked: [{ p: "2" }] }],
  ["a colleague's same value is not saved again", [offline, { mine: { p: "1" } }, { theirs: { p: "1" } }, back], { cells: { p: "1", q: "A" }, reads: 1 }],
  ["a record a colleague deleted is asked about", [offline, { mine: { p: "1" } }, "their delete", back], { cells: null, reads: 1, whole: 1, asked: [null] }],
  ["a record hidden from me is asked about like a deleted one, without its values", [offline, { mine: { p: "1" } }, { theirs: { q: "2" } }, "private", back], { cells: { p: "A", q: "2" }, screen: null, reads: 1, whole: 1, asked: [null] }],
  ["a value a colleague put into a property hidden from me is not shown", [offline, { mine: { s: "1" } }, { theirs: { s: "2" } }, "secret", back], { cells: { p: "A", q: "A" }, reads: 1, notices: 1 }],
  ["a record deleted offline is gone", [offline, { mine: { p: "1" } }, "delete", back], { cells: null }],
  ["a record made and changed offline", [offline, "new record", { mine: { p: "1" } }, { mine: { p: "2" } }, back], { cells: { p: "2", q: "A" }, reads: 1 }],
  ["an old server without the one record read answers with the whole database", [...behind, { online: true, read: "old server" }], { cells: { p: "1", q: "2" }, reads: 1, whole: 1 }],
  ["an answer that is no JSON is asked for the whole way", [...behind, { online: true, read: "no JSON" }], { cells: { p: "A", q: "2" }, reads: 1, whole: 1, asked: [null] }],
  ["a read that fails on the server drops the edit with the notice", [...behind, { online: true, read: "failed" }], { cells: { p: "A", q: "2" }, reads: 1, whole: 1, notices: 1 }],
  ["a read behind a proxy's 502 keeps the edit", [...behind, { online: true, read: "proxy" }], { cells: { p: "A", q: "2" }, screen: { p: "1", q: "2" }, reads: 1, waiting: 1 }],
  ["a read without an answer keeps the edit", [...behind, { online: true, read: "lost" }], { cells: { p: "A", q: "2" }, screen: { p: "1", q: "2" }, reads: 1, waiting: 1 }],
  ["the edit kept after a lost read arrives with the next try", [...behind, { online: true, read: "lost" }, back], { cells: { p: "1", q: "2" }, reads: 2 }],
];
for (const [name, steps, end] of scenarios)
  test(name, async () => {
    const field = (field: string): Field => ({ id: field, name: field, type: "text" });
    const fields = ["title", "p", "q", "s"].map(field);
    const pageId = await page(fields);
    let rowId = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "T", p: "A", q: "A" } })).id;
    const picked = (cells: Row["cells"]) => ({ p: cells.p, q: cells.q });
    const stored = async () => {
      const row = await one<{ cells: string; version: number }>("SELECT cells,version FROM rows WHERE id=?", rowId);
      return row && { cells: picked(JSON.parse(row.cells)), version: row.version };
    };
    await worker.use(null);
    const open = () => openClient({ useOfflineQueue, applyQueue }, me.id, pageId);
    setOnline(true);
    refused = false;
    reads = [];
    localStorage.clear();
    let client = await open();
    for (const step of steps) {
      if (step === "delete") await client.act({ action: "row.delete", pageId, rowId });
      else if (step === "their delete") await command(owner, { action: "row.delete", pageId, rowId });
      else if (step === "private") await command(owner, { action: "row.access", pageId, rowId, access: "private", grants: [] });
      else if (step === "secret") {
        const { version, views } = await database(pageId);
        await command(owner, { action: "database.update", pageId, version, views, fields: fields.map((f) => (f.id === "s" ? { ...f, access: { read: "owners" } } : f)) });
      } else if (step === "new record") {
        rowId = id();
        await client.act({ action: "row.create", pageId, rowId, cells: { title: "New", p: "A", q: "A" } });
      } else if (step === "reload") {
        client.close();
        setOnline(true);
        client = await open();
      } else if ("theirs" in step) await command(owner, { action: "row.update", pageId, rowId, version: (await stored())!.version, cells: step.theirs });
      else {
        faults = [...(step.faults ?? [])];
        if ("mine" in step) await client.act({ action: "row.update", pageId, rowId, cells: step.mine });
        else {
          readFault = step.read;
          setOnline(step.online);
          if (step.online) await client.flush();
          readFault = undefined;
        }
      }
    }
    refused = false;
    await client.load();
    const row = client.rows().find((entry) => entry.id === rowId);
    const saved = await stored();
    const { queue, conflicts } = client.queue();
    client.close();
    assert.deepEqual({ held: saved?.cells ?? null, screen: row ? picked(row.cells) : null, waiting: queue.length }, { held: end.cells, screen: end.screen === undefined ? end.cells : end.screen, waiting: end.waiting ?? 0 });
    assert.deepEqual(conflicts.map(({ current }) => current), end.asked ?? []);
    assert.equal(client.notices.length, end.notices ?? 0, client.notices.join(", "));
    assert.equal(await worker.copy(pageId), null);
    assert.deepEqual(reads.toSorted(), [...Array(end.reads ?? 0).fill("one record"), ...Array(end.whole ?? 0).fill("whole database")]);
  });

const two: Field[] = ["title", "p", "s"].map((name) => ({ id: name, name, type: "text" }));
async function edited(t: TestContext, userId: string | null, ...values: string[]) {
  await worker.use(userId);
  setOnline(true);
  [refused, faults, reads] = [false, [], []];
  localStorage.clear();
  const pageId = await page(two);
  const rowId = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "T", p: "A", s: "A" } })).id;
  const download = async () => await (await worker.fetch(new Request(`https://flowplan.test/api/pages/${pageId}`))).text();
  await download();
  const client = await openClient({ useOfflineQueue, applyQueue }, me.id, pageId);
  t.after(client.close);
  setOnline(false);
  for (const p of values) await client.act({ action: "row.update", pageId, rowId, cells: { p } });
  setOnline(true);
  return {
    pageId,
    client,
    download,
    kept: async () => (await worker.copy(pageId))?.map(({ cells }) => ({ p: cells.p, s: cells.s })),
    hide: async () => await command(owner, { action: "row.access", pageId, rowId, access: "private", grants: [] }),
    saved: async () => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells).p,
  };
}
function slow() {
  const { promise, resolve } = Promise.withResolvers<void>();
  afterQueue = async (answer) => {
    pending--;
    await promise;
    pending++;
    return answer;
  };
  return async () => {
    resolve();
    await quiet();
  };
}

test("with offline copies every read is the whole database, and nothing is downloaded after the queue", async (t) => {
  const { client, kept, saved } = await edited(t, me.id, "1", "2", "3");
  let later = 0;
  afterQueue = async (answer) => {
    later++;
    return answer;
  };
  await client.flush();
  await quiet();
  afterQueue = undefined;
  assert.deepEqual(reads, ["whole database", "whole database"]);
  assert.equal(later, 0);
  assert.deepEqual([await saved(), await kept()], ["3", [{ p: "2", s: "A" }]]);
});
test("a late answer does not bring a hidden record back into the offline copy", async (t) => {
  const { client, kept, hide, download } = await edited(t, me.id, "1", "2");
  const release = slow();
  await client.flush();
  await quiet();
  afterQueue = undefined;
  await hide();
  await download();
  await release();
  assert.deepEqual(await kept(), []);
});
for (const [name, next] of [["the next account's copies", "somebody else"], ["copies that were switched off", null]] as const)
  test(`a late answer does not land in ${name}`, async (t) => {
    const { client, pageId } = await edited(t, me.id, "1", "2");
    const release = slow();
    await client.flush();
    await quiet();
    afterQueue = undefined;
    await worker.use(next);
    await release();
    assert.equal(await worker.copy(pageId), null);
  });
test("a property hidden from me leaves the offline copy with the queue, also when the app is reloaded right after", async (t) => {
  const { client, kept, pageId } = await edited(t, me.id, "1", "2");
  const { version, views } = await database(pageId);
  await command(owner, { action: "database.update", pageId, version, views, fields: two.map((f) => (f.id === "s" ? { ...f, access: { read: "owners" } } : f)) });
  afterQueue = async () => Response.json({ error: "Fehler" }, { status: 500 });
  await client.flush();
  client.close();
  await quiet();
  afterQueue = undefined;
  assert.deepEqual(await kept(), [{ p: "1", s: undefined }]);
});
test("a device whose offline marker cannot be read gets the whole database", async (t) => {
  const { client, saved } = await edited(t, null, "1", "2");
  const { open } = worker.caches;
  t.mock.method(worker.caches, "open", async (name: string) => {
    if (name === "flowplan-settings") throw new Error("Storage failed");
    return await open(name);
  });
  await client.flush();
  assert.deepEqual([await saved(), reads], ["2", ["whole database"]]);
});
test("switching offline use on while the record is read keeps no copy, and the next read is the whole database", async (t) => {
  const { client, kept, saved } = await edited(t, null, "1", "2", "3");
  const copies: Awaited<ReturnType<typeof kept>>[] = [];
  duringRead = async () => {
    copies.push(await kept());
    if (reads.length === 1) await worker.use(me.id);
  };
  await client.flush();
  duringRead = undefined;
  assert.deepEqual(reads, ["one record", "whole database"]);
  assert.deepEqual(copies, [undefined, undefined]);
  assert.deepEqual([await saved(), await kept()], ["3", [{ p: "2", s: "A" }]]);
});

// No room for entries whose name holds `full`.
let full = "";
const device = localStorage;
const store = (key: string, value: string) => {
  if (full && key.includes(full)) throw new Error("QuotaExceededError");
  device.setItem(key, value);
};
Object.defineProperty(globalThis, "localStorage", {
  value: new Proxy(device, {
    get: (target, name) => {
      if (name === "setItem") return store;
      const value: unknown = Reflect.get(target, name, target);
      return value instanceof Function ? value.bind(target) : value;
    },
  }),
  configurable: true,
  writable: true,
});
const onDevice = (part: string) => Object.keys(localStorage).filter((key) => key.includes(part)).length;

test("a conflict without room on the device leaves the edit in the queue until there is", async (t) => {
  const { pageId, client } = await edited(t, null, "1");
  const row = client.rows()[0];
  await command(owner, { action: "row.update", pageId, rowId: row.id, version: row.version, cells: { p: "2" } });
  full = ":conflicts/";
  await client.flush();
  assert.deepEqual([client.queue().queue.length, client.queue().conflicts.length, onDevice(":queue/")], [1, 0, 1]);
  await client.flush();
  assert.equal(client.notices.length, 1, client.notices.join(", "));
  full = "";
  await client.flush();
  assert.deepEqual([client.queue().queue.length, client.queue().conflicts.length, onDevice(":conflicts/")], [0, 1, 1]);
});

test("what a closed window left stays there while this one has no room for it", async (t) => {
  const { pageId, client } = await edited(t, null);
  setOnline(false);
  const row = client.rows()[0];
  const left = sendingKey(me.id, "gone");
  localStorage.setItem(left, JSON.stringify([queuedChange({ action: "row.update", pageId, rowId: row.id, version: row.version, cells: { p: "1" } }, [], 1, "left")]));
  full = ":queue/";
  const next = await openClient({ useOfflineQueue, applyQueue }, me.id, pageId);
  t.after(next.close);
  await quiet();
  assert.equal(onDevice(":sending:gone"), 1);
  full = "";
  const last = await openClient({ useOfflineQueue, applyQueue }, me.id, pageId);
  t.after(last.close);
  await quiet();
  assert.deepEqual([onDevice(":sending:gone"), onDevice(":queue/")], [0, 1]);
});

test("a page the server refuses takes nothing along that another tab added meanwhile", async (t) => {
  const { pageId, client, saved } = await edited(t, null);
  const row = client.rows()[0];
  const page: Parameters<ReturnType<typeof client.queue>["addPage"]>[0] = { id: "refused", kind: "page", pageId: id(), workspaceId: wid, spaceId: "nowhere", parentId: null, title: "Neu", icon: "", pageKind: "document", at: 1, key: "refused-key" };
  setOnline(false);
  client.queue().addPage(page);
  setOnline(true);
  const other = openList(localStorage, me.id, "queue");
  // Stored by another tab while the page is on its way; this one has not heard.
  const send = globalThis.fetch;
  globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
    const answer = await send(...args);
    if (args[1]?.method === "POST") {
      const known = other.read();
      if (known.map((c) => c.id).join() === page.id) other.write(known, [...known, queuedChange({ action: "row.update", pageId, rowId: row.id, version: row.version, cells: { p: "theirs" } }, [], Date.now(), id())]);
    }
    return answer;
  };
  t.after(() => { globalThis.fetch = send; });
  await client.flush();
  assert.equal(client.queue().failed.length, 1);
  assert.equal(await saved(), "theirs", client.notices.join(", "));
});
