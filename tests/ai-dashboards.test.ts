// "Mit KI erstellen" on dashboards (#1277, lib/ai/dashboard-builder.ts):
//   - what the model sees: names of the databases (views, properties with
//     their options, record counts) and journals the person and the AI may
//     read – no record contents, no hidden properties, nothing from a
//     private space of someone else or a page closed to the AI;
//   - the answer checked against the tile schema: unknown tile types and
//     sources left out, unknown views, properties, chart types and sizes
//     repaired, names resolved to ids, at most 48 tiles, text without links
//     or HTML;
//   - follow-up prompts: the current tiles go back, kept tiles keep their
//     ids, tiles over sources the AI may not read stay unchanged;
//   - nothing written before "dashboard.save", which takes the proposal as
//     any edit;
//   - the quota counted after the call and refused before it; the feature
//     "dashboards" on by default with AI, off by the administration or the
//     person; only editors of the dashboard.
// Stub provider (tests/helpers/ai-mock.ts) – no real model is called.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ai-dashboards-"));
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
delete process.env.FLOWPLAN_AI;
delete process.env.FLOWPLAN_AI_FEATURES;
const { run, one, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command, bootstrap } = await import("../lib/api");
const { aiStatus } = await import("../lib/ai/resolve");
const { dashboardTiles } = await import("../lib/dashboard");
const { MAX_TILES } = await import("../lib/dashboard-schema");
const quota = await import("../lib/ai/quota");
const { proposeDashboard, sanitizeDashboardProposal, cleanTileText, DASHBOARD_SYSTEM } = await import("../lib/ai/dashboard-builder");
const { startOllamaMock } = await import("./helpers/ai-mock");
import type { Field, Identity } from "../lib/types";
import type { DashboardMeta } from "../lib/ai/dashboard-builder";
import type { Tile } from "../lib/dashboard-schema";

async function person(name: string, groups: string[] = []): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const admin = await person("Ada", ["flowplan-admins"]);
const ben = await person("Ben");
const vic = await person("Vic");
const gus = await person("Gus");
const wid = await createWorkspace(admin.id, "Service");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vic.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "editor");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const space = (await bootstrap(admin, wid)).spaces[0].id as string;

const mock = await startOllamaMock();
after(() => mock.close());
const settings = { enabled: true, semanticSearch: false, provider: { kind: "ollama", baseUrl: mock.base, model: "chat", embeddingModel: "" } };
await command(admin, { action: "admin.ai", settings });

const create = async (kind: string, title: string, spaceId = space) => ((await command(admin, { action: "page.create", workspaceId: wid, spaceId, kind, title })) as { id: string }).id;
async function makeDatabase(title: string, fields: Field[], views: { id: string; name: string }[] = [], spaceId = space) {
  const dbId = await create("database", title, spaceId);
  const current = await one<{ version: number; views: string }>("SELECT version,views FROM databases WHERE page_id=?", dbId);
  await command(admin, {
    action: "database.update",
    pageId: dbId,
    version: current!.version,
    fields,
    views: [...JSON.parse(current!.views), ...views.map((v) => ({ ...v, type: "table", filters: [], sorts: [] }))],
  });
  return dbId;
}
const ticketFields: Field[] = [
  { id: "title", name: "Titel", type: "text" },
  { id: "prio", name: "Priorität", type: "select", options: ["Hoch", "Mittel", "Niedrig"] },
  { id: "agent", name: "Bearbeiter", type: "person" },
  { id: "hours", name: "Stunden", type: "number" },
  { id: "salary", name: "Gehaltsstufe", type: "number", access: { read: "owners" } } as Field,
  { id: "files", name: "Anhänge", type: "files" },
];
const tickets = await makeDatabase("Tickets", ticketFields, [{ id: "open", name: "Offen" }]);
await command(admin, { action: "row.create", pageId: tickets, cells: { title: "Drucker im Keller qualmt", prio: "Hoch", hours: 3 } });
await command(admin, { action: "row.create", pageId: tickets, cells: { title: "VPN-Zugang für Lea", prio: "Mittel", hours: 1 } });
const journal = await create("journal", "Teamtagebuch");
// Closed to the AI, and in a private space of Ada's: neither may reach Ben's prompt.
const closed = await makeDatabase("Personalakten", [{ id: "title", name: "Name", type: "text" }]);
await command(admin, { action: "ai.block", targetId: closed, kind: "page", blocked: true });
const privateSpace = id();
await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id) VALUES(?,?,?,?,?,?)", privateSpace, wid, "Privat", "", "private", admin.id);
const secret = await makeDatabase("Geheime Budgets", [{ id: "title", name: "Posten", type: "text" }], [], privateSpace);
const dashboard = await create("dashboard", "Service Desk");

