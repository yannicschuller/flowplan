// Flowlets (#1318, modules/flowlets/flowlets.ts): bundles hosted by Flowplan. The
// security-relevant parts: the served policy and sandbox, ZIP safety and
// limits, grants (never delete), the reader's rights, approvals per version
// and their re-approval, the network allow-list and who may upload. The
// block extensions of protocol v1 keep working (tests/plugins.test.ts too).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import type { RecordsInput } from "../modules/flowlets/flowlets";
import type { Field, Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-flowlets-"));
process.env.PLUGIN_ALLOWED_ORIGINS = "https://plugins.example.org";
process.env.APP_URL = "https://app.example.org";
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, database } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const flowlets = await import("../modules/flowlets/flowlets");
const { readBundle, BUNDLE_LIMITS } = await import("../modules/flowlets/flowlet-bundle");
const manifestLib = await import("../modules/shared/flowlet-manifest");
const protocol = await import("../modules/flowlets/flowlet-protocol");
const v1 = await import("../modules/shared/plugin-protocol");
const plugins = await import("../modules/marketplace/plugins");
const { publicPluginIds } = await import("../modules/document-model/public-plugins");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
async function fails<T>(fn: () => T, status: number, message?: RegExp) {
  await assert.rejects(
    async () => fn(),
    // A ZodError is answered with 400 (app/api/[...path]/handler.ts).
    (error: { status?: number; name?: string; message?: string }) =>
      (error.status === status || (status === 400 && error.name === "ZodError")) && (!message || message.test(error.message || "")),
  );
}
const owner = await person("fl-owner"),
  editor = await person("fl-editor"),
  creator = await person("fl-creator"),
  viewer = await person("fl-viewer");
const wid = await createWorkspace(owner.id, "Flowlets");
for (const [who, role] of [[editor, "editor"], [creator, "editor"], [viewer, "viewer"]] as const) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, role);
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const created = z.object({ id: z.string() });
const create = async (title: string, kind = "document") => created.parse(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;
const doc = await create("Seite mit Flowlet");
const db = await create("Aufgaben", "database");
const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "due", name: "Due", type: "date" },
  { id: "salary", name: "Salary", type: "text", access: { read: "owners", write: "owners" } },
];
{
  const d = await database(db);
  await command(owner, { action: "database.update", pageId: db, version: d.version, fields, views: d.views });
}
const rowA = created.parse(await command(owner, { action: "row.create", pageId: db, cells: { title: "Open task", done: false, salary: "secret" } })).id;
const rowB = created.parse(await command(owner, { action: "row.create", pageId: db, cells: { title: "Done task", done: true } })).id;
const rowPrivate = created.parse(await command(owner, { action: "row.create", pageId: db, cells: { title: "Owner only", done: false } })).id;
await command(owner, { action: "row.access", pageId: db, rowId: rowPrivate, access: "private", grants: [] });

