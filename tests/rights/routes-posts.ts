// Rights matrix, the general handler's writes that are no commands
// (app/api/[...path]/handler.ts, handlePOST and handleDELETE): imports,
// uploads, captures, block extensions, and what looks things up with a body.
import { readdirSync, readFileSync } from "node:fs";
import { ADMIN, OWNER } from "./access-common";
import { EDITORS, EVERYONE } from "./matrix";
import { as, open, owner, workspace, type Content } from "./world";
import { PNG, today } from "./routes-content";
import { gate, mine, READERS, upload, type RouteCase, type Routes } from "./routes-common";
const { id, one, run } = await import("../../lib/db");
const { writeZip } = await import("../../lib/archive");
const { exportTemplate } = await import("../../lib/template-exchange");

// The example task list, approved, bound to the databases of the content.
const files = new Map(["flowplan-plugin.json", ...readdirSync("examples/flowlet-tasks").filter((f) => f !== "flowplan-plugin.json")].map((f) => [f, readFileSync(`examples/flowlet-tasks/${f}`)]));
const { resetFlowletLive } = await import("../../lib/flowlet-live");
const FLOWLET = id();
const RUNNING = "c".repeat(64);
const manifest = {
  ...JSON.parse(files.get("flowplan-plugin.json")!.toString("utf8")),
  events: { done: { name: "Done", values: {} } },
};
manifest.grants = [...manifest.grants, "live", "workflow.trigger"];
await run(
  "INSERT INTO plugins(id,workspace_id,url,origin,manifest,kind,active_version,created_by,created_at,updated_at) VALUES(?,?,?,'',?,'bundle',?,?,1,1)",
  FLOWLET, workspace, `flowlet:${FLOWLET}`, JSON.stringify(manifest), RUNNING, owner.id,
);
await run("INSERT INTO plugin_versions(plugin_id,hash,manifest,created_by,created_at) VALUES(?,?,?,?,1)", FLOWLET, RUNNING, JSON.stringify(manifest), owner.id);
await as(owner, { action: "flowlet.approve", pluginId: FLOWLET, hash: RUNNING, pageId: open.doc });
const records = (more: Record<string, unknown>, title = "title") => ({
  pluginId: FLOWLET, pageId: "[doc]", source: "tasks", binding: { database: "[plan]", properties: { title } }, ...more,
});
const draft = async () => (await one<{ hash: string }>("SELECT hash FROM plugin_versions WHERE plugin_id=? AND draft_by IS NOT NULL", FLOWLET))!.hash;
// Everybody has a draft of their own of the Flowlet; it opens for whoever
// made the Flowlet or owns the workspace.
const ownDraft: RouteCase["before"] = async (_c, me) =>
  void (await run("INSERT INTO plugin_versions(plugin_id,hash,manifest,created_by,created_at,draft_by) VALUES(?,?,?,?,1,?)", FLOWLET, "d".repeat(64), JSON.stringify(manifest), me.id, me.id));
const drafted = { as: OWNER, before: ownDraft };