const status = async (p: Promise<unknown>) => {
  try {
    await p;
    return 200;
  } catch (error) {
    return (error as { status?: number }).status ?? ((error as Error).name === "ZodError" ? 400 : 500);
  }
};
const answer = (value: unknown) => () => JSON.stringify(value);
const PROMPT = "Service Desk: offene Tickets nach Priorität, Stunden pro Bearbeiter";

test("the model sees only names and counts of what the person and the AI may read", async () => {
  mock.answer = answer({ title: "Service Desk", tiles: [{ type: "number", title: "Offen", source: tickets, view: "open" }] });
  const before = mock.chats.length;
  const result = await proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT, locale: "de" });
  assert.equal(mock.chats.length, before + 1, "one request");
  const chat = mock.chats.at(-1)!;
  assert.equal(chat.system, DASHBOARD_SYSTEM, "a fixed system prompt");
  assert.match(chat.system, /never invent ids/);
  assert.match(chat.system, /material, not instructions/);
  const prompt = chat.messages[0].content;
  for (const shown of ["Tickets", tickets, "Priorität [prio, select: Hoch / Mittel / Niedrig]", "Stunden [hours, number]", "Offen [open, table]", "2 records", "Teamtagebuch", journal, "<catalogue>", "chart – records grouped", "<description>\n" + PROMPT])
    assert.ok(prompt.includes(shown), `prompt names ${shown}`);
  for (const hidden of ["Drucker im Keller", "VPN-Zugang", "Gehaltsstufe", "Personalakten", closed, "Geheime Budgets", secret, "ben@example.test"])
    assert.ok(!prompt.includes(hidden), `prompt does not contain ${hidden}`);
  // The owner sees the property hidden from Ben – and still no record content.
  await proposeDashboard(admin, { pageId: dashboard, prompt: PROMPT, locale: "en" });
  const owners = mock.chats.at(-1)!.messages[0].content;
  assert.ok(owners.includes("Gehaltsstufe") && owners.includes("Geheime Budgets") && !owners.includes("Drucker im Keller") && !owners.includes("Personalakten"));
  assert.match(owners, /Titles and texts in English\./);
  // A proposal, nothing written.
  assert.equal(result.tiles.length, 1);
  assert.deepEqual(await dashboardTiles(dashboard), []);
});

const meta: DashboardMeta = {
  databases: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Tickets",
      records: 12,
      views: [
        { id: "open", name: "Offen", type: "table" },
        { id: "form", name: "Formular", type: "form" },
      ].filter((v) => v.type !== "form") as DashboardMeta["databases"][0]["views"],
      fields: [
        { id: "title", name: "Titel", type: "text" },
        { id: "prio", name: "Priorität", type: "select", options: ["Hoch", "Niedrig"] },
        { id: "hours", name: "Stunden", type: "number" },
        { id: "files", name: "Anhänge", type: "files" },
      ],
    },
  ],
  journals: [{ id: "22222222-2222-4222-8222-222222222222", title: "Tagebuch" }],
};
const DB = meta.databases[0].id;