// ---- ZIPs ----
const exampleDir = "examples/flowlet-tasks";
const exampleFiles = () => new Map(readdirSync(exampleDir).map((name) => [name, readFileSync(join(exampleDir, name))]));
const exampleManifest = JSON.parse(readFileSync(join(exampleDir, "flowplan-plugin.json"), "utf8"));
const zipOf = async (files: Map<string, Buffer>) => await writeZip(files);
const withManifest = (patch: z.core.$loose["in"]) => {
  const files = exampleFiles();
  files.set("flowplan-plugin.json", Buffer.from(JSON.stringify({ ...exampleManifest, ...patch })));
  return files;
};
// A ZIP written by hand (stored entries), for names no ZIP library writes.
function rawZip(entries: [string, Buffer][]) {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
const upload = async (who: Identity, files: Map<string, Buffer>, flowletId?: string) =>
  await flowlets.uploadFlowlet(who, { workspaceId: wid, flowletId, zip: await zipOf(files) });
const get = async (path: string, headers: Record<string, string> = {}) =>
  await flowlets.flowletFileResponse(new Request(`https://app.example.org${path}`, { headers: { host: "app.example.org", ...headers } }), path.replace(/^\/ext\//, "").split("/"));

test("manifest v2: the example is valid, broken ones are refused", () => {
  const manifest = manifestLib.flowletManifestSchema.parse(exampleManifest);
  assert.deepEqual(manifest.grants, ["records.create", "records.read", "records.subscribe", "records.update", "snapshot"]);
  assert.deepEqual(manifestLib.blockSources(manifest, "tasks"), ["tasks"]);
  const bad = (patch: z.core.$loose["in"]) => assert.equal(manifestLib.flowletManifestSchema.safeParse({ ...exampleManifest, ...patch }).success, false, JSON.stringify(patch));
  bad({ grants: ["records.delete"] });
  bad({ grants: ["network:http://insecure.example.org"] });
  bad({ grants: ["network:https://*.example.org"] });
  bad({ grants: ["write:block"] });
  bad({ dataSources: {} });
  bad({ blocks: [{ type: "tasks", label: "x", dataSources: ["missing"] }] });
  bad({ entry: "../index.html" });
  bad({ entry: "https://evil.example/index.html" });
  bad({ dataSources: { tasks: { name: "T", properties: { title: { name: "T", type: "richtext" } } } } });
  assert.equal(manifestLib.flowletManifestSchema.safeParse({ ...exampleManifest, grants: ["network:https://API.example.org"] }).success, true);
});

test("bundles: the example reads, its hash is the content's, a wrapping folder is taken away", async () => {
  const bundle = await readBundle(await zipOf(exampleFiles()));
  assert.equal(bundle.manifest.name, "Task list");
  assert.match(bundle.hash, /^[0-9a-f]{64}$/);
  const again = await readBundle(await zipOf(new Map([...exampleFiles()].reverse())));
  assert.equal(again.hash, bundle.hash, "the same files are the same version");
  const wrapped = await readBundle(await zipOf(new Map([...exampleFiles()].map(([n, b]) => [`flowlet-tasks/${n}`, b]))));
  assert.equal(wrapped.hash, bundle.hash);
  const changed = exampleFiles();
  changed.set("style.css", Buffer.from("body{}"));
  assert.notEqual((await readBundle(await zipOf(changed))).hash, bundle.hash);
});

test("bundles: zip-slip, odd names, types and limits are refused", async () => {
  const manifest = Buffer.from(JSON.stringify(exampleManifest));
  const base: [string, Buffer][] = [
    ["flowplan-plugin.json", manifest],
    ["index.html", Buffer.from("<!doctype html>")],
  ];
  for (const name of ["../evil.js", "a/../../evil.js", "/etc/passwd.txt", "..\\evil.js", "a/./b.js", ".hidden.js", "a//b.js"])
    await assert.rejects(readBundle(rawZip([...base, [name, Buffer.from("x")]])), (e: { status?: number }) => e.status === 400, name);
  for (const name of ["evil.php", "run.exe", "x.sh", "page.xhtml", "noext"])
    await fails(() => readBundle(rawZip([...base, [name, Buffer.from("x")]])), 400, /Dateityp/);
  await fails(() => readBundle(rawZip([...base, ["big.js", Buffer.alloc(BUNDLE_LIMITS.fileBytes + 1)]])), 413);
  await fails(() => readBundle(Buffer.alloc(BUNDLE_LIMITS.zipBytes + 1)), 413);
  await fails(() => readBundle(rawZip([...base, ...Array.from({ length: BUNDLE_LIMITS.files }, (_, i) => [`f${i}.txt`, Buffer.from("x")] satisfies [string, Buffer])])), 400);
  await fails(() => readBundle(rawZip([["index.html", Buffer.from("x")]])), 400, /flowplan-plugin\.json/);
  await fails(() => readBundle(rawZip([["flowplan-plugin.json", Buffer.from(JSON.stringify({ ...exampleManifest, manifestVersion: undefined }))], ["index.html", Buffer.from("x")]])), 400, /manifestVersion/);
  await fails(() => readBundle(rawZip([["flowplan-plugin.json", manifest]])), 400, /Einstiegsseite/);
  // Twelve files of 1 MB each: more than 10 MB unpacked.
  const many = Array.from({ length: 11 }, (_, i) => [`part${i}.js`, Buffer.alloc(1024 * 1024 - 1, 97)] satisfies [string, Buffer]);
  await fails(() => readBundle(rawZip([...base, ...many])), 413);
});

test("who may upload: owners and groups with “Flowlets erstellen”, never viewers", async () => {
  assert.equal(await flowlets.canCreateFlowlets(owner, wid), true);
  assert.equal(await flowlets.canCreateFlowlets(creator, wid), false);
  await fails(() => upload(creator, exampleFiles()), 403);
  const group = id();
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, wid, "Builders");
  await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, creator.id);
  await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, viewer.id);
  await fails(() => command(editor, { action: "group.rights", groupId: group, rights: ["flowlets.create"] }), 403);
  await fails(() => command(owner, { action: "group.rights", groupId: group, rights: ["everything"] }), 400);
  await command(owner, { action: "group.rights", groupId: group, rights: ["flowlets.create"] });
  assert.equal(await flowlets.canCreateFlowlets(creator, wid), true);
  assert.equal(await flowlets.canCreateFlowlets(viewer, wid), false, "a viewer never uploads, whatever the group");
  assert.equal(await flowlets.canCreateFlowlets({ ...creator, apiScope: "read" }, wid), false);
  const made = await upload(creator, withManifest({ name: "Creator's" }));
  assert.equal(made.created, true);
  // The creator manages their own, not the owner's.
  const owners = await upload(owner, withManifest({ name: "Owner's" }));
  const second = await upload(owner, withManifest({ name: "Owner's", version: "1.0.1" }), owners.id);
  await fails(() => command(creator, { action: "flowlet.activate", pluginId: owners.id, hash: second.hash }), 403);
  await fails(() => command(editor, { action: "flowlet.activate", pluginId: owners.id, hash: second.hash }), 403);
  await fails(() => upload(viewer, exampleFiles()), 403);
  await command(owner, { action: "plugin.delete", pluginId: made.id });
  await command(owner, { action: "plugin.delete", pluginId: owners.id });
});