const edit = (body: RouteCase["body"], more: Partial<RouteCase> = {}): RouteCase => ({ as: EDITORS, body, ...more });
const read = (body: RouteCase["body"], more: Partial<RouteCase> = {}): RouteCase => ({ as: READERS, body, ...more });
const REACHES_OUT = "the valid request asks another server";
const zip = async (entries: Record<string, string>) => new Uint8Array(await writeZip(new Map(Object.entries(entries).map(([name, text]) => [name, Buffer.from(text)]))));
const generation = async (page: string) => (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", page))!.generation;
const into = { workspaceId: "[workspace]", spaceId: "[space]" };
const packed = new Map<string, Uint8Array<ArrayBuffer>>();
const templateOf = async (c: Content) => packed.get(c.template) ?? packed.set(c.template, new Uint8Array((await exportTemplate(owner, workspace, c.template)).zip)).get(c.template)!;
const STICKY = { id: "item1", type: "sticky", x: 0, y: 0, w: 100, h: 100, text: "Idea" };

export const postRoutes: Routes = {
  // Reads with a body, and what the open app reports
  "POST pages/[plan]/matching": [
    read({ filter: { kind: "group", join: "and", rules: [] }, relation: "after" }, { shows: "Shown first" }),
    { name: "by a property of the owner's", as: OWNER, body: { filter: { kind: "group", join: "and", rules: [{ kind: "condition", field: "amount", op: "gt", value: "1" }] } }, refusal: { status: 400, why: "the property is not there for the others" } },
  ],
  // The values themselves, each reason for none: tests/record-value.test.ts.
  "POST record-values": gate(EVERYONE, 200, "null for every value the person may not read", { body: { values: [{ page: "[plan]", row: "[first]", field: "title" }] } }),
  "POST activity": mine({ body: { idle: 0 } }),
  "POST presence": read(async (c) => ({ clientId: "3f2b1c9e-5d47-4a7e-9c11-2f6a8b0d4e21", pageId: c.text, generation: await generation(c.text), sequence: 1, cursor: null })),
  "POST notifications/action": gate(EVERYONE, 404, "a notification of nobody", { body: { action: "read", notificationId: "[doc]" } }),
  "POST home/action": edit({ action: "journal.note", journalId: "[journal]", today, text: "A thought" }),
  "POST command": read({ action: "comment.create", pageId: "[doc]", body: "A thought" }),
  "POST push": mine({ body: { action: "unsubscribe", endpoint: "https://push.example.test/x" } }),
  "POST sessions/end": mine({ body: { others: true } }),
  "POST avatars": gate(EVERYONE, 400, "one's own picture; the file is none", { body: upload({}, "me.png", "no picture", "image/png") }),
  "DELETE avatars": mine(),

  // Workflows
  "POST workflows/[flow]/run": edit({}),
  "POST workflow-runs/[doc]/retry": gate(EVERYONE, 404, "there is no such run", { body: {} }),
  "POST workflow-approvals/[doc]": gate(EVERYONE, 404, "there is no such approval", { body: { decision: "approved" } }),

  // Into a page, a database, a space
  "POST upload": edit(upload({ pageId: "[doc]" }, "new.txt", "text")),
  "POST images/import": gate(EDITORS, 400, REACHES_OUT, { body: { pageId: "[doc]", url: "x" } }),
  "POST capture/preview": edit({ targetId: "[plan]", text: "A thought", today }),
  "POST capture/save": edit({ targetId: "[plan]", text: "A thought", today }),
  "POST capture/undo": { as: OWNER, body: { kind: "record", pageId: "[plan]", rowId: "[first]" } },
  "POST pages/[db]/import-markdown": edit(upload({}, "note.md", "# Imported")),
  "POST pages/[db]/import-sheet": gate(EDITORS, 415, "takes workbooks; one is tried by the cells of tests/sheet-database.test.ts", { body: upload({}, "table.csv", "a,b\n1,2") }),
  "POST import/sheet-database": edit(upload({ spaceId: "[space]" }, "table.csv", "a,b\n1,2")),
  "POST import/tracker": edit(upload(into, "issues.csv", "Summary,Status\nFirst,Open", "text/csv")),
  "POST import/source": edit(async (c) => upload({ ...into, source: "obsidian", dryRun: "1" }, "vault.zip", await zip({ "Vault/Note.md": "# Note" }), "application/zip")(c)),
  "POST import/zip": edit(async (c) => upload(into, "notes.zip", await zip({ "Note.md": "# Note" }), "application/zip")(c)),
  "POST import/source/job": mine({ body: { id: "[doc]", action: "cancel" } }),
  "POST import/slack": [
    mine({ body: { action: "discard", upload: "[doc]" } }),
    gate(OWNER, 410, "the uploaded archive is gone", { name: "into a space", body: { action: "import", upload: "[doc]", ...into } }),
  ],
  "POST import/notion": gate(EDITORS, 400, REACHES_OUT, { body: { action: "list", ...into, token: "x" } }),
  "POST import/bookstack": gate(EDITORS, 400, REACHES_OUT, { body: { action: "list", ...into, url: "x", tokenId: "x", tokenSecret: "x" } }),
  "POST clip": gate(EVERYONE, 400, REACHES_OUT, { body: { url: "x" } }),
  "POST citations/doi": gate(EDITORS, 400, REACHES_OUT, { body: { workspaceId: "[workspace]", doi: "nodoi" } }),
  "POST spaces/[space]/git-export/run": gate(OWNER, 404, "the export is not set up", { body: {} }),
  "POST templates/import": edit(async (c) => upload({ workspaceId: "[workspace]" }, "x.zip", await templateOf(open), "application/zip")(c), { noHidden: "the workspace is the target", noMixed: "one id" }),
  "POST marketplace/check": gate(EVERYONE, 200, "checks the file sent with it", { body: async (c: Content) => upload({}, "x.zip", await templateOf(open), "application/zip")(c) }),
  "POST marketplace/package": { as: OWNER, body: upload({ kind: "document", workspaceId: "[workspace]", id: "[template]", meta: JSON.stringify({ titles: { de: "Vorlage", en: "Template" }, summary: { de: "Vorlage", en: "Template" } }) }, "none.txt", "") },
  "POST marketplace/import": gate(EVERYONE, 400, "the file is no package", { body: upload(into, "x.zip", "no archive") }),

  // Whiteboards
  "POST whiteboards/[board]/templates": edit({ action: "save", name: "Mine", items: [STICKY] }),
  "POST whiteboards/[board]/rack-templates": edit({ action: "save", name: "Mine", device: { name: "Server", units: 1 } }),
  "POST whiteboards/[board]/netbox": gate(EDITORS, 400, REACHES_OUT, { body: {} }),
  "POST whiteboards/[board]/cursor": read({ x: 1, y: 2 }),
  "POST whiteboards/import": [
    edit(upload({ pageId: "[board]" }, "x.excalidraw", JSON.stringify({ type: "excalidraw", elements: [{ id: "a", type: "rectangle", x: 0, y: 0, width: 50, height: 50 }] }))),
    edit(upload(into, "x.excalidraw", JSON.stringify({ type: "excalidraw", elements: [{ id: "a", type: "rectangle", x: 0, y: 0, width: 50, height: 50 }] })), { name: "as a new one" }),
  ],
  "POST notebook-library": edit(upload({ pageId: "[notebook]", name: "Lines" }, "paper.png", new Uint8Array(PNG), "image/png")),
  "POST workspace-fonts": gate(OWNER, 400, "the file is no font", { body: upload({ workspaceId: "[workspace]", name: "x" }, "x.woff2", "no font") }),

  // Block extensions: a frame reads and writes with the rights of the reader
  "POST flowlets/records": [
    read(records({ op: "query" }), { shows: "Shown first", noMixed: "which database a block shows is said by whoever built it" }),
    { ...read(records({ op: "query" }, "remark"), { noMixed: "as above" }), name: "a property of the owner's" },
    edit(records({ op: "update", recordId: "[first]", values: { title: "Changed" } }), { name: "change" }),
    { name: "change a record of the owner's", as: OWNER, body: records({ op: "update", recordId: "[locked]", values: { title: "Changed" } }) },
    edit(records({ op: "create", values: { title: "New" } }), { name: "create" }),
  ],
  "POST flowlets/live": read({  op: "join", pluginId: FLOWLET, pageId: "[doc]", block: "block1", client: "a".repeat(22) }, { before: async () => resetFlowletLive() }),
  "POST flowlets/events": edit({ pluginId: FLOWLET, pageId: "[doc]", event: "done" }),
  "POST flowlets/snapshot": edit({ pluginId: FLOWLET, pageId: "[doc]", blockId: "block1", blockType: "tasks", snapshot: { parts: [{ type: "text", text: "Still" }] } }),
  "POST flowlets": { as: OWNER, body: async (c) => upload({ workspaceId: "[workspace]" }, "x.zip", new Uint8Array(await writeZip(files)), "application/zip")(c), noHidden: "a Flowlet belongs to the workspace", noMixed: "one id" },
  // Without `daily` the marketplace is asked (tests/flowlet-updates.test.ts).
  "POST flowlets/updates": { as: OWNER, body: { workspaceId: "[workspace]", daily: true }, noHidden: "a switch of the workspace", noMixed: "one id" },
  "POST flowlets/drafts": { as: OWNER, body: { pluginId: FLOWLET, files: [...files].map(([path, data]) => ({ path, base64: data.toString("base64") })), expect: null }, noHidden: "a Flowlet belongs to the workspace", noMixed: "one id" },
  "POST flowlets/drafts/new": { as: OWNER, body: { workspaceId: "[workspace]", name: "Mine" }, noHidden: "a Flowlet belongs to the workspace", noMixed: "one id" },
  "POST flowlets/drafts/preview": { ...drafted, body: async () => ({ pluginId: FLOWLET, hash: await draft() }), noHidden: "a Flowlet belongs to the workspace", noMixed: "one id" },
  "POST flowlets/drafts/records": { ...drafted, body: async (c) => ({ pluginId: FLOWLET, hash: await draft(), source: "tasks", binding: { database: c.plan, properties: { title: "title" } } }), noMixed: "one id" },
  "POST flowlets/drafts/publish": gate(OWNER, 404, "nobody has a draft; publishing one is tried by tests/flowlet-editor.test.ts", { body: { pluginId: FLOWLET, hash: "d".repeat(64), version: "1.0.1", expect: "d".repeat(64) } }),
  "POST flowlets/drafts/delete": gate(EVERYONE, 200, "everybody drops the draft of their own alone", { before: ownDraft, body: { pluginId: FLOWLET } }),
  "POST plugins": gate(OWNER, 400, REACHES_OUT, { body: { workspaceId: "[workspace]", url: "http://x" } }),

  // Webhooks and domains
  "POST webhooks": gate(OWNER, 400, "the address of a webhook is looked up", { body: { workspaceId: "[workspace]", url: "http://127.0.0.1/", events: ["page.created"] } }),
  "POST webhooks/update": gate(OWNER, 404, "there is no such webhook", { body: { workspaceId: "[workspace]", id: "x", events: ["page.created"] } }),
  "POST webhooks/test": gate(OWNER, 404, "there is no such webhook", { body: { workspaceId: "[workspace]", id: "x" } }),
  "POST domains/verify": gate([], 403, "own domains are switched off", { body: { pageId: "[site]" } }),

  // Settings → Instance
  "POST admin/mail-test": gate(ADMIN, 400, "a valid request sends a mail", { body: {} }),
  "POST admin/markdown-export": { as: ADMIN, body: { pageIds: [] }, noHidden: "administrators choose among all pages", noMixed: "one id" },
};