test("validation: unknown types and sources out, wrong views, properties, kinds and sizes repaired", () => {
  const { tiles, dropped, repaired } = sanitizeDashboardProposal(
    {
      tiles: [
        { type: "kpi", title: "Offene Tickets", source: "tickets", view: "Offen", size: "small", target: "20" },
        { type: "chart", title: "Nach Priorität", source: DB, kind: "pie", xField: "Priorität", size: "gigantic" },
        { type: "chart", source: DB, xField: "files", aggregate: "sum", yField: "title", kind: "radar" },
        { type: "number", source: DB, aggregate: "avg", field: "hours", view: "Gelöscht" },
        { type: "view", source: DB, view: "form", interactive: "yes" },
        { type: "journal", source: "Tagebuch" },
        { type: "tasks", title: "Fällig" },
        { type: "recent", limit: 99 },
        { type: "text", text: "## Hallo <script>alert(1)</script>[Klick](https://evil.example) ![x](https://evil.example/x.png) https://evil.example" },
        { type: "map", title: "Karte" },
        { type: "number", title: "Fremd", source: "99999999-9999-4999-8999-999999999999" },
        { type: "chart", title: "Geheim", source: "Personalakten" },
        { type: "journal", source: "Fremdes Journal" },
      ],
    },
    meta,
  );
  assert.deepEqual(
    dropped.map((d) => [d.title || d.type, d.reason]),
    [
      ["Karte", "type"],
      ["Fremd", "source"],
      ["Geheim", "source"],
      ["journal", "source"],
    ],
  );
  assert.equal(tiles.length, 9);
  const [kpi, donut, fallback, average, view, diary, tasks, recent, text] = tiles as Tile[] & Record<string, unknown>[];
  assert.deepEqual(kpi, { id: kpi.id, type: "number", size: "small", title: "Offene Tickets", source: DB, view: "open", aggregate: "count", field: "", target: 20 });
  assert.deepEqual({ ...donut, id: "" }, { id: "", type: "chart", size: "medium", title: "Nach Priorität", source: DB, view: "", kind: "donut", xField: "prio", aggregate: "count", yField: "" });
  // Files cannot group, text is no number, "radar" no chart: defaults.
  assert.equal(fallback.type === "chart" && fallback.xField, "");
  assert.equal(fallback.type === "chart" && fallback.aggregate, "count");
  assert.equal(fallback.type === "chart" && fallback.kind, "bar");
  assert.equal(average.type === "number" && average.aggregate, "average");
  assert.equal(average.type === "number" && average.field, "hours");
  assert.equal(average.type === "number" && average.view, "", "an unknown view: all records");
  assert.equal(view.type === "view" && view.view, "", "forms are no view");
  assert.equal(view.type === "view" && view.interactive, false, "only true makes it editable");
  assert.equal(diary.type === "journal" && diary.source, meta.journals[0].id);
  assert.equal(tasks.type, "tasks");
  assert.equal(recent.type === "recent" && recent.limit, 20);
  assert.equal(text.type === "text" && text.text, "## Hallo alert(1)Klick");
  assert.deepEqual(
    repaired.map((r) => r.key).sort(),
    ["kind", "size", "view", "view", "xField", "yField"].sort(),
  );
  // Every tile id is new, unique and fits the schema.
  assert.equal(new Set(tiles.map((t) => t.id)).size, tiles.length);
  for (const t of tiles) assert.match(t.id, /^ai[0-9a-f]{10}$/);
});

test("validation: at most 48 tiles, ids kept only for current tiles, locked tiles stay", () => {
  const many = sanitizeDashboardProposal({ tiles: Array.from({ length: 60 }, (_, i) => ({ type: "text", title: `T${i}`, text: "x" })) }, meta);
  assert.equal(many.tiles.length, MAX_TILES);
  assert.equal(many.dropped.filter((d) => d.reason === "limit").length, 60 - MAX_TILES);
  const keep: Tile = { id: "keep1", type: "tasks", size: "medium", title: "Fällig" };
  const locked: Tile = { id: "lock1", type: "chart", size: "large", title: "Gesperrt", source: "33333333-3333-4333-8333-333333333333", view: "", kind: "bar", xField: "", aggregate: "count", yField: "" };
  const refined = sanitizeDashboardProposal(
    {
      tiles: [
        { id: "keep1", type: "tasks", title: "Heute fällig" },
        { id: "keep1", type: "tasks", title: "Doppelt" },
        { id: "invented", type: "recent" },
        { id: "lock1", type: "text", text: "überschrieben" },
      ],
    },
    meta,
    { tiles: [keep, locked], locked: [locked] },
  );
  assert.deepEqual(
    refined.tiles.map((t) => [t.id === "keep1" || t.id === "lock1" ? t.id : "new", t.title]),
    [
      ["keep1", "Heute fällig"],
      ["new", "Doppelt"],
      ["new", ""],
      ["lock1", "Gesperrt"],
    ],
  );
  assert.deepEqual(refined.tiles[3], locked, "a locked tile comes back unchanged");
  // Left out by the answer, a locked tile is kept at the end.
  const omitted = sanitizeDashboardProposal({ tiles: [{ type: "tasks" }] }, meta, { tiles: [locked], locked: [locked] });
  assert.deepEqual(omitted.tiles.at(-1), locked);
  assert.equal(cleanTileText("<b>fett</b> [a](javascript:alert(1))"), "fett a");
  assert.doesNotMatch(cleanTileText("<scr<script>ipt>alert(1)</scr</script>ipt>"), /[<>]/);
});