// The example, uploaded and bound to the database.
const uploaded = await upload(owner, exampleFiles());
const pluginId = uploaded.id;
const binding = { database: db, properties: { title: "title", done: "done", due: "due" } };
const records = (who: Identity, op: string, extra: Pick<RecordsInput, "values" | "query" | "recordId"> = {}) =>
  flowlets.flowletRecords(who, { pluginId, pageId: doc, source: "tasks", binding, op, ...extra });
const queryRecords = async (who: Identity, extra: Parameters<typeof records>[2] = {}) => {
  const result = await records(who, "query", extra);
  assert.ok("records" in result);
  return result;
};

test("the served files: an opaque origin, nothing from elsewhere, framed by the app only", async () => {
  const response = await get(`/ext/${pluginId}/${uploaded.hash}/index.html`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  const policy = response.headers.get("content-security-policy")!;
  const own = `https://app.example.org/ext/${pluginId}/${uploaded.hash}/`;
  const directives = new Map(policy.split(/;\s*/).map((d) => [d.split(" ")[0], d.split(" ").slice(1).join(" ")]));
  assert.equal(directives.get("sandbox"), "allow-scripts", "an opaque origin: no cookies or storage of the app");
  assert.ok(!/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/.test(policy));
  assert.equal(directives.get("default-src"), "'none'");
  assert.equal(directives.get("script-src"), `${own} https://app.example.org/ext/sdk/1/`);
  assert.equal(directives.get("style-src"), `${own} https://app.example.org/ext/sdk/1/`);
  assert.ok(!/unsafe-inline|unsafe-eval|'self'|\*/.test(directives.get("script-src")!));
  assert.equal(directives.get("connect-src"), "'none'");
  assert.equal(directives.get("form-action"), "'none'");
  assert.equal(directives.get("base-uri"), "'none'");
  assert.equal(directives.get("frame-ancestors"), "'self'");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("set-cookie"), null);
  // Behind a reverse proxy: the origin the browser used.
  const proxied = await get(`/ext/${pluginId}/${uploaded.hash}/app.js`, { "x-forwarded-proto": "https", "x-forwarded-host": "flow.example.net" });
  assert.match(proxied.headers.get("content-security-policy")!, /script-src https:\/\/flow\.example\.net\/ext\//);
  assert.equal(proxied.headers.get("content-type"), "text/javascript; charset=utf-8");
  // Into a frame only, never opened as a page of its own in a tab.
  assert.equal((await get(`/ext/${pluginId}/${uploaded.hash}/index.html`, { "sec-fetch-dest": "document" })).status, 404);
  assert.equal((await get(`/ext/${pluginId}/${uploaded.hash}/index.html`, { "sec-fetch-dest": "iframe" })).status, 200);
  assert.equal((await get(`/ext/${pluginId}/${uploaded.hash}/app.js`, { "sec-fetch-dest": "script" })).status, 200);
  // The SDK, with a policy of its own.
  const sdk = await get("/ext/sdk/1/flowlet.js");
  assert.equal(sdk.status, 200);
  assert.match(await sdk.text(), /flowplan-plugin\/2/);
  assert.match(sdk.headers.get("content-security-policy")!, /sandbox allow-scripts/);
  // Nothing else.
  for (const path of [
    `/ext/${pluginId}/${uploaded.hash}/missing.js`,
    `/ext/${pluginId}/${uploaded.hash}/../../api/me`,
    `/ext/${pluginId}/${"0".repeat(64)}/index.html`,
    `/ext/${id()}/${uploaded.hash}/index.html`,
    `/ext/${pluginId}/${uploaded.hash}/flowplan-plugin.exe`,
    "/ext/sdk/2/flowlet.js",
  ])
    assert.equal((await get(path)).status, 404, path);
});

test("the served files: switched off, blocked, an inactive version or Flowlets off – nothing loads", async () => {
  const path = `/ext/${pluginId}/${uploaded.hash}/index.html`;
  await command(owner, { action: "plugin.update", pluginId, enabled: false });
  assert.equal((await get(path)).status, 404);
  await command(owner, { action: "plugin.update", pluginId, enabled: true });
  await flowlets.blockFlowlet(owner, { pluginId, blocked: true });
  assert.equal((await get(path)).status, 404);
  assert.equal((await plugins.pluginsForPage(editor, doc)).plugins.some((p) => p.id === pluginId), false);
  await flowlets.blockFlowlet(owner, { pluginId, blocked: false });
  process.env.FLOWLETS = "off";
  assert.equal((await get(path)).status, 404);
  await fails(() => upload(owner, exampleFiles()), 403);
  delete process.env.FLOWLETS;
  await saveInstanceSettings({ flowlets: false });
  assert.equal((await get(path)).status, 404);
  await saveInstanceSettings({ flowlets: true });
  assert.equal((await get(path)).status, 200);
  // Administrators only.
  await fails(() => command(owner, { action: "admin.flowlet.block", pluginId, blocked: true }), 403);
});

test("approval: nothing runs before it, it is stored per version, wider grants ask again", async () => {
  const view = (await plugins.pluginsForPage(editor, doc)).plugins.find((p) => p.id === pluginId)!;
  assert.equal(view.kind, "bundle");
  assert.equal(view.blocks[0].entry, `/ext/${pluginId}/${uploaded.hash}/index.html`);
  assert.ok("consent" in view);
  assert.equal(view.consent.approved, null);
  await fails(() => queryRecords(editor), 403, /Freigabe/);
  // Viewers cannot approve; editors of the page can.
  await fails(() => command(viewer, { action: "flowlet.approve", pluginId, hash: uploaded.hash, pageId: doc }), 403);
  await command(editor, { action: "flowlet.approve", pluginId, hash: uploaded.hash, pageId: doc });
  assert.equal((await queryRecords(editor)).records.length > 0, true);
  // A new version asking for the same: approved by the earlier approval.
  const same = await upload(owner, withManifest({ version: "1.0.1" }), pluginId);
  await command(owner, { action: "flowlet.activate", pluginId, hash: same.hash });
  const sameState = await flowlets.consentState(pluginId, same.hash, manifestLib.flowletManifestSchema.parse({ ...exampleManifest, version: "1.0.1" }));
  assert.deepEqual(sameState.approved, ["records.create", "records.read", "records.subscribe", "records.update", "snapshot"]);
  // One asking for more: waits, and the records stay closed until then.
  const widerManifest = { ...exampleManifest, version: "1.1.0", grants: [...exampleManifest.grants, "page.read"] };
  const wider = await upload(owner, withManifest(widerManifest), pluginId);
  await command(owner, { action: "flowlet.activate", pluginId, hash: wider.hash });
  const state = await flowlets.consentState(pluginId, wider.hash, manifestLib.flowletManifestSchema.parse(widerManifest));
  assert.equal(state.approved, null);
  assert.deepEqual(state.wider, ["page.read"]);
  await fails(() => queryRecords(editor), 403, /Freigabe/);
  await fails(() => command(editor, { action: "flowlet.approve", pluginId, hash: uploaded.hash, pageId: doc }), 409, /nicht mehr aktiv/);
  await command(editor, { action: "flowlet.approve", pluginId, hash: wider.hash, pageId: doc });
  assert.ok((await queryRecords(editor)).records.length > 0);
  // The optional grant only when chosen.
  const selfManifest = { ...widerManifest, version: "1.2.0", grants: [...widerManifest.grants, "user.self"] };
  const self = await upload(owner, withManifest(selfManifest), pluginId);
  await command(owner, { action: "flowlet.activate", pluginId, hash: self.hash });
  const selfState = await flowlets.consentState(pluginId, self.hash, manifestLib.flowletManifestSchema.parse(selfManifest));
  assert.ok(selfState.approved && !selfState.approved.includes("user.self"), "an optional grant never carries over unchosen");
  assert.equal("user" in (await flowlets.flowletContext(editor, { pluginId, pageId: doc })), false);
  assert.deepEqual((await flowlets.flowletContext(editor, { pluginId, pageId: doc })).page, { id: doc, title: "Seite mit Flowlet" });
  await command(editor, { action: "flowlet.approve", pluginId, hash: self.hash, pageId: doc, optional: ["user.self"] });
  assert.deepEqual((await flowlets.flowletContext(editor, { pluginId, pageId: doc })).user, { id: editor.id, name: editor.name });
  // Back to the example for the next tests.
  await command(owner, { action: "flowlet.activate", pluginId, hash: uploaded.hash });
});

test("records: the reader's rights – hidden records and properties never leave", async () => {
  const mapped = { ...binding, properties: { ...binding.properties, title: "salary" } };
  // The owner sees everything; the editor neither the private record nor the salary.
  const mine = await queryRecords(owner);
  assert.deepEqual(mine.records.map((r: { id: string }) => r.id).sort(), [rowA, rowB, rowPrivate].sort());
  const theirs = await queryRecords(editor);
  assert.deepEqual(theirs.records.map((r: { id: string }) => r.id).sort(), [rowA, rowB].sort());
  assert.ok(!JSON.stringify(theirs).includes("secret"));
  assert.ok(!JSON.stringify(theirs).includes("Owner only"));
  // A binding to a property the reader cannot see: left out, as if unmapped.
  const hidden = await flowlets.flowletRecords(editor, { pluginId, pageId: doc, source: "tasks", binding: mapped, op: "query" });
  assert.ok(!JSON.stringify(hidden).includes("secret"));
  assert.ok("records" in hidden);
  assert.ok(hidden.records.every((r) => !("title" in r.values)));
  // …and cannot be filtered or sorted by.
  await fails(() => flowlets.flowletRecords(editor, { pluginId, pageId: doc, source: "tasks", binding: mapped, op: "query", query: { filter: { rules: [{ property: "title", op: "eq", value: "secret" }] } } }), 400);
  await fails(() => flowlets.flowletRecords(editor, { pluginId, pageId: doc, source: "tasks", binding: mapped, op: "query", query: { sort: [{ property: "title" }] } }), 400);
  // The private record cannot be changed either (nor its existence told).
  await fails(() => records(editor, "update", { recordId: rowPrivate, values: { done: true } }), 404);
  // Filters and paging on what the reader sees.
  const open = await queryRecords(editor, { query: { filter: { rules: [{ property: "done", op: "unchecked" }] } } });
  assert.deepEqual(open.records.map((r: { id: string }) => r.id), [rowA]);
  assert.deepEqual(open.records[0].values, { title: "Open task", done: false, due: null });
  const paged = await queryRecords(owner, { query: { limit: 1, sort: [{ property: "title", direction: "asc" }] } });
  assert.equal(paged.records.length, 1);
  assert.equal(paged.cursor, "1");
  assert.equal(paged.total, 3);
  // A database of another workspace, or the reader's own lack of access.
  const otherOwner = await person("fl-other");
  const otherWid = await createWorkspace(otherOwner.id, "Other");
  const otherSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", otherWid))!.id;
  const otherDb = created.parse(await command(otherOwner, { action: "page.create", workspaceId: otherWid, spaceId: otherSpace, title: "Fremd", kind: "database" })).id;
  await fails(() => flowlets.flowletRecords(owner, { pluginId, pageId: doc, source: "tasks", binding: { ...binding, database: otherDb }, op: "query" }), 403);
  const stranger = await person("fl-stranger");
  await fails(() => queryRecords(stranger), 403);
});

test("records: no write without its grant, never delete, viewers read only", async () => {
  // Reads and writes with the approved grants of the example.
  const changed = await records(editor, "update", { recordId: rowA, values: { done: true } });
  assert.ok("record" in changed && changed.record);
  assert.equal(changed.record.values.done, true);
  const made = await records(editor, "create", { values: { title: "From the Flowlet", done: false } });
  assert.ok("record" in made && made.record);
  assert.equal(made.record.values.title, "From the Flowlet");
  // Never delete – not even a way to ask.
  await fails(() => records(owner, "delete", { recordId: rowA }), 400, /löschen können sie nicht/);
  assert.ok(await one("SELECT 1 FROM rows WHERE id=?", rowA));
  // Viewers: the database's own checks refuse writing.
  await fails(() => records(viewer, "update", { recordId: rowA, values: { done: false } }), 403);
  // Only mapped properties, and values of their type.
  await fails(() => records(editor, "update", { recordId: rowA, values: { salary: "x" } }), 400);
  await fails(() => records(editor, "update", { recordId: rowA, values: { done: "yes" } }), 400);
  // A version that may only read.
  const readOnly = { ...exampleManifest, version: "2.0.0", grants: ["records.read"] };
  const ro = await upload(owner, withManifest(readOnly), pluginId);
  await command(owner, { action: "flowlet.activate", pluginId, hash: ro.hash });
  assert.ok((await queryRecords(editor)).records.length);
  await fails(() => records(editor, "update", { recordId: rowA, values: { done: false } }), 403, /records\.update/);
  await fails(() => records(editor, "create", { values: { title: "Nope" } }), 403, /records\.create/);
  // The frame side refuses the same before asking (modules/flowlets/flowlet-protocol.ts).
  const nonce = v1.createNonce();
  const frame = { readOnly: false, grants: ["records.read"], bound: ["tasks"] };
  const message = (m: z.core.$loose["in"]) => protocol.parseFlowletMessage({ protocol: "flowplan-plugin/2", nonce, id: "1", ...m }, nonce)!;
  assert.equal(protocol.flowletPermissionError(message({ type: "records.update", source: "tasks", recordId: rowA, values: { done: true } }), frame), "permission:records.update");
  assert.equal(protocol.flowletPermissionError(message({ type: "records.create", source: "tasks", values: {} }), frame), "permission:records.create");
  assert.equal(protocol.flowletPermissionError(message({ type: "records.subscribe", source: "tasks" }), frame), "permission:records.subscribe");
  assert.equal(protocol.flowletPermissionError(message({ type: "records.query", source: "other" }), frame), "not-bound");
  assert.equal(protocol.flowletPermissionError(message({ type: "state.set", data: 1 }), { ...frame, readOnly: true }), "read-only");
  assert.equal(protocol.parseFlowletMessage({ protocol: "flowplan-plugin/2", nonce, id: "1", type: "records.delete", source: "tasks", recordId: rowA }, nonce), null);
  assert.equal(protocol.parseFlowletMessage({ protocol: "flowplan-plugin/2", nonce: "x".repeat(32), id: "1", type: "state.get" }, nonce), null, "another frame's nonce");
  await command(owner, { action: "flowlet.activate", pluginId, hash: uploaded.hash });
});

test("network: the approved grants intersected with the administrators' list, off with FLOWLETS_NETWORK=off", async () => {
  assert.deepEqual(manifestLib.intersectNetwork(["network:https://a.example.org", "network:https://b.example.org", "records.read"], ["https://a.example.org", "https://c.example.org"], true), ["https://a.example.org"]);
  assert.deepEqual(manifestLib.intersectNetwork(["network:https://a.example.org"], ["https://a.example.org"], false), []);
  const netManifest = { ...exampleManifest, version: "3.0.0", grants: [...exampleManifest.grants, "network:https://api.example.org", "network:https://other.example.org"] };
  const net = await upload(owner, withManifest(netManifest), pluginId);
  await command(owner, { action: "flowlet.activate", pluginId, hash: net.hash });
  const path = `/ext/${pluginId}/${net.hash}/index.html`;
  const connect = async () => /connect-src ([^;]+)/.exec((await get(path)).headers.get("content-security-policy")!)![1];
  await saveInstanceSettings({ flowletNetworkOrigins: ["https://api.example.org", "https://third.example.org"] });
  assert.equal(await connect(), "'none'", "not before the approval");
  await command(editor, { action: "flowlet.approve", pluginId, hash: net.hash, pageId: doc });
  assert.equal(await connect(), "https://api.example.org");
  process.env.FLOWLETS_NETWORK = "off";
  assert.equal(await connect(), "'none'");
  delete process.env.FLOWLETS_NETWORK;
  await saveInstanceSettings({ flowletNetworkOrigins: [] });
  assert.equal(await connect(), "'none'");
  await assert.rejects(saveInstanceSettings({ flowletNetworkOrigins: ["http://insecure.example.org"] }));
  await command(owner, { action: "flowlet.activate", pluginId, hash: uploaded.hash });
});

test("state patches stay inside the block's 64 KB and never touch prototypes", () => {
  assert.deepEqual(protocol.applyStatePatch({ a: 1 }, [{ op: "set", path: ["b"], value: 2 }]), { a: 1, b: 2 });
  assert.deepEqual(protocol.applyStatePatch({ list: [1, 2] }, [{ op: "delete", path: ["list", 0] }]), { list: [2] });
  assert.deepEqual(protocol.applyStatePatch(null, [{ op: "merge", path: ["x"], value: { y: 1 } }]), { x: { y: 1 } });
  assert.equal(protocol.applyStatePatch({}, [{ op: "set", path: ["__proto__", "polluted"], value: true }]), null);
  assert.equal("polluted" in {}, false);
  assert.equal(protocol.applyStatePatch({ list: [] }, [{ op: "set", path: ["list", "x"], value: 1 }]), null);
  assert.equal(protocol.applyStatePatch({}, [{ op: "set", path: ["big"], value: "x".repeat(70 * 1024) }]), null);
  assert.equal(protocol.openableUrl("javascript:alert(1)"), null);
  assert.equal(protocol.openableUrl("data:text/html,x"), null);
  assert.equal(protocol.openableUrl("https://example.org/a"), "https://example.org/a");
});

test("block extensions of protocol v1 keep working next to Flowlets", async () => {
  plugins.setPluginFetcher(async (url) => ({
    url,
    status: 200,
    body: JSON.stringify({ name: "Hello", version: "1.0.0", blocks: [{ type: "counter", label: "Zähler" }], permissions: ["write:block"] }),
  }));
  const registered = await plugins.registerPlugin(owner, { workspaceId: wid, url: "https://plugins.example.org/hello/" });
  const list = (await plugins.pluginsForPage(editor, doc)).plugins;
  const hello = list.find((p) => p.id === registered.id)!;
  assert.equal(hello.kind, "url");
  assert.equal(hello.blocks[0].entry, "https://plugins.example.org/hello/index.html");
  assert.ok(list.some((p) => p.id === pluginId && p.kind === "bundle"));
  const nonce = v1.createNonce();
  const message = v1.parsePluginMessage({ protocol: "flowplan-plugin/1", nonce, id: "1", type: "setData", data: { count: 1 } }, nonce)!;
  assert.equal(message.type, "setData");
  assert.equal(v1.permissionError(message, { readOnly: false, public: false, permissions: ["write:block"] }), null);
  // A v2 message is not a v1 one, and the other way round.
  assert.equal(v1.parsePluginMessage({ protocol: "flowplan-plugin/2", nonce, id: "1", type: "getData" }, nonce), null);
  assert.equal(protocol.parseFlowletMessage({ protocol: "flowplan-plugin/1", nonce, id: "1", type: "state.get" }, nonce), null);
  // The v1 query never reads through a Flowlet, nor publishes it.
  await fails(() => plugins.queryPluginDatabase(owner, { pluginId, pageId: doc, databaseId: db }), 404);
  await fails(() => command(owner, { action: "plugin.update", pluginId, public: true }), 400);
  assert.equal((await publicPluginIds(wid)).has(pluginId), false);
  // Its bindings survive the document's cleaning and storage.
  const { cleanHtml } = await import("../modules/document-model/document-server");
  const bindings = JSON.stringify(binding);
  const html = `<div data-plugin="${pluginId}" data-plugin-type="tasks" data-plugin-label="Task list" data-plugin-data="null" data-plugin-bindings='${bindings}' class="plugin-block">Task list</div>`;
  assert.match(cleanHtml(html), /data-plugin-bindings/);
});

test("deleting a Flowlet removes its versions and approvals", async () => {
  await command(owner, { action: "plugin.delete", pluginId });
  assert.equal(await one("SELECT 1 FROM plugin_versions WHERE plugin_id=?", pluginId), undefined);
  assert.equal(await one("SELECT 1 FROM plugin_consents WHERE plugin_id=?", pluginId), undefined);
  assert.equal((await get(`/ext/${pluginId}/${uploaded.hash}/index.html`)).status, 404);
});

test("actions, events and surfaces of the manifest (#1318)", () => {
  const base = {
    manifestVersion: 2,
    name: "Tasks",
    version: "1.0.0",
    blocks: [{ type: "tasks", label: "Tasks", surfaces: ["page", "dashboard"] }, { type: "plain", label: "Plain" }],
    dataSources: { tasks: { name: "Tasks", properties: { title: { name: "Title", type: "text" }, done: { name: "Done", type: "checkbox" } } } },
    grants: ["records.read", "records.create", "workflow.trigger"],
    actions: { add: { name: "Add", source: "tasks", op: "create", inputs: { what: { name: "What", type: "text", required: true } }, values: { title: { input: "what" }, done: { value: false } } } },
    events: { finished: { name: "Finished", values: { count: { name: "Count", type: "number" } } } },
  };
  const parse = (change: Record<string, unknown>) => manifestLib.flowletManifestSchema.safeParse({ ...base, ...change });
  const ok = parse({});
  assert.ok(ok.success);
  assert.deepEqual([...manifestLib.blockSurfaces(ok.data, "tasks")], ["page", "dashboard"]);
  assert.deepEqual([...manifestLib.blockSurfaces(ok.data, "plain")], ["page", "home"]);
  const add = base.actions.add;
  // An action needs its grant, a known source, known properties and inputs.
  assert.equal(parse({ grants: ["records.read", "workflow.trigger"] }).success, false);
  assert.equal(parse({ actions: { add: { ...add, source: "other" } } }).success, false);
  assert.equal(parse({ actions: { add: { ...add, values: { secret: { value: "x" } } } } }).success, false);
  assert.equal(parse({ actions: { add: { ...add, values: { title: { input: "other" } } } } }).success, false);
  // Never a deletion, never code.
  assert.equal(parse({ actions: { add: { ...add, op: "delete" } } }).success, false);
  assert.equal(parse({ grants: ["records.read", "records.create"] }).success, false, "events need workflow.trigger");
  assert.equal(parse({ blocks: [{ type: "tasks", label: "Tasks", surfaces: ["sidebar"] }] }).success, false);
});