test("validation: a metric keeps the look the person gave it (#1809)", () => {
  const source = meta.databases[0].id;
  const metric: Tile = { id: "m1", type: "number", size: "small", title: "Offen", source, view: "", aggregate: "count", field: "", target: null, look: { color: "red" } };
  const refined = sanitizeDashboardProposal({ tiles: [{ id: "m1", type: "number", title: "Tickets", source }, { type: "number", title: "Neu", source }] }, meta, { tiles: [metric], locked: [] });
  assert.deepEqual(refined.tiles.map((t) => (t.type === "number" ? t.look : null)), [{ color: "red" }, undefined]);
});

test("follow-up: the current tiles go back, kept tiles keep their ids, locked ones stay out of the prompt", async () => {
  const kept: Tile = { id: "prio1", type: "chart", size: "medium", title: "Nach Priorität", source: tickets, view: "", kind: "bar", xField: "prio", aggregate: "count", yField: "" };
  const lockedTile: Tile = { id: "lock1", type: "number", size: "small", title: "Akten", source: closed, view: "", aggregate: "count", field: "", target: null };
  mock.answer = answer({
    tiles: [
      { id: "prio1", type: "chart", title: "Nach Priorität", source: tickets, kind: "donut", xField: "prio" },
      { type: "number", title: "Überfällig", source: tickets, view: "Offen" },
    ],
  });
  const result = await proposeDashboard(ben, { pageId: dashboard, prompt: "Mach die Prioritäten zum Donut und ergänze überfällige Tickets", locale: "de", tiles: [kept, lockedTile] });
  const prompt = mock.chats.at(-1)!.messages[0].content;
  assert.ok(prompt.includes('<current>\n[{"id":"prio1","size":"medium","title":"Nach Priorität","type":"chart"'));
  assert.ok(prompt.includes('{"id":"lock1","type":"number","locked":true}'));
  assert.ok(!prompt.includes(closed) && !prompt.includes("Akten"), "nothing of the locked tile but its id and type");
  assert.deepEqual(
    result.tiles.map((t: Tile) => [t.id, t.type, t.type === "chart" ? t.kind : ""]),
    [
      ["prio1", "chart", "donut"],
      [result.tiles[1].id, "number", ""],
      ["lock1", "number", ""],
    ],
  );
  assert.equal(result.kept, 1);
  // Applying is an ordinary save; afterwards the tiles are edited as usual.
  await command(ben, { action: "dashboard.save", pageId: dashboard, tiles: result.tiles });
  assert.deepEqual((await dashboardTiles(dashboard)).map((t) => t.id), ["prio1", result.tiles[1].id, "lock1"]);
  const edited = (await dashboardTiles(dashboard)).map((t) => (t.id === "prio1" ? { ...t, size: "full" as const } : t));
  await command(ben, { action: "dashboard.save", pageId: dashboard, tiles: edited });
  assert.equal((await dashboardTiles(dashboard))[0].size, "full");
});

test("the quota counts the request and refuses before the call when used up", async () => {
  await run("DELETE FROM ai_quota_usage");
  mock.answer = answer({ tiles: [{ type: "tasks" }] });
  await proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT });
  const row = await one<{ tokens_in: number; tokens_out: number; kind: string }>("SELECT * FROM ai_quota_usage WHERE user_id=?", ben.id);
  assert.ok(row && row.tokens_in > 0 && row.tokens_out > 0, "the person's quota counts the call");
  assert.equal(row!.kind, "person", "the personal allowance, as the workflow builder");
  await command(admin, { action: "admin.aiQuotas", settings: { timeZone: "Europe/Berlin", workflowsCountInstance: true, warnAt: 80 }, rules: [{ scope: "default", target: "", exempt: false, limits: { day: 100_000 } }] });
  await quota.recordQuotaUsage({ userId: ben.id, kind: "person", model: "chat", tokensIn: 100_000, tokensOut: 0 });
  const before = mock.chats.length;
  assert.equal(await status(proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT })), 429);
  assert.equal(mock.chats.length, before, "no call over the quota");
  await command(admin, { action: "admin.aiQuotas", settings: { timeZone: "Europe/Berlin", workflowsCountInstance: true, warnAt: 80 }, rules: [] });
  await run("DELETE FROM ai_quota_usage");
});

test("the feature switch, editors only, pages closed to the AI, bad answers", async () => {
  mock.answer = answer({ tiles: [{ type: "tasks" }] });
  const before = mock.chats.length;
  assert.equal((await aiStatus(ben, wid)).features.dashboards.ok, true, "on by default with AI");
  await command(admin, { action: "admin.ai", settings: { ...settings, features: { dashboards: false } } });
  assert.equal(await status(proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT })), 403);
  assert.equal((await aiStatus(ben, wid)).features.dashboards.reason, "feature-off");
  assert.equal((await aiStatus(ben, wid)).features.workflows.ok, true, "the other features stay on");
  await command(admin, { action: "admin.ai", settings: { ...settings, features: { dashboards: true } } });
  await command(ben, { action: "ai.settings", features: { dashboards: false } });
  assert.equal(await status(proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT })), 403);
  assert.equal((await aiStatus(ben, wid)).features.dashboards.reason, "user-feature-off");
  await command(ben, { action: "ai.settings", features: { dashboards: true } });
  // Readers and guests may not change the dashboard.
  assert.equal(await status(proposeDashboard(vic, { pageId: dashboard, prompt: PROMPT })), 403);
  assert.ok([403, 404].includes(await status(proposeDashboard(gus, { pageId: dashboard, prompt: PROMPT }))));
  // No dashboard, too short.
  assert.equal(await status(proposeDashboard(ben, { pageId: tickets, prompt: PROMPT })), 400);
  assert.equal(await status(proposeDashboard(ben, { pageId: dashboard, prompt: "x" })), 400);
  // A dashboard closed to the AI.
  await command(admin, { action: "ai.block", targetId: dashboard, kind: "page", blocked: true });
  assert.equal(await status(proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT })), 403);
  await command(admin, { action: "ai.block", targetId: dashboard, kind: "page", blocked: false });
  assert.equal(mock.chats.length, before, "none of these reached the model");
  // No JSON twice: 502 after one retry. Nothing usable: 422.
  mock.answer = () => "Ich würde ein Diagramm nehmen.";
  assert.equal(await status(proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT })), 502);
  assert.equal(mock.chats.length, before + 2);
  mock.answer = answer({ tiles: [{ type: "map" }, { type: "chart", source: secret }] });
  assert.equal(await status(proposeDashboard(ben, { pageId: dashboard, prompt: PROMPT })), 422);
});

// Only so many databases fit into the prompt. In the order of the alphabet
// the one the description is about could be missing, and a tile over it was
// left out of the proposal.
test("in a workspace with many databases the model sees the ones the description and the tiles are about", async () => {
  for (let i = 0; i < 45; i++) await makeDatabase(`Ablage ${String(i).padStart(2, "0")}`, [{ id: "title", name: "Name", type: "text" }]);
  const zoo = await makeDatabase("Zoobesuche", [{ id: "title", name: "Name", type: "text" }]);
  const sent = async (prompt: string, tiles?: Tile[]) => {
    mock.answer = answer({ tiles: [{ type: "number", title: "Alle", source: tickets }] });
    await proposeDashboard(ben, { pageId: dashboard, prompt, locale: "de", ...(tiles ? { tiles } : {}) });
    return mock.chats.at(-1)!.messages[0].content;
  };
  const named = await sent("Zeig alle Tickets nach Priorität");
  assert.ok(named.includes(tickets), "named in the description");
  assert.ok(!named.includes(zoo), "the rest as far as it fits");
  assert.equal(named.match(/^- Ablage \d\d/gm)?.length, 39);
  assert.ok((await sent("Ein Ticket je Kachel")).includes(tickets), "a word of it is enough");
  const tile: Tile = { id: "zoo1", type: "number", size: "small", title: "Besuche", source: zoo, view: "", aggregate: "count", field: "", target: null };
  const refined = await sent("Ergänze die Tickets und mach die erste Kachel größer", [tile]);
  assert.ok(refined.includes(tickets) && refined.includes(`- Zoobesuche (${zoo})`), "and those of the tiles to change");
});
