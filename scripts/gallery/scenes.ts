import type { Locator, Page, Route } from "@playwright/test";
import { englishText } from "../../lib/i18n";
import { SETTINGS_SECTIONS, settingsHash } from "../../lib/settings-sections";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZipFile } from "yazl";
import { RECORD, boardItems, button, chatChannel, dialog, documentReady, editor, loaded, menu, menuEntry, secondLevel, waitDialog, wholeBootstrap } from "./helpers";
import type { Device, Scene, SceneContext } from "./types";
import { whiteboardToolScenes } from "./scenes/whiteboard";
import { notebookScenes } from "./scenes/notebook";
import { aiScenes } from "./scenes/ai";
import { recordScenes } from "./scenes/records";
import { fileScenes } from "./scenes/files";
import { accountScenes } from "./scenes/account";
import { chatScenes } from "./scenes/chat";
import { GALLERY_MAIL, galleryMailOnce, galleryMailServer, galleryMailVault, galleryTeamInbox, openGalleryMail, routeGallerySharedMailbox, stubPlatformAuthenticator } from "./mail-seed";
import { AT as DISPLAY_AT, NOTES as DISPLAY_NOTES, PRESENT as DISPLAY_PRESENT, type DisplayServer, CALL_FEATURES, booking as displayBooking, callBooking, joined, joinedSent, room as displayRoom, routeDisplay, routeLive, routeSend, sendList, sent as displaySent, share as displayShare, state as displayState } from "./display-seed";
import { CALM_START_HIDDEN } from "../../lib/feature-modules";
import { diagramPng } from "../../tests/helpers/png";
import { FIXED_TIME } from "../../tests/visual/shared";
import { fakeDisplay } from "./present-display";
import type { State as DisplayState } from "../../lib/displays/web/client/model";
import { mailCardFor, mailCardHtml } from "../../lib/mail-card";
import { ATELIER_THEME, CLEAR_THEME, LAGOON_THEME, switchesOf, themeBackground, type ThemeFile } from "../../lib/ui-theme";

// The administration's data (GET /api/admin?view=…): it loads in parts, so a
// stand-in only touches an answer that has its part.
const adminData = (url: URL) => url.pathname === "/api/admin";

// Every scene of the UI gallery (scripts/gallery/run.ts). A scene opens a
// place of the app and clicks its way to what should be seen – with the same
// accessible locators as the browser specs in tests/browser. Each runs in a
// fresh browser context per variant (desktop/phone × light/dark); one that
// changes content works on a page of its own (ctx.fixture).
//
// The gallery is recorded in English (#438): the locators use the English
// half of the t("Deutsch", "English") pairs, the example content is English.
//
// New scenes go into the file of their area in scenes/, what several files
// need into helpers.ts.
//
// `covers` names the component files whose dialog, menu or popover the
// scene shows; tests/gallery-coverage.test.ts checks that every such file
// has a scene or is listed in scripts/gallery/uncovered.json.

// The iPhone app's bridge with Face ID (lib/app-biometric.ts) for the
// lock screens' "Unlock with Face ID": `slots` already hold a secret.
// A script as text, not a function: tsx (keepNames) wraps the bridge's
// arrow functions in `__name(…)`, which the page does not have, so the
// script threw and the page never saw a bridge.
async function fakeBiometricApp(page: Page, slots: string[]) {
  await page.addInitScript(`window.FlowplanApp = Object.freeze({
    platform: "ios",
    version: "1.5.0",
    biometricUnlock: Object.freeze({
      version: 1,
      status: async () => ({ available: true, kind: "face", slots: ${JSON.stringify(slots)} }),
      save: async () => undefined,
      read: async () => "${"A".repeat(43)}",
      remove: async () => undefined,
    }),
  });`);
}
// A journal with a PIN, locked, the lock screen's data changed by `edit`.
async function lockedJournal(page: Page, ctx: SceneContext, edit: (locked: Record<string, unknown>) => void = () => {}) {
  const journal = await ctx.fixture({ kind: "journal", title: "Diary" });
  await ctx.command({ action: "journal.lock", pageId: journal, pin: "246810" });
  await ctx.command({ action: "journal.relock", pageId: journal });
  await page.route(
    (url) => url.pathname === `/api/pages/${journal}`,
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      if (data.locked) edit(data.locked);
      await route.fulfill({ response, json: data });
    },
  );
  await ctx.open(`#page=${journal}`);
}
// A journal of two and a half years (#2015), its days put into the server's
// answer: a day can only be rolled around the server's own date.
async function longJournal(page: Page, ctx: SceneContext) {
  const journal = await ctx.fixture({ kind: "journal", title: "Diary" });
  const texts = ["Walked along the river and read for an hour.", "Long day at the office, dinner with Ada.", "Rain all day. Finished the first chapter."];
  const days: Record<string, unknown>[] = [];
  for (let i = 0; i < 900; i++) {
    const date = new Date(Date.UTC(2026, 9, 15 - i)).toISOString().slice(0, 10);
    if (i % 7 === 3 || i % 11 === 5) continue;
    days.push({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      title: "",
      journal_date: date,
      updated_at: `${date} 20:00:00`,
      values: { mood: 1 + (i % 5), sleep: 6 + (i % 3) },
      place: i % 4 === 0 ? "Hamburg" : "",
      image: null,
      words: (i * 137) % 700,
      excerpt: texts[i % 3],
      properties: { met: i % 2 ? "Ada" : "Ada, Grace" },
    });
  }
  await page.route(
    (url) => url.pathname === `/api/pages/${journal}`,
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      if (data.journal) {
        data.journal.days = days;
        data.journal.settings.trackers = [
          { id: "mood", name: "Mood", kind: "mood" },
          { id: "sleep", name: "Sleep", kind: "number", unit: "h" },
        ];
        Object.assign(data.journal.settings.options, { listTrackers: ["sleep"], listProperties: ["met"], showMemories: false });
      }
      await route.fulfill({ response, json: data });
    },
  );
  await page.route(
    (url) => url.pathname === "/api/bootstrap",
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.taxonomy?.properties?.push({ id: "met", name: "Met", type: "relation", options: [], position: 99, spaceId: null });
      await route.fulfill({ response, json: data });
    },
  );
  await ctx.open(`#page=${journal}`);
}
// A journal with a PIN, locked, its lock screen's app unlock as given.
async function lockedJournalWithApp(page: Page, ctx: SceneContext, appUnlock: { allowed: boolean; key: boolean; ready: boolean }) {
  const journal = await ctx.fixture({ kind: "journal", title: "Diary" });
  await ctx.command({ action: "journal.lock", pageId: journal, pin: "246810" });
  await ctx.command({ action: "journal.relock", pageId: journal });
  await page.route(
    (url) => url.pathname === `/api/pages/${journal}`,
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      if (data.locked) data.locked.appUnlock = appUnlock;
      await route.fulfill({ response, json: data });
    },
  );
  await fakeBiometricApp(page, appUnlock.ready ? ["unlock"] : []);
  await ctx.open(`#page=${journal}`);
}

// A small glossary (#1799), a vocabulary with three terms: made once, every
// variant and scene of a run uses it.
let glossaryMade: Promise<string> | null = null;
const glossary = (ctx: SceneContext) => (glossaryMade ??= makeGlossary(ctx));
async function makeGlossary(ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Glossary" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Term", type: "text" },
      { id: "definition", name: "Definition", type: "text" },
      { id: "area", name: "Area", type: "select", options: ["Quality", "Sales"], optionColors: { Quality: "blue", Sales: "orange" } },
      { id: "aliases", name: "Aliases", type: "aliases" },
    ],
    views: database.views,
  });
  const terms: Record<string, unknown>[] = [
    { title: "SLA", definition: "What we promise customers: an answer within **four hours**.", area: "Quality", aliases: ["Service Level Agreement", "Service Level"] },
    { title: "Definition of Done", definition: "A change is done when it is:\n**tested**, documented in *both* languages and merged.\nReviewed by a second person.", area: "Quality", aliases: ["DoD"] },
    { title: "Churn rate", definition: "The share of customers who leave within a quarter.", area: "Sales", aliases: ["Churn"] },
  ];
  for (const cells of terms) await ctx.command({ action: "row.create", pageId: db, cells });
  await ctx.command({ action: "database.settings", pageId: db, settings: { vocabulary: { style: "dotted", colorField: "area" } } });
  return db;
}
// The shares of "Partner handbook" (Settings → Freigaben, #1232), made once.
async function sharingExample(ctx: SceneContext) {
  const title = "Partner handbook";
  const listed = (await (await ctx.api.get("/api/sharing")).json()) as { rows?: { title: string }[] };
  if (listed.rows?.some((r) => r.title === title)) return;
  const pageId = await ctx.fixture({ title });
  const day = 86_400_000;
  await ctx.command({ action: "share.create", pageId, name: "Agency", role: "editor", password: "gallery-example-password" });
  await ctx.command({ action: "share.create", pageId, name: "Review until spring", role: "viewer", expiresAt: Math.max(Date.UTC(2027, 3, 30), Date.now() + 30 * day) });
  await ctx.command({ action: "page.share", pageId, email: "partner@example.test", role: "viewer" });
}

// A helpdesk with SLA tracking (#1264): working hours around the clock (the
// states do not depend on the hour the gallery runs), an urgent ticket at
// risk, a normal one on track, one waiting (paused) and one done (met).
// "Missed" needs a deadline to pass – the tests cover it.
// Flowlets (#1318): the example of examples/flowlet-tasks as a ZIP, uploaded
// once per name (every variant reuses it) – "Task list" approved for the
// scenes that show it working, "Task list (new)" never approved, for the
// approval itself.
function exampleFlowletZip(name: string, folder: string): Promise<Buffer> {
  const dir = join(process.cwd(), folder);
  return zipBuffer(
    readdirSync(dir).map((file): [string, Buffer] => {
      const bytes = readFileSync(join(dir, file));
      return [file, file === "flowplan-plugin.json" ? Buffer.from(JSON.stringify({ ...JSON.parse(bytes.toString("utf8")), name })) : bytes];
    }),
  );
}
function zipBuffer(files: [string, Buffer][]): Promise<Buffer> {
  const zip = new ZipFile();
  for (const [name, bytes] of files) zip.addBuffer(bytes, name);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
type FlowletInfo = { id: string; kind?: string; name: string; hash: string };
// A dashboard with metric tiles in the looks of #1809.
async function metricLooks(ctx: SceneContext) {
  const source = ctx.ids.databaseId;
  // Income and expenses per month, for a chart with two lines (#1812).
  const budget = await ctx.fixture({ kind: "database", title: "Monthly budget" });
  const { database } = await (await ctx.api.get(`/api/pages/${budget}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: budget,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "month", name: "Month", type: "select", options: ["1 January", "2 February", "3 March", "4 April"] },
      { id: "income", name: "Income", type: "number", format: "eur" },
      { id: "expenses", name: "Expenses", type: "number", format: "eur" },
    ],
    views: [{ id: "all", name: "All", type: "table", filters: [], sorts: [] }],
  });
  for (const [month, income, expenses] of [["1 January", 2400, 1900], ["2 February", 2400, 2150], ["3 March", 2650, 1800], ["4 April", 2500, 2700]] as const)
    await ctx.command({ action: "row.create", pageId: budget, cells: { title: month.slice(2), month, income, expenses } });
  const id = await ctx.fixture({ kind: "dashboard", title: "Household budget" });
  const tile = (tileId: string, title: string, look?: Record<string, unknown>) => ({ id: tileId, type: "number", size: "small", title, source, view: "", aggregate: "count", field: "", target: null, ...(look ? { look } : {}) });
  await ctx.command({
    action: "dashboard.save",
    pageId: id,
    tiles: [
      tile("plain", "Records"),
      tile("purple", "Available", { icon: "icon:Star", color: "purple", hideSource: true }),
      tile("rule", "Open budget", { icon: "🎯", color: "green", rules: [{ op: "below", value: 1000, color: "red" }, { op: "from", value: 5000, color: "teal" }] }),
      tile("green", "Transfers", { icon: "icon:Star", color: "green" }),
      // Page links (#1810).
      { id: "links", type: "links", size: "full", title: "Go to", links: [source, ctx.ids.journalId, ctx.ids.whiteboardId, ctx.ids.notebookId].map((page, i) => ({ page, label: i === 1 ? "Today's diary" : "" })) },
      { id: "chart", type: "chart", size: "medium", title: "Income and expenses", source: budget, view: "", kind: "line", xField: "month", aggregate: "sum", yField: "income", measures: [{ field: "expenses", aggregate: "sum" }] },
    ],
  });
  return id;
}

async function exampleFlowlet(ctx: SceneContext, name = "Task list", folder = "examples/flowlet-tasks"): Promise<FlowletInfo> {
  const find = async () =>
    ((await (await ctx.api.get(`/api/plugins?workspace=${ctx.ids.workspaceId}`)).json()).plugins as FlowletInfo[]).find((p) => p.kind === "bundle" && p.name === name);
  let flowlet = await find();
  if (!flowlet) {
    await ctx.api.post("/api/flowlets", {
      headers: { origin: ctx.origin },
      multipart: { workspaceId: ctx.ids.workspaceId, file: { name: "flowlet-tasks.zip", mimeType: "application/zip", buffer: await exampleFlowletZip(name, folder) } },
    });
    flowlet = await find();
  }
  if (!flowlet) throw new Error(`flowlet ${name}: not uploaded`);
  return flowlet;
}
// Events of an invented world with the official calendar as a view that also
// stands in the records.
// `full`: a day with more of them than the three it shows at first (#2016).
async function inventedEvents(ctx: SceneContext, full = false) {
  const { flowletFiles } = await import("../../lib/marketplace-official-extra/flowlets");
  const name = "Custom calendar";
  const find = async () => ((await (await ctx.api.get(`/api/plugins?workspace=${ctx.ids.workspaceId}`)).json()).plugins as FlowletInfo[]).find((p) => p.kind === "bundle" && p.name === name);
  if (!(await find()))
    await ctx.api.post("/api/flowlets", {
      headers: { origin: ctx.origin },
      multipart: { workspaceId: ctx.ids.workspaceId, file: { name: "custom-calendar.zip", mimeType: "application/zip", buffer: await zipBuffer(flowletFiles("custom-calendar")) } },
    });
  const flowlet = (await find())!;
  const db = await ctx.fixture({ kind: "database", title: full ? "Chronicle of the siege" : "Chronicle" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  const cal = {
    week: Array.from({ length: 10 }, (_, i) => `${i + 1}-ten`),
    start: 0,
    months: ["Tethmarifrin", "Solverin", "Averstrand", "Kelmorin", "Dunmarra"].map((n) => ({ n, d: 40 })),
    first: 1,
    era: "",
    before: "",
    format: [{ p: "weekdayNumber", a: "-ten of " }, { p: "week", s: "th", a: ", " }, { p: "month", a: ", year " }, { p: "year" }],
    ...(full ? { show: 10, wrap: true } : {}),
  };
  const properties = { title: "title", day: "day", category: "kind", dateText: "text", shortText: "short", end: "end" };
  await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, pageId: db });
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Event", type: "text" },
      { id: "kind", name: "Kind", type: "select", options: ["Battle", "Council"], optionColors: { Battle: "red", Council: "blue" } },
      { id: "day", name: "Day", type: "number" },
      { id: "text", name: "Date as text", type: "text" },
      { id: "short", name: "Short date as text", type: "text" },
      { id: "end", name: "End day", type: "number" },
    ],
    views: [{ id: "flowlet", name: "Calendar", type: "flowlet", filters: [], sorts: [], flowlet: { pluginId: flowlet.id, blockType: "custom-calendar", label: name, bindings: JSON.stringify({ events: { database: db, properties } }), data: JSON.stringify({ cal }) }, flowletInRecords: true }],
  });
  const { id: row } = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Council of Nine", kind: "Council", day: 12, text: "3-ten of 2nd, Tethmarifrin, year 1" } });
  if (full)
    for (const [title, kind, day, end] of [
      ["The long siege of Averstrand", "Battle", 11, 15],
      ["Meeting with the envoy of the northern guilds", "Council", 12],
      ["Supper", "", 12],
      ["A ship arrives from Kelmorin with grain and rumours", "", 12],
      ["Duel", "Battle", 12],
      ["Market", "", 27],
    ] as const)
      await ctx.command({ action: "row.create", pageId: db, cells: { title, kind, day, ...(end ? { end } : {}) } });
  return { db, row };
}
// A task database for the example (fixed dates, nothing depends on today),
// with the example's binding to it.
async function flowletTasks(ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Launch tasks" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "done", name: "Done", type: "checkbox" },
      { id: "due", name: "Due", type: "date" },
    ],
    views: database.views,
  });
  for (const [title, done, due] of [
    ["Write the release notes", false, "2026-03-12"],
    ["Record the demo video", false, "2026-03-13"],
    ["Update the screenshots", true, "2026-03-10"],
    ["Tell the beta testers", false, ""],
  ] as const)
    await ctx.command({ action: "row.create", pageId: db, cells: { title, done, ...(due ? { due } : {}) } });
  return { tasks: { database: db, properties: { title: "title", done: "done", due: "due" } } };
}
// A page with the example's block, bound to a task database of its own.
async function flowletPage(ctx: SceneContext, flowlet: FlowletInfo, bind: boolean) {
  const bindings = bind ? JSON.stringify(await flowletTasks(ctx)) : "";
  const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const html = `<h2>Launch week</h2><p>What is still open before Friday:</p><div data-plugin="${flowlet.id}" data-plugin-type="tasks" data-plugin-label="Task list" data-plugin-data="null"${bindings ? ` data-plugin-bindings="${attr(bindings)}"` : ""} class="plugin-block">Task list</div><p>Questions go to the launch channel.</p>`;
  const page = await ctx.fixture({ title: "Launch week", html });
  if (bind) await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, pageId: page });
  return page;
}
// The Flowlet editor (components/flowlet-editor.tsx) on a draft of the
// seeded account, with the AI's area as if AI were on – nothing is asked.
async function flowletEditor(page: Page, ctx: SceneContext, name = "Reading list") {
  const { flowlets } = await (await ctx.api.get(`/api/plugins?workspace=${ctx.ids.workspaceId}`)).json();
  let pluginId = (flowlets.drafts as { pluginId: string; name: string }[]).find((d) => d.name === name)?.pluginId;
  if (!pluginId) {
    const made = await ctx.api.post("/api/flowlets/drafts/new", { headers: { origin: ctx.origin }, data: { workspaceId: ctx.ids.workspaceId, name } });
    pluginId = ((await made.json()) as { pluginId: string }).pluginId;
  }
  await withBootstrap(page, ctx, await ctx.fixture({ title: "Reading list", html: "<p>What we read next.</p>" }), {
    ai: {
      enabled: true,
      features: { flowlets: { ok: true } },
      provider: { kind: "ollama", model: "local-model", host: "localhost", source: "instance", local: true },
      userProviders: false,
      scope: "all",
      excludedPages: [],
      device: null,
    },
  });
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("flowplan:flowlet-editor", { detail: { pluginId: id } })), pluginId);
  const editor = page.locator(".flowlet-editor");
  await editor.locator(".flowlet-code").waitFor();
  return editor;
}
// "Use AI on this …" of an image (#1536) with an instruction written, as if
// AI were on.
async function aiPicture(page: Page, ctx: SceneContext) {
  const { diagramPng } = await import("../../tests/helpers/png");
  const upload = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: ctx.ids.documentId, file: { name: "sketch.png", mimeType: "image/png", buffer: diagramPng() } } });
  if (!upload.ok()) throw new Error(`upload: ${upload.status()}`);
  const { url } = await upload.json();
  await withBootstrap(page, ctx, await ctx.fixture({ title: "Workshop", html: `<p>Our sketch:</p><img src="${url}" alt="Sketch"><p>End</p>` }), {
    ai: {
      enabled: true,
      features: { images: { ok: true } },
      provider: { kind: "ollama", model: "local-model", host: "localhost", source: "instance", local: true },
      userProviders: false,
      scope: "all",
      excludedPages: [],
      device: null,
    },
  });
  const image = editor(page).locator("img").first();
  await image.waitFor();
  await image.click();
  await button(page, "More image actions").first().click();
  await page.getByRole("menuitem", { name: "Use AI on this …" }).click();
  const asked = dialog(page, "Use AI on this picture");
  await asked.getByRole("img", { name: "Sketch" }).waitFor();
  await asked.getByText("Custom instruction", { exact: true }).click();
  await asked.getByLabel("What should the AI do with the picture?").fill("Recreate this sketch as a diagram");
  return asked;
}
// Days of today's run: the same ones in every picture.
async function fixedFlowletDates(page: Page) {
  await page.route("**/api/flowlets/versions?*", async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as { versions?: object[] };
    await route.fulfill({ response, json: { ...json, versions: json.versions?.map((v) => ({ ...v, createdAt: Date.UTC(2026, 2, 10, 12) })) } });
  });
  await page.route("**/api/plugins?workspace=*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.flowlets?.drafts) json.flowlets.drafts = json.flowlets.drafts.map((d: object) => ({ ...d, savedAt: Date.UTC(2026, 2, 11, 12) }));
    await route.fulfill({ response, json });
  });
}
// A packing list grouped by category (#1347): one calculation (packed
// items), so the groups show it without the column's name and the footer
// says "3 Groups · 7 records". `view` adds to the view's settings
// ({ tableStyle: "minimal" }). Returns the database and its views.
async function packingList(ctx: SceneContext, view: Record<string, unknown> = {}) {
  const db = await ctx.fixture({ kind: "database", title: "Packing list" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  const views = [
    { id: "packing", name: "By category", type: "table", filters: [], sorts: [], default: true, groupBy: "category", calculations: { packed: "count_checked" }, ...view },
  ];
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Item", type: "text" },
      { id: "packed", name: "Packed", type: "checkbox" },
      { id: "category", name: "Category", type: "select", options: ["Clothes", "Documents", "Gear"], optionColors: { Clothes: "blue", Documents: "yellow", Gear: "green" } },
    ],
    views,
  });
  for (const [title, packed, category] of [
    ["Rain jacket", true, "Clothes"],
    ["Hiking socks", false, "Clothes"],
    ["Sun hat", true, "Clothes"],
    ["Passport", true, "Documents"],
    ["Train tickets", false, "Documents"],
    ["Headlamp", false, "Gear"],
    ["Water bottle", true, "Gear"],
  ] as const)
    await ctx.command({ action: "row.create", pageId: db, cells: { title, packed, category } });
  return { db, views };
}
// A document with the packing list as a linked view; `extra` adds block
// options (data-linked-border="none" for "No border"), `view` to the view.
async function packingDocument(ctx: SceneContext, extra = "", view: Record<string, unknown> = {}) {
  const { db, views } = await packingList(ctx, view);
  const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const block = `<div data-linked-database="${crypto.randomUUID()}" data-linked-source="${db}" data-linked-version="1" data-linked-views="${attr(JSON.stringify(views))}"${extra}>Linked database</div>`;
  return ctx.fixture({ title: "Weekend hike", html: `<p>Everything for Saturday, packed the evening before.</p>${block}<p>Leave at seven.</p>` });
}
async function linkedReady(page: Page) {
  await page.locator(".linked-database tbody tr").first().waitFor({ timeout: 20_000 });
  await loaded(page);
}
async function slaExample(ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Helpdesk" });
  const read = async () => (await ctx.api.get(`/api/pages/${db}`)).json();
  const { database } = await read();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      // A new database already has a "status" field: replaced by the helpdesk's.
      ...database.fields.filter((f: { id: string }) => f.id !== "status" && f.id !== "prio"),
      { id: "status", name: "Status", type: "select", options: ["New", "In progress", "Waiting for customer", "Done"], optionColors: { New: "gray", "In progress": "blue", "Waiting for customer": "yellow", Done: "green" } },
      { id: "prio", name: "Priority", type: "select", options: ["Urgent", "Normal"], optionColors: { Urgent: "red", Normal: "gray" } },
    ],
    views: database.views,
  });
  await ctx.command({
    action: "database.settings",
    pageId: db,
    settings: {
      sla: {
        enabled: true,
        hours: { days: [1, 2, 3, 4, 5, 6, 7], from: "00:00", to: "24:00", timeZone: "UTC" },
        holidays: [],
        status: "status",
        pause: ["Waiting for customer"],
        field: "prio",
        rules: [{ value: "Urgent", response: 30, resolution: 120 }],
        response: 240,
        resolution: 2880,
        warn: { unit: "minutes", value: 60 },
      },
    },
  });
  // The table shows the helpdesk's properties next to each other (the
  // task list's priority, due date, assignee and tags hidden), and the
  // phone's cards show status, priority and the SLA.
  const configured = (await read()).database;
  const slaId = configured.fields.find((f: { type: string }) => f.type === "sla").id;
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: configured.version,
    fields: configured.fields,
    views: configured.views.map((v: { id: string }) =>
      v.id === "table" ? { ...v, hiddenFields: ["priority", "date", "assignee", "tags"], phoneFields: ["status", "prio", slaId] } : v,
    ),
  });
  const rows: Record<string, string> = {};
  for (const [title, prio] of [["Checkout page down", "Urgent"], ["Invoice address wrong", "Normal"], ["Export to Excel", "Normal"], ["Password reset mail", "Normal"]])
    rows[title] = (await ctx.command({ action: "row.create", pageId: db, cells: { title, status: "New", prio } })).id;
  const update = async (title: string, cells: Record<string, unknown>) => {
    const version = (await read()).rows.find((r: { id: string }) => r.id === rows[title]).version;
    await ctx.command({ action: "row.update", pageId: db, rowId: rows[title], version, cells });
  };
  await update("Export to Excel", { status: "Waiting for customer" });
  await update("Password reset mail", { status: "Done" });
  return { db, rows };
}
// Records checked first, then approved with a button property (#2087).
async function buttonExample(ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Expenses" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "checked", name: "Checked", type: "checkbox" },
      { id: "status", name: "Status", type: "select", options: ["New", "Approved"], optionColors: { New: "gray", Approved: "green" } },
      { id: "approve", name: "Approve", type: "button" },
    ],
    views: [
      { id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true, phoneFields: ["status", "approve"] },
      { id: "board", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [] },
    ],
  });
  const rule = {
    id: "approve",
    name: "Approve checked records",
    enabled: true,
    trigger: { type: "button", field: "approve" },
    conditions: [{ field: "checked", op: "eq", value: "true" }],
    actions: [{ type: "set", field: "status", value: "Approved" }],
  };
  await ctx.command({ action: "database.settings", pageId: db, settings: { automations: [rule] } });
  const rows: string[] = [];
  for (const [title, checked, status] of [["Train to Hamburg", true, "New"], ["Hotel, two nights", false, "New"], ["Team lunch", true, "Approved"]] as const)
    rows.push((await ctx.command({ action: "row.create", pageId: db, cells: { title, checked, status } })).id);
  return { db, rows };
}
// A price list whose quantity is required only for prices (#1953), with the
// settings of that property open.
async function openRequiredWhen(page: Page, ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Catalogue" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  const is = (field: string, value: string) => ({ kind: "condition", field, op: "eq", value });
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "quantity", name: "Quantity", type: "number", required: true, requiredWhen: { kind: "group", join: "or", rules: [is("type", "Price"), is("unit", "Piece")] } },
      { id: "type", name: "Type", type: "select", options: ["Price", "Text"] },
      { id: "unit", name: "Unit", type: "select", options: ["Piece", "Hour"] },
    ],
    views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true }],
  });
  for (const cells of [{ title: "Chair", type: "Price", quantity: 4 }, { title: "Table", type: "Price" }, { title: "Introduction", type: "Text" }])
    await ctx.command({ action: "row.create", pageId: db, cells });
  // Phones: as a table, whose heads open the settings.
  if (ctx.phone) await page.addInitScript(() => localStorage.setItem("flowplan-phone-table", '["*"]'));
  await ctx.open(`#page=${db}`);
  await page.locator(".data-table th").getByRole("button", { name: "Quantity" }).click();
  await waitDialog(page, "Edit property");
}
// An order whose customer is chosen from a database with a status and a
// country (#1694); one linked customer is not active.
async function relationFilterExample(ctx: SceneContext) {
  const table = { id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true };
  const database = async (title: string, fields: unknown[]) => {
    const id = await ctx.fixture({ kind: "database", title });
    const { database: db } = await (await ctx.api.get(`/api/pages/${id}`)).json();
    await ctx.command({ action: "database.update", pageId: id, version: db.version, fields, views: [table] });
    return id;
  };
  const customers = await database("Customers", [
    { id: "title", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Active", "Former"], optionColors: { Active: "green" } },
    { id: "country", name: "Country", type: "select", options: ["Germany", "France"] },
  ]);
  const ids: string[] = [];
  for (const [title, status, country] of [
    ["Example Foundation", "Active", "Germany"],
    ["Northwind", "Former", "Germany"],
    ["Acme", "Active", "Germany"],
    ["Contoso", "Active", "France"],
  ])
    ids.push((await ctx.command({ action: "row.create", pageId: customers, cells: { title, status, country } })).id);
  const orders = await database("Orders", [
    { id: "title", name: "Order", type: "text" },
    { id: "customer", name: "Customer", type: "relation", relationPage: customers },
  ]);
  const { id: order } = await ctx.command({ action: "row.create", pageId: orders, cells: { title: "Spring campaign", customer: [ids[0], ids[1]] } });
  return { orders, order: order as string, customers, records: ids };
}
// A page with the relation "Customers" and a rollup over it (#1972). The
// properties belong to the workspace: whichever variant comes first makes
// them and the database, the others use those.
async function pageWithRecords(ctx: SceneContext) {
  const property = async (body: Record<string, unknown>) => (await ctx.command({ action: "property.save", workspaceId: ctx.ids.workspaceId, ...body })).id as string;
  const made = await relationFilterExample(ctx);
  try {
    const relation = await property({ name: "Customers", type: "relation", relationPage: made.customers });
    await property({ name: "Countries", type: "rollup", relationField: relation, rollupField: "country", aggregate: "show_unique" });
  } catch {
    // Another variant was first.
  }
  const { taxonomy } = await (await ctx.api.get("/api/bootstrap")).json();
  const def = taxonomy.properties.find((p: { name: string }) => p.name === "Customers");
  const { rows } = await ctx.command({ action: "property.target", workspaceId: ctx.ids.workspaceId, databaseId: def.relationPage });
  const page = await ctx.fixture({ title: "Kick-off notes", html: "<p>Everyone we meet this week.</p>" });
  await ctx.command({ action: "page.properties", pageId: page, values: { [def.id]: rows.slice(0, 2).map((r: { id: string }) => r.id) } });
  return page;
}
// A record with two sub-pages of its own and the records of a relation that
// show with them (#2013).
async function recordWithLinkedSubPages(ctx: SceneContext) {
  const { orders, order } = await relationFilterExample(ctx);
  const { database: db } = await (await ctx.api.get(`/api/pages/${orders}`)).json();
  await ctx.command({ action: "database.update", pageId: orders, version: db.version, views: db.views, fields: db.fields.map((f: { id: string }) => (f.id === "customer" ? { ...f, showWithSubPages: true } : f)) });
  for (const title of ["Briefing", "Schedule"])
    await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, title, kind: "document", parentId: orders, parentRowId: order });
  return { orders, order };
}
// A page of a book, with the book's contents and the shelf's books in its
// text (#1980).
async function pageInBook(ctx: SceneContext) {
  const at = { workspaceId: ctx.ids.workspaceId };
  const name = `Handbooks ${ctx.variant.id}`;
  const spaceId = (await ctx.command({ action: "space.create", ...at, name })).id as string;
  await ctx.command({ action: "space.update", spaceId, name, private: false, library: true });
  const add = async (title: string, parentId?: string) => (await ctx.command({ action: "page.create", ...at, spaceId, title, kind: "document", ...(parentId ? { parentId } : {}) })).id as string;
  const book = await add("Onboarding");
  const week = await add("The first week", book);
  await add("Your workplace", week);
  const page = await add("Who is who", week);
  const tools = await add("Tools we use", book);
  await add("Mail and calendar", tools);
  await add("Travel policy");
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await ctx.api.get(`/api/pages/${page}`)).json();
  const html = `<div data-library-nav='{"view":"list"}'></div><p>Everyone you meet in your first days.</p><div data-library-nav='{"shelf":"${spaceId}","view":"covers"}'></div>`;
  await ctx.command({ action: "document.sync", pageId: page, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return page;
}
// Birthdays with a formula "Next birthday" in the format "Date" (#1385),
// and a calendar placed by it; the next birthdays fall in the gallery's
// month (GALLERY_DAY), so nothing depends on today's date.
async function formulaDateExample(ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Birthdays" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "birthday", name: "Birthday", type: "date", noTime: true },
      { id: "next", name: "Next birthday", type: "formula", formula: 'dateAdd(prop("Birthday"), 1, "year")', format: "date" },
    ],
    views: [
      { id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true },
      { id: "calendar", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "next", calendar: { mode: "month", timeZone: "UTC" } },
    ],
  });
  for (const [title, birthday] of [["Ana", "2025-10-08"], ["Ben", "2025-10-21"], ["Chloé", "2025-10-27"]])
    await ctx.command({ action: "row.create", pageId: db, cells: { title, birthday } });
  return db;
}
// A family's calendar coloured by person (#2093), on fixed days in 2031.
async function familyCalendar(ctx: SceneContext, mode: "month" | "week" | "overview") {
  const db = await ctx.fixture({ kind: "database", title: "Family calendar" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "date", name: "Date", type: "date" },
      { id: "end", name: "End", type: "date" },
      { id: "who", name: "Who", type: "select", options: ["Anna", "Ben", "Mia", "Everyone"], optionColors: { Anna: "pink", Ben: "green", Mia: "yellow", Everyone: "purple" } },
    ],
    views: [
      { id: "cal", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "date", endDateField: "end", default: true, calendar: { mode: mode === "month" ? "month" : "week", ...(mode === "overview" ? { overview: true } : {}), timeZone: "UTC", weekStart: "monday", colorField: "who" } },
    ],
  });
  for (const [title, date, end, who] of [
    ["Dentist", "2031-03-12T08:00:00Z", "2031-03-12T09:00:00Z", "Anna"],
    ["Football", "2031-03-12T15:00:00Z", "2031-03-12T16:30:00Z", "Ben"],
    ["Piano lesson", "2031-03-13T13:00:00Z", "2031-03-13T14:00:00Z", "Mia"],
    ["School fair", "2031-03-14T13:00:00Z", "2031-03-14T16:00:00Z", "Everyone"],
    ["Weekend trip", "2031-03-15", "2031-03-16", "Everyone"],
    ["Plumber", "2031-03-11T09:00:00Z", "2031-03-11T10:00:00Z", ""],
  ])
    await ctx.command({ action: "row.create", pageId: db, cells: { title, date, end, ...(who ? { who } : {}) } });
  return db;
}
// A flashcard deck of its own (Front/Back) with a study view.
async function studyDeck(ctx: SceneContext, title: string, settings: Record<string, unknown> = {}) {
  const db = await ctx.fixture({ kind: "database", title });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Front", type: "text" },
      { id: "back", name: "Back", type: "text" },
    ],
    views: [{ id: "study", name: "Study", type: "study", filters: [], sorts: [], default: true }],
  });
  await ctx.command({ action: "study.settings", pageId: db, settings: { version: 1, front: { field: "title" }, back: { field: "back" }, ...settings } });
  return db;
}
// The issue sync example (#1184): one connection to acme/web (no request
// leaves the server until a sync runs) and one database mapped to it. A
// repository feeds one database only, so every variant reuses the first.
// With several repositories (#1839) the "Repository" property is mapped.
async function issueSyncExample(ctx: SceneContext, title = "Bug tracker", repos = ["acme/web"]): Promise<string> {
  type Overview = { available: boolean; connections?: { id: string; provider: string; repo: string; databases: { pageId: string; repo: string }[] }[] };
  const overview = async () => (await (await ctx.api.get(`/api/issue-sync?workspace=${ctx.ids.workspaceId}`)).json()) as Overview;
  const find = async () => (await overview()).connections?.find((c) => c.provider === "github" && c.repo === "acme/web");
  let connection = await find();
  if (!connection) {
    await ctx.command({ action: "issueSync.connect", workspaceId: ctx.ids.workspaceId, provider: "github", repo: "acme/web", token: "gallery-example-token" }).catch(() => {});
    connection = await find();
  }
  if (!connection) throw new Error("issue sync: no connection");
  const mapped = (from: Awaited<ReturnType<typeof find>>) => from?.databases.find((d) => d.repo === repos[0])?.pageId;
  const known = mapped(connection);
  if (known) return known;
  const db = await ctx.fixture({ kind: "database", title });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Open", "In progress", "In review", "Done", "Closed"] },
      { id: "notes", name: "Notes", type: "text" },
      ...(repos.length > 1 ? [{ id: "repository", name: "Repository", type: "select", options: repos }] : []),
    ],
    views: database.views,
  });
  const config = { title: "title", body: "notes", status: { field: "status", map: [] }, repository: repos.length > 1 ? "repository" : "", comments: { pull: true, push: false } };
  try {
    await ctx.command({ action: "issueSync.map", pageId: db, connectionId: connection.id, repos, config });
  } catch {
    // Another variant mapped the repository first: use its database.
    const other = mapped(await find());
    if (other) return other;
    throw new Error("issue sync: mapping failed");
  }
  return db;
}
// An image occlusion deck (phase 6): one record whose document has a
// diagram with five masks – two of them grouped, three labelled.
async function occlusionDeck(ctx: SceneContext, title: string) {
  const { diagramPng } = await import("../../tests/helpers/png");
  const db = await studyDeck(ctx, title, { type: { fixed: "occlusion" } });
  const row = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Which region is marked?", back: "From the atlas, page 12" } });
  const upload = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: db, file: { name: "atlas.png", mimeType: "image/png", buffer: diagramPng() } } });
  if (!upload.ok()) throw new Error(`upload: ${upload.status()}`);
  const { url } = await upload.json();
  const masks = {
    v: 1,
    mode: "hide-all",
    masks: [
      { id: "0a000000-0000-4000-8000-000000000001", shape: "ellipse", x: 0.07, y: 0.17, w: 0.28, h: 0.44, label: "North" },
      { id: "0a000000-0000-4000-8000-000000000002", shape: "rect", x: 0.39, y: 0.11, w: 0.24, h: 0.32, label: "Highlands" },
      { id: "0a000000-0000-4000-8000-000000000003", shape: "rect", x: 0.69, y: 0.19, w: 0.24, h: 0.24, group: "0b000000-0000-4000-8000-000000000001", label: "Coast" },
      { id: "0a000000-0000-4000-8000-000000000004", shape: "polygon", x: 0, y: 0, w: 0, h: 0, points: [[0.07, 0.69], [0.33, 0.69], [0.33, 0.89], [0.07, 0.89]], group: "0b000000-0000-4000-8000-000000000001" },
      { id: "0a000000-0000-4000-8000-000000000005", shape: "ellipse", x: 0.41, y: 0.55, w: 0.32, h: 0.34 },
    ],
  };
  const attr = JSON.stringify(masks).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await ctx.api.get(`/api/pages/${db}/rows/${row.id}`)).json();
  await ctx.command({
    action: "row.document.sync",
    pageId: db,
    rowId: row.id,
    generation,
    update: Buffer.from(htmlState(`<p>Map of the regions</p><img src="${url}" alt="Map with five regions" data-occlusion="${attr}">`)).toString("base64"),
  });
  return { db, rowId: row.id as string };
}
// A product database whose table wraps its cells (#1311): a Files column
// with four photos per record (and a PDF in the first), opened.
// The Photos column comes right after the title, the task fixture's other
// columns but Status are hidden: otherwise they fill a desktop's width and
// the thumbnails sit off screen to the right. 360 px fit three thumbnails
// in a row (107 px, lib/file-thumbnails.ts), so the four photos wrap; a
// 340 px column took two per row at 154 px, rows about 360 px tall. Phones
// show a table view's records as cards (#992), without thumbnails; the
// scene picks "Show as a table" there (the table that has them), with a
// narrower column: two thumbnails in a row at 104 px.
async function productPhotos(page: Page, ctx: SceneContext) {
  const { diagramPng, DIAGRAM_REGIONS } = await import("../../tests/helpers/png");
  const db = await ctx.fixture({ kind: "database", title: "Product photos" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  const fields: { id: string }[] = [...database.fields, { id: "photos", name: "Photos", type: "files" }];
  const title = fields[0].id;
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields,
    views: database.views.map((v: { type: string; columnWidths?: Record<string, number> }) =>
      v.type === "table"
        ? {
            ...v,
            wrapCells: true,
            columnWidths: { ...v.columnWidths, photos: ctx.phone ? 240 : 360 },
            fieldOrder: [title, "photos", "status", ...fields.map((f) => f.id).filter((id) => ![title, "photos", "status"].includes(id))],
            hiddenFields: fields.map((f) => f.id).filter((id) => ![title, "photos", "status"].includes(id)),
          }
        : v,
    ),
  });
  const upload = async (name: string, mimeType: string, buffer: Buffer) => {
    const response = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: db, file: { name, mimeType, buffer } } });
    return response.ok() ? ((await response.json()).url as string) : null;
  };
  // Each "angle" a different arrangement of the sample picture's regions.
  const photo = (i: number) =>
    diagramPng(480, 480, DIAGRAM_REGIONS.map((r, k) => ({ ...r, x: (r.x + i * 0.17 + k * 0.03) % 0.75, y: (r.y + i * 0.11) % 0.7 })));
  const products = [
    { title: "Desk lamp", status: "In progress" },
    { title: "Reading chair", status: "Done" },
  ];
  for (const [n, cells] of products.entries()) {
    const urls: string[] = [];
    for (let i = 0; i < 4; i++) {
      const url = await upload(`${cells.title} ${i + 1}.png`, "image/png", photo(n * 4 + i));
      if (url) urls.push(url);
    }
    if (n === 0) {
      const pdf = await upload("Spec sheet.pdf", "application/pdf", Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"));
      if (pdf) urls.push(pdf);
    }
    await ctx.command({ action: "row.create", pageId: db, cells: { ...cells, photos: urls } });
  }
  // Before the app loads (on about:blank localStorage throws).
  if (ctx.phone) await page.addInitScript(() => localStorage.setItem("flowplan-phone-table", '["*"]'));
  await ctx.open(`#page=${db}`);
  return db;
}
// A few cards rated over the last days, for the statistics and counts.
async function studied(ctx: SceneContext, db: string) {
  const words = [["hola", "hello"], ["perro", "dog"], ["gato", "cat"], ["casa", "house"]];
  const ids: string[] = [];
  for (const [title, back] of words) ids.push((await ctx.command({ action: "row.create", pageId: db, cells: { title, back } })).id);
  const day = 86_400_000;
  // One batch (as the app sends ratings made offline), not one command per
  // rating: scenes running side by side ran into the rating limit (#346).
  const reviews = [];
  for (let d = 4; d >= 0; d--)
    for (const [i, rowId] of ids.entries())
      if ((i + d) % 3 !== 0)
        reviews.push({ pageId: db, rowId, sub: "", rating: (i + d) % 4 === 0 ? 1 : 3, id: crypto.randomUUID(), zone: "Europe/Berlin", reviewedAt: Date.now() - d * day - i * 1000 });
  await ctx.command({ action: "study.reviews", reviews });
}
// A published deck (flashcards phase 7): a few cards of every kind of text,
// a cloze among them; the publication's token.
async function publishedDeck(ctx: SceneContext) {
  const db = await studyDeck(ctx, "Spanish A1");
  for (const [title, back] of [
    ["¿Dónde está la estación?", "Where is the station?"],
    ["el perro", "the dog"],
    ["Me llamo {{c1::Ana}} y vivo en {{c2::Madrid}}.", ""],
    ["gracias", "thank you"],
    ["la casa", "the house"],
  ])
    await ctx.command({ action: "row.create", pageId: db, cells: { title, back } });
  await ctx.command({ action: "page.publish", pageId: db, enabled: true });
  const { page } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  return page.public_token as string;
}
// A published page with two Nextcloud embeds (#1274): a PDF in a shared
// folder and a share with a password; the publication's token. The
// servers are not known on a published page, so the cards offer to load
// without an instance setting; loading is answered by stand-ins of the
// link's load route (the server's fetch is tested in
// tests/nextcloud-embeds.test.ts) – nothing reaches a Nextcloud.
const NEXTCLOUD_HANDLE = "0123456789abcdef0123456789abcdef";
async function publishedNextcloud(page: Page, ctx: SceneContext) {
  const pdf = "https://cloud.example.org/s/AbCdEf123456789?path=%2FReports&amp;files=Q3%20report.pdf";
  const locked = "https://cloud.example.org/index.php/s/LockToken1234";
  const id = await ctx.fixture({
    title: "Quarterly review",
    html: `<p>The figures for the third quarter, straight from our Nextcloud.</p><div class="nextcloud-embed" data-nextcloud-embed="${pdf}" data-title="Q3 report.pdf"><a href="${pdf}">Q3 report.pdf</a></div><div class="nextcloud-embed" data-nextcloud-embed="${locked}"><a href="${locked}">Nextcloud</a></div>`,
  });
  await ctx.command({ action: "page.publish", pageId: id, enabled: true });
  const token = (await (await ctx.api.get(`/api/pages/${id}`)).json()).page.public_token as string;
  await page.route(`**/api/share/${token}/nextcloud`, (route) => {
    const body = route.request().postDataJSON() as { url: string; password?: string };
    if (body.url.includes("LockToken")) return route.fulfill({ status: 401, json: { error: "password", code: "password" } });
    return route.fulfill({ json: { src: `/api/share/${token}/nextcloud/${NEXTCLOUD_HANDLE}`, name: "Q3 report.pdf", size: 48_213, mime: "application/pdf", view: "pdf" } });
  });
  const { samplePdf } = await import("../../tests/helpers/pdf");
  await page.route(`**/api/share/${token}/nextcloud/${NEXTCLOUD_HANDLE}`, (route) => route.fulfill({ status: 200, contentType: "application/pdf", body: samplePdf(["Q3 report – revenue up 12 %", "Costs"]) }));
  return token;
}
// A published handbook with sub-pages (lib/public-site.ts): the side bar
// with its tree and search, the outline of the open page at the right.
// Opens the page "First day" (two levels down) signed out.
async function publishedSite(ctx: SceneContext) {
  const { workspaceId, spaceId } = ctx.ids;
  const root = await ctx.fixture({
    title: "Team handbook",
    html: "<p>Everything new colleagues need in their first weeks: where things are, who to ask and how we work. The coffee machine is on the second floor.</p>",
  });
  const create = async (title: string, parentId: string) => (await ctx.command({ action: "page.create", workspaceId, spaceId, parentId, title })).id as string;
  const onboarding = await create("Onboarding", root);
  const current = await ctx.fixture({
    title: "First day",
    html: "<h2>Before you arrive</h2><p>We send your laptop a week ahead. Bring your ID for the badge.</p><h2>In the morning</h2><p>Your buddy meets you at reception at nine and shows you the coffee corner.</p><h2>In the afternoon</h2><p>Set up your accounts with IT and join the team stand-up.</p>",
  });
  await ctx.command({ action: "page.move", pageId: current, targetId: onboarding, placement: "inside" });
  await create("Accounts and tools", onboarding);
  const processes = await create("Processes", root);
  for (const title of ["Expenses", "Holidays", "Working from home"]) await create(title, processes);
  await create("Contacts", root);
  await ctx.command({ action: "page.publish", pageId: root, enabled: true, includeChildren: true });
  const token = (await (await ctx.api.get(`/api/pages/${root}`)).json()).page.public_token as string;
  await ctx.open(`/share/${token}/${current}`);
}
// The Anki deck of the import tests (tests/helpers/anki-fixture.ts) with
// English decks and notes: the same note types, cards, reviews and media.
async function englishAnkiFixture() {
  const { sampleFixture } = await import("../../tests/helpers/anki-fixture");
  const fixture = sampleFixture();
  const decks: Record<number, string> = { 10: "Spanish", 11: "Spanish::Lesson 1", 20: "Biology" };
  const fields: Record<number, string[]> = {
    1: ["<b>hola</b>", "hello<script>alert(1)</script>"],
    2: ["perro", '<span style="color:red" onclick="x()">dog</span>'],
    3: ["gato", "cat"],
    4: ["la casa", "the house", "Mi casa es su casa.", "house", "just for me"],
    5: ["The {{c1::mitochondria}} are the {{c2::powerhouses::picture}} of the cell. H<sub>2</sub>O", "Cell biology"],
    6: ['What does the picture show? <img src="cell.png">', 'A cell [sound:cell.mp3] <img src="missing.png">'],
    7: ["{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.2}}", '<img src="cell.png">', "Organelles", "", ""],
    8: ["Formula?", "\\(E=mc^2\\)"],
  };
  const tags: Record<string, string> = { gruss: "greeting", tiere: "animals", zelle: "cell" };
  return {
    ...fixture,
    decks: fixture.decks.map((d) => ({ ...d, name: decks[d.id] ?? d.name })),
    notes: fixture.notes.map((n) => ({ ...n, fields: fields[n.id] ?? n.fields, ...(n.tags ? { tags: n.tags.map((t) => tags[t] ?? t) } : {}) })),
    media: { "cell.png": fixture.media!["zelle.png"], "cell.mp3": fixture.media!["zelle.mp3"], "unused.png": fixture.media!["unbenutzt.png"] },
  };
}
// A small Excel workbook (.xlsx) with these sheets, built in memory like the
// spec's (tests/browser/sheet-database.spec.ts): numbers as numbers, the
// rest as inline strings.
async function excelWorkbook(sheets: Record<string, string[][]>) {
  const { zip } = await import("../../tests/helpers/office-fixtures");
  const ns = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>${body}`;
  const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const cell = (ref: string, value: string) =>
    /^-?\d+(\.\d+)?$/.test(value) ? `<c r="${ref}"><v>${value}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${esc(value)}</t></is></c>`;
  const names = Object.keys(sheets);
  const entries: Record<string, string> = {
    "_rels/.rels": xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": xml(`<workbook ${ns}><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": xml(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
    ),
  };
  Object.values(sheets).forEach((rows, i) => {
    const data = rows.map((cells, r) => `<row r="${r + 1}">${cells.map((v, c) => cell(`${String.fromCharCode(65 + c)}${r + 1}`, v)).join("")}</row>`).join("");
    entries[`xl/worksheets/sheet${i + 1}.xml`] = xml(`<worksheet ${ns}><sheetData>${data}</sheetData></worksheet>`);
  });
  return zip(entries);
}
const docPath = (c: SceneContext) => `#page=${c.ids.documentId}`;
const dbPath = (c: SceneContext) => `#page=${c.ids.databaseId}`;
const recordPath = (c: SceneContext) => `#page=${c.ids.databaseId}&row=${c.ids.rowId}`;

// A view of the database by its tab, or from "More views" when the tabs do not fit.
// A service desk form (#1269): a subject, an e-mail address and a long
// text "Description" that takes formatting and pictures for the record's
// document; public and anonymous. Returns the database and the form's token.
async function richTextForm(ctx: SceneContext, requiredFields = ["title", "desc"]) {
  const db = await ctx.fixture({ kind: "database", title: "Service desk" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Subject", type: "text" },
      { id: "email", name: "E-mail", type: "email" },
      { id: "desc", name: "Description", type: "text" },
      { id: "notes", name: "Anything else?", type: "text" },
    ],
    // A new database has its form view already; reusing its id twice is
    // refused ("Duplicate property or view").
    views: database.views.some((v: { type: string }) => v.type === "form")
      ? database.views
      : [...database.views, { id: "form", name: "Form", type: "form", filters: [], sorts: [] }],
  });
  await ctx.command({
    action: "form.update",
    pageId: db,
    enabled: true,
    internal: false,
    anonymous: true,
    config: { title: "Report a problem", questionStyles: { desc: "long", notes: "long" }, richText: { desc: "document" }, requiredFields },
  });
  const token = (await (await ctx.api.get(`/api/pages/${db}`)).json()).form.token as string;
  return { db, token };
}

async function openView(page: Page, name: string) {
  const views = page.getByRole("group", { name: "Views" });
  await views.waitFor();
  const tab = views.getByRole("button", { name, exact: true });
  if (await tab.isVisible()) await tab.click();
  else {
    await views.getByRole("button", { name: /^More views/ }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
}

// The phone drawer (the sidebar).
// The menu of a space made for the scene. It stands last in the tree: in the
// middle of the screen its menu opens beside the pointer, not under it.
async function openSpaceMenu(page: Page, name: string) {
  const manage = button(page, `Manage space ${name}`).first();
  await manage.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await manage.click();
}
// Quick capture with a database chosen: on its own it shows the first one by
// name, which may be another scene's.
async function captureInto(page: Page, ctx: SceneContext) {
  await waitDialog(page, "Capture");
  await dialog(page, "Capture").locator("label", { hasText: "Database" }).locator("select").selectOption(ctx.ids.databaseId);
}
// What is rarer in the menu of a page, a space or a tab: a level of the
// sheet on phones, a submenu (opened with the keys) elsewhere.
async function openMore(page: Page, name = "More") {
  const level = menu(page).getByRole("menuitem", { name: `${name} …`, exact: true });
  const sub = menu(page).getByRole("menuitem", { name, exact: true });
  await level.or(sub).first().waitFor();
  if (await level.count()) return level.click();
  // The menu may have opened under the pointer, whose entry would take the
  // focus back.
  await page.mouse.move(0, 0);
  await sub.focus();
  await page.keyboard.press("ArrowRight");
}
// The chat's list with three more channels in the seeded space: one with
// unread messages, one muted for good and one for an hour. Only the answer
// says so, the seeded workspace stays as it is.
async function routeMutedChats(page: Page, ctx: SceneContext) {
  let more: Record<string, unknown>[] = [];
  await page.route("**/api/chat/channels?*", async (route) => {
    const response = await route.fetch();
    const data = (await response.json()) as { channels: Record<string, unknown>[]; order?: unknown[] };
    // Asked again for single ones: these are still there.
    if (data.order) {
      data.order.push(...more.map((c) => [c.id, c.lastSeq, c.readSeq]));
      return await route.fulfill({ response, json: data });
    }
    const like = data.channels.find((c) => c.spaceId === ctx.ids.spaceId)!;
    const channel = (n: number, name: string, over: Record<string, unknown>) => ({ ...like, id: `00000000-0000-4000-8000-00000000209${n}`, general: false, name, unread: 3, mentions: 0, notify: "all", ...over });
    more = [channel(1, "launch", {}), channel(2, "lunch", { notify: "muted" }), channel(3, "support", { mutedUntil: FIXED_TIME.getTime() + 3_600_000 })];
    data.channels.push(...more);
    await route.fulfill({ response, json: data });
  });
}

async function openDrawer(page: Page) {
  await page.locator(".mobile-tab-bar, .topbar").getByRole("button", { name: "Open navigation", exact: true }).first().click();
  await page.locator(".nav-open .sidebar").waitFor();
}

// A folder (#1658) with two subfolders, a document below it and some files.
// The files' dates are the day of the run: the scenes show a fixed one.
async function folderFixture(ctx: SceneContext, title: string) {
  const { diagramPng, DIAGRAM_REGIONS } = await import("../../tests/helpers/png");
  const { samplePdf } = await import("../../tests/helpers/pdf");
  const id = await ctx.fixture({ kind: "folder", title });
  const below = async (kind: string, name: string) =>
    (await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, parentId: id, kind, title: name })).id as string;
  const upload = async (pageId: string, name: string, mimeType: string, buffer: Buffer) => {
    const response = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId, file: { name, mimeType, buffer } } });
    if (!response.ok()) throw new Error(`upload: ${response.status()}`);
    return (await response.json()) as { id: string; url: string };
  };
  const contracts = await below("folder", "Contracts");
  await below("folder", "Photos");
  await below("document", "What belongs here");
  await upload(contracts, "Lease.pdf", "application/pdf", samplePdf(["Lease"]));
  const picture = (i: number) => diagramPng(480, 360, DIAGRAM_REGIONS.map((r, k) => ({ ...r, x: (r.x + i * 0.17 + k * 0.03) % 0.75, y: (r.y + i * 0.11) % 0.7 })));
  const files = [
    await upload(id, "Floor plan.png", "image/png", picture(1)),
    await upload(id, "Offer kitchen.pdf", "application/pdf", samplePdf(["Offer for the new kitchen"])),
    await upload(id, "Costs 2026.csv", "text/csv", Buffer.from("Item,Amount\nPaint,240\nTiles,1180\n")),
    await upload(id, "Living room before the renovation, seen from the hallway door.png", "image/png", picture(2)),
    await upload(id, "Measurements.txt", "text/plain", Buffer.from("Hall 3.2 m\n")),
  ];
  return { id, contracts, files };
}
async function folderDates(page: Page) {
  await page.locator(".folder-date").first().waitFor({ state: "attached" });
  await page.locator(".folder-date").evaluateAll((dates) => dates.forEach((d, i) => (d.textContent = `9/${20 - i}/2026`)));
}
// How a folder is shown is kept on the device: set before the page opens.
const folderLook = (page: Page, view: "list" | "tiles") => page.addInitScript((value) => localStorage.setItem("flowplan.folder-look", value), JSON.stringify({ view, sort: "name", dir: "asc" }));
const folderCovers = ["components/folder-view.tsx", "components/file-thumb.tsx", "components/item-menu.ts", "app/folder.css"];
const folderScenes: Scene[] = [
  {
    id: "folder-list",
    group: "Pages",
    title: "Folder as a list",
    covers: [...folderCovers, "components/workspace-app.tsx"],
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation");
      await folderLook(page, "list");
      await ctx.open(`#page=${id}`);
      await page.getByRole("link", { name: "Floor plan.png" }).waitFor();
      await folderDates(page);
    },
  },
  {
    // Full width from a folder above (#1899): the subfolder's switches.
    id: "folder-width-menu",
    group: "Pages",
    title: "Subfolder at the full width of the folder above",
    covers: ["components/workspace-app.tsx", "components/menu-switch.tsx", "lib/folder-width.ts"],
    steps: async (page, ctx) => {
      const { id, contracts } = await folderFixture(ctx, "Renovation (full width)");
      await folderLook(page, "list");
      await ctx.command({ action: "page.update", pageId: id, patch: { full_width_below: true } });
      await ctx.open(`#page=${contracts}`);
      await page.getByRole("link", { name: "Lease.pdf" }).waitFor();
      await folderDates(page);
      await button(page, "Page actions").click();
      const level = menu(page).getByRole("menuitem", { name: "Appearance …", exact: true });
      if (await level.count()) await level.click();
      else await menu(page).getByRole("menuitem", { name: "Appearance", exact: true }).click();
      await menu(page).getByRole("menuitemcheckbox", { name: /Subfolders as well/ }).waitFor();
    },
  },
  {
    id: "folder-tiles",
    group: "Pages",
    title: "Folder as tiles",
    covers: folderCovers,
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation (tiles)");
      await folderLook(page, "tiles");
      await ctx.open(`#page=${id}`);
      await page.locator(".folder-picture canvas, .folder-picture img").first().waitFor();
      await folderDates(page);
    },
  },
  {
    id: "folder-empty",
    group: "Pages",
    title: "Empty folder",
    covers: folderCovers,
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await ctx.fixture({ kind: "folder", title: "Receipts" })}`);
      await page.getByText("The folder is empty").waitFor();
    },
  },
  {
    id: "folder-selection",
    group: "Pages",
    title: "Folder: several files selected, a file's menu",
    covers: [...folderCovers, "components/file-menu.tsx", "components/context-menu.tsx"],
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation (selected)");
      await folderLook(page, "list");
      await ctx.open(`#page=${id}`);
      await page.getByRole("checkbox", { name: "Select Floor plan.png" }).check({ force: true });
      await page.getByRole("checkbox", { name: "Select Offer kitchen.pdf" }).check({ force: true });
      await folderDates(page);
      await button(page, "Actions for Offer kitchen.pdf").click();
      await page.getByRole("menuitem", { name: "Move …" }).waitFor();
    },
  },
  {
    id: "folder-to-record",
    group: "Dialogs",
    title: "Folder: a file as a record in a database",
    covers: ["components/folder-view.tsx", "components/media-target-dialog.tsx", "app/media-reuse.css"],
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation (record)");
      await folderLook(page, "list");
      await ctx.open(`#page=${id}`);
      await folderDates(page);
      // A page another scene makes now does not arrive: with a new list of
      // pages the dialog's list jumps to the chosen one.
      await page.route((url) => url.pathname === "/api/bootstrap", () => {});
      await button(page, "Actions for Offer kitchen.pdf").click();
      await menuEntry(page, "As a record in a database …");
      const target = dialog(page, "As a record in a database");
      await target.getByRole("option", { name: "Projects", exact: true }).first().click();
      await target.getByRole("checkbox", { name: "Add a Files property" }).waitFor();
    },
  },
  {
    id: "folder-more",
    group: "Pages",
    title: "Folder: the rarer actions",
    covers: [...folderCovers, "components/context-menu.tsx"],
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation (more)");
      await folderLook(page, "list");
      await ctx.open(`#page=${id}`);
      await page.getByRole("link", { name: "Floor plan.png" }).waitFor();
      await folderDates(page);
      await button(page, "More actions").click();
      await page.getByRole("menuitem", { name: "Download folder as ZIP" }).waitFor();
    },
  },
  {
    // The target is published and a document shows one of the files: what
    // the move changes is said before it.
    id: "folder-move",
    group: "Dialogs",
    title: "Move files to another folder",
    covers: ["components/folder-target-dialog.tsx", "components/move-target-picker.tsx", "app/folder.css", "app/move-target-picker.css"],
    steps: async (page, ctx) => {
      const { id, contracts, files } = await folderFixture(ctx, `Renovation (${ctx.variant.id})`);
      await ctx.fixture({ title: "Plan of the flat", html: `<p>The plan:</p><img src="${files[0].url}" alt="Floor plan">` });
      await ctx.command({ action: "page.publish", pageId: contracts, enabled: true });
      await folderLook(page, "list");
      await ctx.open(`#page=${id}`);
      await button(page, "Actions for Floor plan.png").click();
      await page.getByRole("menuitem", { name: "Move …" }).click();
      await waitDialog(page, "Move to a folder");
      await page.getByLabel("Search folder").fill("Contracts");
      // This run's own: the other variants have a folder of the same name.
      await page.getByRole("option").filter({ hasText: `Renovation (${ctx.variant.id})` }).filter({ hasText: "Contracts" }).first().click();
      await page.locator(".folder-effects").waitFor();
    },
  },
];

// The meeting block's own dialogs. The meeting is the scene's: its status,
// the workspace's settings and the day's events are stand-ins.
async function openMeetingBlock(page: Page, ctx: SceneContext, title: string) {
  const meeting = "5b0f3c52-8d1e-4a57-9c35-0f6f0c7a1249";
  const json = (body: unknown) => (route: Route) => route.fulfill({ json: body });
  await page.route(
    `**/api/meetings/${meeting}`,
    json({
      id: meeting,
      status: "done",
      error: null,
      durationMs: 2_481_000,
      sessions: [{ n: 1, offsetMs: 0, durationMs: 2_481_000, state: "done", by: "someone", byName: "Ada" }],
      audio: [{ session: 1, track: "me", url: "/api/files/x" }],
      audioUntil: null,
      summarizedAt: 1,
      consentRequired: true,
      transcription: true,
    }),
  );
  await page.route(`**/api/meetings/${meeting}/retranscribe`, json({ status: "done", edited: 2, started: false }));
  await page.route("**/api/meetings/settings?*", json({ consentRequired: true, consentText: "", defaultConsentText: "This meeting is being recorded and transcribed.", transcription: true }));
  await page.route("**/api/meetings/events?*", json({ events: [] }));
  const id = await ctx.fixture({
    title,
    html:
      `<div data-meeting="${meeting}" data-meeting-title="Weekly product meeting" data-meeting-date="2026-11-11" data-meeting-attendees='[{"name":"Grace"}]' data-meeting-instructions="auto"><p class="meeting-title">Weekly product meeting</p><div class="meeting-parts">` +
      `<div data-meeting-part="summary"><h3>Tasks</h3><ul><li><p>Put the budget into practice</p></li></ul></div><div data-meeting-part="agenda"><p>Budget</p></div>` +
      `<div data-meeting-part="transcript"><p data-segment="s1" data-start="3" data-end="11" data-speaker="Ada" data-track="me" data-session="1">Welcome, today is about the budget.</p></div></div></div><p></p>`,
  });
  await ctx.open(`#page=${id}`);
  await button(page, "Meeting settings").click();
}
const meetingScenes: Scene[] = [
  {
    id: "meeting-consent",
    group: "Dialogs",
    title: "Meeting – consent before recording",
    covers: ["components/meeting-block.tsx"],
    steps: async (page, ctx) => {
      await openMeetingBlock(page, ctx, "Meeting with consent");
      await page.getByRole("menuitem", { name: "Continue recording" }).click();
      await waitDialog(page, "Consent");
      await dialog(page, "Consent").getByRole("checkbox").check();
    },
  },
  {
    id: "meeting-transcribe-again",
    group: "Dialogs",
    title: "Meeting – transcribe again with corrected passages",
    covers: ["components/meeting-block.tsx"],
    steps: async (page, ctx) => {
      await openMeetingBlock(page, ctx, "Meeting with corrections");
      await page.getByRole("menuitem", { name: "Transcribe again" }).click();
      await waitDialog(page, "Transcribe again");
    },
  },
];

// Versions of a file (#1659): a PDF with three contents, the second one
// annotated. The days are the run's: the list shows fixed ones.
const versionCovers = ["components/file-versions-dialog.tsx", "components/file-versions.tsx", "components/file-content.ts", "app/file-versions.css"];
async function versionedPdf(page: Page, ctx: SceneContext, title: string, annotateLast = false) {
  const { samplePdf } = await import("../../tests/helpers/pdf");
  const folder = await ctx.fixture({ kind: "folder", title });
  const send = async (fields: Record<string, string>, text: string) => {
    const response = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { ...fields, file: { name: "Offer kitchen.pdf", mimeType: "application/pdf", buffer: samplePdf([text]) } } });
    if (!response.ok()) throw new Error(`upload: ${response.status()} ${await response.text()}`);
    return (await response.json()) as { id: string; url: string };
  };
  const annotate = async (id: string) => {
    const doc = { format: "flowplan-ink", version: 1, unit: "pt", pages: { "1": [{ id: "mark", type: "highlighter", color: "#ffd54a", width: 14, points: [70, 68, 0.5, 170, 68, 0.5, 260, 68, 0.5] }] } };
    const response = await ctx.api.post(`/api/files/${id}/ink`, { headers: { origin: ctx.origin }, data: { base: 0, doc } });
    if (!response.ok()) throw new Error(`ink: ${response.status()} ${await response.text()}`);
  };
  const { id } = await send({ pageId: folder }, "Offer for the new kitchen: 8,400");
  const next = (text: string) => send({ purpose: "version", fileId: id }, text);
  await next("Offer for the new kitchen: 7,900");
  if (!annotateLast) await annotate(id);
  await next("Offer for the new kitchen, with the worktop: 8,150");
  if (annotateLast) await annotate(id);
  await page.route(`**/api/files/${id}/versions`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (Array.isArray(json.versions)) json.versions.forEach((v: { createdAt: string }, i: number) => (v.createdAt = `2026-09-${20 - 4 * i} 0${9 - i}:15:00`));
    await route.fulfill({ response, json });
  });
  await folderLook(page, "list");
  await ctx.open(`#page=${folder}`);
  await page.getByRole("link", { name: "Offer kitchen.pdf" }).waitFor();
  await folderDates(page);
  return { folder, id };
}
// A whole folder chosen on the computer (#1660): handed to the page as its
// folder picker does, which phones do not have.
async function pickTree(page: Page, folderId: string, spaceId: string, files: Record<string, string>) {
  await page.evaluate(
    ({ folderId, spaceId, files }) => {
      const picked = Object.entries(files).map(([path, content]) => {
        const file = new File([content], path.split("/").pop()!, { type: path.endsWith(".pdf") ? "application/pdf" : "text/plain" });
        Object.defineProperty(file, "webkitRelativePath", { value: path });
        return file;
      });
      window.dispatchEvent(new CustomEvent("flowplan:folder-upload", { detail: { folderId, spaceId, files: [], tree: { picked } } }));
    },
    { folderId, spaceId, files },
  );
}
// Links to collect files (#1661): the owner's dialog on a real folder, the
// visitor's page on a real link with the sending made up, so nothing depends
// on the spam check's seconds.
const collectOwnerCovers = ["components/collect-dialog.tsx", "app/collect.css"];
const collectPageCovers = ["app/collect/[token]/page.tsx", "components/collect-client.tsx", "components/collect-frame.tsx", "components/form-proof.tsx", "app/collect.css"];
const COLLECT_UNTIL = Date.UTC(2030, 5, 30, 16);
async function collectLink(ctx: SceneContext, title: string, extra: Record<string, unknown> = {}) {
  const pageId = await ctx.fixture({ kind: "folder", title });
  const link = (await ctx.command({
    action: "collect.create",
    pageId,
    title: "Photos of the summer party",
    intro: "Please send your best pictures by the end of June.\nWe make a book out of them.",
    expiresAt: COLLECT_UNTIL,
    options: { types: ["image", "video"] },
    ...extra,
  })) as { id: string; url: string };
  return { pageId, id: link.id, path: new URL(link.url).pathname };
}
const collectFile = (name: string, kb: number, mimeType = "image/jpeg") => ({ name, mimeType, buffer: Buffer.alloc(kb * 1024, 1) });
// Files whose name begins with "Way" stay on their way.
async function collectAnswers(page: Page) {
  let last = 0;
  const onWay = new Set<string>();
  await page.route("**/api/collect/**", async (route) => {
    const request = route.request();
    const [, what, file] = new URL(request.url()).pathname.split("/").slice(3);
    const json = (body: unknown) => route.fulfill({ json: body });
    if (what === "challenge") return await json({ challenge: null });
    if (what === "visit") return await json(request.method() === "GET" ? { files: [] } : { visit: "gallery" });
    if (what === "done") return await json({ ok: true });
    if (!file) {
      const { name } = request.postDataJSON() as { name: string };
      const id = String(++last);
      if (name.startsWith("Way")) onWay.add(id);
      return await json({ id, partSize: 8 * 1024 * 1024 });
    }
    if (request.method() === "PUT") return onWay.has(file) ? undefined : await json({ received: 1 });
    return await json({ id: file, name: file === "1" ? "Dance floor.jpg" : "Garland.jpg", size: file === "1" ? 2_400 * 1024 : 1_100 * 1024 });
  });
}
async function collectStart(page: Page, ctx: SceneContext, title: string) {
  const { path } = await collectLink(ctx, title);
  await collectAnswers(page);
  await ctx.open(path);
  await page.getByLabel("Your name").fill("Ada Jensen");
  await button(page, "On to the files").click();
  await page.getByText("Choose files", { exact: true }).waitFor();
}
const collectPick = (page: Page, files: ReturnType<typeof collectFile>[]) => page.locator('.collect-pick input[type="file"]').setInputFiles(files);
const collectScenes: Scene[] = [
  {
    id: "collect-links",
    group: "Dialogs",
    title: "Collect files: a folder's links",
    covers: [...collectOwnerCovers, "components/folder-view.tsx", "components/link-protection.tsx"],
    steps: async (page, ctx) => {
      const { pageId } = await collectLink(ctx, "Party (links)");
      const second = (await ctx.command({ action: "collect.create", pageId, title: "Receipts for the tax return", password: crypto.randomUUID(), expiresAt: null })) as { id: string };
      await ctx.command({ action: "collect.update", pageId, id: second.id, enabled: false });
      await ctx.open(`#page=${pageId}`);
      await button(page, "More actions").click();
      await page.getByRole("menuitem", { name: "Collect files …" }).click();
      await waitDialog(page, "Collect files");
      await dialog(page, "Collect files").getByText("paused").waitFor();
      // The addresses are new with every run.
      await page.locator(".collect-url input").evaluateAll((inputs) => inputs.forEach((i, n) => ((i as HTMLInputElement).value = `https://flowplan.example/collect/${n + 1}`)));
    },
  },
  {
    id: "collect-new",
    group: "Dialogs",
    title: "Collect files: a new link",
    covers: collectOwnerCovers,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Party (new)" });
      await ctx.open(`#page=${id}`);
      await button(page, "More actions").click();
      await page.getByRole("menuitem", { name: "Collect files …" }).click();
      await waitDialog(page, "Collect files");
      await button(dialog(page, "Collect files"), "New link to collect files").click();
      await page.getByRole("textbox", { name: "Title" }).last().fill("Photos of the summer party");
      await page.getByRole("checkbox", { name: "Images" }).check();
      await page.getByText("Limits", { exact: true }).click();
    },
  },
  {
    id: "collect-share-dialog",
    group: "Dialogs",
    title: "Share dialog of a folder – links and collecting files",
    covers: ["components/share-dialog.tsx", "app/share-dialog.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Party (share)" });
      await ctx.open(`#page=${id}`);
      await openShare(page, ctx);
      await waitDialog(page, "Share page");
      await dialog(page, "Share page").getByRole("tab", { name: /^Links/ }).click();
      await dialog(page, "Share page").getByText("Collect files", { exact: true }).waitFor();
    },
  },
  {
    id: "collect-start",
    group: "Public",
    title: "Send files – the start",
    signedOut: true,
    covers: collectPageCovers,
    steps: async (page, ctx) => {
      const { path } = await collectLink(ctx, "Party (start)", { options: { types: ["image", "video"], email: "optional" } });
      await collectAnswers(page);
      await ctx.open(path);
      await page.getByLabel("Your name").waitFor();
    },
  },
  {
    id: "collect-sending",
    group: "Public",
    title: "Send files – on their way, arrived and refused",
    signedOut: true,
    covers: collectPageCovers,
    steps: async (page, ctx) => {
      await collectStart(page, ctx, "Party (sending)");
      await collectPick(page, [collectFile("Dance floor.jpg", 2_400), collectFile("Garland.jpg", 1_100)]);
      await page.locator('.collect-files [data-state="sent"]').nth(1).waitFor();
      await collectPick(page, [collectFile("Way to the lake.jpg", 3_100), collectFile("Way back.mp4", 5_200, "video/mp4"), collectFile("Cake.jpg", 900), collectFile("Guest list.xlsx", 40)]);
      await page.locator('.collect-files [data-state="refused"]').waitFor();
      await page.locator('.collect-files [data-state="sending"]').nth(1).waitFor();
    },
  },
  {
    id: "collect-done",
    group: "Public",
    title: "Send files – done",
    signedOut: true,
    covers: collectPageCovers,
    steps: async (page, ctx) => {
      await collectStart(page, ctx, "Party (done)");
      await collectPick(page, [collectFile("Dance floor.jpg", 2_400), collectFile("Garland.jpg", 1_100)]);
      await page.locator('.collect-files [data-state="sent"]').nth(1).waitFor();
      await button(page, "Done").click();
      await page.getByRole("heading", { name: "Thank you, everything is there" }).waitFor();
    },
  },
  {
    id: "collect-ended",
    notFound: true,
    group: "Public",
    title: "Send files – a link that takes nothing",
    signedOut: true,
    covers: collectPageCovers,
    steps: async (page, ctx) => {
      const { pageId, id, path } = await collectLink(ctx, "Party (ended)");
      await ctx.command({ action: "collect.update", pageId, id, enabled: false });
      await ctx.open(path);
      await page.getByRole("heading", { name: "You can't send anything here right now" }).waitFor();
    },
  },
  {
    id: "collect-password",
    group: "Public",
    title: "Send files – the password",
    signedOut: true,
    covers: [...collectPageCovers, "components/share-password-form.tsx"],
    steps: async (page, ctx) => {
      const { path } = await collectLink(ctx, "Party (password)", { password: crypto.randomUUID() });
      await ctx.open(path);
      await page.getByRole("heading", { name: "This link is protected" }).waitFor();
    },
  },
];
// Editing office files (#1664). The gallery's server has no office server,
// so Flowplan's own editors open the files. What the app hears of an office
// server is made up here, scene by scene, and its editor is a sheet of paper
// served from this origin; those scenes use an OpenDocument file, which the
// own editors leave alone.
const officeCovers = [
  "components/office-edit-link.tsx",
  "lib/office-client.ts",
  "app/office-edit.css",
];
const officePageCovers = [
  "components/office-page.tsx",
  "app/office/[id]/page.tsx",
  "app/office-edit.css",
];
const OFFICE_DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const OFFICE_ODT = "application/vnd.oasis.opendocument.text";
const OFFICE_XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
async function officeUpload(
  ctx: SceneContext,
  pageId: string,
  name: string,
  mimeType: string,
  buffer: Buffer,
) {
  const response = await ctx.api.post("/api/upload", {
    headers: { origin: ctx.origin },
    multipart: { pageId, file: { name, mimeType, buffer } },
  });
  if (!response.ok()) throw new Error(`upload: ${response.status()}`);
  return (await response.json()) as { id: string; url: string };
}
async function openDocument(ctx: SceneContext, title: string) {
  const { odt } = await import("../../tests/helpers/office-fixtures");
  const pageId = await ctx.fixture({ kind: "folder", title });
  return await officeUpload(
    ctx,
    pageId,
    "Letter to the landlord.odt",
    OFFICE_ODT,
    await odt([{ heading: 1, text: "The kitchen" }]),
  );
}
async function officeFiles(ctx: SceneContext, pageId: string) {
  const { docx } = await import("../../tests/helpers/office-fixtures");
  const upload = (name: string, mimeType: string, buffer: Buffer) =>
    officeUpload(ctx, pageId, name, mimeType, buffer);
  return {
    letter: await upload("Letter to the landlord.docx", OFFICE_DOCX, await docx([{ heading: 1, text: "The kitchen" }, { text: "Dear Ms Jensen, we would like to renovate the kitchen in spring." }, { bullet: "New worktop" }, { bullet: "Tiles behind the sink" }], { plain: true })),
    costs: await upload("Costs.xlsx", OFFICE_XLSX, await excelWorkbook({ Costs: [["Item", "Amount"], ["Paint", "240"], ["Tiles", "1180"]] })),
  };
}
// Opens `hash` with an office server the app was told of.
async function withOffice(page: Page, ctx: SceneContext, hash: string) {
  const office = { edit: ["docx", "xlsx", "pptx", "odt", "ods", "odp"], view: ["doc", "xls", "ppt"], newFormat: "ooxml" };
  const answer = async (route: Parameters<Parameters<Page["route"]>[1]>[0], patch: (json: any) => object) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const response = await route.fetch({ headers });
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ response, json: patch(await response.json()) });
  };
  await page.route("**/api/bootstrap?*", (route) => answer(route, (boot) => ({ ...boot, instance: { ...boot.instance, office } })));
  await page.route("**/api/pages/*/folder?*", (route) => answer(route, (listing) => ({ ...listing, office: true })));
  await page.route("**/api/files/*/name", (route) => answer(route, (file) => ({ ...file, office: "edit" })));
  await ctx.open("#tasks");
  // The start page loads the bootstrap again, through this route.
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/bootstrap?")),
    page.evaluate(() => {
      location.hash = "home";
    }),
  ]);
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
}
async function officeEditor(
  page: Page,
  ctx: SceneContext,
  title: string,
  {
    mode = "edit",
    minutes = 600,
  }: { mode?: "edit" | "view"; minutes?: number } = {},
) {
  const letter = await openDocument(ctx, title);
  await page.route("**/api/office/open", async (route) =>
    route.fulfill({
      json: {
        name: "Letter to the landlord.odt",
        mode,
        action: `${ctx.origin}/gallery-office-editor`,
        origin: ctx.origin,
        token: "gallery",
        ttl: (await page.evaluate(() => Date.now())) + minutes * 60_000,
      },
    }),
  );
  await page.route("**/gallery-office-editor", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><meta charset="utf-8"><title>Editor</title><style>body{margin:0;padding:24px;background:#d9d9d9;font:16px/1.6 sans-serif}article{max-width:560px;min-height:640px;margin:auto;padding:48px;background:#fff;color:#222}</style><article><h1>The kitchen</h1><p>Dear Ms Jensen, we would like to renovate the kitchen in spring.</p></article><script>parent.postMessage(JSON.stringify({MessageId:"App_LoadingStatus",Values:{Status:"Document_Loaded"}}),"*")</script>`,
    }),
  );
  await ctx.open(`/office/${letter.id}`);
  await page.frameLocator(".office-page-frame").getByRole("heading", { name: "The kitchen" }).waitFor();
}
// Flowplan's own editors, with a file made in the folder or uploaded there.
const ownOffice = ["components/office/office-screen.tsx", "components/office/download.tsx", "app/office.css"];
const ownSheet = [
  ...ownOffice,
  "components/office/sheet-editor.tsx",
  "components/office/sheet/toolbar.tsx",
  "components/office/sheet/tabs.tsx",
  "components/office/sheet/overlay.tsx",
  "components/office/sheet/list-arrow.tsx",
  "app/office-sheet.css",
];
const ownSlides = [
  ...ownOffice,
  "components/office/slides-editor.tsx",
  ...["canvas", "native", "rail", "text-editor", "tools", "view"].map(
    (name) => `components/office/slides/${name}.tsx`,
  ),
  "app/office-slides.css",
];
const SHEET_ROWS = [
  ["Item", "Amount", "Tax", "Total"],
  ...[
    ["Paint", 240],
    ["Tiles", 1180],
    ["Worktop", 860],
    ["Lamps", 320],
    ["Plumber", 1450],
  ].map(([item, amount], i) => [
    String(item),
    String(amount),
    `=B${i + 2}*0.19`,
    `=B${i + 2}+C${i + 2}`,
  ]),
];
async function ownSheetScene(page: Page, ctx: SceneContext, title: string) {
  const pageId = await ctx.fixture({ kind: "folder", title });
  const response = await ctx.api.post("/api/office/new", {
    headers: { origin: ctx.origin },
    data: { pageId, kind: "sheet", name: "Costs" },
  });
  if (!response.ok()) throw new Error(`office/new: ${response.status()}`);
  await ctx.open(`#office/${((await response.json()) as { id: string }).id}`);
  await page
    .locator(".office-screen[data-shown] .sheet-grid canvas")
    .first()
    .waitFor();
  const cell = page.getByRole("textbox", { name: "Cell to go to" });
  // Row by row, from cell to cell with the Tab key.
  for (const [r, row] of SHEET_ROWS.entries()) {
    await cell.fill(`A${r + 1}`);
    await cell.press("Enter");
    for (const text of row) {
      await page.keyboard.type(text);
      await page.keyboard.press("Tab");
    }
  }
  await cell.fill("D2");
  await cell.press("Enter");
  await page
    .locator(".office-state[data-state=saved]")
    .waitFor({ state: "attached" });
}
async function ownSlidesScene(page: Page, ctx: SceneContext, title: string) {
  const { deck } = await import("../../tests/helpers/office-deck");
  const pageId = await ctx.fixture({ kind: "folder", title });
  const file = await officeUpload(
    ctx,
    pageId,
    "Kitchen.pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    await deck([
      { title: "The new kitchen", text: "Our plan for spring" },
      { title: "What happens when", body: ["Paint in January", "Tiles in February", "Worktop in March"] },
      { title: "Costs", table: [["Item", "Amount"], ["Paint", "240 €"], ["Tiles", "1,180 €"], ["Worktop", "860 €"]] },
    ]),
  );
  await ctx.open(`#office/${file.id}`);
  await page
    .locator(".office-screen[data-shown] .os-slide-button")
    .first()
    .waitFor();
  await page.locator(".os-room").getByText("The new kitchen").first().waitFor();
}
const ownDocument = [
  ...ownOffice,
  "components/office/document-editor.tsx",
  ...["find-bar", "insert-menu", "menu", "pointer-menu", "review", "shell", "toolbar"].map(
    (name) => `components/office/document/${name}.tsx`,
  ),
  "app/office-document.css",
];
async function ownDocumentScene(page: Page, ctx: SceneContext, title: string) {
  const { letter } = await officeFiles(
    ctx,
    await ctx.fixture({ kind: "folder", title }),
  );
  await ctx.open(`#office/${letter.id}`);
  await page
    .locator(".office-screen[data-shown] .superdoc-line")
    .first()
    .waitFor();
}
const officeScenes: Scene[] = [
  {
    id: "office-own-document",
    group: "Pages",
    title: "Flowplan's own text document editor",
    covers: ownDocument,
    steps: async (page, ctx) =>
      await ownDocumentScene(page, ctx, "Renovation (own document)"),
  },
  {
    id: "office-own-document-review",
    group: "Pages",
    title: "Flowplan's own text document editor: comments and changes",
    covers: ownDocument,
    steps: async (page, ctx) => {
      const { docx } = await import("../../tests/helpers/office-fixtures");
      const by = 'w:author="Mara Jensen" w:date="2027-03-01T10:00:00Z"';
      const pageId = await ctx.fixture({ kind: "folder", title: "Renovation (own review)" });
      const letter = await officeUpload(
        ctx,
        pageId,
        "Letter to the landlord.docx",
        OFFICE_DOCX,
        await docx(
          [
            { heading: 1, text: "The kitchen" },
            {
              raw: `<w:p><w:r><w:t xml:space="preserve">Dear Ms Jensen, we would like to renovate the kitchen </w:t></w:r><w:del w:id="901" ${by}><w:r><w:delText>in spring</w:delText></w:r></w:del><w:ins w:id="902" ${by}><w:r><w:t>in March</w:t></w:r></w:ins><w:r><w:t>.</w:t></w:r></w:p>`,
            },
            { bullet: "New worktop" },
            { bullet: "Tiles behind the sink" },
          ],
          { plain: true },
        ),
      );
      await ctx.open(`#office/${letter.id}`);
      await page.locator(".office-screen[data-shown] .superdoc-line").first().waitFor();
      await button(page, /^Comments and changes/).first().click();
      await page.locator(".office-doc-review").getByText("Mara Jensen").first().waitFor();
    },
  },
  {
    id: "office-own-document-outline",
    group: "Pages",
    title: "Flowplan's own text document editor: outline and inserting",
    covers: ["components/office/document/outline.tsx", "components/office/document/insert-menu.tsx", "app/office-document.css"],
    steps: async (page, ctx) => {
      await ownDocumentScene(page, ctx, "Renovation (own outline)");
      await button(page, "Outline").first().click();
      await page.locator(".office-doc-outline").getByText("The kitchen").first().waitFor();
      if (page.viewportSize()!.width > 768) {
        await button(page, "Insert").first().click();
        await page.getByRole("menuitem", { name: "Table of contents" }).waitFor();
      }
    },
  },
  {
    id: "office-own-document-page",
    group: "Dialogs",
    title: "Flowplan's own text document editor: page setup",
    covers: ["components/office/document/page-dialog.tsx", "app/office-document.css"],
    steps: async (page, ctx) => {
      await ownDocumentScene(page, ctx, "Renovation (own page setup)");
      await button(page, "Page setup").first().click();
      await waitDialog(page, "Page setup");
    },
  },
  {
    id: "office-own-sheet-rules",
    group: "Pages",
    // Saving waits for the clock to go on.
    realTime: true,
    title: "Flowplan's own spreadsheet editor: conditional formatting",
    covers: ["components/office/sheet/panel.tsx", "components/office/sheet/rules-panel.tsx", "app/office-sheet.css"],
    steps: async (page, ctx) => {
      await ownSheetScene(page, ctx, "Renovation (own rules)");
      await button(page, "Data").first().click();
      await page.getByRole("menuitem", { name: /^Conditional formatting/ }).click();
      await button(page, "New rule").first().click();
      await button(page, "Save rule").first().waitFor();
    },
  },
  {
    id: "office-own-sheet-chart",
    group: "Pages",
    // Saving waits for the clock to go on.
    realTime: true,
    title: "Flowplan's own spreadsheet editor: a chart and its panel",
    covers: ["components/office/sheet/chart-layer.tsx", "components/office/sheet/chart-panel.tsx", "app/office-sheet.css"],
    steps: async (page, ctx) => {
      await ownSheetScene(page, ctx, "Renovation (own chart)");
      await button(page, "Data").first().click();
      await page.getByRole("menuitem", { name: /^Insert chart/ }).click();
      await page.getByRole("complementary", { name: "Chart" }).waitFor();
    },
  },
  {
    id: "office-own-sheet-list",
    group: "Pages",
    // Saving waits for the clock to go on.
    realTime: true,
    title: "Flowplan's own spreadsheet editor: a dropdown list",
    covers: ["components/office/sheet/list-panel.tsx", "app/office-sheet.css"],
    steps: async (page, ctx) => {
      await ownSheetScene(page, ctx, "Renovation (own list)");
      await button(page, "Data").first().click();
      await page.getByRole("menuitem", { name: /^Dropdown list/ }).click();
      await page.getByText("Other values").first().waitFor();
    },
  },
  {
    id: "office-own-sheet-database",
    group: "Pages",
    // Saving waits for the clock to go on.
    realTime: true,
    title: "Flowplan's own spreadsheet editor: inserting a database",
    covers: ["components/office/sheet/database-panel.tsx", "app/office-sheet.css"],
    steps: async (page, ctx) => {
      await ownSheetScene(page, ctx, "Renovation (own database)");
      await button(page, "Data").first().click();
      await page.getByRole("menuitem", { name: /^Insert Flowplan database/ }).click();
      await page.getByRole("heading", { name: "Insert Flowplan database" }).waitFor();
    },
  },
  {
    id: "office-own-sheet-find",
    group: "Pages",
    // Saving waits for the clock to go on.
    realTime: true,
    title: "Flowplan's own spreadsheet editor: find and replace",
    covers: ["components/office/sheet/find-bar.tsx", "app/office-sheet.css"],
    steps: async (page, ctx) => {
      await ownSheetScene(page, ctx, "Renovation (own find)");
      await button(page, /^Find and replace/).first().click();
      await page.keyboard.type("paint");
      await page.getByText(/^1( of 1)?$/).last().waitFor();
    },
  },
  {
    id: "office-own-sheet",
    group: "Pages",
    // Saving waits for the clock to go on.
    realTime: true,
    title: "Flowplan's own spreadsheet editor",
    covers: ownSheet,
    steps: async (page, ctx) =>
      await ownSheetScene(page, ctx, "Renovation (own sheet)"),
  },
  {
    id: "office-own-sheet-functions",
    group: "Pages",
    // Saving waits for the clock to go on.
    realTime: true,
    timeout: 90_000,
    title: "Flowplan's own spreadsheet editor: functions",
    covers: ownSheet,
    steps: async (page, ctx) => {
      await ownSheetScene(page, ctx, "Renovation (own functions)");
      await button(page, "Functions").first().click();
      await page.getByRole("menu").first().waitFor();
    },
  },
  {
    id: "office-own-slides",
    group: "Pages",
    title: "Flowplan's own presentation editor",
    covers: ownSlides,
    steps: async (page, ctx) =>
      await ownSlidesScene(page, ctx, "Renovation (own slides)"),
  },
  // What is chosen on a slide has its tools in the second bar: a text, a table.
  {
    id: "office-own-slides-text",
    group: "Pages",
    title: "Flowplan's own presentation editor: the tools of a text",
    covers: ["components/office/slides/tools.tsx", "app/office-slides.css"],
    steps: async (page, ctx) => {
      await ownSlidesScene(page, ctx, "Renovation (own slide text)");
      await page.locator(".os-slide-button").nth(1).click();
      await page.locator(".os-room").getByText("Tiles in February", { exact: true }).first().click();
      await button(page.getByRole("toolbar", { name: "Formatting", exact: true }), "Bulleted list").waitFor();
    },
  },
  {
    id: "office-own-slides-table",
    group: "Pages",
    title: "Flowplan's own presentation editor: the tools of a table",
    covers: ["components/office/slides/tools.tsx", "app/office-slides.css"],
    steps: async (page, ctx) => {
      await ownSlidesScene(page, ctx, "Renovation (own slide table)");
      await page.locator(".os-slide-button").nth(2).click();
      await page.locator(".os-room").getByText("Worktop", { exact: true }).first().click();
      await button(page.getByRole("toolbar", { name: "Formatting", exact: true }), "Rows").click();
      await page.getByRole("menuitem", { name: "Insert row below", exact: true }).waitFor();
    },
  },
  {
    id: "office-own-slides-present",
    group: "Pages",
    title: "Flowplan's own presentation editor: presenting",
    covers: ["components/office/slides/present.tsx", "app/office-slides.css"],
    steps: async (page, ctx) => {
      await ownSlidesScene(page, ctx, "Renovation (own presenting)");
      await button(page, "Present").first().click();
      await page.locator(".os-present").first().waitFor();
    },
  },
  {
    id: "office-own-presenter",
    group: "Pages",
    title: "Flowplan's own presentation editor: the presenter view",
    devices: ["desktop"],
    covers: ["components/office/slides/presenter.tsx", "components/office/slides/presenter-page.tsx", "app/office-slides.css"],
    steps: async (page, ctx) => {
      // The slides run in another tab, this one shows what the presenter sees.
      await ownSlidesScene(page, ctx, "Renovation (own presenter view)");
      const slides = await page.context().newPage();
      await slides.goto(page.url());
      const start = button(slides, "Present with presenter view").first();
      await start.waitFor();
      const [view] = await Promise.all([slides.waitForEvent("popup"), start.click()]);
      await view.waitForURL(/\/presenter/);
      const url = view.url();
      await view.close();
      await page.goto(url);
      await page.getByRole("region", { name: "Next slide" }).getByText("What happens when").first().waitFor();
    },
  },
  {
    id: "office-own-download",
    group: "Pages",
    title: "Flowplan's own text document editor: downloading in other formats",
    covers: ["components/office/download.tsx", "components/office/office-screen.tsx", "app/office.css"],
    steps: async (page, ctx) => {
      await ownDocumentScene(page, ctx, "Renovation (own download)");
      await button(page, "Download").first().click();
      await page.getByRole("menuitem", { name: /^Markdown/ }).waitFor();
    },
  },
  {
    id: "new-page-office",
    group: "Dialogs",
    title: "New page: a new spreadsheet",
    path: "#new",
    covers: ["components/new-page-dialog.tsx", "app/new-page-dialog.css"],
    steps: async (page) => {
      await waitDialog(page, "New page");
      await dialog(page, "New page")
        .getByRole("radio", { name: /^Spreadsheet/ })
        .click();
      await button(dialog(page, "New page"), "Create file").waitFor();
    },
  },
  {
    id: "office-folder-new",
    group: "Pages",
    title: "Folder with an office server: a new file",
    covers: [...officeCovers, "components/folder-view.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Renovation (office)" });
      await officeFiles(ctx, id);
      await folderLook(page, "list");
      await withOffice(page, ctx, `page=${id}`);
      await page.getByRole("link", { name: "Costs.xlsx" }).waitFor();
      await folderDates(page);
      await button(page, "New office file").click();
      await page.getByRole("menuitem", { name: "Spreadsheet" }).waitFor();
    },
  },
  {
    id: "office-folder-menu",
    group: "Pages",
    title: "Folder with an office server: a file's menu, its second level",
    covers: [...officeCovers, "components/folder-view.tsx", "components/file-menu.tsx", "components/context-menu.tsx", "components/context-menu-sheet.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Renovation (edit)" });
      await officeFiles(ctx, id);
      await folderLook(page, "list");
      await withOffice(page, ctx, `page=${id}`);
      await page.getByRole("link", { name: "Costs.xlsx" }).waitFor();
      await folderDates(page);
      await button(page, "Actions for Letter to the landlord.docx").click();
      await page.getByRole("menuitem", { name: "Edit", exact: true }).waitFor();
      await secondLevel(page);
    },
  },
  {
    id: "office-cards",
    group: "Pages",
    title: "Office files in a document, with Edit",
    covers: [...officeCovers, "components/office-card.tsx", "components/sheet-card.tsx"],
    steps: async (page, ctx) => {
      const { letter, costs } = await officeFiles(ctx, await ctx.fixture({ kind: "folder", title: "Renovation (files)" }));
      const card = (kind: "office" | "sheet", url: string, name: string) => `<div data-${kind}-file="true" data-title="${name}" class="${kind}-block"><a href="${url}">${name}</a></div>`;
      const id = await ctx.fixture({ title: "The kitchen", html: `<p>What we have so far:</p>${card("office", letter.url, "Letter to the landlord.docx")}${card("sheet", costs.url, "Costs.xlsx")}<p>Answer by Friday.</p>` });
      await withOffice(page, ctx, `page=${id}`);
      await page.locator("a.office-card-edit").nth(1).waitFor();
    },
  },
  {
    id: "office-viewer-edit",
    group: "Dialogs",
    title: "Preview of a text document, with Edit",
    covers: [...officeCovers, "components/office-viewer-dialog.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Renovation (preview)" });
      await officeFiles(ctx, id);
      await folderLook(page, "list");
      await withOffice(page, ctx, `page=${id}`);
      await page.getByRole("link", { name: "Letter to the landlord.docx" }).click();
      const viewer = page.getByRole("dialog", { name: "Letter to the landlord.docx" });
      await viewer.getByText("New worktop").waitFor();
      await viewer.locator(".office-edit-tool").waitFor();
    },
  },
  {
    id: "office-sheet-viewer-edit",
    group: "Dialogs",
    title: "Preview of a spreadsheet, with Edit",
    covers: [...officeCovers, "components/sheet-viewer-dialog.tsx", "app/sheet-viewer.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Renovation (sheet)" });
      await officeFiles(ctx, id);
      await folderLook(page, "list");
      await withOffice(page, ctx, `page=${id}`);
      await page.getByRole("link", { name: "Costs.xlsx" }).click();
      const viewer = page.getByRole("dialog", { name: "Costs.xlsx" });
      await viewer.getByText("Tiles").waitFor();
      await viewer.locator(".office-edit-tool").waitFor();
    },
  },
  // A cell's whole text below the table, a column made wider (#2084).
  {
    id: "sheet-viewer-cell",
    group: "Dialogs",
    title: "Preview of a spreadsheet: the selected cell's whole text",
    covers: ["components/sheet-viewer-dialog.tsx", "app/sheet-viewer.css"],
    steps: async (page, ctx) => {
      const note = "The tiler comes on the second Monday in May, if the delivery arrives in time. He needs the old tiles gone, the wall dry and the power switched off in the kitchen. Ask for the invoice in two parts: material now, work once it is done.";
      const id = await ctx.fixture({ kind: "folder", title: "Renovation (cell)" });
      const sheet = await excelWorkbook({ Plan: [["Item", "Amount", "Notes", "Who"], ["Paint", "240", "Two coats, white", "Robin"], ["Tiles", "1180", note, "Kim"], ["Worktop", "760", "Oak, 38 mm", "Robin"]] });
      await officeUpload(ctx, id, "Plan.xlsx", OFFICE_XLSX, sheet);
      await folderLook(page, "list");
      await ctx.open(`#page=${id}`);
      await page.getByRole("link", { name: "Plan.xlsx" }).click();
      const viewer = page.getByRole("dialog", { name: "Plan.xlsx" });
      await viewer.getByText("Two coats, white").waitFor();
      await viewer.getByRole("separator", { name: "Column A: width" }).focus();
      await page.keyboard.press("Shift+ArrowRight");
      await viewer.locator('tr[data-row="2"] [data-column="2"]').click({ position: { x: 20, y: 10 } });
      await viewer.getByRole("region", { name: "Selected cell" }).waitFor();
    },
  },
  {
    id: "office-record-files",
    group: "Databases",
    title: "Files property with office files, with Edit",
    covers: [...officeCovers, "components/cell-input.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Renovation papers" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "papers", name: "Papers", type: "files" },
        ],
        views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [] }],
      });
      const { letter, costs } = await officeFiles(ctx, db);
      const row = (await ctx.command({ action: "row.create", pageId: db, cells: { title: "Kitchen", papers: [letter.url, costs.url] } })) as { id: string };
      await withOffice(page, ctx, `page=${db}&row=${row.id}`);
      await button(page, /^Papers: .*, change$/).click();
      await page.getByRole("group", { name: "Papers", exact: true }).locator("[data-office-edit]").nth(1).waitFor();
    },
  },
  {
    id: "office-editor",
    group: "Pages",
    title: "Office editor",
    covers: officePageCovers,
    steps: async (page, ctx) => await officeEditor(page, ctx, "Renovation (editor)"),
  },
  {
    // Only to look at, and shortly before the session ends.
    id: "office-editor-ending",
    group: "Pages",
    title: "Office editor: view only, the session ends soon",
    covers: officePageCovers,
    steps: async (page, ctx) => {
      await officeEditor(page, ctx, "Renovation (ending)", { mode: "view", minutes: 10 });
      await page.getByText("This session ends in a few minutes.").waitFor();
    },
  },
  {
    id: "office-editor-refused",
    group: "Pages",
    title: "Office editor: a file that cannot be opened",
    covers: officePageCovers,
    steps: async (page, ctx) => {
      // The gallery's server has no office server: its own answer.
      const letter = await openDocument(ctx, "Renovation (refused)");
      await ctx.open(`/office/${letter.id}`);
      await button(page, "Try again").waitFor();
    },
  },
  {
    // The connection test is made up; nothing is saved.
    id: "admin-office-server",
    group: "Admin",
    title: "Extensions & domains: the office server",
    covers: ["components/settings/admin/office-server.tsx", "components/settings/admin/extensions.tsx", "app/office-edit.css"],
    steps: async (page, ctx) => {
      await page.route("**/api/office/test", (route) =>
        route.fulfill({ json: { product: "collabora", edit: ["docx", "xlsx", "pptx", "odt", "ods", "odp"], view: ["doc", "xls", "ppt"], signed: true, host: "flowplan.example.org" } }),
      );
      await ctx.open("#settings/instance/extensions");
      const group = page.locator("#office-server");
      await group.scrollIntoViewIfNeeded();
      await group.locator('input[type="url"]').fill("https://office.example.org");
      await button(group, "Test connection").click();
      await group.getByText("Collabora Online answers.").waitFor();
    },
  },
];
const treeCovers = ["components/folder-tree-upload.tsx", "components/folder-tree-uploads.tsx", "app/folder-tree.css"];
const treeFiles = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`Building site/Week ${1 + (i % 6)}/Report ${i + 1}.txt`, `Report ${i + 1}\n`.repeat(4000)]));
const folderTreeScenes: Scene[] = [
  {
    // The storage and the largest file are the server's: shown smaller here,
    // so something stays out.
    id: "folder-tree-summary",
    group: "Dialogs",
    title: "Upload a whole folder: the summary before the start",
    covers: [...treeCovers, "components/file-versions-dialog.tsx"],
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation (tree)");
      await folderLook(page, "list");
      await page.route("**/api/command", async (route) => {
        if (route.request().postDataJSON()?.action !== "folder.checkTree") return await route.continue();
        const response = await route.fetch();
        const json = await response.json();
        json.limits.maxFileBytes = 100_000;
        await route.fulfill({ response, json });
      });
      await ctx.open(`#page=${id}`);
      await page.getByRole("link", { name: "Floor plan.png" }).waitFor();
      await folderDates(page);
      await pickTree(page, id, ctx.ids.spaceId, {
        ...treeFiles(18),
        "Building site/.DS_Store": "x",
        "Building site/Film of the hall.txt": "x".repeat(120_000),
      });
      await waitDialog(page, "Upload “Building site”");
    },
  },
  {
    id: "folder-tree-names",
    group: "Dialogs",
    title: "Upload a whole folder: new version, keep both or skip",
    covers: [...treeCovers, "components/file-versions-dialog.tsx", "app/file-versions.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Archive" });
      const { folders } = (await ctx.command({ action: "folder.createTree", spaceId: ctx.ids.spaceId, parentId: id, paths: ["Offers", "Offers/2026"] })) as unknown as { folders: { id: string }[] };
      for (const [i, name] of ["Kitchen.txt", "Bathroom.txt", "Windows.txt"].entries())
        await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: folders[i ? 1 : 0].id, file: { name, mimeType: "text/plain", buffer: Buffer.from("First offer\n") } } });
      await ctx.open(`#page=${id}`);
      await page.getByRole("link", { name: "Offers" }).first().waitFor();
      await pickTree(page, id, ctx.ids.spaceId, { "Offers/Kitchen.txt": "Second offer\n", "Offers/2026/Bathroom.txt": "Second offer\n", "Offers/2026/Windows.txt": "First offer\n", "Offers/2026/Doors.txt": "New\n" });
      await waitDialog(page, "Upload “Offers”");
      await page.getByRole("radiogroup", { name: "For Offers/2026/Bathroom.txt" }).getByRole("radio", { name: "Skip" }).check();
    },
  },
  {
    // Some files arrive, the others stay on their way.
    id: "folder-tree-progress",
    group: "Pages",
    title: "A whole folder on its way up",
    covers: [...treeCovers, "components/file-page-uploads.tsx", "components/upload-bar.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Photos of the year" });
      await ctx.open(`#page=${id}`);
      await page.getByText("The folder is empty").waitFor();
      let sent = 0;
      await page.route("**/api/upload", async (route) => (++sent <= 9 ? await route.continue() : undefined));
      await pickTree(page, id, ctx.ids.spaceId, treeFiles(24));
      await waitDialog(page, "Upload “Building site”");
      await dialog(page, "Upload “Building site”").getByRole("button", { name: "Upload", exact: true }).click();
      await page.getByText("9 of 24 files").waitFor();
      await page.getByRole("link", { name: "Building site" }).first().waitFor();
    },
  },
  {
    id: "folder-tree-paused",
    group: "Pages",
    title: "A whole folder stops: the same refusal again and again",
    covers: treeCovers,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "folder", title: "Photos of the summer" });
      await ctx.open(`#page=${id}`);
      await page.getByText("The folder is empty").waitFor();
      let sent = 0;
      await page.route("**/api/upload", async (route) => (++sent <= 3 ? await route.continue() : await route.fulfill({ status: 413, json: { error: "The storage of the workspace is full." } })));
      await pickTree(page, id, ctx.ids.spaceId, treeFiles(12));
      await waitDialog(page, "Upload “Building site”");
      await dialog(page, "Upload “Building site”").getByRole("button", { name: "Upload", exact: true }).click();
      await page.getByText("The upload is waiting").waitFor();
      await page.getByRole("link", { name: "Building site" }).first().waitFor();
    },
  },
];
// Files on their way, standing still at a share: the browser reports it and
// sends nothing. `refused`: a file by this name does go out (to a route that
// answers it).
async function holdUploads(page: Page, share: number, url = "/api/upload", refused = "") {
  await page.evaluate(
    ({ share, url, refused }) => {
      const { open, send } = XMLHttpRequest.prototype;
      const held = new WeakSet<XMLHttpRequest>();
      XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
        if (String(args[1]).includes(url)) held.add(this);
        return Reflect.apply(open, this, args);
      } as typeof open;
      XMLHttpRequest.prototype.send = function (body) {
        const files = body instanceof FormData ? [...body.values()].filter((part) => part instanceof File) : body instanceof Blob ? [body] : [];
        if (!held.has(this) || (refused && files.some((file) => "name" in file && file.name === refused))) return send.call(this, body);
        const total = files.reduce((sum, file) => sum + file.size, 0);
        setTimeout(() => this.upload.dispatchEvent(new ProgressEvent("progress", { lengthComputable: true, loaded: Math.round(total * share), total })), 50);
      };
    },
    { share, url, refused },
  );
}
// A file a viewer fetches, standing still at a share of its size. `start` is
// a method: tsx wraps an arrow function there in `__name(…)`, which the page
// lacks.
async function holdDownload(page: Page, url: string, share: number, total: number) {
  await page.evaluate(
    ({ url, share, total }) => {
      const fetched = window.fetch;
      window.fetch = (input, init) =>
        String(input instanceof Request ? input.url : input).includes(url)
          ? Promise.resolve(new Response(new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array(Math.round(total * share))); } }), { headers: { "content-length": String(total) } }))
          : fetched(input, init);
    },
    { url, share, total },
  );
}
const MB = 1024 * 1024;
// A file of a folder opened in its viewer, which waits for the rest of it.
async function openArriving(page: Page, ctx: SceneContext, title: string, name: string) {
  const folder = await ctx.fixture({ kind: "folder", title });
  const response = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: folder, file: { name, mimeType: "application/octet-stream", buffer: Buffer.from("Bridge") } } });
  if (!response.ok()) throw new Error(`upload: ${response.status()} ${await response.text()}`);
  const { id } = (await response.json()) as { id: string };
  await ctx.open(`#page=${folder}`);
  await holdDownload(page, id, 0.43, 48 * MB);
  await page.getByRole("link", { name }).click();
  await page.getByText("21 MB of 48 MB").waitFor();
}
const uploadScenes: Scene[] = [
  {
    // One on its way, one waiting, one refused with its reason.
    id: "chat-uploads",
    group: "Pages",
    title: "Chat: files on their way, one refused",
    covers: ["components/chat/chat-composer.tsx", "components/chat/chat-upload.ts", "components/upload-queue.tsx", "components/upload-file.ts", "app/upload-queue.css"],
    steps: async (page, ctx) => {
      const { id } = await chatChannel(ctx, "site-photos", "Pictures from the building site");
      await ctx.open(`#chat/${id}`);
      await holdUploads(page, 0.37, "/api/upload", "Raw footage.mov");
      await page.route("**/api/upload", (route) => route.fulfill({ status: 413, json: { error: "Diese Datei ist zu groß." } }));
      await page.locator(".chat-composer textarea").first().evaluate((el, mb) => {
        const data = new DataTransfer();
        for (const [name, type, size] of [
          ["Raw footage.mov", "video/quicktime", 64],
          ["Walkthrough second floor.mp4", "video/mp4", 6 * mb],
          ["Plan.pdf", "application/pdf", mb],
        ] as const)
          data.items.add(new File([new Uint8Array(size)], name, { type }));
        el.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
      }, MB);
      await page.getByText("37%").waitFor();
    },
  },
  {
    id: "comment-uploads",
    group: "Documents & editor",
    title: "A comment with a file on its way",
    covers: ["components/comment-composer.tsx", "components/comment-body.tsx", "components/upload-queue.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Launch film", html: "<p>The cut goes to the agency on Friday.</p>" });
      await ctx.command({ action: "comment.create", pageId: id, body: "Who has the last version?" });
      await commentsAbove(page, ctx, id);
      await holdUploads(page, 0.62);
      const section = page.locator(".page-comments-inline");
      await section.getByRole("textbox", { name: "Comment", exact: true }).fill("Here it is, with the new ending.");
      await section.locator('input[type="file"]').first().setInputFiles({ name: "Launch film v4.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(8 * MB) });
      await page.getByText("62%").waitFor();
      await ctx.settle();
    },
  },
  {
    id: "form-public-uploading",
    group: "Public",
    title: "Form (public): files on their way, with Cancel",
    signedOut: true,
    covers: ["components/form-client.tsx", "components/form-flow.tsx", "components/upload-lines.tsx", "app/upload-lines.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Damage reports" });
      const read = async () => (await ctx.api.get(`/api/pages/${db}`)).json();
      const { database } = await read();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Subject", type: "text" },
          { id: "photos", name: "Photos", type: "files" },
        ],
        views: database.views,
      });
      await ctx.command({ action: "form.update", pageId: db, enabled: true, internal: false, anonymous: true });
      await ctx.open(`/forms/${(await read()).form.token}`);
      await page.getByRole("textbox", { name: "Subject" }).fill("Water damage in the cellar");
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("group", { name: "Photos" }).getByRole("button").first().click()]);
      await chooser.setFiles([
        { name: "Cellar.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(5 * MB) },
        { name: "Invoice.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(MB) },
      ]);
      await holdUploads(page, 0.45, "/api/forms/");
      await button(page, "Send answer").click();
      const line = page.locator(".upload-lines");
      await line.waitFor();
      await line.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "whiteboard-upload",
    group: "Whiteboard",
    title: "A picture on its way to the whiteboard",
    covers: ["components/upload-lines.tsx", "components/tray-upload.ts", "app/upload-lines.css", "components/whiteboard/text-style-tools.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${ctx.ids.whiteboardId}`);
      const board = page.locator(".whiteboard");
      await board.locator(".wb-canvas").waitFor();
      await holdUploads(page, 0.58);
      await board.evaluate((el, size) => {
        const data = new DataTransfer();
        // A GIF goes out as it is, not made smaller first.
        data.items.add(new File([new Uint8Array(size)], "Site plan.gif", { type: "image/gif" }));
        el.querySelector(".wb-canvas")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, 4 * MB);
      await page.locator(".upload-panels .file-page-upload").waitFor();
    },
  },
  {
    id: "whiteboard-pdf-uploading",
    group: "Whiteboard",
    title: "Pages of a PDF on their way to the whiteboard",
    covers: ["components/whiteboard/pdf-pages-dialog.tsx", "components/upload-lines.tsx"],
    steps: async (page, ctx) => {
      const { samplePdf } = await import("../../tests/helpers/pdf");
      await ctx.open(`#page=${ctx.ids.whiteboardId}`);
      const board = page.locator(".whiteboard");
      await board.locator(".wb-canvas").waitFor();
      await holdUploads(page, 0.7);
      await board.evaluate((el, pdf) => {
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], "Manual.pdf", { type: "application/pdf" }));
        el.querySelector(".wb-canvas")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, samplePdf(["Assembly", "Operation", "Care", "Spare parts"]).toString("base64"));
      await waitDialog(page, "Choose pages");
      await button(dialog(page, "Choose pages"), "Add 4 pages").click();
      const line = dialog(page, "Choose pages").locator(".file-page-upload");
      await line.waitFor();
      await line.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "meeting-upload",
    group: "Documents & editor",
    title: "A recording on its way to a meeting",
    covers: ["components/meeting-block.tsx", "components/upload-bar.tsx"],
    steps: async (page, ctx) => {
      const meetingId = "00000000-0000-4000-8000-0000000000e1";
      await page.route(`**/api/meetings/${meetingId}`, (route) =>
        route.fulfill({ json: { id: meetingId, status: "new", error: null, durationMs: 0, sessions: [], audio: [], audioUntil: null, summarizedAt: null, pendingAssignees: [], consentRequired: false, transcription: true } }),
      );
      await page.route("**/api/meetings/settings?*", (route) => route.fulfill({ json: { consentRequired: false, consentText: "", defaultConsentText: "This meeting is recorded.", transcription: true } }));
      await page.route(`**/api/meetings/${meetingId}/start`, (route) => route.fulfill({ json: { session: 1 } }));
      const id = await ctx.fixture({
        title: "Customer visit",
        html: `<div data-meeting="${meetingId}" data-meeting-title="Customer visit" data-meeting-date="2026-10-15" data-meeting-instructions="auto" class="meeting-block"><p class="meeting-title">Customer visit</p><div class="meeting-parts"><div data-meeting-part="summary"><p></p></div><div data-meeting-part="agenda"><p></p></div><div data-meeting-part="transcript"></div></div></div><p></p>`,
      });
      await ctx.open(`#page=${id}`);
      const block = page.locator(".meeting-block").first();
      await block.locator(".meeting-head").waitFor();
      await holdUploads(page, 0.8, "/chunk?");
      await block.locator('input[type="file"]').first().setInputFiles({ name: "Visit.m4a", mimeType: "audio/mp4", buffer: Buffer.alloc(5 * MB) });
      await page.getByText("Uploading … 64 %").waitFor({ timeout: 15_000 });
      await ctx.settle();
    },
  },
  {
    id: "pdf-downloading",
    group: "Dialogs",
    title: "PDF viewer while a large file arrives",
    covers: ["components/pdf-viewer-dialog.tsx", "components/pdf-viewer.tsx", "components/pdf-document.tsx", "components/download-status.tsx", "app/download-status.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Plans", html: "<p>The plans of the new building.</p>" });
      await ctx.open(`#page=${id}`);
      const file = "00000000-0000-4000-8000-0000000000e2";
      await holdDownload(page, file, 0.43, 48 * MB);
      await page.evaluate((src) => window.dispatchEvent(new CustomEvent("flowplan:pdf", { detail: { src, title: "Plans of the new building.pdf" } })), `/api/files/${file}`);
      await page.getByText("21 MB of 48 MB").waitFor();
    },
  },
  {
    id: "glb-downloading",
    group: "Dialogs",
    title: "3D viewer while a large file arrives",
    covers: ["components/viewer3d/dialog.tsx", "components/viewer3d/load.ts", "components/download-status.tsx"],
    steps: (page, ctx) => openArriving(page, ctx, "Models", "Bridge.glb"),
  },
  {
    id: "dxf-downloading",
    group: "Dialogs",
    title: "Drawing viewer while a large file arrives",
    covers: ["components/viewer2d/dialog.tsx", "components/viewer2d/load.ts", "components/download-status.tsx"],
    steps: (page, ctx) => openArriving(page, ctx, "Drawings", "Bridge.dxf"),
  },
];
const fileVersionScenes: Scene[] = [
  {
    id: "file-versions",
    group: "Dialogs",
    title: "Versions of a file",
    covers: versionCovers,
    steps: async (page, ctx) => {
      await versionedPdf(page, ctx, "Offers");
      await button(page, "Actions for Offer kitchen.pdf").click();
      await secondLevel(page);
      await page.getByRole("menuitem", { name: "Versions …" }).click();
      await waitDialog(page, "Versions");
      await page.locator(".file-version").nth(2).waitFor();
    },
  },
  {
    id: "file-version-upload",
    group: "Dialogs",
    title: "Upload a new version of an annotated PDF",
    covers: [...versionCovers, "components/upload-bar.tsx"],
    steps: async (page, ctx) => {
      const { samplePdf } = await import("../../tests/helpers/pdf");
      await versionedPdf(page, ctx, "Offers (annotated)", true);
      await button(page, "Actions for Offer kitchen.pdf").click();
      await secondLevel(page);
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: "Upload new version …" }).click()]);
      await chooser.setFiles({ name: "Offer kitchen final.pdf", mimeType: "application/pdf", buffer: samplePdf(["Final offer"]) });
      await waitDialog(page, "Upload new version");
      await page.locator(".file-version-notes").waitFor();
    },
  },
  {
    id: "file-version-viewer",
    group: "Dialogs",
    title: "PDF viewer with annotations and versions",
    covers: ["components/pdf-viewer-dialog.tsx", "components/pdf-viewer.tsx", "components/pdf-document.tsx", "components/pdf-annotations.tsx", "components/pdf-canvas.ts", "components/pdf-links.tsx"],
    steps: async (page, ctx) => {
      await versionedPdf(page, ctx, "Offers (viewer)", true);
      await page.getByRole("link", { name: "Offer kitchen.pdf" }).click();
      const viewer = page.getByRole("dialog");
      await button(viewer, ctx.phone ? "More actions" : "Versions").waitFor();
      await viewer.locator("canvas").first().waitFor();
    },
  },
  // On phones the header keeps annotating, the download and closing.
  {
    id: "file-version-viewer-more",
    group: "Dialogs",
    title: "PDF viewer: the rarer actions on phones",
    devices: ["phone"],
    covers: ["components/pdf-more-menu.tsx", "components/pdf-viewer-dialog.tsx"],
    steps: async (page, ctx) => {
      await versionedPdf(page, ctx, "Offers (viewer, more)", true);
      await page.getByRole("link", { name: "Offer kitchen.pdf" }).click();
      const viewer = page.getByRole("dialog");
      await viewer.locator("canvas").first().waitFor();
      await button(viewer, "More actions").click();
      await page.getByRole("menuitem", { name: "Download with annotations" }).waitFor();
    },
  },
  {
    id: "pdf-side-panel",
    group: "Dialogs",
    title: "PDF side panel with annotations",
    covers: ["components/pdf-panel.tsx", "components/pdf-annotations.tsx", "components/pdf-canvas.ts", "lib/ink/bar-rows.ts", "app/side-panel.css"],
    steps: async (page, ctx) => {
      await versionedPdf(page, ctx, "Offers (side panel)", true);
      await page.getByRole("link", { name: "Offer kitchen.pdf" }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Open in side panel" }).click();
      const panel = page.locator(".side-panel-pdf");
      await button(panel, ctx.phone ? "More actions" : "Download with annotations").waitFor();
      await panel.locator("canvas").first().waitFor();
    },
  },
  {
    id: "folder-same-names",
    group: "Dialogs",
    title: "Files a folder already has: new version, keep both or skip",
    covers: [...versionCovers, "components/file-page-uploads.tsx", "lib/same-names.ts"],
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation (again)");
      await folderLook(page, "list");
      await ctx.open(`#page=${id}`);
      await page.getByRole("link", { name: "Floor plan.png" }).waitFor();
      await folderDates(page);
      const text = (name: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from("New\n") });
      const { samplePdf } = await import("../../tests/helpers/pdf");
      await page.getByTestId("folder-upload-input").setInputFiles([
        text("Measurements.txt"),
        { name: "Offer kitchen.pdf", mimeType: "application/pdf", buffer: samplePdf(["Second offer"]) },
        { name: "Costs 2026.csv", mimeType: "text/csv", buffer: Buffer.from("Item,Amount\nPaint,260\n") },
      ]);
      await waitDialog(page, "3 files already exist here");
      await page.getByRole("radiogroup", { name: "For Costs 2026.csv" }).getByRole("radio", { name: "Keep both" }).check();
    },
  },
  {
    id: "admin-file-versions",
    group: "Admin",
    title: "Limits & retention: versions of files",
    covers: ["components/settings/admin/limits.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(settingsHash({ area: "admin", section: "limits" }));
      const field = page.getByText("Versions per file", { exact: true }).first();
      await field.waitFor();
      await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
    },
  },
];

// Templates, media, trash, settings …: a row of symbols, on phones
// behind "More" in the drawer (tests/browser/sidebar-tools.ts). The keyboard
// shortcuts are not in the phone's sheet (#620): there the quick search
// opens them.
async function sidebarTool(page: Page, ctx: SceneContext, name: string) {
  if (ctx.phone && name === "Keyboard shortcuts") {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Search or command").fill(name);
    await dialog(page, "Quick search").getByRole("option", { name }).first().click();
  } else if (ctx.phone) {
    await openDrawer(page);
    await page.locator("aside.sidebar .sidebar-more").click();
    await dialog(page, "More").getByRole("button", { name, exact: true }).click();
  } else if (name === "Keyboard shortcuts") {
    // In the "?" menu (#846).
    await page.locator("aside.sidebar .sidebar-tools").getByRole("button", { name: "Help & feedback", exact: true }).click();
    await menu(page).getByRole("menuitem", { name, exact: true }).click();
  } else await page.locator("aside.sidebar .sidebar-tools").getByRole("button", { name, exact: true }).click();
}

// An entry of the page's ⋯ menu.
// The appearance entries sit in a submenu of the dropdown; the phone sheet
// keeps them behind "Appearance …"; what is rarer is behind "More".
const APPEARANCE = ["Change page icon …", "Change cover …", "Full width", "Number captions", "Change font"];
async function pageAction(page: Page, item: string) {
  await button(page, "Page actions").click();
  const sub = menu(page).getByRole("menuitem", { name: "Appearance", exact: true });
  const entry = () => menu(page).getByRole("menuitem", { name: item, exact: true });
  await menu(page).first().waitFor();
  const level = menu(page).getByRole("menuitem", { name: "Appearance …", exact: true });
  if (!APPEARANCE.includes(item)) {
    if (!(await entry().count())) await openMore(page);
  } else if (await level.count()) await level.click();
  else if (await sub.count()) {
    await sub.click();
    // Over to the submenu the way a hand moves (a jump past its edge
    // closes it, as in every Radix menu).
    const box = (await entry().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  }
  await entry().click();
}

// "Share": in the top bar, inside ⋯ on phones (tests/browser/page-top-bar.ts).
async function openShare(page: Page, ctx: SceneContext) {
  if (ctx.phone) await pageAction(page, "Share");
  else await button(page, "Share").click();
}

// The account menu: part of the workspace menu at the top of the sidebar
// (#565), on phones too (#613).
async function accountMenu(page: Page, ctx: SceneContext) {
  if (ctx.phone) await openDrawer(page);
  await page.locator("aside.sidebar .workspace-switch").click();
  await menu(page).waitFor();
}

// A page of its own with the given HTML, opened, the editor ready.
// #1885: a project whose properties a text shows.
async function recordValueFixture(ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Building projects" });
  const { database } = (await (await ctx.api.get(`/api/pages/${db}`)).json()) as { database: { version: number; views: unknown } };
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    views: database.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["In progress", "Done"], optionColors: { "In progress": "blue", Done: "green" } },
      { id: "due", name: "Opening", type: "date" },
      { id: "cost", name: "Cost", type: "number", format: "currency", unit: "EUR" },
      { id: "lead", name: "Contractor", type: "text" },
    ],
  });
  const { id: row } = (await ctx.command({ action: "row.create", pageId: db, cells: { title: "Harbour bridge", status: "In progress", due: "2026-12-08", cost: 125000 } })) as { id: string };
  const value = (field: string) => `<span class="live-value" data-record-value="/#page=${db}&amp;row=${row}" data-record-field="${field}">…</span>`;
  return {
    db,
    row,
    html: `<p>The bridge is ${value("status")} and opens on ${value("due")}. It costs ${value("cost")}, built by ${value("lead")}, checked by ${value("gone")}.</p>`,
  };
}
// A copy that takes longer: its job, somewhere in the middle.
async function copyRunning(page: Page, action: string) {
  await page.route(
    (url) => url.pathname === "/api/command",
    async (route) => {
      if (route.request().postDataJSON()?.action !== action) return await route.fallback();
      await route.fulfill({ status: 202, json: { job: "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00" } });
    },
  );
  await page.route("**/api/import/source/job?*", (route) => route.fulfill({ json: { status: "running", progress: 0.21, step: { phase: "prepare", done: 312, total: 1240 }, cancellable: true } }));
}

async function editorWith(page: Page, ctx: SceneContext, html: string, title = "Draft") {
  const id = await ctx.fixture({ html, title });
  await ctx.open(`#page=${id}`);
  await editor(page).waitFor();
  await editor(page).locator("p, h1, h2, h3, li, table").first().waitFor();
  return id;
}

// A document whose PDF shows all its pages (#2001).
async function pdfPagesBlock(page: Page, ctx: SceneContext) {
  const { samplePdf } = await import("../../tests/helpers/pdf");
  const buffer = samplePdf(Array.from({ length: 14 }, (_, i) => `Workshop flipchart ${i + 1}`));
  const response = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: ctx.ids.documentId, file: { name: "Flipcharts.pdf", mimeType: "application/pdf", buffer } } });
  if (!response.ok()) throw new Error(`upload: ${response.status()} ${await response.text()}`);
  const { url } = (await response.json()) as { url: string };
  await editorWith(page, ctx, `<p>What we collected in the workshop:</p><div data-pdf="${url}" data-title="Flipcharts.pdf" data-display="pages" class="pdf-block"><a href="${url}">Flipcharts.pdf</a></div>`, "Workshop");
  await editor(page).locator('[data-pdf-page="1"][data-drawn]').waitFor({ timeout: 20_000 });
}

// The graph of the tickets and contacts databases, its choice still open.
async function chooseInGraph(page: Page) {
  await page.getByRole("button", { name: /^Show: / }).click();
  const dialog = page.getByRole("dialog", { name: "Show" });
  for (const name of [/^Tickets/, /^Contacts/]) await dialog.getByRole("checkbox", { name }).first().check();
}

// Puts the caret at the end of a paragraph with this text.
async function caretAfter(page: Page, text: string) {
  await editor(page).getByText(text, { exact: true }).first().click();
  await page.keyboard.press("End");
}

// The block handle of the block with this text (hover on desktop).
async function blockMenu(page: Page, text: string) {
  await editor(page).getByText(text, { exact: true }).first().hover();
  await page.getByRole("button", { name: new RegExp(`^Block actions: [^·]+ · ${text}$`) }).click();
}

// Selects the words of a paragraph (the text menu shows above them).
async function selectText(page: Page, text: string) {
  const target = editor(page).getByText(text, { exact: true }).first();
  await target.click({ clickCount: 3 });
}

// A person's layout choice for this browser only: the choices are the
// person's (shared by every scene of the seeded account), so they go into
// this browser's bootstrap; then the page is opened.
async function commentsAbove(page: Page, ctx: SceneContext, id: string) {
  // "Seitenkommentare: über dem Text" (#1282).
  await withBootstrap(page, ctx, id, { pageComments: "above" });
}
type Boot = { modules: Record<string, unknown>; [key: string]: unknown };
async function withBootstrap(page: Page, ctx: SceneContext, id: string, patch: Record<string, unknown> | ((boot: Boot) => Record<string, unknown>)) {
  // The first bootstrap comes with the page (rendered on the server); the
  // start page loads it again, through this route.
  await page.route("**/api/bootstrap?*", async (route) => {
    const response = await wholeBootstrap(route);
    if (!response.ok()) return route.fulfill({ response });
    const boot = (await response.json()) as Boot;
    await route.fulfill({ response, json: { ...boot, ...(typeof patch === "function" ? patch(boot) : patch) } });
  });
  await ctx.open(`#page=${id}`);
  await documentReady(page);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/bootstrap?")),
    page.evaluate(() => {
      location.hash = "home";
    }),
  ]);
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `page=${id}`);
  await documentReady(page);
}

// What a new account sees: the calm start (CALM_START_HIDDEN), in this
// browser only – the seeded account shows every feature.
const calmStart = (boot: Boot) => ({ modules: { ...boot.modules, hidden: CALM_START_HIDDEN, own: true } });
// The checklist "Getting started" with `done` of its six steps ticked.
const checklist = (...done: string[]) => {
  const items = ["page", "task", "invite", "app", "search", "import"].map((id) => ({ id, done: done.includes(id) }));
  return { gettingStarted: { hidden: false, goal: "personal", source: null, items, doneCount: done.length } };
};

// "/query" + Enter in an empty line of a page of its own: the dialog of a
// block that asks before it is inserted.
async function slashInsert(page: Page, ctx: SceneContext, query: string) {
  await editorWith(page, ctx, RICH_HTML);
  await caretAfter(page, "Bravo");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`/${query}`);
  await page.locator(".slash-menu").getByRole("option").first().waitFor();
  await page.keyboard.press("Enter");
}

// "Insert and more" on the whiteboard's rail, the sheet "More tools" on
// phones (tests/browser/whiteboard-ui.ts).
async function boardInsert(page: Page, name?: string) {
  await page
    .getByRole("button", { name: "Insert and more", exact: true })
    .or(page.getByRole("button", { name: "More tools", exact: true }))
    .first()
    .click();
  if (name) await page.locator(".wb-plus, .wb-sheet").getByRole("button", { name, exact: true }).first().click();
}

// A whiteboard of its own with a table on it, selected (#455).
async function boardTable(page: Page, ctx: SceneContext) {
  // Not called "Table": the sidebar shows the open page under its name.
  const id = await ctx.fixture({ kind: "whiteboard", title: "Prices" });
  await ctx.open(`#page=${id}`);
  await loaded(page);
  const canvas = page.locator(".wb-canvas");
  // On the desktop's rail, in the sheet "More tools" on phones.
  const phone = page.getByRole("button", { name: "More tools", exact: true });
  if (await phone.isVisible()) await boardInsert(page, "Table");
  else await button(page, "Table").first().click();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const table = page.locator("[data-item] .wb-table-grid").first();
  await table.waitFor();
  return table;
}

// A whiteboard of its own with a small mind map (components/whiteboard/
// mindmap.tsx), made with the board's own operations: "Design" folded,
// "Marketing" selected.
async function boardMindMap(page: Page, ctx: SceneContext) {
  const id = await ctx.fixture({ kind: "whiteboard", title: "Mind map" });
  const Y = await import("yjs");
  const { buildMindMap, LAUNCH_PLAN } = await import("../../tests/helpers/mind-map-board");
  const { items, ids } = buildMindMap(LAUNCH_PLAN);
  const data = await (await ctx.api.get(`/api/pages/${id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  for (const { id: key, ...props } of items) {
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(props)) if (v !== undefined) map.set(k, v);
    doc.getMap("items").set(key, map);
  }
  const update = Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64");
  await ctx.command({ action: "whiteboard.sync", pageId: id, generation: data.whiteboard.generation, update });
  if (ctx.phone) {
    // The whole map fitted on a phone is too small to read: the board opens
    // at the "Marketing" branch instead, as laid out on the board, in the
    // view the board remembers per page and device.
    const { applyMindLayout } = await import("../../lib/whiteboard-mindmap");
    const branch = ["Marketing", "Newsletter", "Social media", "Press kit"].map((t) => ids.get(t));
    const shown = applyMindLayout(items).filter((i) => branch.includes(i.id));
    const box = {
      x: Math.min(...shown.map((i) => i.x)),
      y: Math.min(...shown.map((i) => i.y)),
      r: Math.max(...shown.map((i) => i.x + i.w)),
      b: Math.max(...shown.map((i) => i.y + i.h)),
    };
    const size = page.viewportSize() ?? { width: 390, height: 844 };
    const zoom = Math.min(1, (size.width - 48) / (box.r - box.x));
    const view = { zoom, x: (box.x + box.r) / 2 - size.width / zoom / 2, y: (box.y + box.b) / 2 - size.height / zoom / 2 };
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [`flowplan-board-view:${id}`, JSON.stringify(view)] as const);
  }
  await ctx.open(`#page=${id}`);
  await loaded(page);
  const topic = page.locator(`[data-item="${ids.get("Marketing")}"]`);
  await topic.waitFor();
  await topic.click();
  await page.locator(".wb-mind-controls, .wb-mind-dock").first().waitFor();
  return topic;
}

const RICH_HTML =
  "<h2>Goals</h2><p>We ship the new version in the autumn.</p><p>Alpha</p><p>Bravo</p><ul><li><p>Onboarding</p></li><li><p>Offline mode</p></li></ul>";

const TABLE_HTML =
  "<p>Budget</p><table><tbody><tr><th><p>Item</p></th><th><p>Amount</p></th></tr><tr><td><p>Design</p></td><td><p>1200</p></td></tr><tr><td><p>Printing</p></td><td><p>300</p></td></tr></tbody></table><p>End</p>";

// A few meetings in the next days (#953), planned once per server: one
// later today, one tomorrow, a weekly series. Their ids, soonest first.
// Scenes run in parallel: the first one plans them, the others wait for it.
const meetingSeeds = new Map<string, Promise<string[]>>();
function seedMeetings(ctx: SceneContext): Promise<string[]> {
  const key = `${ctx.origin} ${ctx.ids.workspaceId}`;
  if (!meetingSeeds.has(key)) meetingSeeds.set(key, planMeetings(ctx));
  return meetingSeeds.get(key)!;
}
async function planMeetings(ctx: SceneContext): Promise<string[]> {
  const { workspaceId, spaceId } = ctx.ids;
  await ctx.command({ action: "workspace.modules", workspaceId, turnOn: ["scheduling", "calls"] });
  const zone = "Europe/Berlin";
  const list = async () => {
    const from = Date.now() - 86_400_000;
    const answer = await ctx.api.get(`/api/scheduling/meetings?workspace=${workspaceId}&from=${from}&to=${from + 28 * 86_400_000}`);
    return ((await answer.json()).meetings ?? []) as { id: string; title: string; start: number }[];
  };
  const titles = ["Design review", "Sprint planning", "Weekly sync"];
  let meetings = await list();
  if (!titles.every((title) => meetings.some((m) => m.title === title))) {
    // A local time in the zone, `days` from today at `hour` (today: at least an hour from now).
    const local = (days: number, hour: number) => {
      const d = new Date(Date.now() + days * 86_400_000);
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
      return `${day}T${String(hour).padStart(2, "0")}:00`;
    };
    const nowHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    const today = nowHour < 21 ? { days: 0, hour: nowHour + 2 } : { days: 1, hour: 8 };
    const plan = [
      { title: titles[0], start: local(today.days, today.hour), duration: 45, agenda: "Walk through the new onboarding screens.\nDecide on the empty states." },
      { title: titles[1], start: local(today.days + 1, 10), duration: 60, agenda: "Goals of the next sprint" },
      { title: titles[2], start: local(today.days + 3, 14), duration: 30, rule: { freq: "weekly", interval: 1 } },
    ];
    for (const m of plan)
      if (!meetings.some((x) => x.title === m.title))
        await ctx.command({ action: "scheduling.create", workspaceId, spaceId, timeZone: zone, ...m }).catch(() => ctx.command({ action: "scheduling.create", workspaceId, spaceId, timeZone: zone, ...m, rule: undefined }));
    meetings = await list();
  }
  return meetings.filter((m) => titles.includes(m.title)).map((m) => m.id);
}

// Calendars by iCal link and a dated task from a document (#1924), as the
// calendars get them; one of the links does not answer.
const ICAL_CALENDAR = { id: "00000000-0000-4000-8000-00000000ca05", name: "Proton", color: "#7950f2" };
const ICAL_BROKEN = { id: "00000000-0000-4000-8000-00000000ca06", name: "Bin collection", color: "#12b886", state: "failed" };
const icalEntry = (key: string, title: string, start: string, end: string) => ({ calendar: ICAL_CALENDAR.id, key, title, start, end, timed: start.includes("T") });
const DATED_TASK = { index: 0, text: "Book the venue for the offsite", canEdit: true, pageId: "00000000-0000-4000-8000-00000000da01", rowId: null };
const agendaIcal = (key: string, title: string, day: string, from: string, to: string) => ({ type: "event", title, day, start: `${day}T${from}:00Z`, end: `${day}T${to}:00Z`, timed: true, calendar: ICAL_CALENDAR.name, color: ICAL_CALENDAR.color, external: { calendar: ICAL_CALENDAR.id, key } });
const agendaTask = (day: string) => {
  const { pageId, rowId, ...tick } = DATED_TASK;
  return { type: "task", title: tick.text, day, start: day, end: day, timed: false, calendar: "Offsite 2027", pageId, rowId, tick };
};

// The Calendar tab's two requests answered with a few days around the
// gallery's fixed day (2026-10-15, 09:30 in Berlin = 07:30 UTC): events of
// three calendars and meetings, one of them running now.
async function routeSidebarAgenda(page: Page) {
  // "Private" is a device calendar with its own colour (#1737).
  const event = (title: string, day: string, from: string | null, to: string | null, calendar: string) => ({
    ...(calendar === "Private" ? { color: "#ff9500" } : {}),
    type: "event",
    title,
    day,
    start: from ? `${day}T${from}:00Z` : day,
    end: to ? `${day}T${to}:00Z` : day,
    timed: !!from,
    calendar,
    url: "#home",
  });
  const items = [
    event("Company holiday planning", "2026-10-15", null, null, "Team calendar"),
    event("Dentist", "2026-10-15", "14:00", "15:00", "Private"),
    agendaIcal("piano", "Piano lesson", "2026-10-15", "16:00", "17:00"),
    agendaTask("2026-10-15"),
    event("Lunch with Sam", "2026-10-16", "10:30", "11:30", "Private"),
    event("Release 2.4", "2026-10-16", null, null, "Roadmap"),
    event("Customer workshop", "2026-10-19", "08:00", "11:00", "Team calendar"),
    event("Board meeting", "2026-10-21", "13:00", "14:30", "Team calendar"),
  ];
  await page.route("**/api/home/data", (route) => {
    const body = route.request().postDataJSON() as { widgets?: { id: string }[] } | null;
    const widget = body?.widgets?.find((w) => w.id === "sidebar-agenda" || w.id === "sidebar-day");
    if (!widget) return route.continue();
    return route.fulfill({ json: { widgets: [{ id: widget.id, ok: true, data: { items: widget.id === "sidebar-agenda" ? items : [], calendars: 5, total: items.length, stale: [ICAL_BROKEN.name] } }] } });
  });
  const at = (iso: string) => Date.parse(iso);
  const meeting = (id: string, title: string, start: string, minutes: number, extra: Record<string, unknown> = {}) => ({
    id,
    title,
    start: at(start),
    end: at(start) + minutes * 60_000,
    timeZone: "Europe/Berlin",
    status: "scheduled",
    series: false,
    response: "accepted",
    organizer: true,
    people: 4,
    call: false,
    callRunning: false,
    ...extra,
  });
  const meetings = [
    meeting("00000000-0000-4000-8000-0000000000a1", "Design review", "2026-10-15T07:15:00Z", 45, { callRunning: true, call: true }),
    meeting("00000000-0000-4000-8000-0000000000a2", "Weekly sync", "2026-10-15T12:00:00Z", 30, { series: true }),
    meeting("00000000-0000-4000-8000-0000000000a3", "Sprint planning", "2026-10-16T08:00:00Z", 60),
    meeting("00000000-0000-4000-8000-0000000000a4", "1:1 with Mara", "2026-10-20T09:00:00Z", 30),
  ];
  await page.route("**/api/scheduling/meetings?*", (route) => route.fulfill({ json: { meetings } }));
}

// The Agenda widget's month (#1495): October 2026 with events on a few
// days, answered for the widget "agenda-month" (the start page's request
// and the widget's own when it pages). Other months come back empty.
async function routeHomeMonth(page: Page) {
  // "Private" is a device calendar with its own colour (#1737).
  const event = (title: string, day: string, from: string | null, to: string | null, calendar: string) => ({
    ...(calendar === "Private" ? { color: "#ff9500" } : {}),
    type: "event",
    title,
    day,
    start: from ? `${day}T${from}:00Z` : day,
    end: to ? `${day}T${to}:00Z` : day,
    timed: !!from,
    calendar,
    url: "#home",
  });
  const items = [
    event("Team breakfast", "2026-10-02", "07:00", "08:00", "Team calendar"),
    event("Company holiday planning", "2026-10-15", null, null, "Team calendar"),
    event("Dentist", "2026-10-15", "14:00", "15:00", "Private"),
    event("Release 2.4", "2026-10-16", null, null, "Roadmap"),
    event("Lunch with Sam", "2026-10-16", "10:30", "11:30", "Private"),
    agendaIcal("piano", "Piano lesson", "2026-10-16", "16:00", "17:00"),
    agendaTask("2026-10-16"),
    { type: "task", title: "Send the release notes", day: "2026-10-16", start: "2026-10-16", end: "2026-10-16", timed: false, calendar: "Tasks", url: "#home" },
    event("Customer workshop", "2026-10-19", "08:00", "11:00", "Team calendar"),
    event("Board meeting", "2026-10-21", "13:00", "14:30", "Team calendar"),
    event("Autumn break", "2026-10-26", null, null, "Private"),
  ];
  await page.route("**/api/home/data", async (route) => {
    const body = route.request().postDataJSON() as { widgets?: { id: string; kind: string; config?: { month?: string; display?: string } }[] } | null;
    const widget = body?.widgets?.find((w) => w.id === "agenda-month");
    if (!widget) return route.continue();
    const month = widget.config?.month ?? "2026-10";
    const shown = widget.config?.display === "month" ? (month === "2026-10" ? items : []) : [];
    const counts: Record<string, number> = {};
    for (const i of shown) counts[i.day] = (counts[i.day] ?? 0) + 1;
    const others = (body?.widgets ?? []).filter((w) => w !== widget);
    const rest = others.length ? ((await (await route.fetch({ postData: JSON.stringify({ ...body, widgets: others }) })).json()) as { widgets: unknown[] }).widgets : [];
    return route.fulfill({
      json: { widgets: [{ id: widget.id, kind: "calendar", ok: true, data: { display: "month", month, from: `${month}-01`, to: `${month}-31`, calendars: 5, total: shown.length, items: shown, counts, stale: [ICAL_BROKEN.name] } }, ...rest] },
    });
  });
}

// Meeting rooms (#1472): the instance's rooms belong to every scene, so
// they are answered here – one free, one taken now and then, one taken.
const GALLERY_ROOMS = [
  { id: "00000000-0000-4000-8000-0000000000c1", name: "Alster", capacity: 8, equipment: ["screen", "camera", "whiteboard"], building: "Harbour house", floor: "3rd floor", checkinMin: 10, external: { staleSince: null } },
  { id: "00000000-0000-4000-8000-0000000000c2", name: "Elbe", capacity: 4, equipment: ["screen"], building: "Harbour house", floor: "Ground floor", checkinMin: null, external: { staleSince: Date.UTC(2026, 9, 15, 5) } },
  { id: "00000000-0000-4000-8000-0000000000c3", name: "Town hall", capacity: 60, equipment: ["screen", "microphone", "accessible"], building: "", floor: "", checkinMin: null, external: null },
];
// Their external calendars: one with an overlap, one that stopped answering.
const GALLERY_CALENDARS = [
  { kind: "caldav", label: "Alster", host: "cloud.example.org", showDetails: true, writes: true, syncedAt: Date.UTC(2026, 9, 15, 7, 58), staleSince: null, error: null, skipped: 0, unwritten: 0, conflicts: [{ start: Date.UTC(2026, 9, 20, 8), end: Date.UTC(2026, 9, 20, 9), organizer: "Emma Fischer", running: false }, { start: Date.UTC(2026, 9, 15, 7), end: Date.UTC(2026, 9, 15, 8, 30), organizer: null, running: true }] },
  { kind: "ics", label: "calendar.example.com", host: "calendar.example.com", showDetails: false, writes: false, syncedAt: Date.UTC(2026, 9, 15, 5), staleSince: Date.UTC(2026, 9, 15, 5), error: "unreachable", skipped: 1, unwritten: 0, conflicts: [] },
];
async function routeRooms(page: Page) {
  const at = (hour: number, minute = 0) => Date.UTC(2026, 9, 15, hour - 2, minute);
  const busy = [
    [[at(9), at(10)], [at(13), at(14, 30)]],
    [],
    [[at(8), at(18)]],
  ];
  await page.route("**/api/rooms?*", (route) => route.fulfill({ json: { rooms: GALLERY_ROOMS } }));
  await page.route("**/api/rooms/day?*", (route) => route.fulfill({ json: { rooms: GALLERY_ROOMS.map((r, i) => ({ ...r, timeZone: "Europe/Berlin", busy: busy[i].map(([start, end]) => ({ start, end })) })) } }));
  await page.route("**/api/rooms/available", (route) =>
    route.fulfill({
      json: {
        times: 1,
        rooms: GALLERY_ROOMS.map((r, i) => ({ ...r, times: i === 1 ? 10 : 1, taken: [0, 2, 1][i], conflicts: i ? [{ start: at(9), end: at(10) }] : [] })),
      },
    }),
  );
  await page.route("**/api/rooms/admin", (route) =>
    route.fulfill({
      json: {
        rooms: GALLERY_ROOMS.map(({ checkinMin, external: _external, ...r }, i) => ({ ...r, allWorkspaces: i !== 1, workspaces: i === 1 ? ["00000000-0000-4000-8000-0000000000e1"] : [], timeZone: "Europe/Berlin", checkin: !!checkinMin, checkinMin: 10, spontaneousMax: 60, guestQr: i ? [] : [{ title: "Guest Wi-Fi", text: "Network: Harbour guests", qr: "WIFI:T:WPA;S:Harbour guests;P:example;;" }], source: i < 2 ? "external" : "flowplan", calendar: GALLERY_CALENDARS[i] ?? null, upcoming: 3 })),
        workspaces: [
          { id: "00000000-0000-4000-8000-0000000000e1", name: "Sales" },
          { id: "00000000-0000-4000-8000-0000000000e2", name: "Studio" },
        ],
        equipment: ["screen", "camera", "whiteboard", "phone", "microphone", "accessible"],
      },
    }),
  );
}

// The meetings page through the sidebar (or, on a phone, its address).
async function openMeetings(page: Page, ctx: SceneContext) {
  await ctx.open("#home");
  const link = page.locator("aside.sidebar").getByRole("button", { name: "Meetings", exact: true });
  if (!ctx.phone) await link.click();
  // The address once the app has settled (set earlier, the start page may win).
  else
    for (let attempt = 0; attempt < 3; attempt++) {
      await page.evaluate(() => (location.hash = "#meetings"));
      if (await page.locator(".meetings-screen").waitFor({ timeout: 4000 }).then(() => true, () => false)) break;
      await page.evaluate(() => (location.hash = "#home"));
    }
  await page.locator(".meetings-screen").waitFor();
  await ctx.settle();
}

// ------------------------------------------------------------------- scenes

// Scenes that replace the start page's layout for a moment take turns:
// variants run in parallel, and one's reset must not land before another's
// screenshot, nor before its own.
let homeLayoutTurn: Promise<unknown> = Promise.resolve();
async function withHomeLayout(ctx: SceneContext, widgets: object[], show: () => Promise<void>) {
  const before = homeLayoutTurn;
  let done = () => {};
  homeLayoutTurn = new Promise<void>((resolve) => (done = resolve));
  // The seeded start page again for the scenes after this one.
  ctx.later(() => before.then(() => ctx.command({ action: "home.reset", workspaceId: ctx.ids.workspaceId })).finally(done));
  await before;
  await ctx.command({
    action: "home.save",
    workspaceId: ctx.ids.workspaceId,
    layout: { version: 1, widgets, appearance: { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" } },
  });
  await show();
}

// Überwachung's overview as on a busy instance: the server's own answer
// with the key figures' numbers and trends replaced (deterministic).
async function busyMonitoring(page: Page) {
  const wave = (n: number, base: number, swing: number) => Array.from({ length: n }, (_, i) => Math.round(base + swing * Math.sin(i * 1.3) + (i % 3) * swing * 0.2));
  await page.route("**/api/admin/monitoring?view=overview*", async (route) => {
    const response = await route.fetch();
    const d = await response.json();
    d.collecting = { ...d.collecting, enabled: true, since: 0 };
    d.kpis = { ...d.kpis, active24h: 83, activeNow: 16, activeToday: 74 };
    const people = wave(24, 30, 18);
    d.active = (d.active?.length ? d.active : people.map((_, i) => ({ at: i }))).slice(-24).map((p: object, i: number) => ({ ...p, people: people[i] }));
    d.storage = { ...d.storage, total: 1.8 * 1024 ** 3, weekDelta: 1.1 * 1024 ** 3, disk: { free: 77 * 1024 ** 3, total: 100 * 1024 ** 3 } };
    const sent = wave(7, 22, 9);
    d.deliveries = { failed: 0, days: d.deliveries.days.map((x: object, i: number) => ({ ...x, webhooks: sent[i], push: 0, mail: 0 })) };
    const tokens = wave(14, 46_000, 20_000);
    d.ai = { ...d.ai, days: d.ai.days.map((x: object, i: number) => ({ ...x, tokensIn: Math.round(tokens[i] * 0.8), tokensOut: Math.round(tokens[i] * 0.2), requests: 12 + (i % 4) })) };
    d.health = { ...d.health, ai: { ...d.health.ai, enabled: true } };
    d.errorsDay = { errors: 0, previous: { errors: 2 }, requests: 117_903, hourly: Array.from({ length: 24 }, () => 0) };
    await route.fulfill({ response, json: d });
  });
}

// Administration → E-Mail with given-up e-mails (#1208): the server's own
// answer with SMTP set up, two open failures and one resolved (the
// gallery's server sends no e-mail).
async function givenUpMail(page: Page) {
  const at = Date.UTC(2026, 11, 14, 9, 30);
  const failure = (id: string, recipient: string, minutes: number, resolved?: { by: string | null; after: number }) => ({
    id,
    recipient,
    error: "connect ECONNREFUSED 10.0.0.25:587",
    attempts: 8,
    failedAt: at - minutes * 60_000,
    resolvedAt: resolved ? at + resolved.after * 60_000 : null,
    resolvedBy: resolved ? resolved.by : null,
  });
  await page.route(adminData, async (route) => {
    const response = await route.fetch();
    const d = await response.json();
    if (!d.mail) return route.fulfill({ response, json: d });
    d.mail = {
      ...d.mail,
      configured: true,
      host: "smtp.example.org:587",
      from: "Flowplan <flowplan@example.org>",
      pending: 0,
      failed: 2,
      resolved: 1,
      sentWeek: 214,
      lastError: "connect ECONNREFUSED 10.0.0.25:587",
      failures: {
        open: [failure("00000000-0000-4000-8000-0000000012a1", "le•••@example.org", 20), failure("00000000-0000-4000-8000-0000000012a2", "t•••@example.org", 45)],
        resolved: [failure("00000000-0000-4000-8000-0000000012a3", "ma•••@example.org", 180, { by: "Gallery Admin", after: 60 })],
        openTotal: 2,
        resolvedTotal: 1,
      },
    };
    await route.fulfill({ response, json: d });
  });
}

// Sicherheit with a credential-stuffing incident whose address is already
// blocked: the server's own overview with the incident and its address row
// added (the gallery's server sees no attacks). The card shows "Address
// blocked until …" and "Unblock" in place of "Block address".
async function blockedIncident(page: Page) {
  const at = Date.UTC(2026, 9, 15, 7, 10);
  const blocked = { address: { id: "00000000-0000-4000-8000-0000000015b2", until: at + 24 * 3_600_000 }, network: null };
  const incident = {
    id: "00000000-0000-4000-8000-0000000015b1",
    rule: "credential_stuffing",
    severity: "critical",
    actor: null,
    network: "203.0.113.0/24",
    address: "a1b2c3d4e5f6",
    detail: "203.0.113.0/24: 5",
    firstAt: at,
    lastAt: at + 4 * 60_000,
    count: 1,
    resolvedAt: null,
    resolvedBy: null,
    blocked,
  };
  await page.route(
    (url) => url.pathname === "/api/admin/security" && !url.search,
    async (route) => {
      if (route.request().method() !== "GET") return await route.fallback();
      const response = await route.fetch();
      const d = await response.json();
      d.summary = { ...d.summary, openIncidents: d.summary.openIncidents + 1, criticalIncidents: d.summary.criticalIncidents + 1, blocks: d.summary.blocks + 1 };
      d.incidents = { ...d.incidents, items: [incident, ...d.incidents.items], total: d.incidents.total + 1, open: d.incidents.open + 1 };
      d.addresses = [{ network: incident.network, address: incident.address, failures: 12, accounts: 5, refused: 0, lastAt: incident.lastAt, blocked }, ...d.addresses];
      await route.fulfill({ response, json: d });
    },
  );
}

// While a page opens (#1354): the placeholder in the shape of the page that
// comes, held on screen by a request that never answers – the page's data,
// or the instance's data an administration section waits for. Opened from the start page (not by a reload), as
// a click in the sidebar does.
async function holdLoading(page: Page, ctx: SceneContext, url: string | RegExp, hash: string, placeholder: string) {
  await page.route(url, () => {});
  await ctx.open("#home");
  await page.evaluate((target) => (location.hash = target), hash);
  await page.locator(placeholder).first().waitFor({ timeout: 20_000 });
}
const pagePlaceholder = (shape: string) => `.page-skeleton[data-skeleton="${shape}"]`;
const pageData = (id: string) => new RegExp(`/api/pages/${id}(\\?[^/]*)?$`);
const loadingScenes: Scene[] = [
  {
    id: "loading-document",
    group: "Pages",
    title: "A document while it opens – its column, head and text as placeholders",
    covers: ["components/page-skeleton.tsx"],
    steps: (page, ctx) => holdLoading(page, ctx, pageData(ctx.ids.documentId), `page=${ctx.ids.documentId}`, pagePlaceholder("document")),
  },
  {
    // The stored text while the editor's code loads (components/document-preview.tsx):
    // the code requests made after the start page are held, the page's data comes.
    id: "loading-document-text",
    group: "Pages",
    title: "A document while its editor loads – the stored text, inert, where the editor will draw it",
    covers: ["components/document-preview.tsx", "app/page-loading.css", "components/document-block-controls.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#home");
      // Held before the app has hydrated, its own code never comes and the
      // start page stays (React puts its props on what it has taken over).
      await page.waitForFunction(() => Object.keys(document.querySelector(".sidebar") ?? {}).some((key) => key.startsWith("__reactProps$")));
      await ctx.settle();
      await page.route("**/_next/static/chunks/**", () => {});
      await page.evaluate((target) => (location.hash = target), `page=${ctx.ids.documentId}`);
      await page.locator("[data-document-preview]").first().waitFor({ timeout: 20_000 });
    },
  },
  {
    id: "loading-database",
    group: "Databases",
    title: "A database while it opens – head, view tabs, toolbar and table as placeholders",
    covers: ["components/page-skeleton.tsx"],
    steps: (page, ctx) => holdLoading(page, ctx, pageData(ctx.ids.databaseId), `page=${ctx.ids.databaseId}`, pagePlaceholder("database")),
  },
  {
    id: "loading-whiteboard",
    group: "Whiteboard",
    title: "A whiteboard while it opens – the canvas with its tool rail and title card",
    covers: ["components/page-skeleton.tsx"],
    steps: (page, ctx) => holdLoading(page, ctx, pageData(ctx.ids.whiteboardId), `page=${ctx.ids.whiteboardId}`, pagePlaceholder("whiteboard")),
  },
  {
    id: "loading-settings",
    group: "Settings",
    title: "A settings section while its data loads – its cards below its head, in the pane",
    covers: ["components/page-skeleton.tsx", "components/skeleton.tsx"],
    steps: (page, ctx) => holdLoading(page, ctx, /\/api\/admin(\?[^/]*)?$/, "settings/instance/export", ".settings-body .sk-settings-card"),
  },
  {
    id: "chat-loading",
    group: "Pages",
    title: "Chat – a conversation while it loads, rows with pictures where its messages will be",
    covers: ["components/chat/use-conversation.ts", "components/chat/chat-store.ts", "components/chat/typing.tsx", "app/chat.css"],
    steps: async (page, ctx) => {
      const { id } = await chatChannel(ctx, "projekt-alpha", "Alles rund um das Projekt");
      await holdLoading(page, ctx, /\/api\/chat\/messages\?/, `chat/${id}`, ".chat-main .skeleton-list");
    },
  },
  {
    // The share dialog's code, asked for by a press, never comes. The line
    // gives up after 20 s (lib/pending-work.ts); the picture is taken sooner.
    id: "loading-line",
    group: "Pages",
    title: "The line at the top edge while a dialog a press asked for still loads",
    covers: ["components/progress-line.tsx", "app/progress-line.css", "components/load-view.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${ctx.ids.documentId}`);
      await documentReady(page);
      await page.route("**/_next/static/chunks/**", () => {});
      await openShare(page, ctx);
      await page.locator(".progress-line").waitFor();
    },
  },
];

const pages: Scene[] = [
  { id: "home", group: "Pages", title: "Start page", path: "#home", covers: ["app/sidebar.css", "components/home/home.tsx"] },
  { id: "inbox", group: "Pages", title: "Inbox", path: "#inbox", covers: ["app/inbox.css"] },
  // The chat (#951): switched on for the seeded workspace first.
  {
    id: "chat-overview",
    group: "Pages",
    title: "Chat – all conversations",
    covers: ["components/chat/chat-view.tsx", "components/chat/row-state.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await ctx.open("#chat");
    },
  },
  // Muted conversations – for good, and for an hour with unread messages –
  // show a crossed-out bell where the number would be (#2099).
  {
    id: "chat-overview-muted",
    group: "Pages",
    title: "Chat – all conversations, two of them muted",
    covers: ["components/chat/chat-view.tsx", "components/chat/row-state.tsx", "app/chat.css"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await routeMutedChats(page, ctx);
      await ctx.open("#chat");
      await page.locator(".chat-overview-row .chat-muted-mark").first().waitFor();
    },
  },
  {
    id: "chat-general",
    group: "Pages",
    title: "Chat – a space's General channel with a message",
    covers: ["components/chat/chat-conversation.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      const list = await (await ctx.api.get(`/api/chat/channels?workspace=${ctx.ids.workspaceId}`)).json();
      const general = list.channels.find((c: { general: boolean; spaceId: string }) => c.general && c.spaceId === ctx.ids.spaceId);
      if (!general) return;
      if (!general.lastSeq) await ctx.command({ action: "chat.send", channelId: general.id, text: "**Willkommen** im Kanal – siehe die Roadmap." });
      await ctx.open(`#chat/${general.id}`);
    },
  },
  // Reading further up: the way back to the newest message.
  {
    id: "chat-to-latest",
    group: "Pages",
    title: "Chat – further up, with the button to the latest message",
    covers: ["components/chat/chat-conversation.tsx"],
    steps: async (page, ctx) => {
      const { id } = await chatChannel(ctx, "launch-notes", "What happens until the launch", async (channelId) => {
        for (let i = 1; i <= 40; i++) await ctx.command({ action: "chat.send", channelId, text: `Step ${i}: checked and ticked off.` });
      });
      await ctx.open(`#chat/${id}`);
      const list = page.locator(".chat-main .chat-messages");
      await list.getByText("Step 40:").waitFor();
      await list.evaluate((el) => el.scrollTo(0, 0));
      await page.locator(".chat-latest-button").waitFor();
    },
  },
  // Pictures on their way: each has its room already.
  {
    id: "chat-pictures-arriving",
    group: "Pages",
    title: "Chat – pictures of a message on their way",
    covers: ["components/chat/chat-message.tsx"],
    steps: async (page, ctx) => {
      const { diagramPng } = await import("../../tests/helpers/png");
      const { id } = await chatChannel(ctx, "site-photos", undefined, async (channelId) => {
        const upload = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { purpose: "chat", channelId, file: { name: "sketch.png", mimeType: "image/png", buffer: diagramPng() } } });
        await ctx.command({ action: "chat.send", channelId, text: "The sketch for the front door:", attachments: [(await upload.json()).id] });
        await ctx.command({ action: "chat.send", channelId, text: "Looks good, we build it like that." });
      });
      await page.route("**/api/files/*", (route) => (route.request().resourceType() === "image" ? undefined : route.continue()));
      await ctx.open(`#chat/${id}`);
      await page.locator(".chat-file-image img[width]").waitFor();
      await page.getByText("Looks good").waitFor();
    },
  },
  {
    id: "chat-pasted-picture",
    group: "Pages",
    title: "Chat – a pasted picture in the message field",
    covers: ["components/chat/chat-composer.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      const list = await (await ctx.api.get(`/api/chat/channels?workspace=${ctx.ids.workspaceId}`)).json();
      const general = list.channels.find((c: { general: boolean; spaceId: string }) => c.general && c.spaceId === ctx.ids.spaceId);
      await ctx.open(`#chat/${general.id}`);
      const field = page.locator(".chat-composer textarea").first();
      await field.waitFor();
      await field.evaluate(async (el) => {
        const data = new DataTransfer();
        for (const [name, from, to] of [
          ["screenshot.png", "#7c9cf5", "#c9d6ff"],
          ["plan.png", "#f2b36d", "#fbe6c9"],
        ]) {
          const canvas = Object.assign(document.createElement("canvas"), { width: 480, height: 300 });
          const draw = canvas.getContext("2d")!;
          const fill = draw.createLinearGradient(0, 0, 480, 300);
          fill.addColorStop(0, from);
          fill.addColorStop(1, to);
          draw.fillStyle = fill;
          draw.fillRect(0, 0, 480, 300);
          draw.fillStyle = "#ffffff";
          draw.fillRect(150, 90, 180, 24);
          draw.fillRect(150, 138, 120, 24);
          const png = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), "image/png"));
          data.items.add(new File([png], name, { type: "image/png" }));
        }
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await page.locator(".chat-composer-files img").nth(1).waitFor();
    },
  },
  {
    id: "chat-new-channel",
    group: "Dialogs",
    title: "Chat – new channel",
    covers: ["components/chat/chat-dialogs.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await ctx.open("#chat");
      await page.getByRole("button", { name: /Neuer Kanal|New channel/ }).first().click();
      await page.getByRole("dialog").waitFor();
    },
  },
  // The gallery's workspace has no second member: the picker's empty state.
  {
    id: "chat-new-direct",
    group: "Dialogs",
    title: "Chat – new direct message",
    covers: ["components/chat/chat-dialogs.tsx", "app/people-picker.css"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await ctx.open("#chat");
      await page.getByRole("button", { name: /Neue Direktnachricht|New direct message/ }).first().click();
      await page.getByRole("dialog").waitFor();
    },
  },
  {
    id: "chat-new-private-channel",
    group: "Dialogs",
    title: "Chat – new private channel with its member picker",
    covers: ["components/chat/chat-dialogs.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await ctx.open("#chat");
      await page.getByRole("button", { name: /Neuer Kanal|New channel/ }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("checkbox", { name: /Privat|Private/ }).check();
      await dialog.getByRole("combobox", { name: /Mitglieder|Members/ }).waitFor();
    },
  },
  // A channel's settings (#951, schema 185): the section list and its
  // "Rechte" with the post rule as cards.
  {
    id: "chat-channel-settings",
    group: "Dialogs",
    title: "Chat – channel settings (permissions)",
    covers: ["components/chat/channel-settings.tsx", "components/settings-dialog.tsx"],
    steps: async (page, ctx) => {
      const channel = await chatChannel(ctx, "projekt-alpha", "Alles rund um das Projekt");
      await ctx.open(`#chat/${channel.id}`);
      await page.getByRole("button", { name: /Einstellungen der Unterhaltung|Conversation settings/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("tab", { name: /Rechte|Permissions/ }).click();
    },
  },
  // The status from calendars in a channel's member list: a record of a
  // Flowplan calendar naming the account runs now – "In a meeting until …"
  // (lib/scheduling/calendar-status.ts, at most a minute late).
  {
    id: "chat-members-status",
    group: "Dialogs",
    title: "Chat – channel members with the status from calendars",
    covers: ["components/chat/channel-settings.tsx", "components/chat/presence.tsx"],
    realTime: true,
    // Four rounds of 25 s below, longer than a scene otherwise gets.
    timeout: 130_000,
    steps: async (page, ctx) => {
      const me = ((await (await ctx.api.get("/api/bootstrap")).json()).user?.id ?? "") as string;
      const pageId = await ctx.fixture({ title: "Busy times", kind: "database" });
      const { database } = await (await ctx.api.get(`/api/pages/${pageId}`)).json();
      await ctx.command({
        action: "database.update",
        pageId,
        version: database.version,
        fields: [
          { id: "title", name: "Title", type: "text" },
          { id: "start", name: "Start", type: "date" },
          { id: "end", name: "End", type: "date" },
          { id: "people", name: "People", type: "person" },
        ],
        views: [{ id: "cal", name: "Calendar", type: "calendar", dateField: "start", endDateField: "end", calendar: { mode: "week", timeZone: "UTC" }, filters: [], sorts: [] }],
      });
      const minute = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
      const hour = 3_600_000;
      const start = Math.floor(Date.now() / hour) * hour;
      await ctx.command({ action: "row.create", pageId, cells: { title: "Workshop", start: minute(start), end: minute(start + 3 * hour), people: [me] } });
      const channel = await chatChannel(ctx, "projekt-alpha", "Alles rund um das Projekt");
      await ctx.open(`#chat/${channel.id}`);
      await page.getByRole("button", { name: /Einstellungen der Unterhaltung|Conversation settings/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("tab", { name: /Mitglieder|Members/ }).click();
      // The status is read with the presence, once a minute.
      for (let attempt = 0; attempt < 4 && !(await dialog.locator(".cs-person-status").count()); attempt++) {
        await dialog.getByRole("tab", { name: /Rechte|Permissions/ }).click();
        await page.waitForTimeout(25_000);
        await dialog.getByRole("tab", { name: /Mitglieder|Members/ }).click();
        await page.waitForTimeout(1500);
      }
    },
  },
  // Incoming webhooks (#1234, lib/chat-webhooks.ts): the channel settings'
  // "Webhooks" section with one webhook in the list.
  {
    id: "chat-channel-webhooks",
    group: "Dialogs",
    title: "Chat – channel settings (incoming webhooks)",
    covers: ["components/chat/channel-settings.tsx"],
    steps: async (page, ctx) => {
      const channel = await chatChannel(ctx, "monitoring", "Alarme und Deployments", (channelId) => ctx.command({ action: "chat.webhook.create", channelId, name: "Alertmanager" }));
      await ctx.open(`#chat/${channel.id}`);
      await page.getByRole("button", { name: /Einstellungen der Unterhaltung|Conversation settings/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("tab", { name: /Webhooks/ }).click();
    },
  },
  // A webhook's message in the channel: name, badge, text and a card with
  // a coloured stripe and fields (Slack's attachments).
  {
    id: "chat-webhook-message",
    group: "Pages",
    title: "Chat – a message of an incoming webhook",
    covers: ["components/chat/chat-message.tsx"],
    steps: async (page, ctx) => {
      const channel = await chatChannel(ctx, "alarme", undefined, async (channelId) => {
        const made = (await ctx.command({ action: "chat.webhook.create", channelId, name: "Alertmanager" })) as { url: string };
        const token = made.url.split("/").pop();
        await ctx.api.post(`/api/chat/webhooks/${token}`, {
          headers: { "Content-Type": "application/json" },
          data: {
            text: "*Deploy* von `web` fertig: <https://ci.example.org/runs/42|Lauf 42> :white_check_mark:",
            attachments: [
              {
                color: "danger",
                title: "[FIRING:1] Festplatte fast voll",
                title_link: "https://alerts.example.org/",
                text: "Auf `db-1` sind nur noch 3 % frei.",
                fields: [
                  { title: "Schwere", value: "critical", short: true },
                  { title: "Instanz", value: "db-1:9100", short: true },
                ],
                footer: "Prometheus",
              },
            ],
          },
        });
      });
      await ctx.open(`#chat/${channel.id}`);
    },
  },
  // A channel's call (#952): the card below the header's call button.
  {
    id: "chat-call-announce",
    group: "Dialogs",
    title: "Chat – start a call in a channel",
    covers: ["components/chat/chat-call.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat", "calls"] });
      const list = await (await ctx.api.get(`/api/chat/channels?workspace=${ctx.ids.workspaceId}`)).json();
      const general = list.channels.find((c: { general: boolean; spaceId: string }) => c.general && c.spaceId === ctx.ids.spaceId);
      if (!general) return;
      await ctx.open(`#chat/${general.id}`);
      await page.locator(".chat-call-start").click();
      await page.getByRole("dialog", { name: /Anruf im Kanal starten|Start a call in the channel/ }).waitFor();
    },
  },
  // The call log of conversations (lib/calls/history.ts): the dialog from
  // the chat's tools in the sidebar (empty on the gallery's server).
  {
    id: "chat-call-log",
    group: "Dialogs",
    title: "Chat – call log",
    devices: ["desktop"],
    covers: ["components/calls/call-history-views.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat", "calls"] });
      await ctx.open("#chat");
      await page.locator(".call-log-button").first().click();
      await page.getByRole("dialog", { name: /Anrufliste|Call log/ }).waitFor();
    },
  },
  // Scheduled meetings (#953): the meetings page without any meeting (the
  // list answered empty, whatever other scenes planned), with a few in the
  // next days, one opened, and the dialog to plan one.
  {
    id: "meetings-empty",
    group: "Pages",
    title: "Meetings – none planned yet",
    realTime: true,
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await page.route("**/api/scheduling/meetings?*", (route) => route.fulfill({ json: { meetings: [] } }));
      await openMeetings(page, ctx);
    },
  },
  {
    id: "meetings-list",
    group: "Pages",
    title: "Meetings – the next days",
    covers: ["app/page-loading.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await seedMeetings(ctx);
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().waitFor();
    },
  },
  {
    id: "meetings-detail",
    group: "Pages",
    title: "Meetings – one opened",
    covers: ["components/scheduling/meeting-view.tsx", "components/list-back.ts"],
    realTime: true,
    steps: async (page, ctx) => {
      await seedMeetings(ctx);
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().click();
      await page.locator(".mv-top h1").first().waitFor();
    },
  },
  // The meeting for a moderator with a guest link and two guests waiting:
  // the coloured banner at the top, the guest link in one line (the
  // answer of the server with the waiting room filled in).
  {
    id: "meetings-detail-waiting",
    group: "Pages",
    title: "Meetings – guests in the waiting room",
    realTime: true,
    steps: async (page, ctx) => {
      const [id] = await seedMeetings(ctx);
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls", "guestlinks"] });
      await ctx.command({ action: "scheduling.guestLink", meetingId: id, mode: "on" }).catch(() => {});
      await page.route("**/api/scheduling/meeting?*", async (route) => {
        const answer = await route.fetch();
        const m = await answer.json();
        const now = Date.now();
        m.waiting = [
          { id: "00000000-0000-4000-8000-000000000001", name: "Gina Gast", since: now - 60_000, state: "waiting" },
          { id: "00000000-0000-4000-8000-000000000002", name: "Theo Tester", since: now - 20_000, state: "waiting" },
        ];
        await route.fulfill({ response: answer, json: m });
      });
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().click();
      await page.locator(".mv .waiting-banner").waitFor();
    },
  },
  // Before joining a call: the device check in the call's column (no
  // camera in the gallery's browser: the calm placeholder).
  {
    id: "call-pre-join",
    group: "Pages",
    title: "Call – device check before joining",
    realTime: true,
    covers: ["components/calls/device-check.tsx"],
    steps: async (page, ctx) => {
      await seedMeetings(ctx);
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().click();
      await page.locator(".mv-top").getByRole("button", { name: /^(Join|Beitreten)$/ }).click();
      await page.locator(".pre-join").waitFor();
    },
  },
  // Live captions recognised on this device (#1481): the call's tools with
  // captions on and the language spoken here – the app's bridge as a stub
  // (docs/specs/device-captions.md), nobody speaks.
  {
    id: "call-captions-device",
    group: "Pages",
    title: "Call – captions recognised on this device",
    covers: [
      "components/calls/call-features.tsx",
      "components/calls/caption-status.tsx",
      "components/calls/device-captions.ts",
      "components/calls/call-session.ts",
      "app/call-features.css",
      "lib/native-speech.ts",
      "components/calls/call-extras.tsx",
    ],
    realTime: true,
    steps: async (page, ctx) => {
      // As text, not a function (see fakeBiometricApp).
      await page.addInitScript(`window.FlowplanApp = {
        platform: "ios",
        version: "gallery",
        speech: {
          version: 1,
          availability: async () => ({
            available: true,
            permission: "granted",
            audio: "app",
            languages: ["de-DE", "en-US", "en-GB", "fr-FR"].map((tag) => ({ tag, ready: true })),
          }),
          start: async () => undefined,
          stop: async () => undefined,
          cancel: () => undefined,
        },
      };`);
      // A page and so a call of its own: the other variants' calls may still run.
      await openSentCall(page, ctx);
      const panel = page.locator(".side-panel-call");
      await panel.getByRole("tab", { name: /^(Tools|Werkzeuge)$/ }).click();
      await panel.locator(".call-caption-device").waitFor();
      await panel.getByRole("checkbox", { name: /Live captions for everyone|Live-Untertitel für alle/ }).click();
      await panel.locator(".call-captions-bar").waitFor();
      await panel.locator(".call-caption-device").scrollIntoViewIfNeeded();
    },
  },
  // The server away for a moment: the event stream ends, and only a proxy's
  // error page answers. The call stays and says so after a few seconds.
  {
    id: "call-reconnecting",
    group: "Pages",
    title: "Call – the server is away for a moment",
    covers: ["components/calls/call-stage.tsx", "components/calls/call-view-controls.tsx", "components/calls/call-extras.tsx", "components/calls/call-session.ts"],
    realTime: true,
    steps: async (page, ctx) => {
      let opened = false;
      await page.route("**/api/calls/stream?*", (route) => {
        if (opened) return route.fulfill({ status: 502, contentType: "text/html", body: "Bad Gateway" });
        opened = true;
        return route.fulfill({ status: 200, contentType: "text/event-stream", body: 'retry: 200\ndata: {"type":"ready"}\n\n' });
      });
      // The other variants of this scene are in calls of the same account.
      await page.route("**/api/calls/mine?*", (route) => route.fulfill({ json: { calls: [] } }));
      await openSentCall(page, ctx);
      await page.locator(".side-panel-call p.call-connecting").waitFor();
    },
  },
  // The call's settings over the page, at the camera and the backgrounds.
  {
    id: "call-settings",
    group: "Dialogs",
    title: "Call – devices and settings",
    covers: ["components/calls/call-settings.tsx", "components/calls/call-panel.tsx", "components/calls/call-media-settings.tsx", "components/calls/call-view-controls.tsx", "app/calls.css", "app/call-view.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await openSentCall(page, ctx);
      const panel = page.locator(".side-panel-call");
      await panel.getByRole("button", { name: /^(More|Mehr)$/ }).click();
      await page.getByRole("menuitem", { name: /^(Devices and settings|Geräte und Einstellungen)$/ }).click();
      const dialog = page.getByRole("dialog", { name: /^(Devices and settings|Geräte und Einstellungen)$/ });
      await dialog.getByRole("tab", { name: /^(Video and background|Video und Hintergrund)$/ }).click();
      await dialog.locator(".call-settings-preview").waitFor();
    },
  },
  // One's own shared screen, enlarged with the buttons of its tile (#2033);
  // a drawn picture stands in for the screen.
  {
    id: "call-screen-zoom",
    group: "Pages",
    title: "Call – a shared screen, enlarged",
    devices: ["desktop"],
    covers: ["components/calls/call-stage.tsx", "lib/calls/screen-zoom.ts", "app/call-view.css"],
    realTime: true,
    steps: async (page, ctx) => {
      // As text, not a function (see fakeBiometricApp).
      await page.addInitScript(`if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 720;
        const c = canvas.getContext("2d");
        const draw = () => {
          c.fillStyle = "white";
          c.fillRect(0, 0, 1280, 720);
          c.fillStyle = "black";
          c.font = "48px sans-serif";
          for (let i = 0; i < 9; i++) c.fillText("Budget 2027, line " + (i + 1), 80, 90 + i * 72);
        };
        draw();
        setInterval(draw, 100);
        return canvas.captureStream(10);
      };`);
      await openSentCall(page, ctx);
      const panel = page.locator(".side-panel-call");
      await panel.getByRole("button", { name: /^(Share screen|Bildschirm teilen)$/ }).click();
      await panel.locator(".call-view-stage .call-screen").waitFor();
      await panel.getByRole("button", { name: /^(Zoom in|Vergrößern)$/ }).click();
      await panel.locator(".call-screen.zoomed").waitFor();
    },
  },
  // "React" above the bar, on phones a sheet from the bottom.
  {
    id: "call-react",
    group: "Dialogs",
    title: "Call – react or raise your hand",
    covers: ["components/calls/call-panel.tsx", "app/calls.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await openSentCall(page, ctx);
      const panel = page.locator(".side-panel-call");
      await panel.getByRole("button", { name: /^(React or raise your hand|Reagieren oder Hand heben)$/ }).click();
      await page.getByRole("menuitem", { name: /^(Raise hand|Hand heben)$/ }).waitFor();
    },
  },
  // "Send to a display" (#1518): free rooms, one's own, one that is in the call.
  {
    id: "call-send-display",
    group: "Dialogs",
    title: "Call – send it to a display",
    covers: ["components/calls/send-display.tsx", "components/calls/call-panel.tsx", "app/present-remote.css"],
    realTime: true,
    steps: async (page, ctx) => {
      const list = sendList();
      list.sent.push({ id: "sent", displayId: "bille", name: "Bille", own: false, by: "Anna Berg", joined: true, mayEnd: true });
      await routeSend(page, list);
      await openSentCall(page, ctx);
      await page.locator(".side-panel-call").getByRole("button", { name: /^(More|Mehr)$/ }).click();
      await page.getByRole("menuitem", { name: /^(Send to a display|An Display senden)$/ }).click();
      await page.getByRole("dialog").getByText("Living room").waitFor();
    },
  },
  {
    id: "call-people-displays",
    group: "Pages",
    title: "Call – a room and somebody's own display in the list of people",
    covers: ["components/calls/call-people.tsx"],
    realTime: true,
    steps: async (page, ctx) => {
      const there = (id: string, name: string, kind: string) => ({ id, name, media: { mic: false, cam: false, screen: false }, joinedAt: 1, room: 0, moderator: false, speaker: false, admitted: false, hand: null, guest: true, kind, sent: { id: "sent", by: "a" } });
      await routeSend(page, sendList(), [there("bille", "Bille", "room"), there("living", "Anna Berg · Living room", "display")]);
      await openSentCall(page, ctx);
      await page.locator(".side-panel-call").getByRole("tab", { name: /^(People|Personen)/ }).click();
      await page.locator(".call-roster").getByText("Living room").waitFor();
    },
  },
  // An incoming call (components/calls/call-host.tsx): the card at the
  // bottom, on phones above the tab bar and clear of the system's gesture
  // bar (#1354). Where a keyboard is, the buttons name their keys (#2099).
  {
    id: "call-ring",
    group: "Pages",
    title: "Call – incoming call, with its keys on the desktop",
    covers: ["components/calls/call-host.tsx", "app/call-button.css"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["calls"] });
      await ctx.open("#home");
      await page.evaluate(
        (context) =>
          window.dispatchEvent(
            new CustomEvent("flowplan:call-ring", { detail: { call: "00000000-0000-4000-8000-0000000000c1", context, by: "Kim", at: Date.now(), quiet: true } }),
          ),
        `page:${ctx.ids.documentId}`,
      );
      await page.locator(".call-ring").waitFor();
    },
  },
  // "Meeting planen" as steps (components/scheduling/meeting-wizard.tsx):
  // the first step with the quick path, then the time.
  {
    id: "meetings-plan",
    group: "Dialogs",
    title: "Meetings – plan a meeting",
    covers: ["components/scheduling/meeting-wizard.tsx", "components/step-dialog.tsx"],
    realTime: true,
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByRole("button", { name: /^(\+ )?(Plan|Plan a meeting|Planen|Meeting planen)$/ }).first().click();
      await page.getByRole("dialog").waitFor();
    },
  },
  {
    id: "meetings-plan-when",
    group: "Dialogs",
    title: "Meetings – plan a meeting: when",
    covers: ["components/scheduling/meeting-wizard.tsx", "app/step-dialog.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByRole("button", { name: /^(\+ )?(Plan|Plan a meeting|Planen|Meeting planen)$/ }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^(Title|Titel)$/).fill("Weekly sync");
      await dialog.getByRole("button", { name: "Continue setting up" }).click();
    },
  },
  // The invitees: the members listed on focus, an address typed in (no
  // e-mail on the gallery's server: offered disabled, with the reason).
  {
    id: "meetings-plan-invitees",
    group: "Dialogs",
    title: "Meetings – plan a meeting, choosing who is invited",
    covers: ["components/scheduling/meeting-wizard.tsx", "components/people-picker.tsx"],
    realTime: true,
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByRole("button", { name: /^(\+ )?(Plan|Plan a meeting|Planen|Meeting planen)$/ }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^(Title|Titel)$/).fill("Weekly sync");
      await dialog.getByRole("button", { name: "Continue setting up" }).click();
      await dialog.getByRole("button", { name: "Next", exact: true }).click();
      const invitees = dialog.getByRole("combobox", { name: /^(Invited|Eingeladen)$/ });
      await invitees.click();
      await invitees.fill("ada@example.org");
    },
  },
  // Editing a meeting: the compact dialog (components/scheduling/meeting-dialog.tsx).
  {
    id: "meetings-edit",
    group: "Dialogs",
    title: "Meetings – edit a meeting",
    covers: ["components/scheduling/meeting-dialog.tsx"],
    realTime: true,
    steps: async (page, ctx) => {
      await seedMeetings(ctx);
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await page.getByRole("dialog").waitFor();
    },
  },
  // The scheduling grid in "Edit meeting" (components/scheduling/
  // scheduling-grid.tsx): one row per person over the day, busy times as
  // grey blocks, the meeting as a frame.
  {
    id: "meetings-edit-grid",
    group: "Dialogs",
    title: "Meetings – edit a meeting, the scheduling grid",
    covers: ["components/scheduling/scheduling-grid.tsx", "components/scheduling/meeting-dialog.tsx"],
    realTime: true,
    steps: async (page, ctx) => {
      await seedMeetings(ctx);
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Find a time" }).click();
      await dialog.getByRole("grid").waitFor();
      await dialog.getByRole("slider", { name: "Meeting time" }).scrollIntoViewIfNeeded();
    },
  },
  // Meeting rooms (#1472): the choice in the planning steps with a taken
  // and a partly taken room, the rooms' day, the room of a record.
  {
    id: "meetings-plan-room",
    group: "Dialogs",
    title: "Meetings – plan a meeting: choosing a room",
    covers: ["components/rooms/room-picker.tsx", "components/rooms/room-data.ts", "components/scheduling/meeting-wizard.tsx", "app/rooms.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await routeRooms(page);
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByRole("button", { name: /^(\+ )?(Plan|Plan a meeting|Planen|Meeting planen)$/ }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^(Title|Titel)$/).fill("Weekly sync");
      await dialog.getByRole("button", { name: "Continue setting up" }).click();
      const choice = dialog.getByRole("combobox", { name: "Room", exact: true });
      await choice.locator("option").nth(2).waitFor({ state: "attached" });
      await choice.selectOption(GALLERY_ROOMS[1].id);
      await dialog.locator(".room-show").last().scrollIntoViewIfNeeded();
    },
  },
  {
    id: "meetings-edit-room-taken",
    group: "Dialogs",
    title: "Meetings – edit a meeting, its room is taken then",
    covers: ["components/rooms/room-picker.tsx", "components/scheduling/meeting-dialog.tsx", "components/rooms/room-state.tsx", "components/scheduling/meeting-view.tsx", "app/scheduling.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await seedMeetings(ctx);
      await routeRooms(page);
      await page.route("**/api/scheduling/meeting?*", async (route) => {
        const answer = await route.fetch();
        const m = await answer.json();
        m.room = { id: GALLERY_ROOMS[2].id, name: GALLERY_ROOMS[2].name, show: true, mayShow: true, without: [], checkin: null };
        await route.fulfill({ response: answer, json: m });
      });
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().click();
      await page.locator(".room-state-name").waitFor();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await page.getByRole("dialog").locator(".room-taken").waitFor();
      await page.getByRole("dialog").locator(".room-show").last().scrollIntoViewIfNeeded();
    },
  },
  {
    id: "meetings-detail-room",
    group: "Pages",
    title: "Meetings – a meeting with its room, waiting for the check-in",
    covers: ["components/rooms/room-state.tsx", "components/scheduling/meeting-view.tsx", "app/rooms.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await seedMeetings(ctx);
      await routeRooms(page);
      await page.route("**/api/scheduling/meeting?*", async (route) => {
        const answer = await route.fetch();
        const m = await answer.json();
        m.room = { id: GALLERY_ROOMS[0].id, name: GALLERY_ROOMS[0].name, show: false, mayShow: true, without: [], checkin: { id: "00000000-0000-4000-8000-0000000000d1", by: Date.UTC(2026, 9, 15, 8, 10) } };
        await route.fulfill({ response: answer, json: m });
      });
      await openMeetings(page, ctx);
      await page.locator(".meetings-screen").getByText("Design review").first().click();
      await page.locator(".room-state-name").waitFor();
    },
  },
  {
    id: "meetings-rooms-day",
    group: "Dialogs",
    title: "Meetings – when the rooms are taken",
    covers: ["components/rooms/rooms-day.tsx", "components/scheduling/meeting-view.tsx", "app/rooms.css"],
    realTime: true,
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await routeRooms(page);
      await openMeetings(page, ctx);
      await page.getByRole("button", { name: "Rooms", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Rooms" });
      await dialog.getByLabel("Day", { exact: true }).fill("2026-10-15");
      await dialog.locator(".rooms-day-track span").first().waitFor({ state: "attached" });
    },
  },
  {
    id: "record-room",
    group: "Databases",
    title: "Record – booking a room for a calendar's event",
    covers: ["components/rooms/record-room.tsx", "components/rooms/room-picker.tsx", "components/database-view.tsx"],
    steps: async (page, ctx) => {
      await routeRooms(page);
      await page.route("**/api/rooms/booking?*", (route) =>
        route.fulfill({ json: { room: { id: GALLERY_ROOMS[0].id, name: GALLERY_ROOMS[0].name, show: false, mayShow: true, without: [], checkin: null }, meetingId: null, canBook: true } }),
      );
      const db = await ctx.fixture({ kind: "database", title: "Workshops" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: database.fields,
        views: [{ id: "cal", name: "Calendar", type: "calendar", dateField: "date", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] }],
      });
      const row = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Customer workshop", date: "2026-10-15T08:00:00Z" } });
      await ctx.open(`#page=${db}&row=${row.id}`);
      await waitDialog(page, RECORD);
      // On a phone a record's properties may start folded.
      const room = page.locator(".record-room").getByRole("button").first();
      const folded = button(page, /^Expand properties/).first();
      await room.or(folded).first().waitFor();
      if (await folded.isVisible()) await folded.click();
      await room.click();
      await page.locator(".room-show").last().waitFor();
    },
  },
  {
    id: "admin-rooms-list",
    group: "Admin",
    title: "Rooms – a few rooms",
    covers: ["components/settings/admin/rooms.tsx", "components/settings/admin/room-calendar.tsx", "lib/settings-sections.ts", "app/rooms.css"],
    steps: async (page, ctx) => {
      await routeRooms(page);
      await ctx.open("#settings/instance/rooms");
      await page.getByText(GALLERY_ROOMS[0].name).first().waitFor();
    },
  },
  {
    id: "admin-room-edit",
    group: "Admin",
    title: "Rooms – edit a room",
    covers: ["components/settings/admin/rooms.tsx", "components/settings/admin/qr-codes.tsx", "components/number-field.tsx", "app/rooms.css"],
    steps: async (page, ctx) => {
      await routeRooms(page);
      await ctx.open("#settings/instance/rooms");
      await button(page, `Edit ${GALLERY_ROOMS[1].name}`).first().click();
      await waitDialog(page, "Edit room");
    },
  },
  {
    id: "admin-room-calendar",
    group: "Admin",
    title: "Rooms – external calendar of a room",
    covers: ["components/settings/admin/room-calendar.tsx", "app/rooms.css"],
    steps: async (page, ctx) => {
      await routeRooms(page);
      await ctx.open("#settings/instance/rooms");
      await button(page, `External calendar of ${GALLERY_ROOMS[0].name}`).first().click();
      await waitDialog(page, `External calendar: ${GALLERY_ROOMS[0].name}`);
    },
  },
  {
    id: "admin-room-calendar-connect",
    group: "Admin",
    title: "Rooms – connect a CalDAV calendar",
    covers: ["components/settings/admin/room-calendar.tsx", "app/rooms.css"],
    steps: async (page, ctx) => {
      await routeRooms(page);
      await page.route("**/api/rooms/calendar", (route) =>
        route.fulfill({ json: { calendars: [{ url: "https://cloud.example.org/cal/hall/", name: "Town hall", writable: true }, { url: "https://cloud.example.org/cal/all/", name: "Holidays", writable: false }] } }),
      );
      await ctx.open("#settings/instance/rooms");
      await button(page, `External calendar of ${GALLERY_ROOMS[2].name}`).first().click();
      const form = dialog(page, `External calendar: ${GALLERY_ROOMS[2].name}`).first();
      await form.getByLabel("Server address").fill("cloud.example.org");
      await form.getByLabel("Username").fill("rooms");
      await form.getByLabel("App password").fill("example");
      await form.getByRole("button", { name: "Find calendars" }).click();
      await form.getByRole("combobox", { name: "The room's calendar" }).waitFor();
    },
  },
  // Similar notifications collapsed into one row, opened.
  {
    id: "inbox-similar",
    group: "Pages",
    title: "Inbox – similar notifications opened",
    path: "#inbox",
    devices: ["desktop"],
    // The examples exist only on the gallery's own server (inbox-seed.ts).
    steps: async (page) => {
      const similar = page.getByRole("button", { name: /security incidents/ }).first();
      if (await similar.count()) await similar.click();
    },
  },
  // By touch: one ⋯ menu per notification instead of the hover tools.
  {
    id: "inbox-actions",
    group: "Pages",
    title: "Inbox – actions of a notification",
    covers: ["components/inbox.tsx"],
    path: "#inbox",
    devices: ["phone"],
    steps: async (page) => {
      const more = page.getByRole("button", { name: /^Actions: / }).first();
      if (!(await more.count())) return;
      await more.click();
      await page.getByRole("menu").waitFor();
    },
  },
  // A symbol of the sidebar's bottom row, right-clicked (#589): hide it or
  // customize the row.
  {
    id: "sidebar-tool-menu",
    group: "Pages",
    title: "Sidebar – menu of a bottom symbol",
    covers: ["components/sidebar-tools.tsx"],
    path: "#home",
    devices: ["desktop"],
    steps: async (page) => {
      await page.locator("aside.sidebar .sidebar-tools").getByRole("button", { name: "Trash", exact: true }).click({ button: "right" });
      await page.getByRole("menu", { name: "Actions for Trash" }).waitFor();
    },
  },
  // The sidebar at its narrowest (#1196): the head keeps the mark and the
  // hide button; with the desktop app's traffic lights (macOS) on its left
  // the word "flowplan" makes room too.
  ...([false, true] as const).map((inset) => ({
    id: inset ? "sidebar-narrow-desktop-app" : "sidebar-narrow",
    group: "Pages" as const,
    title: inset ? "Sidebar – narrowest, desktop app's traffic lights" : "Sidebar – narrowest width",
    path: "#home",
    devices: ["desktop" as const],
    steps: async (page: Page) => {
      const handle = page.locator("aside.sidebar .sidebar-resize");
      await handle.press("Shift+ArrowLeft");
      await page.waitForFunction(() => document.querySelector("aside.sidebar .sidebar-resize")?.getAttribute("aria-valuenow") === "200");
      await handle.blur();
      if (inset) await page.evaluate(() => document.documentElement.setAttribute("data-desktop-titlebar", "inset"));
    },
  })),
  // The desktop app's own title bar on Windows and Linux (#1374): the top
  // bar is the window's drag area and leaves room at its right for the
  // system's window buttons (which only the app draws) and the update button.
  {
    id: "desktop-app-overlay-titlebar",
    group: "Pages",
    title: "Desktop app – top bar as the title bar (Windows, Linux)",
    path: "#home",
    devices: ["desktop"],
    covers: ["app/desktop-chrome.css"],
    steps: async (page) => {
      await page.evaluate(() => {
        document.documentElement.setAttribute("data-desktop-titlebar", "overlay");
        document.documentElement.style.setProperty("--desktop-titlebar-inset-right", "48px");
      });
    },
  },
  // Tabs in the sidebar (#1082): Pages, Chat (chat on), Calendar (calendar
  // or meetings on); on phones in the slide-out sidebar.
  {
    id: "sidebar-tab-pages",
    group: "Pages",
    title: "Sidebar – Pages tab",
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Pages" }).click();
    },
  },
  {
    id: "sidebar-tab-chat",
    group: "Pages",
    title: "Sidebar – Chat tab with filter and “Unread first”",
    covers: ["components/chat/chat-nav.tsx", "app/chat.css"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Chat" }).click();
      await page.locator("aside.sidebar [data-chat-nav]").waitFor();
    },
  },
  {
    id: "sidebar-tab-chat-muted",
    group: "Pages",
    title: "Sidebar – Chat tab: one conversation with a number, two muted with a bell",
    covers: ["components/chat/chat-nav.tsx", "components/chat/row-state.tsx", "components/chat/chat-store.ts", "app/chat.css"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      await routeMutedChats(page, ctx);
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Chat" }).click();
      await page.locator("aside.sidebar .chat-nav-row .chat-muted-mark").first().waitFor();
    },
  },
  // "Agenda first" (components/sidebar-calendar.tsx): the week strip and
  // the next days' events and meetings in one list, a meeting running now
  // with "Jetzt beitreten". Both requests are answered here with entries
  // around the gallery's fixed day (FIXED_TIME, 2026-10-15 09:30 Berlin),
  // so nothing depends on today's date; the second scene has the month open.
  ...([false, true] as const).map((month) => ({
    id: month ? "sidebar-tab-calendar-month" : "sidebar-tab-calendar",
    group: "Pages" as const,
    title: month ? "Sidebar – Calendar tab with the month open" : "Sidebar – Calendar tab: week strip and agenda",
    covers: ["components/calendar-tick.tsx", "components/sidebar-calendar.tsx", "components/sidebar-calendar-data.ts", "app/sidebar-calendar.css", "lib/sidebar-month.ts"],
    steps: async (page: Page, ctx: SceneContext) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await routeSidebarAgenda(page);
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Calendar" }).click();
      await page.locator("aside.sidebar").getByRole("group", { name: "Week" }).waitFor();
      await page.locator("aside.sidebar").getByRole("button", { name: "Join now" }).waitFor();
      if (month) {
        await page.locator("aside.sidebar .sidebar-month-name").click();
        await page.locator("aside.sidebar .sidebar-month-grid").waitFor();
      }
    },
  })),
  // "Week numbers" on (#1904, lib/week-numbers-pref.ts), into this browser's
  // bootstrap only: the sidebar's strip and month, and the date picker.
  ...([false, true] as const).map((month) => ({
    id: month ? "week-numbers-sidebar-month" : "week-numbers-sidebar",
    group: "Pages" as const,
    title: month ? "Sidebar – Calendar tab, the month with week numbers" : "Sidebar – Calendar tab, the week strip with its number",
    covers: ["components/sidebar-calendar.tsx", "components/week-number.tsx", "app/sidebar-calendar.css"],
    steps: async (page: Page, ctx: SceneContext) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await routeSidebarAgenda(page);
      await withBootstrap(page, ctx, await ctx.fixture({ title: "Week numbers" }), { weekNumbers: true });
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Calendar" }).click();
      await page.locator("aside.sidebar .sidebar-week-number").waitFor();
      if (month) {
        await page.locator("aside.sidebar .sidebar-month-name").click();
        await page.locator("aside.sidebar .sidebar-month-week").first().waitFor();
      }
    },
  })),
  {
    id: "week-numbers-date-picker",
    group: "Documents & editor",
    title: "Date picker with week numbers",
    covers: ["components/calendar-grid.tsx", "components/week-number.tsx", "components/date-picker.tsx", "app/date-picker.css"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, await ctx.fixture({ title: "Reminder", html: "<p>Call the landlord.</p>" }), { weekNumbers: true });
      await pageAction(page, "Remind me …");
      await waitDialog(page, "Remind me …");
      await page.getByRole("dialog").last().getByRole("radio", { name: "Custom …" }).click();
      await button(page, "Open calendar: Date and time").click();
      await waitDialog(page, "Calendar for Date and time");
      await page.locator(".dp-week").first().waitFor();
    },
  },
  // The Tasks tab's destination menu, above the page beside it (#1735).
  {
    id: "sidebar-tab-tasks-target",
    group: "Pages",
    title: "Sidebar – Tasks tab with the destination menu open",
    covers: ["components/chip-popover.tsx", "components/sidebar-tasks.tsx", "components/sidebar-tabs.tsx", "app/home-tasks-widget.css"],
    steps: async (page, ctx) => {
      // Into this browser's bootstrap only, as in "sidebar-tabs-all".
      const id = await ctx.fixture({ title: "Tasks tab" });
      await withBootstrap(page, ctx, id, { sidebarTabs: true, sidebarTabLayout: { order: ["pages", "tasks", "calendar", "chat", "mail", "favorites"], hidden: [] } });
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Tasks" }).click();
      await page.locator("aside.sidebar .my-tasks-target button").first().click();
      await page.getByRole("dialog", { name: "New tasks go to" }).locator(".my-tasks-targets label").first().waitFor();
    },
  },
  // "All calendars" (components/all-calendars.tsx, #1738), opened from the
  // tab: month and week with the calendars in their colours, one of them
  // hidden; answered here with entries around the gallery's fixed day.
  ...(["month", "week", "overview"] as const).map((mode) => ({
    id: `all-calendars-${mode}`,
    group: "Pages" as const,
    title: `All calendars – ${mode}`,
    covers: ["components/all-calendars.tsx", "components/calendar-tick.tsx", "app/all-calendars.css", "components/database-calendar.tsx", "lib/calendar-color.ts", ...(mode === "overview" ? ["components/calendar-overview.tsx", "app/calendar-overview.css", "lib/calendar-week.ts"] : [])],
    steps: async (page: Page, ctx: SceneContext) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await routeSidebarAgenda(page);
      const calendars = [
        { id: "00000000-0000-4000-8000-00000000ca01", name: "Team calendar" },
        { id: "00000000-0000-4000-8000-00000000ca02", name: "Home (iPhone)", color: "#ff9500" },
        { id: "00000000-0000-4000-8000-00000000ca03", name: "Roadmap" },
        { id: "00000000-0000-4000-8000-00000000ca04", name: "Birthdays", color: "#af52de" },
      ];
      const event = (n: number, calendar: number, title: string, start: string, end: string) => ({
        id: `event-${n}`,
        title,
        start,
        end,
        timed: start.includes("T"),
        pageId: calendars[calendar].id,
        rowId: `00000000-0000-4000-8000-0000000ce0${String(n).padStart(2, "0")}`,
      });
      const events = [
        event(1, 0, "Company holiday planning", "2026-10-15", "2026-10-16"),
        event(2, 0, "Customer workshop", "2026-10-14T08:00:00Z", "2026-10-14T11:00:00Z"),
        event(3, 0, "Board meeting", "2026-10-21T13:00:00Z", "2026-10-21T14:30:00Z"),
        event(4, 1, "Dentist", "2026-10-15T14:00:00Z", "2026-10-15T15:00:00Z"),
        event(5, 1, "Lunch with Sam", "2026-10-16T10:30:00Z", "2026-10-16T11:30:00Z"),
        event(6, 1, "Weekend trip", "2026-10-23", "2026-10-25"),
        event(7, 2, "Release 2.4", "2026-10-13", "2026-10-13"),
        event(8, 3, "Grandma's birthday", "2026-10-17", "2026-10-17"),
      ];
      const external = [
        icalEntry("piano", "Piano lesson", "2026-10-15T16:00:00Z", "2026-10-15T17:00:00Z"),
        icalEntry("holiday", "School holidays", "2026-10-26", "2026-10-30"),
      ];
      const tasks = [{ id: "task-1", day: "2026-10-15", page: "Offsite 2027", ...DATED_TASK }];
      await page.route("**/api/home/calendars", (route) => {
        const asked = route.request().postDataJSON() as { from: string; to: string; hidden: string[] };
        return route.fulfill({ json: { from: asked.from, to: asked.to, calendars: [...calendars, ICAL_CALENDAR, ICAL_BROKEN], events: events.filter((e) => !asked.hidden.includes(e.pageId)), external: external.filter((e) => !asked.hidden.includes(e.calendar)), tasks: asked.hidden.includes("tasks") ? [] : tasks, capped: false } });
      });
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Calendar" }).click();
      await page.locator("aside.sidebar").getByRole("link", { name: "All calendars" }).click();
      const screen = page.locator(".all-calendars");
      await screen.locator(".calendar-tinted").first().waitFor();
      if (mode === "week") {
        if (ctx.phone) await screen.getByRole("button", { name: "Calendar options" }).click();
        await screen.getByLabel("Calendar: view", { exact: true }).selectOption("week");
        if (ctx.phone) await screen.locator("summary").click();
        await screen.getByRole("checkbox", { name: "Birthdays" }).uncheck();
        await screen.locator(".calendar-time-event").first().waitFor();
      }
      // The week overview with the week numbers (#1900, #1904).
      if (mode === "overview") {
        if (ctx.phone) await screen.getByRole("button", { name: "Calendar options" }).click();
        await screen.getByLabel("Calendar: view", { exact: true }).selectOption("overview");
        await screen.getByLabel("Calendar: show week numbers", { exact: true }).check();
        if (ctx.phone) await screen.getByRole("button", { name: "Calendar options" }).click();
        await screen.locator(".calendar-overview .calendar-chip").first().waitFor();
      }
    },
  })),
  // An event of an iCal calendar opened, read only (#1924).
  {
    id: "external-event",
    group: "Dialogs",
    title: "An event of an iCal calendar",
    covers: ["components/external-event.tsx", "components/external-event-open.tsx", "app/external-event.css"],
    steps: async (page, ctx) => {
      await page.route("**/api/home/calendars", (route) => {
        const asked = route.request().postDataJSON() as { from: string; to: string };
        return route.fulfill({ json: { from: asked.from, to: asked.to, calendars: [ICAL_CALENDAR], events: [], external: [icalEntry("piano", "Piano lesson", "2026-10-15T16:00:00Z", "2026-10-15T17:00:00Z")], tasks: [], capped: false } });
      });
      await page.route("**/api/home/calendars/event", (route) =>
        route.fulfill({ json: { title: "Piano lesson", start: "2026-10-15T16:00:00Z", end: "2026-10-15T17:00:00Z", timed: true, calendar: "Proton", location: "Music school, Harbour Street 12", description: "Bring the notes of the last lesson.\nCancel 24 hours ahead: https://music.example.org/cancel" } }),
      );
      await ctx.open("#calendars");
      await page.locator(".all-calendars").getByRole("button", { name: /Piano lesson/ }).first().click();
      await page.getByRole("dialog").getByText("Harbour Street 12").waitFor();
    },
  },
  // Planning from "All calendars" (#1901): the "+" of a day opens the
  // meeting's steps with that day, all day.
  {
    id: "all-calendars-plan",
    group: "Dialogs",
    title: "All calendars – plan an all-day meeting on a day",
    covers: ["components/all-calendars.tsx", "components/scheduling/schedule-button.tsx", "components/scheduling/meeting-wizard.tsx", "app/scheduling.css"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await ctx.open("#calendars");
      const screen = page.locator(".all-calendars");
      if (ctx.phone) await screen.getByRole("button", { name: "Calendar options" }).click();
      await screen.getByLabel("Calendar: view", { exact: true }).selectOption("overview");
      await screen.locator(".calendar-today .calendar-add").click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Title", { exact: true }).fill("Team day");
      await dialog.getByRole("button", { name: "Continue setting up" }).click();
      await dialog.getByRole("checkbox", { name: "All day" }).waitFor();
    },
  },
  // … and its reminder (#1994): the morning of the day or the evening before.
  {
    id: "all-calendars-plan-reminder",
    group: "Dialogs",
    title: "All calendars – the reminder of an all-day meeting",
    covers: ["components/scheduling/meeting-wizard.tsx", "components/scheduling/meeting-format.ts"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls"] });
      await ctx.open("#calendars");
      const screen = page.locator(".all-calendars");
      if (ctx.phone) await screen.getByRole("button", { name: "Calendar options" }).click();
      await screen.getByLabel("Calendar: view", { exact: true }).selectOption("overview");
      await screen.locator(".calendar-today .calendar-add").click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Title", { exact: true }).fill("Team day");
      await dialog.getByRole("button", { name: "Continue setting up" }).click();
      for (let i = 0; i < 2; i++) await dialog.getByRole("button", { name: "Next", exact: true }).click();
      await dialog.locator("label", { hasText: "Reminder" }).locator("select").selectOption("360");
    },
  },
  // A tab while its data still loads: placeholder rows in the list's shape
  // at once, never an empty panel (today's events held back here).
  {
    id: "sidebar-tab-loading",
    group: "Pages",
    title: "Sidebar – a tab while it loads",
    covers: [
      "components/sidebar-tab-preload.ts",
      "components/sidebar-tabs.tsx",
      "components/sidebar-tasks.tsx",
      "components/skeleton.tsx",
      "components/mail/mail-sidebar.tsx",
    ],
    steps: async (page, ctx) => {
      await page.route("**/api/home/data", (route) => {
        const body = route.request().postDataJSON() as { widgets?: { id: string }[] } | null;
        // Never answered: the placeholder stays for the screenshot.
        if (!body?.widgets?.some((w) => w.id === "sidebar-agenda")) return route.continue();
      });
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await page.locator("aside.sidebar").getByRole("tab", { name: "Calendar" }).click();
      await page.locator("aside.sidebar").getByRole("group", { name: "Week" }).waitFor();
      await page.locator("aside.sidebar #sidebar-panel-calendar .skeleton").first().waitFor();
    },
  },
  // The sidebar on the building blocks (#1354): "New" and the search field
  // at the top, the section titles in small capitals, the open page's row
  // in calm grey and a guide line per level of the page tree – a page three
  // levels below "Sandbox", opened so its branch unfolds; on phones in the
  // drawer.
  {
    id: "sidebar-tree",
    group: "Pages",
    title: "Sidebar – page tree with nesting",
    covers: [
      "app/sidebar.css",
      "components/page-tree-row.tsx",
      "components/journal-nav.tsx",
      "components/record-tree-item.tsx",
      "components/collections-nav.tsx",
      "components/sidebar-tasks.tsx",
    ],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Product roadmap" });
      const child = async (parentId: string, title: string) =>
        (await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, parentId, kind: "document", title })).id as string;
      const planning = await child(id, "Q1 planning");
      await child(id, "Research");
      const checklist = await child(planning, "Launch checklist");
      await child(planning, "Retro notes");
      await ctx.open(`#page=${checklist}`);
      await documentReady(page);
      if (ctx.phone) await openDrawer(page);
      const row = page.locator(`aside.sidebar .page-nav[data-page-id="${checklist}"]`);
      await row.waitFor();
      await row.scrollIntoViewIfNeeded();
    },
  },
  { id: "tasks", group: "Pages", title: "My tasks", path: "#tasks" },
  // "Filters" (#612): a panel below the chip on larger screens, the bottom
  // sheet on phones – the same choices.
  {
    id: "tasks-filters",
    group: "Pages",
    title: "My tasks – filters",
    covers: ["components/my-tasks.tsx", "components/chip-popover.tsx"],
    path: "#tasks",
    steps: async (page) => {
      await page.getByRole("button", { name: /^Filters/ }).click();
      await page.getByRole("dialog", { name: "Filters" }).waitFor();
    },
  },
  // Several tasks selected (#971): the bar at the bottom edge (#1772).
  {
    id: "tasks-selected",
    group: "Pages",
    title: "My tasks – tasks selected",
    devices: ["desktop"],
    covers: ["components/my-tasks.tsx"],
    path: "#tasks",
    steps: async (page) => {
      const rows = page.locator(".my-tasks-group .my-task-text");
      await rows.first().click({ modifiers: ["ControlOrMeta"] });
      await rows.nth(1).click({ modifiers: ["ControlOrMeta"] });
      await page.locator(".my-tasks-bulk").waitFor();
    },
  },
  // The filters set as chips below the row, each removing its filter, and
  // "Reset" (#612).
  {
    id: "tasks-active-filters",
    group: "Pages",
    title: "My tasks – filters set",
    path: "#tasks",
    steps: async (page) => {
      await page.getByRole("button", { name: /^Filters/ }).click();
      const filters = page.getByRole("dialog", { name: "Filters" });
      await filters.locator(".my-tasks-source label", { hasText: "Documents" }).click();
      await filters.locator(".my-tasks-range label", { hasText: "Next 7 days" }).click();
      await page.keyboard.press("Escape");
      await filters.waitFor({ state: "detached" });
      // Without the focus ring Escape leaves on "Filters".
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.getByRole("group", { name: "Filters set" }).waitFor();
    },
  },
  // "Repeat …" in a task's menu (#978): the rule of a recurring task – a
  // bottom sheet on phones. Opened with Shift+F10 on the row (a right click
  // on desktops, a long press on phones).
  {
    id: "tasks-repeat",
    group: "Pages",
    title: "My tasks – repeat a task",
    covers: ["components/my-task-repeat-dialog.tsx"],
    path: "#tasks",
    steps: async (page) => {
      await page.getByRole("checkbox", { name: /^Book a room for the workshop/ }).focus();
      await page.keyboard.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Repeat …" }).click();
      const dialog = page.getByRole("dialog", { name: /^Repeat/ });
      await dialog.waitFor();
      await dialog.getByRole("combobox", { name: "Repeat" }).selectOption("weekly");
      await dialog.getByRole("button", { name: "Th", exact: true }).click();
    },
  },
  // "Assign …" in a task's menu (#1089): the people who may see the task,
  // the person choosing first – a bottom sheet on phones.
  {
    id: "tasks-assign",
    group: "Pages",
    title: "My tasks – assign a task",
    covers: ["components/my-task-assign-dialog.tsx"],
    path: "#tasks",
    steps: async (page) => {
      await page.getByRole("checkbox", { name: /^Book a room for the workshop/ }).focus();
      await page.keyboard.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Assign …" }).click();
      const dialog = page.getByRole("dialog", { name: /^Assign/ });
      await dialog.getByRole("listbox").waitFor();
    },
  },
  // "Move to …" (#1031): the person's postpone options with where each
  // moves the task, then "Pick a date …" and "No date".
  {
    id: "tasks-postpone",
    group: "Pages",
    title: "My tasks – postpone a task",
    covers: ["components/move-to-menu.tsx", "app/postpone-options.css", "app/mobile-ux.css"],
    path: "#tasks",
    steps: async (page) => {
      await page.locator(".my-tasks-group li", { hasText: "Book a room for the workshop" }).getByRole("button", { name: /^Move .* to …$/ }).click();
      await page.getByRole("menu", { name: "Move to" }).waitFor();
    },
  },
  // "Pick a date …" in "Move to …" (#1031): the app's date field – a bottom
  // sheet on phones.
  {
    id: "tasks-postpone-pick",
    group: "Pages",
    title: "My tasks – postpone to a picked date",
    path: "#tasks",
    steps: async (page) => {
      await page.locator(".my-tasks-group li", { hasText: "Book a room for the workshop" }).getByRole("button", { name: /^Move .* to …$/ }).click();
      await page.getByRole("menuitem", { name: "Pick a date …" }).click();
      await page.getByRole("dialog", { name: /^Pick a date/ }).waitFor();
    },
  },
  // Where "Add a task" writes (#457): the own page or a task database.
  {
    id: "tasks-target",
    group: "Pages",
    title: "My tasks – where new tasks go",
    path: "#tasks",
    steps: async (page) => {
      await page.getByRole("button", { name: /^Goes to: / }).click();
      await page.getByRole("dialog", { name: "New tasks go to" }).waitFor();
    },
  },
  {
    id: "tasks-databases",
    group: "Pages",
    title: "My tasks – all records from databases",
    path: "#tasks",
    steps: async (page) => {
      // In "Filters" (#612): a panel on larger screens, a sheet on phones.
      await page.getByRole("button", { name: /^Filters/ }).click();
      const filters = page.getByRole("dialog", { name: "Filters" });
      await filters.locator(".my-tasks-source label", { hasText: "Databases" }).click();
      await filters.locator(".my-tasks-person label", { hasText: "All" }).click();
      await filters.getByRole("group", { name: "Only for records from databases" }).waitFor();
    },
  },
  { id: "graph", group: "Pages", title: "Graph", path: "#graph", covers: ["components/page-graph.tsx"] },
  // Two databases and their relations (#1956), chosen in a panel on larger
  // screens, in a sheet with the switches on phones.
  {
    id: "graph-places",
    group: "Pages",
    title: "Graph – choose spaces and databases",
    path: "#graph",
    covers: ["components/graph-options.tsx"],
    steps: async (page) => {
      await chooseInGraph(page);
      await page.getByRole("dialog", { name: "Show" }).getByRole("checkbox", { name: /^Contacts/ }).first().scrollIntoViewIfNeeded();
    },
  },
  {
    id: "graph-relations",
    group: "Pages",
    title: "Graph – relations between two databases",
    path: "#graph",
    covers: ["components/page-graph.tsx"],
    steps: async (page) => {
      await chooseInGraph(page);
      const relations = page.getByRole("checkbox", { name: "Connect relations" });
      await relations.check();
      const close = page.getByRole("dialog", { name: "Show" }).getByRole("button", { name: "Close" });
      if (await close.count()) await close.click();
      await page.getByRole("list", { name: "Lines in the graph" }).waitFor();
    },
  },
  { id: "trash", group: "Pages", title: "Trash", path: "#trash" },
  { id: "media", group: "Pages", title: "Media library", path: "#media", covers: ["components/media-library.tsx", "components/file-thumb.tsx", "components/item-menu.ts"] },
  // A space shown as a library (#329): "New book" asks for a name only.
  {
    id: "library-new-book",
    group: "Pages",
    title: "Library: new book",
    covers: ["components/library-create-dialog.tsx"],
    steps: async (page, ctx) => {
      const name = `Handbook ${ctx.variant.id}`;
      const spaceId = (await ctx.command({ action: "space.create", workspaceId: ctx.ids.workspaceId, name })).id as string;
      await ctx.command({ action: "space.update", spaceId, name, private: false, library: true });
      await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId, title: "Installation" });
      await ctx.open(`#library/${spaceId}`);
      await button(page, "New book").click();
      await waitDialog(page, "New book");
    },
  },
  // Shelves gathered in one space (#2014): in the sidebar and as an overview
  // with a sub-space of its own; the switch in a sub-space's settings.
  ...([["library-subspace", false], ["library-subspace-settings", true]] as const).map(([id, part]) => ({
    id,
    group: "Pages" as const,
    title: part ? "Sub-space settings: show as library" : "Library in a sub-space: shelf and sidebar",
    covers: part ? ["components/space-manager.tsx"] : ["components/library-view.tsx", "components/space-appearance.tsx", "components/subspace-overview.tsx", "components/workspace-app.tsx", "app/library.css", "app/sidebar.css", "app/ui-theme.css"],
    steps: async (page: Page, ctx: SceneContext) => {
      const at = { workspaceId: ctx.ids.workspaceId };
      const create = async (name: string, parentId?: string) => (await ctx.command({ action: "space.create", ...at, name, ...(parentId ? { parentId } : {}) })).id as string;
      const show = (spaceId: string, name: string) => ctx.command({ action: "space.update", spaceId, name, private: false, library: true });
      // A top-level library too: its arrow beside its name.
      await show(await create("Company handbook"), "Company handbook");
      const parent = await create("Libraries");
      const shelf = await create("Travel guides", parent);
      const recipes = await create("Recipes", parent);
      await create("Drafts", shelf);
      await show(recipes, "Recipes");
      await show(shelf, "Travel guides");
      for (const title of ["Norway by train", "A week in Lisbon", "Islands in the north"]) await ctx.command({ action: "page.create", ...at, spaceId: shelf, title });
      await ctx.open(`#library/${shelf}`);
      await page.getByRole("heading", { name: "Travel guides", level: 1 }).waitFor();
      if (part) {
        await button(page, "Who can see this shelf?").click();
        await page.getByRole("menuitem", { name: "Visibility of the space …" }).click();
        await page.getByRole("tab", { name: "Reading and library" }).click();
        await page.getByRole("checkbox", { name: /Show as library/ }).waitFor();
      } else if (ctx.phone) await openDrawer(page);
    },
  })),
  // A long recording is being transcribed (the status is answered here, no
  // transcription service): how long the recording is and since when.
  {
    id: "meeting-transcribing",
    group: "Documents & editor",
    title: "Meeting block: a 62 minute recording is being transcribed",
    covers: ["components/meeting-block.tsx"],
    steps: async (page, ctx) => {
      const meetingId = "0d000000-0000-4000-8000-000000000838";
      await page.route(`**/api/meetings/${meetingId}`, (route) =>
        route.fulfill({
          json: {
            id: meetingId,
            status: "transcribing",
            error: null,
            durationMs: 62 * 60_000,
            sessions: [{ n: 1, offsetMs: 0, durationMs: 62 * 60_000, state: "uploaded", byName: "Mara Lindqvist" }],
            progress: { share: null, elapsedMs: 4.5 * 60_000, audioMs: 62 * 60_000 },
            audio: [],
            audioUntil: null,
            consentRequired: false,
            transcription: true,
          },
        }),
      );
      await page.route("**/api/meetings/settings?*", (route) => route.fulfill({ json: { consentRequired: false, consentText: "", defaultConsentText: "", transcription: true } }));
      const html =
        `<div data-meeting="${meetingId}" data-meeting-title="Weekly product meeting" data-meeting-date="2026-10-15" data-meeting-attendees='[{"name":"Lena"},{"name":"Ben"}]' data-meeting-instructions="auto" class="meeting-block"><p class="meeting-title">Weekly product meeting</p><div class="meeting-parts">` +
        `<div data-meeting-part="summary"><p></p></div><div data-meeting-part="agenda"><p>Release, tests</p></div><div data-meeting-part="transcript"></div></div></div><p></p>`;
      await ctx.open(`#page=${await ctx.fixture({ title: "Weekly product meeting", html })}`);
      await page.locator(".meeting-block").getByText("Transcribing a 62 min recording").waitFor();
    },
  },
  // A book and a shelf inside a page (#1980), the page itself marked.
  {
    id: "library-in-page",
    group: "Documents & editor",
    title: "Book or shelf in a page: contents and cards",
    covers: ["components/library-nav.tsx", "components/library-parts.tsx", "components/page-blocks-view.tsx", "components/page-blocks-node.tsx", "app/library.css"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await pageInBook(ctx)}`);
      await page.locator('.library-nav-block a[aria-current="page"]').first().waitFor();
      await page.locator(".library-nav-block .library-book").nth(1).waitFor();
    },
  },
  {
    id: "library-in-page-settings",
    group: "Documents & editor",
    title: "Book or shelf in a page: settings",
    covers: ["components/library-nav.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await pageInBook(ctx)}`);
      await page.locator(".page-list-library").first().getByRole("button", { name: "Settings", exact: true }).click();
      await page.locator(".page-list-library .page-list-settings").getByText(/^Display/).first().waitFor();
    },
  },
  // Directory groups by hand (#451): the members dialog of a directory
  // group under Limits per group.
  {
    id: "admin-directory-members",
    group: "Admin",
    title: "Directory group members",
    covers: ["components/settings/admin/directory-groups.tsx"],
    steps: async (page, ctx) => {
      const name = `Gallery Plus ${ctx.variant.id}`;
      await ctx.command({ action: "admin.groupLimits", target: `dir:${name}`, limits: { storageMb: 25600 } });
      await ctx.open("#settings/instance/limits");
      await button(page, `Members of Directory · ${name}`).click();
      await waitDialog(page, `Members of “${name}”`);
    },
  },
  // Custom instructions (#1457): the administration's field with a local
  // provider, and a person's "My instructions" – the server's own answers
  // with AI on and the texts filled in (nothing is saved).
  {
    id: "admin-ai-instructions",
    group: "Admin",
    title: "AI: custom instructions",
    covers: ["components/ai-settings.tsx"],
    steps: async (page, ctx) => {
      await page.route(
        (url) => url.pathname === "/api/ai/admin",
        async (route) => {
          const response = await route.fetch();
          const d = await response.json();
          d.settings = {
            ...d.settings,
            enabled: true,
            provider: { kind: "openai", baseUrl: "http://lemonade.lan:8000/api/v1", model: "local-model", embeddingModel: "" },
            instructions: "Always write European Portuguese (PT-PT): “ficheiro”, not “arquivo”; “palavra-passe”, not “senha”; “estar a + infinitivo” instead of gerunds.",
          };
          await route.fulfill({ response, json: d });
        },
      );
      await ctx.open("#settings/instance/ai/ai-instructions");
      await page.locator("#ai-instructions-text").waitFor();
    },
  },
  {
    id: "settings-ai-instructions",
    group: "Settings",
    title: "AI: my instructions",
    covers: ["components/ai-settings.tsx"],
    steps: async (page, ctx) => {
      await page.route(
        (url) => url.pathname === "/api/ai/settings",
        async (route) => {
          const response = await route.fetch();
          const d = await response.json();
          d.instance = { ...d.instance, enabled: true, provider: true, instructions: true };
          d.settings = { ...d.settings, enabled: true, instructions: "Use British spelling and keep sentences short." };
          d.status = { ...d.status, enabled: true, provider: { kind: "ollama", model: "local-model", host: "ollama", source: "instance", local: true } };
          await route.fulfill({ response, json: d });
        },
      );
      await ctx.open("#settings/ai");
      await page.locator("#ai-my-instructions-text").scrollIntoViewIfNeeded();
    },
  },
  // Several saved AI providers (#1912): the list above the active one's
  // fields, in the administration and in one's own settings, and the dialog
  // for another one – the server's own answers with providers filled in.
  {
    id: "admin-ai-providers",
    group: "Admin",
    title: "AI: several providers of the instance",
    covers: ["components/ai-settings.tsx", "components/ai-saved-providers.tsx", "components/ai-provider-fields.tsx"],
    steps: async (page, ctx) => {
      await savedAiProviders(page, "/api/ai/admin");
      await ctx.open("#settings/instance/ai/ai-provider");
      await page.locator(".ai-providers").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "settings-ai-providers",
    group: "Settings",
    title: "AI: several own providers",
    covers: ["components/ai-settings.tsx", "components/ai-saved-providers.tsx"],
    steps: async (page, ctx) => {
      await savedAiProviders(page, "/api/ai/settings");
      await ctx.open("#settings/ai");
      await page.locator(".ai-providers").scrollIntoViewIfNeeded();
      await page.getByRole("button", { name: "Actions for Mistral", exact: true }).click();
      await page.getByRole("menuitem", { name: "Delete …" }).waitFor();
    },
  },
  {
    id: "settings-ai-provider-dialog",
    group: "Settings",
    title: "AI: edit a saved provider",
    covers: ["components/ai-saved-providers.tsx", "components/ai-provider-fields.tsx"],
    steps: async (page, ctx) => {
      await savedAiProviders(page, "/api/ai/settings");
      await ctx.open("#settings/ai");
      await page.locator(".ai-providers").scrollIntoViewIfNeeded();
      await page.getByRole("button", { name: "Actions for Mistral", exact: true }).click();
      await page.getByRole("menuitem", { name: "Edit …" }).click();
      await waitDialog(page, "Edit provider");
    },
  },
  // Push: rotating the relay's signing key, with or without a transition.
  {
    id: "admin-push-rotate",
    group: "Admin",
    title: "Rotate the push signing key",
    covers: ["components/settings/admin/push.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/push");
      await button(page, "Rotate key …").click();
      await waitDialog(page, "Rotate the signing key?");
    },
  },
  // Given-up e-mails (#1208): open ones with their actions, the resolved
  // history opened, and the question before discarding them all.
  {
    id: "admin-mail-given-up",
    group: "Admin",
    title: "E-mail: given-up e-mails",
    covers: ["components/settings/admin/mail.tsx"],
    steps: async (page, ctx) => {
      await givenUpMail(page);
      await ctx.open("#settings/instance/mail");
      await page.locator("#given-up summary").click();
      await page.locator("#given-up").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "admin-mail-discard-all",
    group: "Admin",
    title: "E-mail: discard all given-up e-mails",
    covers: ["components/settings/admin/mail.tsx"],
    steps: async (page, ctx) => {
      await givenUpMail(page);
      await ctx.open("#settings/instance/mail");
      await button(page, "Discard all").click();
      await page.getByRole("alertdialog").last().waitFor();
    },
  },
  // Sicherheit (#settings/instance/threats): an incident whose address was
  // blocked from its card – the badge with "Unblock" in place of the button.
  {
    id: "admin-threats-blocked-address",
    group: "Admin",
    title: "Security: incident with a blocked address",
    covers: ["components/settings/admin/security-center.tsx"],
    steps: async (page, ctx) => {
      await blockedIncident(page);
      await ctx.open("#settings/instance/threats/incidents");
      const card = page.locator(".security-incident").filter({ hasText: "Address blocked" }).first();
      await card.waitFor({ timeout: 20_000 });
      await card.scrollIntoViewIfNeeded();
    },
  },
  // Open ways in: app passwords per person (#1996).
  {
    id: "admin-threats-app-passwords",
    group: "Admin",
    title: "Security: app passwords per person",
    covers: ["components/settings/admin/security-center.tsx"],
    steps: async (page, ctx) => {
      await page.route(
        (url) => url.pathname === "/api/admin/security" && !url.search,
        async (route) => {
          if (route.request().method() !== "GET") return await route.fallback();
          const response = await route.fetch();
          const d = await response.json();
          d.appPasswords = [
            { userId: "00000000-0000-4000-8000-000000001996", owner: "Anna Berg", email: "anna@example.com", count: 3, lastUsedAt: Date.UTC(2026, 9, 14, 9) },
            { userId: "00000000-0000-4000-8000-000000001997", owner: "Ben Hoffmann", email: "ben@example.com", count: 1, lastUsedAt: null },
          ];
          await route.fulfill({ response, json: d });
        },
      );
      await ctx.open("#settings/instance/threats/access");
      const heading = page.getByRole("heading", { name: "App passwords (WebDAV)" });
      await heading.waitFor({ timeout: 20_000 });
      await heading.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "admin-create-account",
    group: "Admin",
    title: "Create an account",
    covers: ["components/settings/admin/users.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/users");
      await button(page, "Create account").first().click();
      await waitDialog(page, "Create account");
    },
  },
  // An action for the selection, while it runs: the count on its button. The
  // commands are answered here, nobody is signed out.
  {
    id: "admin-users-bulk",
    group: "Admin",
    // The count comes after a moment, by the clock.
    realTime: true,
    title: "Users: ending the sessions of several, 3 done",
    covers: ["components/settings/admin/users.tsx"],
    steps: async (page, ctx) => {
      let asked = 0;
      await page.route(
        (url) => url.pathname === "/api/command",
        async (route) => {
          if (route.request().postDataJSON()?.action !== "admin.revoke") return await route.fallback();
          // The fourth never ends.
          if (++asked > 3) return;
          await new Promise((done) => setTimeout(done, 250));
          await route.fulfill({ json: { ok: true } });
        },
      );
      // Five more accounts, in this page only.
      const names = ["Mia Hoffmann", "Robin Weber", "Ada Brandt", "Jonas Keller", "Lena Vogt"];
      await page.route(
        (url) => url.pathname === "/api/admin",
        async (route) => {
          const res = await route.fetch();
          const json = await res.json();
          const more = (json.users || []).slice(0, 1).flatMap((user: object) =>
            names.map((name, i) => ({ ...user, id: `00000000-0000-4000-8000-00000000000${i}`, name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, is_admin: 0, isAdmin: false })),
          );
          await route.fulfill({ response: res, json: { ...json, ...(json.users ? { users: [...json.users, ...more] } : {}) } });
        },
      );
      await ctx.open("#settings/instance/users");
      // By name: who is there at the moment moves up in the list.
      for (const name of names) await page.getByRole("checkbox", { name: `Select ${name}` }).check();
      await button(page, "End sessions").first().click();
      await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "End sessions" }).click();
      await page.locator(".admin-bulk").getByText("3 of 5", { exact: true }).waitFor();
    },
  },
  // One account in the side panel, a bottom sheet on phones.
  {
    id: "admin-user-panel",
    group: "Admin",
    title: "One account: facts, limits, blocking",
    covers: ["components/settings/admin/users.tsx", "app/admin-users.css"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/users");
      await page.locator(".admin-user-table .ux-name").first().click();
      await page.locator(".ux-drawer .ux-rows").waitFor();
    },
  },
  // Errors in detail: "Open GitHub issue" shows exactly what goes to
  // GitHub (the example error of errors-seed.ts; real time, the server
  // keeps 14 days).
  {
    id: "admin-error-issue",
    group: "Admin",
    title: "Errors in detail: GitHub issue preview",
    covers: ["components/settings/admin/error-issue-dialog.tsx"],
    realTime: true,
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/monitoring/errors");
      const group = page.locator("#errors .mon-errgroup").filter({ hasText: "GalleryExampleError" }).first();
      await group.locator("summary").click();
      await button(group, "Open GitHub issue …").click();
      await waitDialog(page, "GitHub issue: preview");
    },
  },
  // Überwachung → Chat & Anrufe (monitoring-comms.tsx, lib/comms-stats.ts):
  // the health of media server, TURN and Whisper, the live numbers and a
  // year of example days (comms-seed.ts; real time, the server keeps 365).
  {
    id: "admin-monitoring-chat-calls",
    group: "Admin",
    title: "Monitoring: chat & calls",
    realTime: true,
    covers: ["components/settings/admin/monitoring-comms.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/monitoring/chat-calls");
      await page.locator("#chat-calls .mon-comms-charts").waitFor();
      await page.locator("#chat-calls").scrollIntoViewIfNeeded();
    },
  },
  // Überwachung in tabs (monitoring.tsx): the overview is the section's
  // own scene (admin-monitoring); the other tabs, each as a whole page.
  ...(
    [
      ["usage", "Monitoring: usage", "#traffic"],
      ["security", "Monitoring: errors & security", "#refused"],
      ["operations", "Monitoring: operations", "#queues"],
    ] as const
  ).map(
    ([tab, title, card]): Scene => ({
      id: `admin-monitoring-${tab}`,
      group: "Admin",
      title,
      realTime: true,
      fullPage: true,
      path: `#settings/instance/monitoring/${tab}`,
      ...(tab === "operations" ? { covers: ["components/admin-operations.tsx"] } : {}),
      steps: async (page) => {
        await page.locator(card).waitFor();
        await page.locator(".live-badge.live").first().waitFor();
      },
    }),
  ),
  // Administration → Meldungen: one report on its own page with the
  // decision (lib/content-reports.ts) – reported through the public API.
  {
    id: "admin-report",
    group: "Admin",
    title: "Reports: one report with the decision",
    covers: ["components/settings/admin/reports.tsx"],
    steps: async (page, ctx) => {
      const sent = await ctx.api.post("/api/report", {
        headers: { origin: ctx.origin },
        data: { share: ctx.ids.publicDocToken, reason: "copyright", explanation: "The pictures in the second section are taken from my portfolio without permission.", name: "Gallery Notifier", email: "notifier@example.com", goodFaith: true },
      });
      const { reference } = await sent.json();
      const { items } = await (await ctx.api.get(`/api/admin/reports?status=all&q=${encodeURIComponent(reference)}`)).json();
      await ctx.open(`#settings/instance/reports/report/${items[0].id}`);
      await page.locator("#report-title").waitFor();
    },
  },
  { id: "tags", group: "Pages", title: "Tags", path: "#tags", covers: ["components/tag-view.tsx"] },
  {
    // Everyday words find a setting that calls itself something else.
    id: "settings-search",
    group: "Pages",
    title: "Settings search: “dark mode”",
    path: "#settings",
    covers: ["components/settings/start.tsx", "lib/settings-sections.ts"],
    steps: async (page) => {
      await page.getByLabel("Search settings").first().fill("dark mode");
      await page.getByRole("region", { name: "Search results" }).waitFor();
    },
  },
  {
    // Below a page: what shares a telling word, nothing for "the" and "with".
    id: "related-pages",
    group: "Pages",
    title: "Related pages by title",
    covers: ["components/related-pages.tsx", "lib/related-pages.ts", "lib/title-words.ts"],
    steps: async (page, ctx) => {
      await ctx.fixture({ title: "Lisbon: hotels and restaurants" });
      await ctx.fixture({ title: "Clean the whole house with the kids" });
      const trip = await ctx.fixture({ title: "Trip to Lisbon with the whole family", html: "<p>Eight days in May, by train and with the children.</p>" });
      await ctx.open(`#page=${trip}`);
      const list = page.locator(".related-pages");
      // Earlier variants left pages of the same names: any of them will do.
      await list.getByText(/Lisbon/).first().waitFor();
      await list.evaluate((el) => el.scrollIntoView({ block: "center" }));
    },
  },
  {
    id: "unlinked-mentions",
    group: "Pages",
    title: "Unlinked mentions of a page",
    covers: ["components/unlinked-mentions.tsx"],
    steps: async (page, ctx) => {
      await ctx.fixture({ title: "Autumn dates", html: "<p>First comes the garden party for the neighbours, then the harvest.</p>" });
      const party = await ctx.fixture({ title: "Garden party for the neighbours", html: "<p>Everybody brings a salad.</p>" });
      await ctx.open(`#page=${party}`);
      const list = page.locator(".unlinked-mentions");
      await button(list, /^Unlinked mentions/).click();
      await list.locator("li").first().waitFor();
      await list.evaluate((el) => el.scrollIntoView({ block: "center" }));
    },
  },
  // Phones: the search and the list; its first entry leads to the cards.
  { id: "settings-overview", group: "Pages", title: "Settings on a phone: the overview behind the list", path: "#settings/overview", devices: ["phone"], covers: ["components/settings/start.tsx", "lib/settings-back.ts"] },
  {
    // The setting shows once there is more than one space to write in.
    id: "settings-spaces-default",
    group: "Settings",
    title: "Settings → Spaces: the space new pages start in",
    path: "#home",
    covers: ["components/settings/user/spaces.tsx"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, ctx.ids.documentId, (boot) => {
        const [first] = boot.spaces as Record<string, unknown>[];
        const more = ["Personal", "Projects"].map((name, i) => ({ ...first, id: `00000000-0000-4000-8000-0000000018${89 + i}`, name, parent_id: null, visibility: i ? "team" : "private" }));
        return { spaces: [first, ...more], writableSpaces: [first.id, ...more.map((space) => space.id)], defaultSpace: more[0].id };
      });
      await page.evaluate(() => {
        location.hash = "settings/spaces";
      });
      await page.locator("#new-pages select, #new-pages [role='combobox']").first().waitFor();
    },
  },
  { id: "settings-section", group: "Pages", title: "A settings section – on phones one named arrow back", path: "#settings/appearance", covers: ["components/settings/shell.tsx", "components/settings-back.tsx", "components/history-buttons.tsx", "app/settings-screen.css"] },
  { id: "settings-home", group: "Pages", title: "Settings start page", path: "#settings", covers: ["components/settings/start.tsx", "components/settings/nav.tsx", "components/settings/user/tiles.ts", "components/settings.tsx", "components/settings/registry.tsx", "components/settings/user-context.tsx", "components/settings/admin-context.tsx"] },
  // #532: the administration's landing page is the start page's "Instanz
  // auf einen Blick" (an admin's start page, opened at the instance).
  // The setup wizards of the settings (step dialog): SSO / directory,
  // the backup target, a publication's custom domain.
  {
    id: "admin-sso-wizard",
    group: "Admin",
    title: "Set up SSO / directory",
    covers: ["components/sso-wizard.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/signin");
      await button(page, "Set up SSO / directory …").click();
      await waitDialog(page, "Set up SSO / directory");
    },
  },
  {
    id: "admin-backup-wizard",
    group: "Admin",
    title: "Set up a backup target",
    covers: ["components/backup-target-wizard.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/storage");
      await button(page, "Set up a backup target …").click();
      await waitDialog(page, "Set up a backup target");
    },
  },
  // #1390: the overview at the top, the kept backups with "Verify" and
  // "Restore", a verified backup and the confirmation of a restore.
  {
    id: "admin-backup-verify",
    group: "Admin",
    title: "Backups – overview and a verified backup",
    covers: ["components/settings/admin/backup-catalog.tsx", "components/settings/admin/storage.tsx", "components/settings/admin/backup-now.ts", "app/backup-restore.css"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/storage");
      await button(page, "Back up now").click();
      const verify = page.getByRole("button", { name: /^Verify flowplan-/ }).first();
      await verify.waitFor({ timeout: 30_000 });
      // The instance checks one backup at a time. Loaded anew, the page knows
      // the check of the scene's other size, and the button waits for its end.
      for (let tries = 0; tries < 5; tries++) {
        await page.reload();
        const [answer] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/admin/backups") && r.request().method() === "POST"), verify.click()]);
        if (answer.ok()) break;
      }
      // This check's own result, not the last one's, which the page still shows.
      await page.locator("#backup-list .sftp-progress").first().waitFor();
      await page.locator(".backup-job.ok, .backup-job.error").first().waitFor({ timeout: 30_000 });
    },
  },
  // A scheduled backup's run going on: its step and how long it takes.
  {
    id: "admin-backup-running",
    group: "Admin",
    title: "Backups – a run going on",
    covers: ["components/settings/admin/backup-run.tsx", "components/settings/admin/storage.tsx", "app/backup-restore.css"],
    steps: async (page, ctx) => {
      await page.route("**/api/admin/backups?job=1", async (route) => {
        const response = await route.fetch();
        const now = await page.evaluate(() => Date.now());
        await route.fulfill({ response, json: { ...(await response.json()), backup: { id: "run", startedAt: now - 252_000, step: "upload" } } });
      });
      await page.route(adminData, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const now = await page.evaluate(() => Date.now());
        if (data.backup) data.backup.run = { id: "run", startedAt: now - 252_000, step: "upload" };
        await route.fulfill({ response, json: data });
      });
      await ctx.open("#settings/instance/storage");
      await page.getByRole("progressbar", { name: "Backup running" }).scrollIntoViewIfNeeded();
    },
  },
  {
    id: "admin-backup-restore-confirm",
    group: "Admin",
    title: "Restore a kept backup – confirmation",
    covers: ["components/settings/admin/backup-catalog.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/storage");
      const restore = page.getByRole("button", { name: /^Restore flowplan-/ }).first();
      if (!(await restore.isVisible().catch(() => false))) await button(page, "Back up now").click();
      // While the scene's other size makes its backup, this page only hears that
      // one is running: loaded anew, it lists that one.
      for (let tries = 0; tries < 5; tries++) {
        if (await restore.waitFor({ timeout: 8_000 }).then(() => true, () => false)) break;
        await page.reload();
      }
      await restore.click();
      await waitDialog(page, "Restore backup?");
    },
  },
  {
    id: "domain-wizard",
    group: "Dialogs",
    title: "Set up a custom domain",
    path: docPath,
    covers: ["components/domain-wizard.tsx", "components/setup-wizard-parts.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "admin.settings", settings: { customDomains: true } });
      await ctx.command({ action: "page.publish", pageId: ctx.ids.documentId, enabled: true });
      await page.reload();
      await openShare(page, ctx);
      const share = dialog(page, "Share page");
      await share.getByRole("tab", { name: /Web/ }).click();
      await share.locator(".sh-opt-block").filter({ hasText: "Custom domain" }).locator("button.sh-value").click();
      await button(share, "Set up a custom domain …").click();
      await waitDialog(page, "Set up a custom domain");
    },
  },
  {
    id: "admin-home",
    group: "Pages",
    title: "Settings start page: instance at a glance",
    path: "#settings/instance",
    covers: ["components/charts.tsx", "components/settings/admin/tiles.ts", "components/settings/admin/live-panels.tsx", "components/settings/nav.tsx", "app/settings-screen.css"],
    steps: async (page) => {
      await page.locator(".sv-start-instance .sv-start-tile").first().waitFor();
    },
  },
  // The key figures of Überwachung with the numbers of a busy instance
  // (the seeded server has hardly any): long notes, deltas and full
  // trends, so a row too narrow for them shows (3 + 2 beside the settings'
  // list, 2 + 2 + 1 in a narrower window, five in a wide one; the phone).
  ...[
    { id: "admin-monitoring-kpis", title: "Monitoring: key figures of a busy instance" },
    { id: "admin-monitoring-kpis-narrow", title: "Monitoring: key figures, narrower window", viewport: { width: 1180, height: 800 }, devices: ["desktop"] as Device[] },
    { id: "admin-monitoring-kpis-wide", title: "Monitoring: key figures, wide window", viewport: { width: 1920, height: 900 }, devices: ["desktop"] as Device[] },
  ].map(
    (s): Scene => ({
      ...s,
      group: "Admin",
      covers: ["components/settings/admin/monitoring-overview.tsx", "components/settings/admin/use-live.ts", "components/settings/admin/backup-now.ts"],
      steps: async (page, ctx) => {
        await busyMonitoring(page);
        await ctx.open("#settings/instance/monitoring");
        await page.locator("#kpis .mon-kpi .sparkline").first().waitFor();
        await page.locator("#kpis").scrollIntoViewIfNeeded();
      },
    }),
  ),
  // Überwachung → Fehler im Detail without errors: the buttons beside the
  // text, one line above the weekly summary.
  {
    id: "admin-monitoring-errors-empty",
    group: "Admin",
    title: "Monitoring: errors in detail, none in 14 days",
    covers: ["components/settings/admin/monitoring-errors.tsx", "app/admin-monitoring.css", "components/select.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#settings/instance/monitoring/errors");
      await page.locator("#errors").waitFor();
      await page.locator("#errors").scrollIntoViewIfNeeded();
    },
  },
  // Überwachung → Betrieb, the System card with object storage and the shared
  // queues: long values wrap next to their label instead of over it.
  {
    id: "admin-monitoring-system",
    group: "Admin",
    title: "Monitoring: the System card with object storage and queues",
    covers: ["components/settings/admin/monitoring-operations.tsx", "components/settings/admin/monitoring-server.tsx"],
    steps: async (page, ctx) => {
      await page.route("**/api/admin/monitoring?view=operations*", async (route) => {
        const response = await route.fetch();
        const d = await response.json();
        d.system = { ...d.system, objectStorage: { ...d.system.objectStorage, configured: true, host: "fsn1.your-objectstorage.com", bucket: "flowplan", check: null, retrying: false } };
        await route.fulfill({ response, json: d });
      });
      await ctx.open("#settings/instance/monitoring/operations");
      await page.locator("#system .mon-value").first().waitFor();
      await page.locator("#system").scrollIntoViewIfNeeded();
    },
  },
  // Überwachung → Betrieb, the server's own warnings (#1558): two that hold
  // and the triggers with their thresholds.
  {
    id: "admin-monitoring-warnings",
    group: "Admin",
    title: "Monitoring: server warnings with their thresholds",
    covers: ["components/settings/admin/monitoring-warnings.tsx", "lib/ops-warnings.ts", "app/admin-monitoring.css"],
    steps: async (page, ctx) => {
      await page.route("**/api/admin/monitoring?view=operations*", async (route) => {
        const response = await route.fetch();
        const d = await response.json();
        d.warnings = {
          ...d.warnings,
          active: [
            { trigger: "disk", subject: "", level: "critical", since: Date.now() - 42 * 60_000, params: { trigger: "disk", level: "critical", state: "start", reason: "pace", free: 7.4 * 1024 ** 3, total: 80 * 1024 ** 3, share: 0.0925, hours: 4.6 } },
            { trigger: "queues", subject: "mail", level: "warning", since: Date.now() - 5 * 60_000, params: { trigger: "queues", queue: "mail", level: "warning", state: "start", waiting: 12, minutes: 35 } },
          ],
        };
        await route.fulfill({ response, json: d });
      });
      await ctx.open("#settings/instance/monitoring/warnings");
      await page.locator("#warnings .mon-warnings").waitFor();
      await page.locator("#warnings").evaluate((e) => e.scrollIntoView({ block: "start" }));
    },
  },
  // "Instance status" among three other small widgets: the heading's link
  // goes below the title instead of over it.
  {
    id: "home-instance-widget",
    group: "Pages",
    title: "Start page: instance status in a small widget",
    covers: ["components/home/widgets.tsx"],
    steps: async (page, ctx) => {
      await withHomeLayout(
        ctx,
        [
          { id: "instance", kind: "instance", size: "s", config: {} },
          { id: "inbox", kind: "inbox", size: "s", config: {} },
          { id: "links", kind: "links", size: "s", config: {} },
          { id: "notes", kind: "notes", size: "s", config: {} },
        ],
        async () => {
          await ctx.open("#home");
          await page.locator(".home-instance").waitFor();
        },
      );
    },
  },
  // Lock and key behind the titles of read-only and protected pages (#1880),
  // a short and a long title. The marks go into this browser's bootstrap only:
  // a real protection would close the seeded space for other scenes.
  {
    id: "home-page-marks",
    group: "Pages",
    title: "Start page: read-only and protected pages",
    covers: ["components/home/widgets.tsx", "components/page-marks.tsx"],
    steps: async (page, ctx) => {
      const locked = await ctx.fixture({ title: "Travel policy" });
      const secret = await ctx.fixture({ title: "Salaries and bonuses of the whole team for the coming year" });
      const both = await ctx.fixture({ title: "Contract" });
      await withHomeLayout(
        ctx,
        [
          { id: "recent-cards", kind: "recent", size: "full", config: { mode: "edited", style: "cards", max: 4 } },
          { id: "favorites", kind: "favorites", size: "s", config: { title: "Starred", max: 5 } },
          { id: "recent-list", kind: "recent", size: "m", config: { title: "Recent, as a list", mode: "edited", style: "list", max: 6 } },
          { id: "pinned", kind: "pinned", size: "s", config: { pageId: locked, preview: true } },
        ],
        async () => {
          await withBootstrap(page, ctx, ctx.ids.documentId, (boot) => ({
            favorites: [locked, secret, both],
            pages: (boot.pages as { id: string; updated_at: string }[]).map((p) => ({
              ...p,
              // The newest ones, whatever other scenes write meanwhile.
              ...([locked, secret, both].includes(p.id) ? { updated_at: "2026-10-15 09:00:00" } : p.updated_at > "2026-10-14" ? { updated_at: "2026-10-14 09:00:00" } : {}),
              ...(p.id === locked || p.id === both ? { locked: 1 } : {}),
              ...(p.id === secret || p.id === both ? { protected_at: "2026-10-01 09:00:00" } : {}),
            })),
          }));
          await page.evaluate(() => void (location.hash = "home"));
          await page.locator(".kind-favorites .page-mark").first().waitFor();
          await page.locator(".recent-grid .page-mark").first().waitFor();
        },
      );
    },
  },
  // The cards' pictures: one per kind of page (#2132).
  {
    id: "home-recent-kinds",
    group: "Pages",
    title: "Start page: recent pages of every kind as cards",
    covers: ["components/home/widgets.tsx", "app/home-recent.css"],
    steps: async (page, ctx) => {
      const kinds = [
        ["Travel policy", "document"],
        ["Customers", "database"],
        ["Contracts", "folder"],
        ["Ideas", "whiteboard"],
        ["Journal", "journal"],
        ["Numbers", "dashboard"],
        ["Sketchbook", "notebook"],
        ["Approval", "workflow"],
      ] as const;
      const ids: string[] = [];
      for (const [title] of kinds) ids.push(await ctx.fixture({ title }));
      await withHomeLayout(ctx, [{ id: "recent-cards", kind: "recent", size: "full", config: { mode: "edited", style: "cards", max: 8 } }], async () => {
        await withBootstrap(page, ctx, ctx.ids.documentId, (boot) => ({
          pages: (boot.pages as { id: string; updated_at: string }[]).map((p) => {
            const at = ids.indexOf(p.id);
            return { ...p, ...(at >= 0 ? { kind: kinds[at][1], icon: "", updated_at: `2026-10-15 09:0${9 - at}:00` } : p.updated_at > "2026-10-14" ? { updated_at: "2026-10-14 09:00:00" } : {}) };
          }),
        }));
        await page.evaluate(() => void (location.hash = "home"));
        await page.locator(".recent-grid .mini-workflow").waitFor();
      });
    },
  },
  // The Agenda widget as a month and "Recently edited" as a row (#1495):
  // the month's answer is given here around the gallery's fixed day
  // (FIXED_TIME, 2026-10-15), so nothing depends on today's date; a day
  // with entries is picked, and the row has more pages than fit. The second
  // scene shows the two "Display" choices in the Agenda's settings.
  ...([false, true] as const).map((settings) => ({
    id: settings ? "home-month-settings" : "home-month-and-row",
    group: settings ? ("Dialogs" as const) : ("Pages" as const),
    title: settings ? "Start page: Agenda settings with the Month display" : "Start page: Agenda as a month, Recently edited as a row",
    covers: ["components/home/widgets.tsx", "components/home/home-editor.tsx", "app/home-month-row.css", "lib/home-month.ts"],
    steps: async (page: Page, ctx: SceneContext) => {
      await routeHomeMonth(page);
      await withHomeLayout(
        ctx,
        [
          { id: "recent-row", kind: "recent", size: "full", config: { mode: "edited", style: "row", max: 24 } },
          { id: "agenda-month", kind: "calendar", size: "m", config: { display: "month", range: "week", sources: [], tasks: true, max: 8 } },
          { id: "notes", kind: "notes", size: "m", config: {} },
        ],
        async () => {
          await ctx.open("#home");
          await page.locator(".home-month-grid").waitFor();
          await page.locator(".recent-row-track .recent-card").first().waitFor();
          if (settings) {
            await button(page, "Customize").click();
            await page.getByRole("button", { name: "Settings of Agenda" }).click();
            await waitDialog(page, "“Agenda” settings");
            return;
          }
          await page.locator('.home-month-grid [data-date="2026-10-16"]').click();
          await page.locator(".home-month-list").getByText("Release 2.4").waitFor();
          await page.locator('.home-month-grid [data-date="2026-10-16"]').blur();
        },
      );
    },
  })),
  // "In your workspace" with a property below the names and "Quick capture"
  // with its text field (#2121): one page has a long value, one none. The
  // second scene shows the choice in the widget's settings.
  ...([false, true] as const).map((settings) => ({
    id: settings ? "home-pages-property-settings" : "home-pages-property",
    group: settings ? ("Dialogs" as const) : ("Pages" as const),
    title: settings ? "Start page: settings of “In your workspace” with the property" : "Start page: a property below the page names, quick capture with text",
    covers: ["components/home/widgets.tsx", "components/home/home.tsx", "components/home/home-editor.tsx", "components/card-value.ts"],
    steps: async (page: Page, ctx: SceneContext) => {
      const { workspaceId } = ctx.ids;
      const create = async (body: Record<string, unknown>) => (await ctx.command({ workspaceId, ...body })).id as string;
      const spaceId = await create({ action: "space.create", name: `The World ${ctx.variant.id}${settings ? " 2" : ""}`, parentId: ctx.ids.spaceId });
      const property = await create({ action: "property.save", name: "Description", type: "text", spaceId });
      for (const [title, text] of [
        ["Macro Geography", "Worlds, Continents, Vastiers, Islands."],
        ["Geographical Regions", ""],
        ["Natural Features", "Mountains, Caves, Forests, Oceans, Rivers and Lakes, and everything else that was there before the first settlers came and gave it a name of their own."],
      ]) {
        const pageId = await create({ action: "page.create", spaceId, kind: "database", title });
        if (text) await ctx.command({ action: "page.properties", pageId, values: { [property]: text } });
      }
      await withHomeLayout(
        ctx,
        [
          { id: "pages", kind: "pages", size: "s", config: { title: "The World", spaceId, propertyId: property } },
          { id: "capture", kind: "capture", size: "m", config: {} },
          { id: "capture-small", kind: "capture", size: "s", config: { title: "Ideas" } },
        ],
        async () => {
          await ctx.open("#home");
          await page.locator(".home-page-value").first().waitFor();
          if (settings) {
            await button(page, "Customize").click();
            await page.getByRole("button", { name: "Settings of The World" }).click();
            await page.getByRole("dialog").getByText("Property below the name").waitFor();
            return;
          }
          for (const id of ["capture", "capture-small"]) {
            const widget = page.locator(`[data-widget-id="${id}"]`);
            await widget.getByRole("textbox", { name: "New record" }).fill("A river that runs uphill");
            await widget.getByRole("textbox", { name: "Text", exact: true }).fill("Only at night.\nWho noticed first?");
            await widget.getByRole("textbox", { name: "Text", exact: true }).blur();
          }
        },
      );
    },
  })),
  { id: "document", group: "Pages", title: "Document", path: docPath, steps: documentReady, covers: ["app/sidebar.css", "components/page-tree-row.tsx", "components/page-marks.tsx"] },
  {
    id: "document-reading",
    group: "Pages",
    title: "Document in reading mode",
    path: docPath,
    steps: async (page, ctx) => {
      await documentReady(page);
      if (ctx.phone) await pageAction(page, "Reading mode");
      else {
        await button(page, "Reading mode").click();
        await button(page, "Edit").first().waitFor();
      }
    },
  },
  { id: "database-table", group: "Pages", title: "Database (table)", path: dbPath },
  {
    id: "whiteboard",
    group: "Pages",
    title: "Whiteboard",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    steps: async (page) => {
      await page.locator(".wb-canvas").first().waitFor({ timeout: 20_000 });
      await loaded(page);
    },
  },
  { id: "journal", group: "Pages", title: "Journal", path: (c) => `#page=${c.ids.journalId}`, covers: ["components/journal-view.tsx", "components/journal-day.ts"], realTime: true, steps: loaded },
  { id: "notebook", group: "Pages", title: "Notebook", path: (c) => `#page=${c.ids.notebookId}`, steps: loaded },
  { id: "dashboard", group: "Pages", title: "Dashboard", path: (c) => `#page=${c.ids.dashboardId}`, steps: loaded },
  { id: "workflow", group: "Pages", title: "Workflow", path: (c) => `#page=${c.ids.workflowId}`, covers: ["components/workflow/start.tsx", "components/workflow/workflow-view.tsx"], steps: loaded },
  {
    // The layout settings open in a record: "+ Property" and "+ Section" (#2008).
    id: "record-layout-properties",
    group: "Pages",
    title: "Record: add a property with the layout settings open",
    path: (c) => `#page=${c.ids.databaseId}&row=${c.ids.rowId}&full=1`,
    covers: ["components/record-property-order.tsx", "app/record-sections.css"],
    steps: async (page, ctx) => {
      await loaded(page);
      if (ctx.phone) {
        await page.locator(".record-dialog-phone").getByRole("button", { name: "More actions" }).click();
        await page.locator(".phone-action-sheet").getByRole("button", { name: "More …", exact: true }).click();
        await page.locator(".phone-action-sheet").getByRole("button", { name: "Adjust layout" }).click();
      } else {
        await page.locator(".record-page").getByRole("button", { name: "More actions" }).click();
        await openMore(page);
        await page.getByRole("menuitemcheckbox", { name: "Adjust layout" }).click();
      }
      const add = page.locator(".record-layout-add");
      await add.waitFor();
      await add.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "record-property-menu",
    group: "Pages",
    title: "Record: move or edit a property from its handle",
    path: (c) => `#page=${c.ids.databaseId}&row=${c.ids.rowId}&full=1`,
    devices: ["desktop"],
    covers: ["components/record-property-order.tsx"],
    steps: async (page) => {
      await loaded(page);
      await page.locator(".record-page .record-property-handle").first().click();
      await page.locator(".record-property-edit").waitFor();
    },
  },
  {
    id: "record-full-page",
    group: "Pages",
    title: "Record as a full page",
    path: (c) => `#page=${c.ids.databaseId}&row=${c.ids.rowId}&full=1`,
    steps: loaded,
  },
  { id: "welcome-page", group: "Pages", title: "Example page (Welcome)", steps: async (page, ctx) => {
    await ctx.open("#home");
    if (ctx.phone) await openDrawer(page);
    await page.getByRole("tree").getByRole("button", { name: "Welcome to Flowplan", exact: true }).click();
    await editor(page).waitFor();
  } },
];

const editorScenes: Scene[] = [
  {
    id: "embed-page",
    group: "Documents & editor",
    title: "Embed a page: choose the page",
    covers: ["components/page-embed-view.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await caretAfter(page, "Bravo");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/embed page");
      await page.locator(".slash-menu").waitFor();
      await page.keyboard.press("Enter");
      await page.locator(".page-embed-picker").waitFor();
    },
  },
  {
    id: "slash-menu",
    group: "Documents & editor",
    title: "Slash menu",
    covers: ["components/slash-menu.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await caretAfter(page, "Bravo");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/");
      await page.locator(".slash-menu").waitFor();
    },
  },
  {
    id: "slash-menu-filtered",
    group: "Documents & editor",
    title: "Slash menu, filtered (/tab)",
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await caretAfter(page, "Bravo");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/tab");
      await page.locator(".slash-menu").waitFor();
    },
  },
  // A database made right in the page, its title ready to type.
  {
    id: "new-database-in-page",
    group: "Documents & editor",
    title: "New database in the page (/kanban)",
    covers: ["components/new-database-block.tsx", "components/linked-database.tsx", "components/sub-page-create.ts"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await caretAfter(page, "Bravo");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/kanban");
      await page.locator(".slash-menu").waitFor();
      await page.keyboard.press("Enter");
      await page.getByRole("textbox", { name: "Database title" }).waitFor({ timeout: 20_000 });
      await page.locator(".linked-database-body").first().waitFor({ timeout: 20_000 });
      await ctx.settle();
    },
  },
  {
    id: "columns",
    group: "Documents & editor",
    title: "Four columns, and columns in a column",
    covers: ["app/columns-block.css", "lib/columns-block.ts", "lib/columns-view.ts", "components/editor.tsx", "components/document-block-controls.tsx"],
    steps: async (page, ctx) => {
      const column = (html: string) => `<div data-column="true">${html}</div>`;
      const columns = (...parts: string[]) => `<div data-columns="true">${parts.map(column).join("")}</div>`;
      await editorWith(
        page,
        ctx,
        `<p>The trip at a glance.</p>${columns("<h2>Friday</h2><p>Arrival</p>", "<h2>Saturday</h2><p>Museum</p>", "<h2>Sunday</h2><p>Hike</p>", "<h2>Monday</h2><p>Way home</p>")}` +
          columns(`<h2>Packing</h2>${columns("<p>Rain jacket</p><p>Hiking socks</p>", "<p>Passport</p><p>Train tickets</p>")}<p>Two bags at most.</p>`, "<h2>Notes</h2><p>The hut has no shop.</p>"),
      );
      // The caret in one: the dividing lines around it show.
      await caretAfter(page, "Passport");
      await ctx.settle();
    },
  },
  {
    id: "link-database",
    group: "Documents & editor",
    title: "Link database, or create a new one",
    covers: ["components/editor.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await caretAfter(page, "Bravo");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/linked database");
      await page.locator(".slash-menu").waitFor();
      await page.keyboard.press("Enter");
      await page.getByRole("dialog", { name: "Link database", exact: true }).waitFor();
      await ctx.settle();
    },
  },
  ...(
    [
      ["footnote", "footnote", "Footnote", "Insert footnote", ""],
      ["synced-block", "insert synced", "Synced block", "Insert synced block", ""],
      ["voice-note", "voice note", "Voice note", "Voice note", "components/voice-recorder.tsx"],
      ["clip", "clip", "Clip", "Record a clip", "components/clip-recorder.tsx"],
      ["embed", "embed", "Embed", "Embed content", ""],
      ["drawio", "draw.io", "draw.io diagram", "draw.io diagram", "components/drawio-editor.tsx"],
      ["mermaid", "mermaid", "Mermaid diagram", "", "components/mermaid-editor.tsx"],
      ["math", "formula", "Equation", "", "components/math-editor.tsx"],
      ["citation", "cite", "Citation", "", "components/citation-dialog.tsx"],
    ] as const
  ).map(
    ([id, query, title, name, cover]): Scene => ({
      id: `insert-${id}`,
      group: "Documents & editor",
      title: `Insert: ${title}`,
      ...(cover ? { covers: [cover] } : {}),
      steps: async (page, ctx) => {
        await slashInsert(page, ctx, query);
        if (name) await waitDialog(page, name);
        else await page.getByRole("dialog").last().waitFor();
      },
    }),
  ),
  ...(
    [
      ["voice-note-to-text", "Voice note: being turned into text"],
      ["voice-note-failed", "Voice note: not turned into text"],
    ] as const
  ).map(
    ([id, title]): Scene => ({
      id,
      group: "Documents & editor",
      // The recorder counts by the clock.
      realTime: true,
      title,
      covers: ["lib/voice-text.ts", "lib/upload-placeholders.ts"],
      steps: async (page, ctx) => {
        const fails = id === "voice-note-failed";
        // A microphone with a tone instead of a voice; the words never come.
        await page.addInitScript(`navigator.mediaDevices.getUserMedia = async () => {
          const audio = new AudioContext(), out = audio.createMediaStreamDestination(), tone = audio.createOscillator();
          tone.connect(out);
          tone.start();
          return out.stream;
        };`);
        await page.route("**/api/transcribe", (route) => (fails ? route.fulfill({ status: 503, json: { error: "Der Transkriptionsdienst ist gerade ausgelastet. Bitte versuche es später noch einmal." } }) : undefined));
        const target = await ctx.fixture({ title: "Call with the printer", html: "<p>What we talked about:</p><p>The proofs arrive on Thursday.</p>" });
        await withBootstrap(page, ctx, target, (boot) => ({ instance: { ...(boot.instance as object), transcription: true } }));
        await caretAfter(page, "What we talked about:");
        await page.keyboard.press("Enter");
        await page.keyboard.type("/voice note");
        await page.locator(".slash-menu").getByRole("option").first().waitFor();
        await page.keyboard.press("Enter");
        const recorder = page.getByRole("dialog", { name: "Voice note", exact: true });
        await recorder.getByRole("button", { name: "Start recording" }).click();
        await recorder.getByRole("timer").filter({ hasText: "00:02" }).waitFor();
        await recorder.getByRole("button", { name: "Stop recording" }).click();
        await recorder.getByRole("button", { name: "Insert", exact: true }).click();
        if (fails) await editor(page).getByRole("button", { name: "Try again" }).waitFor();
        else await editor(page).getByRole("progressbar", { name: "Turning the voice note into text …" }).waitFor();
        await ctx.settle();
      },
    }),
  ),
  // A query block just inserted: its settings open, a heading typed in
  // the one-line field (#1344).
  {
    id: "query-block-settings",
    group: "Documents & editor",
    title: "Query block: settings with a heading",
    covers: ["components/query-block-view.tsx", "app/query-block.css"],
    steps: async (page, ctx) => {
      await slashInsert(page, ctx, "query");
      const settings = page.locator(".query-block .query-settings");
      await settings.waitFor();
      await settings.getByRole("textbox", { name: "Heading", exact: true }).click();
      await page.keyboard.type("My pages");
      await ctx.settle();
    },
  },
  {
    id: "code-block-menu",
    group: "Documents & editor",
    title: "Code block options",
    covers: ["components/code-block-menu.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, '<p>Example</p><pre><code class="language-ts">const answer = 42;\nconsole.log(answer);</code></pre><p>End</p>');
      await editor(page).locator("pre").hover();
      await page.getByRole("button", { name: /Code block options/ }).first().click();
    },
  },
  {
    id: "code-block-collapsed",
    group: "Documents & editor",
    title: "Collapsed code block",
    covers: ["components/code-block.tsx"],
    steps: async (page, ctx) => {
      // Over 25 lines: collapsed, with the fade at its bottom (#1418).
      const code = Array.from({ length: 30 }, (_, i) => `console.log("line ${i + 1}");`).join("\n");
      await editorWith(page, ctx, `<p>Example</p><pre><code class="language-ts">${code}</code></pre><p>End</p>`);
      await editor(page).locator("pre").scrollIntoViewIfNeeded();
      await ctx.settle();
    },
  },
  {
    id: "callout",
    group: "Documents & editor",
    title: "Callouts",
    steps: async (page, ctx) => {
      await editorWith(
        page,
        ctx,
        '<aside data-callout="note"><p>Note: The deadline is on Friday.</p></aside><aside data-callout="tip"><p>Tip: Templates save time.</p></aside><aside data-callout="warning"><p>Warning: Do not forget.</p></aside><p>End</p>',
      );
    },
  },
  {
    id: "tabs-look",
    group: "Documents & editor",
    title: "Tabs with icons and text colours, the tab's menu",
    covers: ["components/tabs-tools.tsx", "lib/tabs-view.ts", "app/tabs-block.css"],
    steps: async (page, ctx) => {
      const tab = (title: string, look: string, body: string) =>
        `<section data-tab="true"><h4 class="editor-tab-title"${look}>${title}</h4><div data-tab-body="true"><p>${body}</p></div></section>`;
      await editorWith(
        page,
        ctx,
        `<p>Install Flowplan</p><div data-tabs="true" data-block-id="gallerytabs">${tab("Mac", ' data-block-color="purple" data-tab-icon="icon:Rocket:#9065b0"', "Drag the app into the folder Applications.")}${tab("Linux", ' data-block-color="green" data-tab-icon="🐧"', "Use your package manager.")}${tab("Windows", ' data-block-color="yellow"', "Run the installer.")}${tab("Help", "", "Ask in the forum.")}</div><p>End</p>`,
      );
      await editor(page).getByRole("button", { name: "Tab actions" }).click();
      await page.getByRole("menuitem", { name: /^Text colou?r$/ }).click();
      await page.getByRole("menuitemradio", { name: "Purple" }).waitFor();
      await ctx.settle();
    },
  },
  {
    id: "block-menu",
    group: "Documents & editor",
    title: "Block menu",
    devices: ["desktop"],
    covers: ["components/block-menu.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await blockMenu(page, "Alpha");
      await page.getByRole("searchbox", { name: "Search actions and block types" }).waitFor();
    },
  },
  {
    id: "block-menu-more",
    group: "Documents & editor",
    title: "Block menu: More",
    covers: ["components/document-block-controls.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await blockMenu(page, "Alpha");
      await page.getByRole("menuitem", { name: "More", exact: true }).click();
      await page.getByRole("menuitem", { name: "Text direction", exact: true }).waitFor();
    },
  },
  {
    id: "block-menu-turn-into",
    group: "Documents & editor",
    title: "Block menu: turn into",
    devices: ["desktop"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await blockMenu(page, "Alpha");
      await page.getByRole("menuitem", { name: /^Turn into/ }).first().hover();
      await page.getByRole("menuitemradio").first().waitFor();
    },
  },
  {
    id: "block-menu-color",
    group: "Documents & editor",
    title: "Block menu: colour",
    devices: ["desktop"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await blockMenu(page, "Alpha");
      await page.getByRole("menuitem", { name: "Color", exact: true }).hover();
      await page.getByRole("menu", { name: "Color" }).waitFor();
    },
  },
  {
    // #2001: a PDF block with its pages one below the other; the end of the
    // first ten with the button for the rest.
    id: "pdf-all-pages",
    group: "Documents & editor",
    title: "PDF block: all pages",
    covers: ["components/pdf-pages.tsx", "components/pdf-node.tsx", "app/block-display.css"],
    steps: async (page, ctx) => {
      await pdfPagesBlock(page, ctx);
      const more = editor(page).getByRole("button", { name: "Show all 14 pages" });
      await more.evaluate((el) => el.scrollIntoView({ block: "end" }));
      await editor(page).locator('[data-pdf-page="10"][data-drawn]').waitFor();
    },
  },
  {
    id: "pdf-display-menu",
    group: "Documents & editor",
    title: "PDF block: how it is shown",
    devices: ["desktop"],
    covers: ["components/document-block-controls.tsx"],
    steps: async (page, ctx) => {
      await pdfPagesBlock(page, ctx);
      await editor(page).locator(".pdf-block").hover({ position: { x: 20, y: 20 } });
      await page.getByRole("button", { name: /^Block actions: Media/ }).click();
      await page.getByRole("menuitem", { name: "Display", exact: true }).click();
      await page.getByRole("menuitemradio", { name: "All pages" }).waitFor();
    },
  },
  {
    id: "text-menu",
    group: "Documents & editor",
    title: "Text menu on a selection",
    devices: ["desktop"],
    covers: ["components/text-menu.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await selectText(page, "We ship the new version in the autumn.");
      await page.locator(".text-menu, [role=toolbar]").first().waitFor();
    },
  },
  {
    id: "text-menu-reactions",
    group: "Documents & editor",
    title: "Reactions in the text menu",
    devices: ["desktop"],
    covers: ["components/text-menu.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await selectText(page, "We ship the new version in the autumn.");
      await page.locator(".text-menu.selection").getByRole("menuitem", { name: "React to the paragraph" }).click();
      await page.getByRole("menuitemcheckbox", { name: "React with 🎉" }).waitFor();
    },
  },
  {
    id: "text-menu-context",
    group: "Documents & editor",
    title: "Text menu on right click (cut, copy, paste)",
    devices: ["desktop"],
    covers: ["components/text-menu.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await selectText(page, "We ship the new version in the autumn.");
      await editor(page).getByText("We ship the new version in the autumn.", { exact: true }).first().click({ button: "right" });
      await page.locator(".text-menu.context").getByRole("group", { name: "Clipboard" }).waitFor();
    },
  },
  {
    id: "mention-picker",
    group: "Documents & editor",
    title: "Mention picker (@)",
    covers: ["components/editor.tsx", "components/mention-picker.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await caretAfter(page, "Bravo");
      await page.keyboard.type(" @Pro");
      await waitDialog(page, "Mention a page, record or person");
    },
  },
  {
    // #1885: properties of a record in the text: a chip, a date, a number,
    // an empty one and one that is gone.
    id: "record-value-text",
    group: "Documents & editor",
    title: "A record's properties in the text",
    covers: ["components/record-value-view.ts", "components/record-values-shown.ts", "app/record-value.css"],
    steps: async (page, ctx) => {
      const { html } = await recordValueFixture(ctx);
      await editorWith(page, ctx, html);
      await editor(page).locator('.live-value[data-state="value"] .tag').first().waitFor();
    },
  },
  {
    // #1885: the mention dialog's second step.
    id: "mention-picker-properties",
    group: "Documents & editor",
    title: "Mention picker: a record's properties",
    covers: ["components/mention-picker.tsx", "components/record-value-text.ts"],
    steps: async (page, ctx) => {
      await recordValueFixture(ctx);
      await editorWith(page, ctx, "<p>Bravo</p>");
      await caretAfter(page, "Bravo");
      await page.keyboard.type(" @");
      await waitDialog(page, "Mention a page, record or person");
      await page.keyboard.type("Harbour bridge");
      await page.getByRole("option", { name: /^Harbour bridge/ }).first().waitFor();
      await page.locator(".reference-record .reference-more").first().click();
      await page.locator(".reference-property").first().waitFor();
    },
  },
  {
    // #2006: in a record's own text, its properties above the other hits.
    id: "mention-picker-own-properties",
    group: "Documents & editor",
    title: "Mention picker: this record's properties",
    covers: ["components/mention-picker.tsx", "components/row-document.tsx"],
    steps: async (page, ctx) => {
      const { db, row } = await recordValueFixture(ctx);
      await ctx.open(`#page=${db}&row=${row}`);
      await editor(page).waitFor();
      await editor(page).click();
      await page.keyboard.type("The bridge costs @");
      await waitDialog(page, "Mention a page, record or person");
      await page.keyboard.type("co");
      await page.locator(".reference-property .reference-property-value").first().waitFor();
    },
  },
  {
    // #983: a date chip's dialog (change the date, open the journal day).
    id: "date-chip-dialog",
    group: "Documents & editor",
    title: "Date chip: change the date",
    covers: ["components/date-chip-dialog.tsx", "components/database-phone-date.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, '<p>Review on <time data-date-chip datetime="2026-12-08T14:00+01:00" data-zone="Europe/Berlin">2026-12-08T14:00+01:00</time> with the team.</p>');
      await editor(page).locator("time.date-chip").click();
      await waitDialog(page, "Change date");
      if (ctx.phone) await page.locator(".phone-date").waitFor();
    },
  },
  {
    id: "link-insert",
    group: "Documents & editor",
    title: "Insert a link",
    devices: ["desktop"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await selectText(page, "We ship the new version in the autumn.");
      await page.locator(".text-menu.selection").getByRole("menuitem", { name: "Link", exact: true }).click();
      await waitDialog(page, "Insert link");
    },
  },
  {
    id: "link-preview",
    group: "Documents & editor",
    title: "Page link preview (hover)",
    devices: ["desktop"],
    covers: ["components/link-preview.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, `<p>Everything else is in the <a href="/#page=${ctx.ids.documentId}">Project brief</a>.</p><p>End</p>`);
      await editor(page).getByText("Project brief").hover();
      await page.locator(".link-preview").waitFor();
    },
  },
  {
    // #2145: the option's chip in the headings of groups and sub-groups.
    id: "database-group-chips",
    group: "Databases",
    title: "Grouped table: the option's colour in the headings",
    covers: ["components/database-view.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Town plan" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Place", type: "text" },
          { id: "area", name: "Area", type: "select", options: ["Harbour", "Old town"], optionColors: { Harbour: "blue", "Old town": "orange" } },
          { id: "state", name: "State", type: "select", options: ["Open", "Closed"], optionColors: { Open: "green", Closed: "red" } },
        ],
        views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true, groupBy: "area", subGroupBy: "state" }],
      });
      for (const cells of [
        { title: "Lighthouse", area: "Harbour", state: "Open" },
        { title: "Fish market", area: "Harbour", state: "Closed" },
        { title: "Clock tower", area: "Old town", state: "Open" },
        { title: "Bridge" },
      ])
        await ctx.command({ action: "row.create", pageId: db, cells });
      await ctx.open(`#page=${db}`);
      // Phones show the records as cards, below the first level's headings.
      await page.locator(".database-subgroup-header .tag, .phone-group-head .tag").first().waitFor();
      await ctx.settle();
    },
  },
  {
    // #2146: a link to a term's record explains it, not its database.
    id: "vocabulary-record-link",
    group: "Documents & editor",
    title: "A link to a vocabulary's record, with the explanation",
    covers: ["components/vocabulary-host.tsx", "components/link-preview.tsx"],
    devices: ["desktop"],
    steps: async (page, ctx) => {
      const db = await glossary(ctx);
      const { rows } = (await (await ctx.api.get(`/api/pages/${db}`)).json()) as { rows: { id: string; cells: Record<string, unknown> }[] };
      const term = rows.find((r) => r.cells.title === "SLA")!;
      await editorWith(page, ctx, `<p>Read this first: <a href="/#page=${db}&row=${term.id}">SLA</a></p><p>End</p>`);
      // The terms are there once the plain word is marked.
      await editor(page).locator(`a[href*="${term.id}"]`).hover();
      await page.locator(".vocabulary-preview").getByText("What we promise customers").waitFor();
      await ctx.settle();
    },
  },
  {
    // #1799: terms marked in the text, one with its explanation open.
    id: "vocabulary-marks",
    group: "Documents & editor",
    title: "Vocabulary terms in a document, with the explanation",
    covers: ["components/vocabulary-host.tsx", "components/vocabulary-plugin.ts", "components/vocabulary-store.ts", "app/vocabulary.css"],
    steps: async (page, ctx) => {
      await glossary(ctx);
      await editorWith(
        page,
        ctx,
        "<h2>How we ship</h2><p>Every change follows our Definition of Done. The churn rate of the last quarter shows why: whoever misses the SLA loses customers.</p><p>Before the launch we check the SLA with the hosting team.</p><p>End</p>",
      );
      const term = editor(page).locator("[data-vocabulary]", { hasText: "Definition of Done" });
      await term.waitFor();
      await (ctx.phone ? term.tap() : term.hover());
      await page.locator(".vocabulary-preview").getByText("Reviewed by a second person").waitFor();
      await ctx.settle();
    },
  },
  {
    id: "vocabulary-add",
    group: "Dialogs",
    title: "Add a selection to the vocabulary",
    covers: ["components/vocabulary-add.tsx"],
    steps: async (page, ctx) => {
      await glossary(ctx);
      await editorWith(page, ctx, "<p>We talk about the SLA and the burn rate every month.</p><p>End</p>");
      await editor(page).locator("[data-vocabulary]").first().waitFor();
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("flowplan:vocabulary-add", { detail: { text: "burn rate" } })));
      await waitDialog(page, "Add to vocabulary");
    },
  },
  {
    id: "page-icon-picker",
    group: "Documents & editor",
    title: "Page icon picker (emoji)",
    covers: ["components/page-icon-picker.tsx", "components/icon-choice.tsx", "components/emoji-picker.tsx", "components/choice-keys.ts"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Change page icon …");
      await waitDialog(page, "Page icon");
    },
  },
  // The icon library, searched by what an icon stands for.
  {
    id: "page-icon-library",
    group: "Documents & editor",
    title: "Page icon picker (icons, searched)",
    covers: ["components/icon-library-picker.tsx", "components/icon-names.ts", "components/icon-choice.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Change page icon …");
      const picker = dialog(page, "Page icon").first();
      await picker.getByRole("tab", { name: "Icons", exact: true }).click();
      await picker.getByRole("searchbox", { name: "Search icons" }).fill("goal");
      await picker.getByRole("option", { name: "Icon Target", exact: true }).waitFor();
    },
  },
  {
    // #984: "#" in the text suggests tags; one already there as a chip.
    id: "tag-mention-suggest",
    group: "Documents & editor",
    title: "Tag suggestions after #",
    covers: ["components/tag-mention-suggest.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "tag.save", workspaceId: ctx.ids.workspaceId, name: "Launch", color: "teal", icon: "icon:Rocket" }).catch(() => undefined);
      await ctx.command({ action: "tag.save", workspaceId: ctx.ids.workspaceId, name: "Landing page", color: "purple" }).catch(() => undefined);
      const listing = (await (await ctx.api.get(`/api/tags?workspace=${ctx.ids.workspaceId}`)).json()) as { tags: { id: string; name: string }[] };
      const launch = listing.tags.find((x) => x.name === "Launch")!;
      await editorWith(page, ctx, `<p>Plan for the <span data-tag="${launch.id}" class="tag-mention">#Launch</span> week.</p><p>Bravo</p>`);
      await caretAfter(page, "Bravo");
      await page.keyboard.type(" #La");
      await page.locator(".tag-mention-suggest").getByRole("option").first().waitFor();
    },
  },
  {
    // #948: a tag's colour and icon, from the tag view.
    id: "tag-look-dialog",
    group: "Documents & editor",
    title: "Tag colour and icon",
    covers: ["components/tag-look-dialog.tsx"],
    steps: async (page, ctx) => {
      const name = "Launch";
      await ctx.command({ action: "tag.save", workspaceId: ctx.ids.workspaceId, name, color: "teal", icon: "icon:Rocket" }).catch(() => undefined);
      const listing = (await (await ctx.api.get(`/api/tags?workspace=${ctx.ids.workspaceId}`)).json()) as { tags: { id: string; name: string }[] };
      const tag = listing.tags.find((x) => x.name === name)!;
      await ctx.open(`#tags/${tag.id}`);
      await button(page, "Color and icon").click();
      await waitDialog(page, `Color and icon of “${name}”`);
    },
  },
  {
    id: "cover-picker",
    group: "Documents & editor",
    title: "Cover picker",
    covers: ["components/cover-picker.tsx"],
    steps: async (page, ctx) => {
      // Two covers uploaded, the second one set: the first is a former
      // cover, marked "Not used" with "Move to trash" (#396).
      const id = await ctx.fixture({ html: RICH_HTML, title: "Draft" });
      const { diagramPng } = await import("../../tests/helpers/png");
      // A picture of its own per variant: a file the workspace has already is
      // used again (lib/file-hashes.ts), and then it is another page's cover.
      const width = 600 + (ctx.phone ? 8 : 0) + (ctx.variant.id.endsWith("dark") ? 4 : 0);
      let url = "";
      for (const [i, name] of ["Old cover.png", "New cover.png"].entries()) {
        const upload = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: id, purpose: "cover", file: { name, mimeType: "image/png", buffer: diagramPng(width + i) } } });
        url = (await upload.json()).url;
      }
      await ctx.command({ action: "page.update", pageId: id, patch: { cover: url } });
      await ctx.open(`#page=${id}`);
      await editor(page).waitFor();
      await pageAction(page, "Change cover …");
      await page.locator(".cover-image-unused").first().waitFor();
    },
  },
  {
    // #831, #1960: the image library's results (answered here, no provider is
    // asked); two of its thumbnails did not load.
    id: "cover-library",
    group: "Documents & editor",
    title: "Cover picker: image library, two previews missing",
    covers: ["components/cover-library.tsx"],
    steps: async (page, ctx) => {
      const { diagramPng } = await import("../../tests/helpers/png");
      const titles = ["Mountain lake", "Morning fog over the valley", "Coast road", "Autumn forest", "Old harbour", "Snowy ridge"];
      const photos = titles.map((alt, i) => ({
        id: `00000000-0000-4000-8000-00000000000${i}`,
        width: 1200,
        height: 800,
        alt,
        color: "",
        thumbnail: `/api/image-library/thumb?src=${i}`,
        credit: { provider: "openverse", author: `Photographer ${i + 1}`, authorUrl: "", sourceUrl: "", title: alt, license: "CC BY 2.0", licenseUrl: "" },
      }));
      await page.route("**/api/image-library/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith("/status")) return route.fulfill({ json: { enabled: true, provider: "openverse" } });
        if (url.pathname.endsWith("/search")) return route.fulfill({ json: { provider: "openverse", photos, page: 1, more: true } });
        const i = Number(url.searchParams.get("src"));
        return i === 1 || i === 4 ? route.fulfill({ status: 502, json: { error: "" } }) : route.fulfill({ contentType: "image/png", body: diagramPng(360 + i, 240) });
      });
      const id = await ctx.fixture({ html: RICH_HTML, title: "Draft" });
      await ctx.command({ action: "page.update", pageId: id, patch: { cover: "#cdded8" } });
      await ctx.open(`#page=${id}`);
      await editor(page).waitFor();
      await pageAction(page, "Change cover …");
      await page.getByRole("tab", { name: "Image library", exact: true }).click();
      await page.locator(".cover-library-missing").nth(1).waitFor();
    },
  },
  {
    // #859: a page opened in the middle, over the page underneath (kept in
    // the address as ?center=<id>).
    id: "center-page",
    group: "Documents & editor",
    title: "Page opened in the middle",
    covers: ["components/center-page.tsx", "components/split-pane.tsx", "components/pane-page.ts"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ html: RICH_HTML, title: "Quick read" });
      await ctx.open(`?center=${id}#page=${ctx.ids.documentId}`);
      await page.locator(".center-page").first().waitFor();
      await editor(page).last().waitFor();
    },
  },
  {
    // #1095: Google Docs and Drive embeds show a card first (click-to-load,
    // components/consent-embed.tsx) – nothing of Google loads.
    id: "google-embed-card",
    group: "Documents & editor",
    title: "Google embed before loading",
    covers: ["components/consent-embed.tsx", "components/embed-nodes.tsx", "app/consent-embed.css"],
    steps: async (page, ctx) => {
      const doc = "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab/preview";
      const sheet = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab/preview";
      // Google Maps (#1220): the same player URL as tests/google-embeds.test.ts.
      const map =
        "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2427.9!2d13.3755!3d52.5163!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x47a851c655f20989%3A0x26bbfb4e84674c63!2sBrandenburger%20Tor!5e0!3m2!1sde!2sde!4v1700000000000!5m2!1sde!2sde";
      await editorWith(
        page,
        ctx,
        `<p>Quarterly planning</p><div class="consent-embed" data-consent-embed="${doc}" data-title="Roadmap 2027"><a href="${doc}">Roadmap 2027</a></div><div class="consent-embed" data-consent-embed="${map}" data-title="Offsite venue"><a href="${map}">Offsite venue</a></div><div class="consent-embed" data-consent-embed="${sheet}"><a href="${sheet}">Google Sheets</a></div>`,
        "Planning",
      );
      await page.locator(".consent-embed-card").nth(2).waitFor();
    },
  },
  {
    // #1274: Nextcloud share links on a published page show a card first –
    // nothing is fetched until someone loads (components/nextcloud-embed.tsx).
    id: "nextcloud-embed-card",
    group: "Public",
    title: "Nextcloud embed before loading",
    signedOut: true,
    covers: ["components/nextcloud-embed.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`/share/${await publishedNextcloud(page, ctx)}`);
      await page.locator(".nextcloud-embed-card").nth(1).waitFor();
    },
  },
  {
    // #1274: loaded through Flowplan, the PDF in Flowplan's own viewer; the
    // share with a password asks for it on its card.
    id: "nextcloud-embed-loaded",
    group: "Public",
    title: "Nextcloud embed loaded, and a share's password",
    signedOut: true,
    covers: ["components/nextcloud-embed.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`/share/${await publishedNextcloud(page, ctx)}`);
      const cards = page.locator(".nextcloud-embed-card");
      await cards.nth(1).waitFor();
      await cards.nth(1).getByRole("button").first().click();
      await page.locator(".nextcloud-embed-password input").waitFor();
      await cards.first().getByRole("button").first().click();
      await page.locator('.nextcloud-embed-live .pdf-inline[data-state="ready"]').waitFor();
    },
  },
  {
    // #1274: Settings → Instance → Extensions & domains, the Nextcloud
    // servers whose share links become embeds (shown from a stand-in of the
    // administration's data, nothing saved).
    id: "admin-nextcloud-servers",
    group: "Admin",
    title: "Extensions & domains: Nextcloud servers",
    covers: ["components/settings/admin/nextcloud-servers.tsx"],
    steps: async (page, ctx) => {
      await page.route(adminData, async (route) => {
        const response = await route.fetch();
        const d = await response.json();
        if (!d.settings) return route.fulfill({ response, json: d });
        d.settings = { ...d.settings, nextcloudServers: ["https://cloud.example.org", "https://example.org/nextcloud"] };
        await route.fulfill({ response, json: d });
      });
      await ctx.open("#settings/instance/extensions");
      await page.locator("#nextcloud-embeds").scrollIntoViewIfNeeded();
      await page.locator("#nextcloud-embeds textarea").waitFor();
    },
  },
  {
    // The mail client switched on while its building block is off for the
    // instance (#1437): the hint above the switch says why it stays off.
    id: "admin-mail-client-block-off",
    group: "Admin",
    title: "Name & version: mail client kept off by its building block",
    covers: ["components/settings/admin/mail-client.tsx"],
    steps: async (page, ctx) => {
      await page.route(adminData, async (route) => {
        const response = await route.fetch();
        const d = await response.json();
        if (!d.settings) return route.fulfill({ response, json: d });
        d.settings = { ...d.settings, mailClient: true, modulesOff: ["mail"] };
        await route.fulfill({ response, json: d });
      });
      await ctx.open("#settings/instance/general/mail");
      await page.getByText("The mail client stays off").waitFor();
    },
  },
  {
    // The mail client (docs/specs/mail.md): Settings → Instance → Name &
    // version → Mail, switched on with OAuth client ids and a host list
    // (shown from a stand-in of the administration's data, nothing saved).
    id: "admin-mail-client",
    group: "Admin",
    title: "Name & version: mail client",
    covers: ["components/settings/admin/mail-client.tsx"],
    steps: async (page, ctx) => {
      await page.route(adminData, async (route) => {
        const response = await route.fetch();
        const d = await response.json();
        if (!d.settings) return route.fulfill({ response, json: d });
        d.settings = {
          ...d.settings,
          mailClient: true,
          mailClientMicrosoftId: "00000000-1111-2222-3333-444444444444",
          mailRelayAllowHosts: ["gmail.com", "outlook.office365.com"],
        };
        await route.fulfill({ response, json: d });
      });
      await ctx.open("#settings/instance/general/mail");
      await page.locator("#mail-client textarea").first().waitFor();
    },
  },
  {
    // #804: cropping a picture of a document, the right edge dragged in.
    id: "image-crop",
    group: "Documents & editor",
    title: "Crop image",
    covers: ["components/image-crop.tsx", "components/image-view-node.ts", "components/image-placeholder.ts"],
    steps: async (page, ctx) => {
      const { diagramPng } = await import("../../tests/helpers/png");
      const upload = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: ctx.ids.documentId, file: { name: "diagram.png", mimeType: "image/png", buffer: diagramPng() } } });
      if (!upload.ok()) throw new Error(`upload: ${upload.status()}`);
      const { url } = await upload.json();
      await editorWith(page, ctx, `<p>The diagram:</p><img src="${url}" alt="diagram.png"><p>End</p>`);
      const image = editor(page).locator("img").first();
      await image.waitFor();
      await image.click();
      // A narrow picture (phones) has it in its "…" menu.
      if (ctx.phone) {
        await button(page, "More image actions").first().click();
        await page.getByRole("menuitem", { name: "Crop", exact: true }).click();
      } else await button(page, "Crop").first().click();
      const crop = dialog(page, "Crop image");
      await crop.locator(".image-crop-box").waitFor();
      await crop.getByRole("button", { name: "16:9", exact: true }).click();
    },
  },
  {
    // #1536: an image of a document and the AI – the question, then a
    // diagram that came back. The answer is made here: nothing is asked.
    id: "ai-picture",
    group: "Documents & editor",
    title: "Use AI on a picture",
    covers: ["components/ai-picture.tsx", "components/ai-picture-document.tsx", "components/ai-picture-image.ts", "components/image-tools.tsx"],
    steps: async (page, ctx) => {
      await aiPicture(page, ctx);
    },
  },
  {
    id: "ai-picture-answer",
    group: "Documents & editor",
    title: "Use AI on a picture: the diagram to check",
    covers: ["components/ai-picture.tsx", "components/ink/ai-convert.tsx", "components/whiteboard/ai-picture.tsx"],
    steps: async (page, ctx) => {
      const asked = await aiPicture(page, ctx);
      await page.route("**/api/ai/picture", (route) =>
        route.fulfill({ json: { kind: "diagram", source: 'flowchart LR\n  a["Request"] --> b["Review"]\n  b --> c["Approved"]\n  b --> d["Declined"]' } }),
      );
      await button(asked, "Ask AI").click();
      await asked.getByRole("img", { name: "Preview of the diagram" }).waitFor();
    },
  },
  {
    // "Draw" in the cover dialog (design review): the canvas with a stroke.
    id: "cover-draw",
    group: "Documents & editor",
    title: "Cover picker: draw a cover",
    covers: ["components/cover-draw.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Change cover …");
      await waitDialog(page, "Choose cover");
      await button(page, "Draw").click();
      await waitDialog(page, "Draw a cover");
      const surface = page.locator(".cover-draw-surface");
      await surface.waitFor();
      const box = (await surface.boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.7);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.width * (0.1 + i * 0.06), box.y + box.height * (0.7 - Math.sin(i / 3) * 0.4));
      await page.mouse.up();
    },
  },
  {
    id: "table-cell-menu",
    group: "Documents & editor",
    title: "Table: cell and handles",
    devices: ["desktop"],
    covers: ["components/table-controls.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, TABLE_HTML);
      await editor(page).getByText("1200", { exact: true }).click();
      await editor(page).getByText("1200", { exact: true }).hover();
    },
  },
  {
    id: "table-row-menu",
    group: "Documents & editor",
    title: "Table: row menu",
    devices: ["desktop"],
    covers: ["components/table-controls.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, TABLE_HTML);
      await editor(page).getByText("Design", { exact: true }).click();
      await button(page, "Row 2").click();
      await page.getByRole("menu", { name: "Row" }).waitFor();
    },
  },
  {
    id: "table-column-menu",
    group: "Documents & editor",
    title: "Table: column menu",
    devices: ["desktop"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, TABLE_HTML);
      await editor(page).getByText("Design", { exact: true }).click();
      await button(page, "Column 1").click();
      await page.getByRole("menu", { name: "Column" }).waitFor();
    },
  },
  {
    id: "comments-panel",
    group: "Documents & editor",
    title: "Comments panel",
    path: docPath,
    steps: async (page, ctx) => {
      if (ctx.phone) await pageAction(page, "Comments");
      else await button(page, "Comments").click();
    },
  },
  // "Seitenkommentare: über dem Text" (#1282): the page's comments below its
  // properties instead of the panel on the right. Only the page's own
  // comments show there; a text comment stays beside its passage in the
  // margin, and with the margin no "Text comments" below the document
  // (#1332).
  {
    id: "page-comments-above",
    group: "Documents & editor",
    title: "Page comments above the text, a text comment in the margin",
    covers: ["components/page-comments-inline.tsx", "components/comment-hub.tsx", "components/comment-hub-reply.tsx", "app/comment-content.css", "components/inline-comments.tsx", "lib/text-comments-button.ts", "components/inline-comment-thread.tsx", "components/comment-margin.tsx", "app/comment-margin.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Launch plan", html: "<p>We ship the new version in the autumn, after the beta has run for four weeks.</p><p>Open questions are collected below.</p>" });
      await ctx.command({ action: "comment.create", pageId: id, body: "Can we move the beta forward by a week?" });
      await ctx.command({ action: "comment.create", pageId: id, body: "The release notes still need a screenshot of the new settings." });
      await commentsAbove(page, ctx, id);
      // A text comment on the first sentence: in the margin (wide windows),
      // not above the text.
      await selectText(page, "We ship the new version in the autumn, after the beta has run for four weeks.");
      await page.locator(".tiptap.document-editor").evaluate((el) => el.dispatchEvent(new CustomEvent("comment-create")));
      const form = page.locator(".inline-comment-new").filter({ visible: true });
      await form.getByLabel("Comment on the passage", { exact: true }).fill("Four weeks or three?");
      await button(form, "Send comment").click();
      await page.locator(".inline-comment-mark").first().waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".page-comments-inline .page-comment-field").waitFor();
      // Wide windows: the margin, nothing below the document. Phones have
      // no margin: "Text comments (1)" stays there.
      if (ctx.phone) await button(page, /^Text comments \(/).waitFor();
      else {
        // The open card replies in the compact line, as above the text:
        // "Reply" opens it (#1332).
        const card = page.locator(".comment-margin-card").first();
        await card.waitFor();
        if (!(await card.evaluate((el) => el.classList.contains("active")))) await card.locator(".comment-margin-summary").click();
        const open = page.locator(".comment-margin-card.active");
        await button(open, "Reply").click();
        await open.getByRole("textbox", { name: "Reply", exact: true }).fill("Three should be enough.");
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await ctx.settle();
    },
  },
  // A text comment on a phone (#1332): its sheet replies in the compact
  // line after "Reply", as the margin card does on wide windows.
  {
    id: "text-comment-reply-phone",
    group: "Documents & editor",
    title: "Text comment on a phone: the compact reply",
    devices: ["phone"],
    covers: ["components/inline-comment-thread.tsx", "components/comment-popover.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Launch plan", html: "<p>We ship the new version in the autumn, after the beta has run for four weeks.</p>" });
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      // selectText finds the whole paragraph text (exact match).
      await selectText(page, "We ship the new version in the autumn, after the beta has run for four weeks.");
      await page.locator(".tiptap.document-editor").evaluate((el) => el.dispatchEvent(new CustomEvent("comment-create")));
      const form = page.locator(".inline-comment-new").filter({ visible: true });
      await form.getByLabel("Comment on the passage", { exact: true }).fill("Four weeks or three?");
      await button(form, "Send comment").click();
      const sheet = page.locator(".comment-popover");
      await sheet.locator(".inline-comment-message").waitFor();
      await button(sheet, "Reply").click();
      await sheet.getByRole("textbox", { name: "Reply", exact: true }).fill("Three should be enough.");
      await ctx.settle();
    },
  },
  // The speech bubble above the text (#1332): the overview of every
  // discussion, with the filters and the text comments.
  {
    id: "page-comments-above-overview",
    group: "Documents & editor",
    title: "Page comments above the text: the speech bubble opens every discussion",
    covers: ["components/page-comments-inline.tsx", "components/comment-hub.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Launch plan", html: "<p>We ship the new version in the autumn, after the beta has run for four weeks.</p>" });
      await ctx.command({ action: "comment.create", pageId: id, body: "Can we move the beta forward by a week?" });
      await commentsAbove(page, ctx, id);
      await page.locator(".comments-button").click();
      await page.locator(".page-comments-inline .comment-hub-filters").waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      await ctx.settle();
    },
  },
  // The compact composer above the text (#1332): one line beside the avatar,
  // "@", attachments and send at its end, the formatting on request.
  {
    id: "page-comments-compose",
    group: "Documents & editor",
    title: "Page comments above the text: writing a comment",
    covers: ["components/comment-composer.tsx", "components/page-comment-form.tsx", "components/page-comment-field.tsx", "components/page-comments-inline.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Launch plan", html: "<p>We ship the new version in the autumn, after the beta has run for four weeks.</p>" });
      await ctx.command({ action: "comment.create", pageId: id, body: "Can we move the beta forward by a week?" });
      await commentsAbove(page, ctx, id);
      const section = page.locator(".page-comments-inline");
      await section.getByRole("textbox", { name: "Comment", exact: true }).fill("Yes, if the translations are done by Friday.");
      await section.locator(".comment-input").waitFor();
      await ctx.settle();
    },
  },
  // A page without comments (#1332): "Add a comment" beside "Add cover",
  // shown on hovering the header (always on phones).
  {
    id: "page-comments-add",
    group: "Documents & editor",
    title: "Page comments above the text: “Add a comment” in the header",
    covers: ["components/page-chrome.tsx", "components/title-save.ts", "components/page-title-field.tsx", "app/page-icon-inline.css", "components/page-comments-inline.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Delivery", html: "<p>The delivery arrives on Tuesday.</p>" });
      await commentsAbove(page, ctx, id);
      if (!ctx.phone) await page.locator(".document-header").hover();
      await page.locator(".document-header .add-comment").waitFor();
      await ctx.settle();
    },
  },
  {
    id: "discovery-lists-record",
    group: "Databases",
    title: "Linked from below a record's content",
    covers: ["components/record-lists.tsx", "components/discovery-groups.tsx"],
    steps: async (page, ctx) => {
      const made = await relationFilterExample(ctx);
      await withBootstrap(page, ctx, ctx.ids.documentId, () => ({ discoveryLists: { skipLinked: false, group: "database", spaces: [], mentions: "card", records: "bottom" } }));
      await page.evaluate((hash) => {
        location.hash = hash;
      }, `page=${made.customers}&row=${made.records[0]}&full=1`);
      const list = page.locator(".record-lists-bottom .discovery-group").first();
      await list.waitFor();
      await list.evaluate((el) => el.scrollIntoView({ block: "center" }));
    },
  },
  // The automatic sub-page list (#1283): with "Only unlinked" (the default)
  // the sub-pages the text already links or mentions are left out.
  {
    id: "subpage-list-unlinked",
    group: "Documents & editor",
    title: "Sub-page list: only sub-pages not linked in the text",
    covers: ["app/page-blocks.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Handbook" });
      const child = async (title: string) =>
        (await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, parentId: id, kind: "document", title })).id as string;
      const onboarding = await child("Onboarding");
      const travel = await child("Travel policy");
      await child("Equipment");
      await child("Holidays");
      const { htmlState } = await import("../../lib/document-server");
      const { generation } = await (await ctx.api.get(`/api/pages/${id}`)).json();
      const html = `<p>New here? Start with <a href="#page=${onboarding}" data-page-link="">Onboarding</a>.</p><p>Before a trip, read the <a href="#page=${travel}">travel policy</a>.</p>`;
      await ctx.command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await page.locator(".subpages").getByRole("button", { name: /Holidays/ }).waitFor();
      await page.locator(".subpages").scrollIntoViewIfNeeded();
    },
  },
  // "Linked from", "Unlinked mentions" and "Related pages" as the person
  // chose to see them (#2011): in groups that fold, and as blocks in the text.
  ...(["below", "blocks"] as const).map(
    (place): Scene => ({
      id: place === "below" ? "discovery-lists-grouped" : "discovery-lists-blocks",
      group: "Documents & editor",
      title: place === "below" ? "Linked from below a page, grouped by space" : "Linked from and Unlinked mentions as blocks",
      covers:
        place === "below"
          ? ["components/discovery-groups.tsx", "components/page-chrome.tsx", "components/unlinked-mentions.tsx", "lib/discovery-lists.ts"]
          : ["components/page-blocks-view.tsx", "components/unlinked-mentions.tsx", "components/discovery-groups.tsx"],
      steps: async (page, ctx) => {
        const { htmlState } = await import("../../lib/document-server");
        const write = async (id: string, html: string) => {
          const { generation } = await (await ctx.api.get(`/api/pages/${id}`)).json();
          await ctx.command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
        };
        const title = `Crestvale ${ctx.variant.id}`;
        const target = await ctx.fixture({ title });
        const spaceId = (await ctx.command({ action: "space.create", workspaceId: ctx.ids.workspaceId, name: "World history" })).id as string;
        const link = `<p>See <a href="/#page=${target}">the city</a>.</p>`;
        for (const [name, space, html] of [
          ["Travel notes", ctx.ids.spaceId, link],
          ["Market day", ctx.ids.spaceId, link],
          ["The great fire", spaceId, link],
          ["Songs of the lake", spaceId, `<p>They sang on the road to ${title} until dawn.</p>`],
        ])
          await write((await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: space, title: name, kind: "document" })).id as string, html);
        if (place === "blocks") await write(target, `<p>A town on the northern lake.</p><div data-recent-pages='{"list":"backlinks"}'></div><div data-recent-pages='{"list":"mentions"}'></div>`);
        await withBootstrap(page, ctx, target, () => ({ discoveryLists: { skipLinked: false, group: "space", spaces: [], mentions: "card", records: "properties" } }));
        const group = page.locator(place === "below" ? ".linked-from .discovery-group" : ".page-list-view .discovery-group").first();
        await group.waitFor();
        await group.evaluate((el) => el.scrollIntoView({ block: "center" }));
      },
    }),
  ),
  // Text comments (#314): one button, one panel with the threads and
  // "New" for a comment on the selection; a hard line break stays a line
  // break in the quote. The button shows only with open text comments
  // (#1284): the first one starts with ⌘⌥M / Ctrl+Alt+M.
  {
    id: "inline-comments",
    group: "Documents & editor",
    title: "Text comments: threads and a new comment",
    covers: ["components/inline-comments.tsx"],
    steps: async (page, ctx) => {
      // The panel below the document: with the margin (wide windows) it
      // is not shown (#1332).
      const id = await ctx.fixture({ title: "Draft", html: "<p>We ship the new version in the autumn.</p><p>Text 3<br>Text 4</p><p>Alpha</p>" });
      await withBootstrap(page, ctx, id, { commentMargin: false });
      await editor(page).locator("p").first().waitFor();
      await selectText(page, "We ship the new version in the autumn.");
      // Not by its keys: they would say that the phone has a keyboard.
      await page.locator(".tiptap.document-editor").evaluate((el) => el.dispatchEvent(new CustomEvent("comment-create")));
      await page.getByLabel("Comment on the passage", { exact: true }).fill("Does the date still work?");
      await button(page, "Send comment").click();
      await page.locator(".inline-comment-message").waitFor();
      // The first open thread brings "Text comments (1)": it opens the panel.
      const toggle = button(page, /^Text comments \(/);
      await toggle.waitFor();
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      // Wide windows show the threads and the new comment in the margin
      // next to the text (no way back, no quote); narrower ones in the panel.
      const back = button(page, "← All text comments");
      const margin = !(await back.isVisible());
      if (!margin) await back.click();
      await editor(page).locator("p").nth(1).click({ clickCount: 3 });
      await button(page, "New text comment").click();
      if (margin) await page.getByLabel("Comment on the passage", { exact: true }).last().waitFor();
      else {
        await page.locator(".inline-comment-new blockquote").waitFor();
        await page.locator(".inline-thread-link").waitFor();
      }
      // The page context has no `ctx`: pass where to scroll as an argument.
      await page.locator(".inline-comment-panel").evaluate((el, block: ScrollLogicalPosition) => el.scrollIntoView({ block }), (ctx.phone ? "start" : "center") as ScrollLogicalPosition);
    },
  },
  {
    id: "markdown-edit",
    group: "Documents & editor",
    title: "Edit as Markdown",
    covers: ["components/markdown-source.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Edit as Markdown");
      await page.getByRole("region", { name: "Markdown source" }).waitFor();
    },
  },
  {
    id: "page-review",
    group: "Documents & editor",
    title: "Owner and review",
    covers: ["components/page-review.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Owner and review …");
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    // "Remind me …" of a page (#810): the quick choices, a time of one's own.
    id: "page-reminder",
    group: "Documents & editor",
    title: "Remind me",
    covers: ["components/page-reminder.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Remind me …");
      await waitDialog(page, "Remind me …");
      await page.getByRole("dialog").last().getByRole("radio", { name: "Custom …" }).click();
    },
  },
  {
    // The shared date picker (#1137) floating below a date field: the
    // month grid with today and the picked day, the time row of a field
    // with a time, "Today" at its foot.
    id: "page-reminder-calendar",
    group: "Documents & editor",
    title: "Date picker – a custom reminder time",
    covers: ["components/date-picker.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Remind me …");
      await waitDialog(page, "Remind me …");
      await page.getByRole("dialog").last().getByRole("radio", { name: "Custom …" }).click();
      await button(page, "Open calendar: Date and time").click();
      await waitDialog(page, "Calendar for Date and time");
    },
  },
  {
    // A draft of a saved page template (#461): its bar and "Discard".
    id: "template-draft",
    group: "Documents & editor",
    title: "Template draft",
    covers: ["components/template-draft-bar.tsx"],
    steps: async (page, ctx) => {
      const source = await ctx.fixture({ html: RICH_HTML, title: "Meeting notes" });
      const template = await ctx.command({ action: "template.save", pageId: source, name: `Meeting notes ${ctx.variant.id}` });
      const draft = await ctx.command({ action: "template.draft", workspaceId: ctx.ids.workspaceId, templateId: template.id });
      await ctx.open(`#page=${draft.id}`);
      await editor(page).waitFor();
      await page.locator(".template-draft-bar").getByRole("button", { name: "Discard" }).click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    id: "page-aliases",
    group: "Documents & editor",
    title: "Aliases",
    covers: ["components/page-aliases.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await pageAction(page, "Aliases …");
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    id: "version-history",
    group: "Documents & editor",
    title: "Version history",
    path: docPath,
    steps: async (page) => {
      await pageAction(page, "Version history");
      await waitDialog(page, "Version history");
    },
  },
  {
    id: "page-menu",
    group: "Documents & editor",
    title: "Page actions menu (⋯)",
    path: docPath,
    covers: ["components/page-menu.tsx", "components/menu-switch.tsx"],
    steps: async (page) => {
      await button(page, "Page actions").click();
      await menu(page).waitFor();
    },
  },
  // While reading, the way back to writing stands where reading mode was (#2100).
  {
    id: "page-menu-reading",
    group: "Mobile-only",
    title: "Page actions menu while reading",
    devices: ["phone"],
    covers: ["components/page-menu.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Packing list", html: "<p>Tent, stove, map.</p>" });
      await ctx.open(`#page=${id}`);
      await pageAction(page, "Reading mode");
      await menu(page).waitFor({ state: "detached" });
      await button(page, "Page actions").click();
      await menu(page).getByRole("menuitem", { name: "Edit", exact: true }).waitFor();
    },
  },
  // A read-only page (#1934): what it keeps from working is greyed out.
  {
    id: "page-menu-read-only",
    group: "Documents & editor",
    title: "Page actions menu of a read-only page",
    covers: ["components/page-menu.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Rental agreement", html: "<p>Signed on both sides.</p>" });
      await ctx.command({ action: "page.update", pageId: id, patch: { locked: true } });
      await ctx.open(`#page=${id}`);
      await page.locator(".locked-notice").waitFor();
      await button(page, "Page actions").click();
      await menu(page).getByRole("menuitem", { name: /^Move to trash/ }).waitFor();
    },
  },
  // Results from a transcript (#1317, components/ai-results.tsx): tasks
  // with their target database and its properties, decisions, a record, a
  // follow-up meeting and a page – the proposal mocked, nothing written.
  {
    id: "ai-results",
    group: "Dialogs",
    title: "Results from a transcript",
    covers: ["components/ai-results.tsx", "app/ai-results.css"],
    steps: async (page, ctx) => {
      // A window as high as the dialog, down to the follow-up and the page.
      await page.setViewportSize(ctx.phone ? { width: 390, height: 3000 } : { width: 1440, height: 1500 });
      const id = await ctx.fixture({ title: "Weekly sync", html: "<p>[00:12] Ben sends the offer by Friday.</p><p>[01:23] We start in May.</p>" });
      const db = "00000000-0000-4000-8000-0000000000d1";
      const members = [
        { id: "00000000-0000-4000-8000-0000000000a1", name: "Ada Lovelace" },
        { id: "00000000-0000-4000-8000-0000000000b1", name: "Ben Becker" },
      ];
      const item = (n: number, rest: Record<string, unknown>) => ({ id: String(n).padStart(32, "0"), ...rest });
      await page.route("**/api/ai/results/propose", (route) =>
        route.fulfill({
          json: {
            source: { key: `page:${id}`, kind: "recording", title: "Weekly sync", date: "2026-11-11", pageId: id, summarized: false, pendingAssignees: false },
            items: [
              item(1, { type: "task", text: "Send the offer to the customer", assignee: members[1].id, due: "2026-11-13", source: { start: 12 } }),
              item(2, { type: "task", text: "Book a room for the workshop", assignee: null, due: null, source: { start: 95 } }),
              item(3, { type: "task", text: "Share the slides", assignee: members[0].id, due: null, source: { start: 130 }, done: true }),
              item(4, { type: "decision", text: "We start in May", reason: "The budget is approved then.", source: { start: 83 } }),
              item(5, { type: "record", text: "Call Contoso about the renewal", databaseId: db, cells: { title: "Call Contoso about the renewal", owner: members[1].id }, source: { start: 150 } }),
              item(6, { type: "followup", text: "Weekly sync", start: "2026-11-18T09:30", duration: 45, attendees: [members[1].id], source: { start: 170 } }),
              item(7, { type: "page", text: "Launch concept", markdown: "# Launch concept\n\n- Beta in October\n- Release in May" }),
            ],
            targets: { tasks: { kind: "database", databaseId: db, fields: { title: "title", assignee: "owner", due: "due" } }, decisions: { kind: "page", pageId: id } },
            remembered: { tasks: true, decisions: false },
            catalog: {
              spaces: [{ id: ctx.ids.spaceId, name: "Product" }],
              databases: [
                {
                  id: db,
                  title: "Action items",
                  fields: [
                    { id: "title", name: "Task", type: "text" },
                    { id: "owner", name: "Owner", type: "person" },
                    { id: "due", name: "Due", type: "date" },
                  ],
                },
              ],
              currentPage: { id, title: "Weekly sync" },
              records: [],
              members,
            },
            spaceId: ctx.ids.spaceId,
            types: ["task", "decision", "record", "followup", "page", "database"],
            prepared: 1,
          },
        }),
      );
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await page.evaluate((pageId) => window.dispatchEvent(new CustomEvent("flowplan:extract-results", { detail: { pageId } })), id);
      await page.locator(".ai-results-card").first().waitFor();
      await ctx.settle();
    },
  },
  {
    // The submenu "Appearance" of the page menu (design review).
    id: "page-menu-appearance",
    group: "Documents & editor",
    title: "Page actions menu: Appearance",
    path: docPath,
    devices: ["desktop"],
    covers: ["components/page-menu.tsx", "components/menu-switch.tsx"],
    steps: async (page) => {
      await button(page, "Page actions").click();
      await menu(page).getByRole("menuitem", { name: "Appearance", exact: true }).click();
      await menu(page).getByRole("menuitem", { name: "Change page icon …", exact: true }).waitFor();
    },
  },
  {
    // What is rarer, beside the first level.
    id: "page-menu-more",
    group: "Documents & editor",
    title: "Page actions menu: More",
    path: docPath,
    covers: ["components/page-menu.tsx"],
    steps: async (page) => {
      await button(page, "Page actions").click();
      await openMore(page);
      await menu(page).getByRole("menuitem", { name: "Version history", exact: true }).waitFor();
    },
  },
  {
    id: "properties",
    group: "Documents & editor",
    title: "Page tags and properties",
    covers: ["components/page-properties.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await button(page, "Property").first().click();
    },
  },
  // Several tags with their ✕, on phones in more than one line (#2099): on
  // touch screens the chips stand a little further apart. The tags are only
  // in the answers, so the other scenes' lists of tags stay as they are.
  {
    id: "properties-tags",
    group: "Documents & editor",
    title: "Page tags: several, with their remove buttons",
    covers: ["components/page-properties.tsx", "app/page-properties.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ html: RICH_HTML, title: "Open day" });
      const tags = ["Event", "Marketing", "Press release", "Q3", "Needs approval from the board", "Partners"].map((name, i) => ({
        id: `00000000-0000-4000-8000-0000002099${String(i).padStart(2, "0")}`,
        name,
        color: ["teal", "purple", "orange", "gray", "pink", "blue"][i],
        position: i,
        spaceId: null,
      }));
      await page.route(
        (url) => url.pathname === "/api/bootstrap",
        async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          json.taxonomy.tags = [...json.taxonomy.tags, ...tags];
          await route.fulfill({ response, json });
        },
      );
      await page.route(
        (url) => url.pathname === `/api/pages/${id}`,
        async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          if (json.properties) json.properties.tags = tags.map((tag) => tag.id);
          await route.fulfill({ response, json });
        },
      );
      await ctx.open(`#page=${id}`);
      await button(page, "Remove tag Partners").waitFor();
    },
  },
  // Records of a database as a page's property, and a rollup over them (#1972).
  {
    id: "properties-relation",
    group: "Documents & editor",
    title: "Page properties: linked records and a rollup",
    covers: ["components/page-properties.tsx", "components/page-property-links.tsx", "app/page-properties.css"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await pageWithRecords(ctx)}`);
      await page.locator(".page-property-links > a.relation-chip").nth(1).waitFor();
    },
  },
  {
    id: "properties-relation-picker",
    group: "Documents & editor",
    title: "Page properties: choosing the linked records",
    covers: ["components/page-property-links.tsx", "components/cell-input.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await pageWithRecords(ctx)}`);
      await page.getByRole("button", { name: "Customers: choose records", exact: true }).click();
      await dialog(page, "Customers").getByRole("checkbox").first().waitFor();
    },
  },
  // The records of such a relation below the page (#2013). A relation of its
  // own: the shared one keeps showing among the properties alone.
  {
    id: "properties-relation-sub-pages",
    group: "Documents & editor",
    title: "Below a page: linked records after its sub-pages",
    covers: ["components/page-linked-sub-pages.tsx", "components/linked-sub-pages.tsx", "components/page-chrome.tsx"],
    steps: async (page, ctx) => {
      const { customers, records } = await relationFilterExample(ctx);
      const at = { workspaceId: ctx.ids.workspaceId };
      const spaceId = (await ctx.command({ action: "space.create", ...at, name: `Workshops ${ctx.variant.id}` })).id as string;
      const relation = (await ctx.command({ action: "property.save", ...at, spaceId, name: "Attendees", type: "relation", relationPage: customers, showWithSubPages: true })).id as string;
      const id = (await ctx.command({ action: "page.create", ...at, spaceId, title: "Workshop", kind: "document" })).id as string;
      await ctx.command({ action: "page.create", ...at, spaceId, title: "Agenda", kind: "document", parentId: id });
      await ctx.command({ action: "page.properties", pageId: id, values: { [relation]: records.slice(0, 2) } });
      await ctx.open(`#page=${id}`);
      await page.locator(".linked-subpage").nth(1).waitFor();
      await page.locator(".subpages").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "property-new-rollup",
    group: "Documents & editor",
    title: "New property: a rollup",
    covers: ["components/page-properties.tsx", "components/page-property-links.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await pageWithRecords(ctx)}`);
      await button(page, "Property").first().click();
      await menu(page).getByRole("menuitem", { name: "New property …", exact: true }).click();
      const form = page.getByRole("dialog", { name: "New property", exact: true });
      await form.getByRole("radio", { name: "Rollup", exact: true }).click();
      await form.getByLabel("Rollup calculation").scrollIntoViewIfNeeded();
    },
  },
  // The radio buttons stand beside their labels, not above them.
  {
    id: "property-new",
    group: "Documents & editor",
    title: "New property",
    covers: ["components/page-properties.tsx", "app/page-properties.css"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await button(page, "Property").first().click();
      await menu(page).getByRole("menuitem", { name: "New property …", exact: true }).click();
      await page.getByRole("dialog", { name: "New property", exact: true }).waitFor();
      await ctx.settle();
    },
  },
  {
    id: "focus-mode",
    group: "Documents & editor",
    title: "Focus mode",
    covers: ["components/focus-bar.tsx"],
    devices: ["desktop"],
    path: docPath,
    steps: async (page) => {
      await editor(page).click();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill("Focus mode");
      await page.getByLabel("Search or command").press("Enter");
      await page.getByRole("region", { name: "Focus mode" }).waitFor();
    },
  },
];

const databaseScenes: Scene[] = [
  // Quieter database views (#1347): a linked view while one works in it –
  // the page's formatting toolbar rests, no "Remove" in its header.
  {
    id: "linked-database-editing",
    group: "Databases",
    title: "Linked database while working in it",
    covers: ["components/linked-database.tsx", "components/editor.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await packingDocument(ctx)}`);
      await linkedReady(page);
      await page.locator(".linked-database-header > span").first().click();
      await ctx.settle();
    },
  },
  // The same view in reading mode: filter, sort and search only – Group,
  // Properties and the view's settings are left out, not disabled.
  {
    id: "linked-database-reading",
    group: "Databases",
    title: "Linked database in reading mode",
    covers: ["components/database-toolbar.tsx", "components/database-phone.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await packingDocument(ctx)}`);
      await linkedReady(page);
      if (ctx.phone) await pageAction(page, "Reading mode");
      else {
        await button(page, "Reading mode").click();
        await button(page, "Edit").first().waitFor();
      }
      await page.locator(".linked-database[data-reading]").waitFor();
      await ctx.settle();
    },
  },
  // Reading mode with a filter of one's own (#1347): filter, sort and search
  // as plain icons beside the tabs, the filter icon highlighted, its badges
  // ("Packed: not checked") below the tabs with "Add filter".
  {
    id: "linked-database-personal-filter",
    group: "Databases",
    title: "Linked database in reading mode with a personal filter",
    covers: ["components/personal-filters.tsx", "components/linked-database.tsx"],
    steps: async (page, ctx) => {
      const { db, views } = await packingList(ctx);
      const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
      const blockId = crypto.randomUUID();
      const block = `<div data-linked-database="${blockId}" data-linked-source="${db}" data-linked-version="1" data-linked-views="${attr(JSON.stringify(views))}">Linked database</div>`;
      const doc = await ctx.fixture({ title: "Weekend hike", html: `<p>Everything for Saturday, packed the evening before.</p>${block}<p>Leave at seven.</p>` });
      await ctx.command({
        action: "view.personalFilters",
        pageId: doc,
        blockId,
        viewId: "packing",
        filters: { kind: "group", join: "and", rules: [{ kind: "condition", field: "packed", op: "unchecked", value: "" }] },
      });
      await ctx.open(`#page=${doc}`);
      await linkedReady(page);
      if (ctx.phone) await pageAction(page, "Reading mode");
      else {
        await button(page, "Reading mode").click();
        await button(page, "Edit").first().waitFor();
      }
      await page.locator(".linked-database[data-reading]").waitFor();
      if (ctx.phone) {
        await page.locator(".phone-embed-tools .phone-tool.active").click();
        await page.getByRole("menuitem", { name: /^Filter/ }).click();
      } else await page.locator(".linked-database .quiet-tool.active").click();
      await page.locator(".personal-filter-bar").waitFor();
      await ctx.settle();
    },
  },
  // Edit mode: Sort | Filters | Group, Properties and the view's settings,
  // apart by thin lines; the search at the end of the tabs' row (#1347).
  {
    id: "database-toolbar-groups",
    group: "Databases",
    title: "Database toolbar in edit mode",
    covers: ["components/database-toolbar.tsx"],
    // Phones show the view's tools as a row of their own.
    devices: ["desktop"],
    steps: async (page, ctx) => {
      const { db } = await packingList(ctx);
      await ctx.open(`#page=${db}`);
      await page.locator(".data-table tbody tr[data-row-id]").first().waitFor({ timeout: 20_000 });
      await page.locator(".database-toolbar .toolbar-divider").first().waitFor();
      await loaded(page);
      await ctx.settle();
    },
  },
  // "Check links" of a database (#1176): the results of a finished check.
  // The sites' answers are made up here; the gallery asks no website.
  {
    id: "database-link-check",
    group: "Databases",
    title: "Check links: results",
    covers: ["components/link-check.tsx", "components/database-tools.tsx", "app/link-check.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Bookmarks" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Title", type: "text" },
          { id: "url", name: "Link", type: "url" },
        ],
        views: database.views,
      });
      const results: Record<string, unknown>[] = [];
      for (const [title, value, result] of [
        ["Sourdough for beginners", "https://bread.example.com/recipes/sourdough", { state: "ok", status: 200 }],
        ["Trail map of the Harz", "http://trails.example.org/harz", { state: "redirected", status: 200, address: "https://trails.example.org/maps/harz" }],
        ["Bike repair basics", "http://bikes.example.net/repair", { state: "redirected", status: 200, address: "https://bikes.example.net/workshop/repair" }],
        ["Festival line-up", "https://festival.example.com/line-up", { state: "broken", reason: "gone", status: 404 }],
        ["Old photo blog", "https://photos.example.net/", { state: "broken", reason: "name" }],
        ["Course material", "https://campus.example.edu/course", { state: "unclear", reason: "login", status: 401 }],
        ["Router", "http://192.168.0.1/", { state: "unclear", reason: "internal" }],
      ] as const) {
        const row = (await ctx.command({ action: "row.create", pageId: db, cells: { title, url: value } })) as { id: string };
        results.push({ rowId: row.id, value, ...result });
      }
      await page.route(`**/api/pages/${db}/link-check`, (route) => route.fulfill({ json: { results, later: [] } }));
      await ctx.open(`#page=${db}`);
      await page.getByRole("button", { name: /^(More tools|Weitere Werkzeuge)$/ }).click();
      await page.getByRole("menuitem", { name: /^(Check links|Links prüfen) …$/ }).click();
      const dialog = page.locator(".link-check-dialog");
      await dialog.getByRole("button", { name: /^(Check links|Links prüfen)$/ }).click();
      await dialog.locator(".link-check-list > li").nth(6).waitFor();
      await ctx.settle();
    },
  },
  // "No border": the header, tabs and toolbar stay, only the frame goes.
  {
    id: "linked-database-borderless",
    group: "Databases",
    title: "Linked database without a border",
    covers: ["components/database-phone-embed.tsx", "app/database-phone.css"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await packingDocument(ctx, ' data-linked-border="none"')}`);
      await linkedReady(page);
      await page.locator(".linked-database.borderless").waitFor();
    },
  },
  // On phones its tools are one row beside the tabs (#2063): sort, filter,
  // group and properties are behind "View", import and export in the "…".
  {
    id: "phone-linked-database-view",
    group: "Mobile-only",
    title: "Linked database: the View menu",
    devices: ["phone"],
    covers: ["components/database-phone-embed.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await packingDocument(ctx)}`);
      await linkedReady(page);
      await page.locator(".phone-embed-tools").getByRole("button", { name: /^View/ }).click();
      await page.getByRole("menuitem", { name: "View and properties", exact: true }).waitFor();
      await ctx.settle();
    },
  },
  {
    id: "phone-linked-database-properties",
    group: "Mobile-only",
    title: "Linked database: visible properties",
    devices: ["phone"],
    covers: ["components/database-phone.tsx", "components/database-toolbar.tsx", "app/database-phone.css"],
    steps: async (page, ctx) => {
      await ctx.open(`#page=${await packingDocument(ctx)}`);
      await linkedReady(page);
      await page.locator(".phone-embed-tools").getByRole("button", { name: /^View/ }).click();
      await page.getByRole("menuitem", { name: /^Properties/ }).click();
      await waitDialog(page, "Visible properties");
    },
  },
  // A grouped table with one group selected: the group's checkbox in the
  // selection column below "select all", the packed count without the
  // column's name, and the counts once, in the footer.
  {
    id: "database-group-totals",
    group: "Databases",
    title: "Grouped table: totals and selection",
    covers: ["components/database-view.tsx", "components/virtual-rows.tsx", "components/sticky-table-head.ts"],
    // Phones open a database as cards.
    devices: ["desktop"],
    steps: async (page, ctx) => {
      const { db } = await packingList(ctx);
      await ctx.open(`#page=${db}`);
      await page.locator(".data-table tbody tr[data-row-id]").first().waitFor({ timeout: 20_000 });
      await loaded(page);
      const group = page.getByRole("checkbox", { name: "Select group Clothes", exact: true });
      if (await group.isVisible()) await group.check();
      await ctx.settle();
    },
  },
  // Scrolled down with a record selected: the selection's bar above the
  // header row (#1829).
  {
    id: "database-selection-bar",
    group: "Databases",
    title: "Selected records while scrolling",
    covers: ["components/sticky-table-head.ts"],
    devices: ["desktop"],
    steps: async (page, ctx) => {
      const { db } = await packingList(ctx);
      await page.setViewportSize({ width: 1440, height: 620 });
      await ctx.open(`#page=${db}`);
      const row = page.locator(".data-table tbody tr[data-row-id]").first();
      await row.waitFor({ timeout: 20_000 });
      await loaded(page);
      await row.getByRole("checkbox").first().check();
      await page.locator(".bulk-toolbar").waitFor();
      await page.evaluate(() => document.querySelector(".main-scroll")?.scrollTo(0, 420));
      await ctx.settle();
    },
  },
  // A board of a database with more records than one answer carries: its
  // shape, and how many of the records have come (the second part never does).
  {
    id: "database-records-loading",
    group: "Databases",
    title: "Large database: the records are loading",
    covers: ["components/records-loading.tsx", "components/row-window.ts", "components/upload-bar.tsx"],
    steps: async (page, ctx) => {
      const { db } = await packingList(ctx, { type: "board" });
      const total = 32_000;
      await page.route((url) => url.pathname === `/api/pages/${db}`, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), rows: [], rowsPaged: { total } } });
      });
      await page.route((url) => url.pathname === `/api/pages/${db}/rows`, async (route) => {
        if (new URL(route.request().url()).searchParams.has("after")) return;
        const rows = Array.from({ length: 10_000 }, (_, i) => ({ id: `row-${i}`, version: 1, position: i, cells: {} }));
        await route.fulfill({ json: { total, offset: 0, rows, cursor: "1.gallery", next: "9999~row-9999" } });
      });
      await ctx.open(`#page=${db}`);
      // The line shows after a moment.
      await page.locator(".records-loading").filter({ hasText: /10,000|10\.000/ }).waitFor();
    },
  },
  // A grouped gallery (#1438): each group a header with its option's chip,
  // the count and the packed total above its cards; one group is folded.
  {
    id: "database-gallery-grouped",
    group: "Databases",
    title: "Grouped gallery",
    covers: ["components/database-view.tsx", "components/database-toolbar.tsx", "lib/database-groups.ts", "components/card-check.tsx", "lib/card-fields.ts"],
    steps: async (page, ctx) => {
      const { db } = await packingList(ctx, {
        type: "gallery",
        gallery: { cover: "none", fit: "cover", size: "small" },
        groupSettings: { hideEmpty: true, sort: "manual", collapsed: ['"Documents"'] },
      });
      await ctx.open(`#page=${db}`);
      await page.locator(".database-gallery-group .record-card").first().waitFor({ timeout: 20_000 });
      await loaded(page);
      await ctx.settle();
    },
  },
  // "Table style: Minimal" (#1347): no frame, no column lines, no shaded
  // header or group rows, a light line between the rows. On desktop the
  // pointer rests on the view's tabs, so "Collapse all groups" and "Expand all
  // groups" show on the tab row; phones (a linked view, as a database opens
  // as cards there) always show them.
  {
    id: "database-table-minimal",
    group: "Databases",
    title: "Grouped table in the minimal style",
    covers: ["components/database-view.tsx"],
    steps: async (page, ctx) => {
      if (ctx.phone) {
        await ctx.open(`#page=${await packingDocument(ctx, "", { tableStyle: "minimal" })}`);
        await linkedReady(page);
      } else {
        const { db } = await packingList(ctx, { tableStyle: "minimal" });
        await ctx.open(`#page=${db}`);
        await page.locator(".data-table tbody tr[data-row-id]").first().waitFor({ timeout: 20_000 });
        await loaded(page);
        await page.locator(".database-tab-row").first().hover({ position: { x: 4, y: 4 } });
      }
      await page.locator(".data-table.table-minimal").first().waitFor();
      await ctx.settle();
    },
  },
  // The choice in "Configure view": Classic and Minimal as cards, each with
  // a small sketch of the table.
  {
    id: "database-table-style-picker",
    group: "Databases",
    title: "Table style in the view settings",
    covers: ["components/database-view.tsx"],
    steps: async (page, ctx) => {
      const { db } = await packingList(ctx, { tableStyle: "minimal" });
      await ctx.open(`#page=${db}`);
      await loaded(page);
      await page.getByTitle("View and properties", { exact: true }).first().click();
      await waitDialog(page, "Configure view");
      const styles = dialog(page, "Configure view").getByRole("radiogroup", { name: "Table style", exact: true });
      await styles.scrollIntoViewIfNeeded();
      await ctx.settle();
    },
  },
  ...(
    [
      ["board", "Board"],
      ["calendar", "Calendar"],
      ["timeline", "Timeline"],
      ["gallery", "Gallery"],
      ["list", "List"],
      ["chart", "Chart"],
      ["feed", "Feed"],
      ["checklist", "Checklist"],
      // The form designer – the docs' page on forms shows it (flowplan-docs#914).
      ["form", "Form"],
    ] as const
  ).map(
    ([id, name]): Scene => ({
      id: `database-${id}`,
      group: "Databases",
      title: `View: ${name}`,
      // What cards and list lines show (#1823, #1825).
      ...(id === "list" || id === "gallery" ? { covers: ["lib/card-fields.ts"] } : {}),
      ...(id === "feed" || id === "checklist" ? { covers: [`components/database-${id}.tsx`] } : {}),
      path: dbPath,
      steps: async (page) => {
        await openView(page, name);
      },
    }),
  ),
  // A feed in two columns (#2073), and a list whose order puts a property
  // before the title (#2074): a database of the scene's own.
  ...(
    [
      ["feed", "database-feed-columns", "Feed in two columns", ["components/database-feed.tsx", "lib/database-feed.ts"]],
      ["list", "database-list-before-title", "List with a property before the title", ["lib/card-fields.ts"]],
    ] as const
  ).map(
    ([view, id, title, covers]): Scene => ({
      id,
      group: "Databases",
      title,
      covers: [...covers],
      steps: async (page, ctx) => {
        const db = await ctx.fixture({ kind: "database", title: "Travel notes" });
        const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
        await ctx.command({
          action: "database.update",
          pageId: db,
          version: database.version,
          fields: [
            { id: "title", name: "Name", type: "text" },
            { id: "kind", name: "Kind", type: "select", options: ["City", "Coast", "Mountains"] },
            { id: "days", name: "Days", type: "number" },
          ],
          views: [
            view === "feed"
              ? { id: "feed", name: "Feed", type: "feed", filters: [], sorts: [], feed: { content: "full", showAuthor: true, showDate: false, showComments: true, columns: 2 } }
              : { id: "list", name: "List", type: "list", filters: [], sorts: [], fieldOrder: ["kind", "title", "days"] },
          ],
        });
        const notes = [
          ["Lisbon", "City", 4, "<p>Trams, tiles and the river at sunset.</p>"],
          ["Dolomites", "Mountains", 6, "<h3>Huts</h3><p>Book early: the huts fill up in July.</p><ul><li><p>Tre Cime loop</p></li><li><p>Seceda ridge</p></li><li><p>Lake Braies at dawn</p></li></ul>"],
          ["Brittany", "Coast", 5, "<p>Walk the customs path, and check the tides first.</p>"],
          ["Vienna", "City", 3, "<p>Coffee houses in the rain, museums in the evening.</p>"],
        ] as const;
        await ctx.command({ action: "rows.import", pageId: db, rows: notes.map(([name, kind, days]) => ({ title: name, kind, days })), documents: notes.map((n) => n[3]) });
        await ctx.open(`#page=${db}`);
        await page.locator(view === "feed" ? ".feed-entry" : ".record-list-item").nth(3).waitFor();
      },
    }),
  ),
  // The QR code of the form's link (#415): the seeded form is enabled.
  {
    id: "database-form-qr",
    group: "Databases",
    title: "Form QR code",
    covers: ["components/form-qr.tsx"],
    path: dbPath,
    steps: async (page) => {
      await openView(page, "Form");
      await button(page, "QR code").click();
      await waitDialog(page, "Form QR code");
    },
  },
  // A survey's settings with the way back to an ordinary form (#1740).
  {
    id: "survey-settings",
    group: "Databases",
    title: "Survey builder – settings, turn back into a form",
    covers: ["components/survey-builder.tsx", "components/database-form.tsx"],
    steps: async (page, ctx) => {
      const id = (await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, title: "Team survey", kind: "database", starterTemplate: "survey" })).id as string;
      await ctx.open(`#page=${id}`);
      await button(page, "Edit survey").click();
      await waitDialog(page, "Build survey");
      await dialog(page, "Build survey").getByRole("tab", { name: "Settings" }).click();
      await dialog(page, "Build survey").locator(".survey-to-form").scrollIntoViewIfNeeded();
    },
  },
  // A public survey: a required slider without an answer looks unanswered (#2025).
  {
    id: "public-survey",
    group: "Public",
    title: "Survey – a slider without an answer, a ranking",
    covers: ["components/survey-runner.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Team survey" });
      const read = async () => (await ctx.api.get(`/api/pages/${db}`)).json();
      const { database } = await read();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "mood", name: "Mood", type: "number" },
          { id: "order", name: "Order", type: "multiselect", options: ["Workshop", "Hike", "Dinner"] },
        ],
        views: database.views,
      });
      const items = [
        { kind: "question", id: "q1", type: "slider", field: "mood", title: "How happy are you with the last month?", required: true },
        { kind: "question", id: "q2", type: "ranking", field: "order", title: "What should come first?" },
      ];
      await ctx.command({ action: "form.update", pageId: db, enabled: true, internal: false, anonymous: true, config: { title: "Team survey", survey: { enabled: true, items } } });
      await ctx.open(`/forms/${(await read()).form.token}`);
      await page.getByRole("slider").waitFor();
    },
  },
  // A survey as people see it: 0 to 10 in one row, on phones in two (#2029).
  {
    id: "survey-preview",
    group: "Databases",
    title: "Survey builder – preview",
    covers: ["components/survey-runner.tsx"],
    steps: async (page, ctx) => {
      const id = (await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, title: "Team survey", kind: "database", starterTemplate: "survey" })).id as string;
      await ctx.open(`#page=${id}`);
      await button(page, "Edit survey").click();
      await waitDialog(page, "Build survey");
      const builder = dialog(page, "Build survey");
      await builder.getByRole("tab", { name: "Preview" }).click();
      await builder.getByRole("button", { name: "Start", exact: true }).click();
      await builder.locator(".survey-scale").first().waitFor();
    },
  },
  {
    id: "survey-results",
    group: "Databases",
    title: "Survey builder – results",
    covers: ["components/survey-results.tsx"],
    steps: async (page, ctx) => {
      const id = (await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, title: "Team survey", kind: "database", starterTemplate: "survey" })).id as string;
      const { database } = await (await ctx.api.get(`/api/pages/${id}`)).json();
      const field = (type: string) => (database.fields as { id: string; type: string }[]).findLast((f) => f.type === type)!.id;
      for (const [score, use, why] of [[10, ["Documents", "Databases"], ""], [8, ["Databases"], ""], [5, ["Journal"], "More templates"]] as const)
        await ctx.command({ action: "row.create", pageId: id, cells: { [field("number")]: score, [field("multiselect")]: use, [field("text")]: why } });
      await ctx.open(`#page=${id}`);
      await button(page, "Edit survey").click();
      await waitDialog(page, "Build survey");
      const builder = dialog(page, "Build survey");
      await builder.getByRole("tab", { name: "Results" }).click();
      await builder.locator(".result-hero").first().waitFor();
    },
  },
  // The form designer: "Formatting and pictures" of a long text question
  // and where its answer goes (#1269).
  {
    id: "database-form-rich-text-design",
    group: "Databases",
    title: "Form designer – formatting and pictures",
    covers: ["components/database-form.tsx"],
    steps: async (page, ctx) => {
      const { db } = await richTextForm(ctx);
      await ctx.open(`#page=${db}`);
      await openView(page, "Form");
      await button(page, "Design form").click();
      await waitDialog(page, "Design form");
      await dialog(page, "Design form").locator(".form-rich-design").first().scrollIntoViewIfNeeded();
    },
  },
  // QR codes of pages and records, the label sheet of a database (#448).
  {
    id: "page-qr",
    group: "Documents & editor",
    title: "Page QR code",
    covers: ["components/form-qr.tsx"],
    path: docPath,
    steps: async (page) => {
      await pageAction(page, "QR code");
      await waitDialog(page, "Page QR code");
    },
  },
  {
    id: "database-qr-labels",
    group: "Databases",
    title: "Print QR labels",
    covers: ["components/qr-labels.tsx"],
    path: dbPath,
    steps: async (page) => {
      await button(page, "Export").click();
      await menu(page).getByRole("menuitem", { name: "Print QR labels …", exact: true }).click();
      await waitDialog(page, "Print QR labels");
    },
  },
  // A database's PDF templates (#1206): list, Typst source, preview.
  {
    id: "database-pdf-templates",
    group: "Databases",
    title: "PDF templates",
    covers: ["components/pdf-template-editor.tsx"],
    path: dbPath,
    steps: async (page) => {
      await button(page, "Export").click();
      await menu(page).getByRole("menuitem", { name: "PDF templates …", exact: true }).click();
      await waitDialog(page, "PDF templates");
      // The preview of the starter template with sample data.
      await page.locator(".pdf-template-page").first().waitFor({ timeout: 20_000 }).catch(() => {});
    },
  },
  // "Download PDF" of a view's records with the template choice (#1205, #1206).
  {
    id: "database-pdf-download",
    group: "Databases",
    title: "Download PDF (view)",
    path: dbPath,
    steps: async (page) => {
      await button(page, "Export").click();
      await menu(page).getByRole("menuitem", { name: "PDF (current view)", exact: true }).click();
      await waitDialog(page, "Download PDF");
    },
  },
  // The chart view's settings in two groups, Data and Appearance.
  {
    id: "database-chart-settings",
    group: "Databases",
    title: "Configure chart",
    covers: ["components/database-chart.tsx"],
    path: dbPath,
    steps: async (page) => {
      await openView(page, "Chart");
      await button(page, "Configure chart").first().click();
      await waitDialog(page, "Configure chart");
    },
  },
  // An .xlsx with several sheets into a database (#779): which sheet? Only
  // the picker – nothing is imported.
  {
    id: "database-import-excel",
    group: "Databases",
    title: "Import Excel: choose a sheet",
    covers: ["components/sheet-records-import.tsx"],
    path: dbPath,
    steps: async (page) => {
      await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({
        name: "Budget 2026.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: await excelWorkbook({
          Expenses: [["Name", "Amount"], ["Rent", "950"], ["Power", "52.5"]],
          Income: [["Name", "Amount"], ["Salary", "3200"]],
          Notes: [["Checked in November"]],
        }),
      });
      await dialog(page, "Import Excel").getByRole("group", { name: "Which sheet?" }).waitFor({ timeout: 15_000 });
    },
  },
  // A CSV whose columns the database does not have (#779): where each
  // column goes – a property, a new one, the records' content (#1096) or
  // nowhere. Nothing is imported.
  {
    id: "database-import-mapping",
    group: "Databases",
    title: "Import: match the columns",
    covers: ["components/import-mapping.tsx"],
    path: dbPath,
    steps: async (page) => {
      await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({
        name: "Expenses.csv",
        mimeType: "text/csv",
        buffer: Buffer.from('Item,Amount,Paid on,Done,Receipt,Content\nRent,950,2026-11-02,yes,https://example.org/rent,"Paid by transfer\nReceipt in the folder"\nPower,52.5,2026-11-05,no,,\n'),
      });
      await dialog(page, "Match the columns").getByRole("button", { name: "Import" }).waitFor({ timeout: 15_000 });
    },
  },
  // Values a number, date or checkbox property cannot hold: named before
  // anything is imported.
  {
    id: "database-import-unread-values",
    group: "Databases",
    title: "Import: values that can't be read",
    covers: ["components/import-mapping.tsx", "lib/import-unread.ts"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "database", title: "Expenses" });
      const { database } = await (await ctx.api.get(`/api/pages/${id}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: id,
        version: database.version,
        fields: [
          { id: "title", name: "Item", type: "text" },
          { id: "amount", name: "Amount", type: "number" },
          { id: "paid", name: "Paid on", type: "date" },
        ],
        views: database.views,
      });
      await ctx.open(`#page=${id}`);
      await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({
        name: "Expenses.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Item,Amount,Paid on\nRent,950,2026-11-02\nPower,on request,2026-11-05\nWater,38,2026-02-30\nInternet,see invoice,2026-11-09\n"),
      });
      await dialog(page, "Values that can't be read").getByRole("button", { name: "Import without these values" }).waitFor({ timeout: 15_000 });
    },
  },
  // The same file after an import that broke off (#2081): only the rest, or
  // everything again? The server's answers are made up, nothing is imported.
  {
    id: "database-import-again",
    group: "Databases",
    title: "Import: only the rest, or everything again",
    covers: ["components/import-again.ts", "components/confirm-dialog.tsx", "components/import-mapping.tsx"],
    path: dbPath,
    steps: async (page) => {
      let batches = 0;
      await page.route("**/api/command", async (route) => {
        if (!route.request().postData()?.includes('"rows.import"')) return route.fallback();
        if (++batches === 1) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ imported: 5000 }) });
        return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The server failed." }) });
      });
      const text = `Item,Amount\n${Array.from({ length: 5003 }, (_, i) => `Item ${i + 1},${i + 1}`).join("\n")}\n`;
      const choose = async () => {
        await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({ name: "Expenses.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
        await dialog(page, "Match the columns").getByRole("button", { name: "Import" }).click({ timeout: 15_000 });
      };
      await choose();
      await page.getByText("Import stopped: 5,000 of 5,003 records were imported.").first().waitFor({ timeout: 30_000 });
      await choose();
      await page.getByRole("button", { name: "Only the rest" }).waitFor({ timeout: 15_000 });
    },
  },
  // Into a database with records (#1175): update existing ones by a key
  // column, with the preview of what is updated, added and skipped.
  {
    id: "database-import-update-by-key",
    group: "Databases",
    title: "Import: update by a key column",
    covers: ["components/import-mapping.tsx"],
    path: dbPath,
    steps: async (page) => {
      await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({
        name: "Expenses.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Item,Amount,Paid on\nRent,950,2026-11-02\nPower,52.5,2026-11-05\nRent,900,2026-12-02\n"),
      });
      const mapping = dialog(page, "Match the columns");
      await mapping.getByRole("radio", { name: "Update existing ones (by a key column)" }).check({ timeout: 15_000 });
      await mapping.getByText(/ updated · /).waitFor({ timeout: 15_000 });
    },
  },
  // A relation column linked by another property of the related database
  // (#1268): the tickets' "Requester" by the contacts' e-mail addresses,
  // with the preview of the values that find no contact.
  {
    id: "database-import-relation-match",
    group: "Databases",
    title: "Import: link a relation by e-mail",
    covers: ["components/import-mapping.tsx"],
    path: (c) => `#page=${c.ids.ticketsId}`,
    steps: async (page) => {
      await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({
        name: "Old tickets.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          'Title,Requester\nPrinter jams on floor 2,Jane.Doe@example.org\nVPN drops at night,"max.miller@example.org, ada.byron@example.org"\nNew laptop,former.colleague@example.org\n',
        ),
      });
      const mapping = dialog(page, "Match the columns");
      await mapping.getByLabel("Link by (column “Requester”)").selectOption({ label: "E-mail" }, { timeout: 15_000 });
      await mapping.getByText("3 values found").waitFor({ timeout: 15_000 });
      await mapping.getByText(/^Not found \(1, left empty\)/).scrollIntoViewIfNeeded();
    },
  },
  // Duplicates of a contacts database (#1444): two records of one person
  // (same e-mail, similar name) side by side, the value to keep per property.
  {
    id: "contacts-duplicates",
    group: "Databases",
    title: "Contacts: find and merge duplicates",
    covers: ["components/contact-duplicates.tsx", "components/contacts.tsx", "app/contacts.css"],
    steps: async (page, ctx) => {
      const { id } = await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, parentId: ctx.ids.sandboxId, kind: "database", databaseKind: "contacts", title: "Customers" });
      for (const cells of [
        { firstName: "Anna", lastName: "Schmidt", email: "anna@example.org", city: "Cologne" },
        { firstName: "Anna", lastName: "Schmitt", email: "Anna@example.org", company: "Schmidt & Co", phone: "+49 221 123456" },
        { firstName: "Ben", lastName: "Okafor", email: "ben@example.org" },
      ])
        await ctx.command({ action: "row.create", pageId: id, cells });
      await ctx.open(`#page=${id}`);
      await page.getByTitle("Contacts: import, export, sync", { exact: true }).filter({ visible: true }).first().click();
      await page.getByRole("menuitem", { name: "Find duplicates …" }).click();
      await dialog(page, "Find duplicates").getByRole("button", { name: "Merge" }).waitFor({ timeout: 15_000 });
    },
  },
  // The CardDAV address book (#1444): which properties the phone gets.
  {
    id: "contacts-carddav",
    group: "Databases",
    title: "Contacts: subscribe as address book (CardDAV)",
    covers: ["components/contacts.tsx", "app/contacts.css"],
    steps: async (page, ctx) => {
      const { id } = await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, parentId: ctx.ids.sandboxId, kind: "database", databaseKind: "contacts", title: "Address book" });
      await ctx.open(`#page=${id}`);
      await page.getByTitle("Contacts: import, export, sync", { exact: true }).filter({ visible: true }).first().click();
      await page.getByRole("menuitem", { name: "Subscribe as address book (CardDAV) …" }).click();
      await dialog(page, "Subscribe as address book").getByRole("checkbox", { name: "Notes" }).uncheck();
    },
  },
  {
    id: "database-view-settings",
    group: "Databases",
    title: "View settings",
    covers: ["components/database-view.tsx", "lib/view-type.ts"],
    path: dbPath,
    steps: async (page) => {
      await page.getByTitle("View and properties", { exact: true }).click();
      await waitDialog(page, "Configure view");
    },
  },
  {
    id: "database-filter",
    group: "Databases",
    title: "Filter menu",
    path: dbPath,
    steps: async (page) => {
      await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
    },
  },
  {
    // Overdue and planned soon (#1863): dates compared with moving values.
    id: "database-filter-moving-date",
    group: "Databases",
    title: "Filter with moving dates",
    covers: ["components/moving-date.tsx", "app/moving-date.css", "lib/moving-dates.ts", "components/database-filter-editor.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Planned work" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      const rule = (op: string, value: string) => ({ kind: "condition", field: "planned", op, value, timeZone: "Europe/Berlin" });
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Task", type: "text" },
          { id: "planned", name: "Planned", type: "date" },
        ],
        views: [{ id: "table", name: "To reschedule", type: "table", filters: [], sorts: [], default: true, filterGroup: { kind: "group", join: "and", rules: [rule("before", "@today"), rule("on_or_after", "@today-90"), rule("neq", "2026-01-01")] } }],
      });
      await ctx.open(`#page=${db}`);
      await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
      await page.getByLabel("Filter value: fixed or moving", { exact: true }).first().waitFor();
    },
  },
  {
    // What is no number is said below the field.
    id: "database-filter-not-a-number",
    group: "Databases",
    title: "Filter: not a number",
    covers: ["components/number-text-input.tsx", "components/database-filter-editor.tsx", "components/database-toolbar.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Quotes" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Quote", type: "text" },
          { id: "price", name: "Price", type: "number" },
        ],
        views: [{ id: "table", name: "All", type: "table", filters: [], sorts: [], default: true, filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "price", op: "gt", value: "100" }] } }],
      });
      await ctx.open(`#page=${db}`);
      await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
      await page.getByLabel("Filter value", { exact: true }).first().fill("a lot");
      await page.locator(".field-error").first().waitFor();
    },
  },
  {
    // The arrow beside "New" (on phones the row in quick add): the record
    // templates, one of them this view's default (#2004).
    id: "database-new-from-template",
    group: "Databases",
    title: "New from a record template",
    covers: ["components/record-template-menu.tsx", "app/record-template-menu.css", "lib/view-template.ts", "components/database-view.tsx", "components/database-phone.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Support requests" });
      const ids: string[] = [];
      for (const name of ["Bug report", "Feature request", "Question", "Outage", "Access request", "Onboarding", "Refund", "Security report"]) {
        const row = (await ctx.command({ action: "row.create", pageId: db, cells: { title: name } })) as { id: string };
        ids.push(((await ctx.command({ action: "row.template.save", pageId: db, rowId: row.id, name })) as { id: string }).id);
      }
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({ action: "database.update", pageId: db, version: database.version, fields: database.fields, views: database.views.map((v: object) => ({ ...v, template: ids[1] })) });
      await ctx.open(`#page=${db}`);
      if (ctx.phone) {
        await page.locator(".mobile-tab-bar").getByRole("button", { name: "New record", exact: true }).tap();
        await page.getByRole("button", { name: /^Template/ }).tap();
      } else await page.getByRole("button", { name: "New from a template", exact: true }).first().click();
      await page.getByText("This view's default", { exact: true }).waitFor();
    },
  },
  {
    // A rollup that shows linked records: its filter offers them (#2003).
    id: "database-filter-rollup",
    group: "Databases",
    title: "Filter by a rollup of records",
    covers: ["lib/rollup-records.ts", "components/database-filter-editor.tsx", "components/database-toolbar.tsx"],
    steps: async (page, ctx) => {
      const make = async (title: string, more: Record<string, unknown>[], rule?: Record<string, unknown>) => {
        const db = await ctx.fixture({ kind: "database", title });
        const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
        const filterGroup = { kind: "group", join: "and", rules: rule ? [{ kind: "condition", ...rule }] : [] };
        await ctx.command({ action: "database.update", pageId: db, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, ...more], views: [{ id: "table", name: "All", type: "table", filters: [], sorts: [], default: true, filterGroup }] });
        return db;
      };
      const add = async (pageId: string, cells: Record<string, unknown>) => (await ctx.command({ action: "row.create", pageId, cells })) as { id: string };
      const customers = await make("Customers", []);
      const harbour = await add(customers, { title: "Harbour Coffee" }), nordlight = await add(customers, { title: "Nordlight Studio" });
      const projects = await make("Projects", [{ id: "customer", name: "Customer", type: "relation", relationPage: customers }]);
      const website = await add(projects, { title: "Website", customer: [harbour.id] }), brand = await add(projects, { title: "Brand refresh", customer: [nordlight.id] });
      const invoices = await make(
        "Invoices",
        [
          { id: "project", name: "Project", type: "relation", relationPage: projects },
          { id: "customer", name: "Customer", type: "rollup", relationField: "project", rollupField: "customer", aggregate: "show_unique" },
        ],
        { field: "customer", op: "any_of", value: "", values: [harbour.id] },
      );
      await add(invoices, { title: "Invoice 12", project: [website.id] });
      await add(invoices, { title: "Invoice 13", project: [brand.id] });
      await ctx.open(`#page=${invoices}`);
      await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
      await page.getByRole("checkbox", { name: "Harbour Coffee" }).waitFor();
    },
  },
  {
    id: "database-filter-advanced",
    group: "Databases",
    title: "Advanced filter",
    covers: ["components/database-filter-editor.tsx"],
    steps: async (page, ctx) => {
      if (ctx.phone) {
        // Phones offer it where a view's conditions are nested.
        const db = await ctx.fixture({ kind: "database", title: "Release plan" });
        const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
        const condition = (value: string) => ({ kind: "condition", field: "title", op: "contains", value });
        const filterGroup = { kind: "group", join: "and", rules: [condition("release"), { kind: "group", join: "or", rules: [condition("notes"), condition("plan")] }] };
        await ctx.command({ action: "database.update", pageId: db, version: database.version, fields: database.fields, views: database.views.map((v: object) => ({ ...v, filters: [], filterGroup })) });
        await ctx.open(`#page=${db}`);
      } else await ctx.open(dbPath(ctx));
      await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
      await button(page, "Advanced …").first().click();
      await waitDialog(page, "Edit filters");
    },
  },
  {
    id: "database-sort",
    group: "Databases",
    title: "Sort menu",
    path: dbPath,
    steps: async (page) => {
      await page.getByRole("button", { name: /^Sort/ }).first().click();
    },
  },
  {
    id: "database-group",
    group: "Databases",
    title: "Group menu",
    path: dbPath,
    steps: async (page) => {
      await page.getByRole("button", { name: /^Group/ }).first().click();
    },
  },
  {
    id: "database-properties-menu",
    group: "Databases",
    title: "Visible properties menu",
    path: dbPath,
    // Phones have these in "View and properties" (#992).
    devices: ["desktop"],
    steps: async (page) => {
      await page.getByRole("button", { name: /^Properties/ }).first().click();
    },
  },
  {
    id: "database-property-settings",
    group: "Databases",
    title: "Property settings (select)",
    path: dbPath,
    devices: ["desktop"],
    covers: ["app/option-colors.css"],
    steps: async (page) => {
      await page.locator(".data-table th").getByRole("button", { name: "Status" }).click();
      await waitDialog(page, "Edit property");
    },
  },
  // A formula with the format "Date" (#1385): the table shows its result
  // like a date property, the property dialog offers "Date", and a
  // calendar places its records by it (read-only).
  {
    id: "database-formula-date-table",
    group: "Databases",
    title: "Formula with the Date format – table",
    covers: ["components/database-view.tsx", "lib/field-format.ts"],
    steps: async (page, ctx) => {
      const db = await formulaDateExample(ctx);
      await ctx.open(`#page=${db}`);
      if (ctx.phone) await button(page, "Show as a table").click();
      await page.locator(".data-table .date-cell").first().waitFor();
    },
  },
  {
    id: "database-formula-date-format",
    group: "Databases",
    title: "Property settings (formula with the Date format)",
    devices: ["desktop"],
    covers: ["components/database-view.tsx", "lib/field-format.ts", "components/formula-editor.tsx"],
    steps: async (page, ctx) => {
      const db = await formulaDateExample(ctx);
      await ctx.open(`#page=${db}`);
      await page.locator(".data-table th").getByRole("button", { name: "Next birthday" }).click();
      await waitDialog(page, "Edit property");
    },
  },
  // A text property becoming a select (#1410): the dialog shows the
  // records' values as options before saving.
  {
    id: "database-text-to-select",
    group: "Databases",
    title: "Property settings – text becomes a select",
    devices: ["desktop"],
    covers: ["components/database-view.tsx", "components/field-default-editor.tsx", "lib/select-conversion.ts"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Orders" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Order", type: "text" },
          { id: "status", name: "Status", type: "text" },
        ],
        views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true }],
      });
      for (const [title, status] of [["Paper", "Ordered"], ["Toner", "Delivered"], ["Chairs", "requested"], ["Desk", "Requested"], ["Lamp", "Cancelled"]])
        await ctx.command({ action: "row.create", pageId: db, cells: { title, status } });
      await ctx.open(`#page=${db}`);
      await page.locator(".data-table th").getByRole("button", { name: "Status" }).click();
      await waitDialog(page, "Edit property");
      await page.getByRole("combobox", { name: "Property type" }).selectOption("select");
      await page.getByText("The records' current values become options").waitFor();
    },
  },
  // People turned into text: the names stay, the link goes – said before.
  {
    id: "database-person-to-text",
    group: "Databases",
    title: "Property settings – a person property becomes text",
    devices: ["desktop"],
    covers: ["components/database-view.tsx", "components/confirm-dialog.tsx", "lib/type-conversion.ts"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Handover" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Task", type: "text" },
          { id: "owner", name: "Owner", type: "person" },
        ],
        views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true }],
      });
      await ctx.open(`#page=${db}`);
      await page.locator(".data-table th").getByRole("button", { name: "Owner" }).click();
      await waitDialog(page, "Edit property");
      await page.getByRole("combobox", { name: "Property type" }).selectOption("text");
      await dialog(page, "Edit property").getByRole("button", { name: "Save" }).click();
      await page.getByRole("alertdialog").waitFor();
    },
  },
  // Somebody else changed the value while it was typed: which one counts.
  {
    id: "database-which-value",
    group: "Databases",
    title: "Which value counts? (changed by somebody else meanwhile)",
    covers: ["components/confirm-dialog.tsx", "app/confirm-dialog.css", "components/cell-input.tsx", "lib/row-patch.ts"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Orders" });
      const { id: rowId } = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Paper" } });
      const read = async () => (await (await ctx.api.get(`/api/pages/${db}`)).json()).rows[0] as { version: number };
      await ctx.open(`#page=${db}&row=${rowId}&full=1`);
      const title = page.getByRole("textbox", { name: "Record title" });
      await title.fill("Paper, 500 sheets");
      await ctx.command({ action: "row.update", pageId: db, rowId, version: (await read()).version, cells: { title: "Paper A4" } });
      await title.blur();
      await page.getByRole("alertdialog").waitFor();
    },
  },
  // A number typed with a decimal comma in a public form (#1411) and one
  // that is no number: marked, with its message.
  {
    id: "form-public-number",
    group: "Public",
    title: "Form (public) – numbers with a decimal comma",
    signedOut: true,
    covers: ["components/cell-input.tsx", "components/number-text-input.tsx", "components/form-questions.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Expenses" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "What for", type: "text" },
          { id: "amount", name: "Amount", type: "number" },
          { id: "km", name: "Kilometres", type: "number" },
        ],
        views: database.views.some((v: { type: string }) => v.type === "form")
          ? database.views
          : [...database.views, { id: "form", name: "Form", type: "form", filters: [], sorts: [] }],
      });
      await ctx.command({ action: "form.update", pageId: db, enabled: true, internal: false, anonymous: true, config: { title: "Submit an expense" } });
      const token = (await (await ctx.api.get(`/api/pages/${db}`)).json()).form.token as string;
      await ctx.open(`/forms/${token}`);
      await page.getByRole("textbox", { name: "What for" }).fill("Train to Hamburg");
      await page.getByRole("textbox", { name: "Amount" }).fill("199,99");
      await page.getByRole("textbox", { name: "Kilometres" }).fill("12 km?");
      await page.locator(".number-input-error").waitFor();
    },
  },
  // A relation's picker offers to create the record that is missing (#1517),
  // below a partial match.
  {
    id: "record-relation-create",
    group: "Databases",
    title: "Relation picker – create a missing record",
    covers: ["components/cell-input.tsx", "lib/relation-search.ts"],
    steps: async (page, ctx) => {
      const customers = await ctx.fixture({ kind: "database", title: "Customers" });
      for (const title of ["Example Foundation", "Northwind", "Acme"]) await ctx.command({ action: "row.create", pageId: customers, cells: { title } });
      const orders = await ctx.fixture({ kind: "database", title: "Orders" });
      const { database } = await (await ctx.api.get(`/api/pages/${orders}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: orders,
        version: database.version,
        fields: [
          { id: "title", name: "Order", type: "text" },
          { id: "customer", name: "Customer", type: "relation", relationPage: customers },
        ],
        views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true }],
      });
      const { id } = await ctx.command({ action: "row.create", pageId: orders, cells: { title: "Spring campaign" } });
      await ctx.open(`#page=${orders}&row=${id}`);
      await page.getByRole("button", { name: /^Customer: .*, change$/ }).click();
      await page.getByRole("searchbox", { name: "Customer: search records" }).fill("Example");
      await page.getByRole("button", { name: "Create “Example” in Customers" }).waitFor();
    },
  },
  // The picker's filter (#1694): two conditions, one open, and a linked
  // record that does not match them.
  {
    id: "record-relation-filter",
    group: "Databases",
    title: "Relation picker – filter the records",
    covers: [
      "components/cell-input.tsx",
      "components/relation-filter-bar.tsx",
      "components/use-relation-filter.ts",
      "components/database-filter-editor.tsx",
      "lib/relation-search.ts",
      "lib/relation-matching.ts",
      "lib/relation-matching-schema.ts",
    ],
    steps: async (page, ctx) => {
      const { orders, order } = await relationFilterExample(ctx);
      await ctx.open(`#page=${orders}&row=${order}`);
      await page.getByRole("button", { name: /^Customer: .*, change$/ }).click();
      const picker = page.locator(".relation-picker");
      const condition = async (property: string, value: string) => {
        await picker.locator(".personal-filter-add").first().click();
        await picker.getByLabel("Filter property").selectOption({ label: property });
        await picker.getByLabel("Filter value", { exact: true }).selectOption({ label: value });
      };
      await condition("Status", "Active");
      await condition("Country", "Germany");
      await picker.getByText("· 2 matches").waitFor();
      await picker.getByRole("group", { name: "Not matching the filter" }).waitFor();
    },
  },
  // A property required only in some records (#1953): its settings with two
  // conditions, and the editor for them.
  {
    id: "required-when-settings",
    group: "Databases",
    title: "Property settings (required only under conditions)",
    covers: ["components/field-required.tsx", "components/database-view.tsx", "lib/field-required.ts"],
    steps: async (page, ctx) => {
      await openRequiredWhen(page, ctx);
      await page.getByRole("button", { name: "Edit conditions" }).scrollIntoViewIfNeeded();
    },
  },
  {
    id: "required-when-conditions",
    group: "Databases",
    title: "Conditions of a required property",
    covers: ["components/field-required.tsx", "components/database-filter-editor.tsx"],
    steps: async (page, ctx) => {
      await openRequiredWhen(page, ctx);
      await page.getByRole("button", { name: "Edit conditions" }).click();
      await waitDialog(page, "“Quantity” is required if …");
    },
  },
  // A relation's records after the sub-pages (#2013), and its switch.
  {
    id: "record-linked-sub-pages",
    group: "Databases",
    title: "Record – linked records after its sub-pages",
    covers: ["components/linked-sub-pages.tsx", "components/record-sub-pages.tsx", "lib/linked-sub-pages.ts"],
    steps: async (page, ctx) => {
      const { orders, order } = await recordWithLinkedSubPages(ctx);
      await ctx.open(`#page=${orders}&row=${order}&full=1`);
      await page.locator(".linked-subpage").nth(1).waitFor();
      await page.locator(".record-subpages").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "relation-show-with-sub-pages",
    group: "Databases",
    title: "Property settings (relation shown with the sub-pages)",
    devices: ["desktop"],
    covers: ["components/database-view.tsx"],
    steps: async (page, ctx) => {
      const { orders } = await recordWithLinkedSubPages(ctx);
      await ctx.open(`#page=${orders}`);
      await page.locator(".data-table th").getByRole("button", { name: "Customer" }).click();
      await waitDialog(page, "Edit property");
      await page.getByRole("checkbox", { name: /^Show with the sub-pages/ }).scrollIntoViewIfNeeded();
    },
  },
  // The filter the picker opens with (#1709), in the relation's settings.
  {
    id: "relation-default-filter-settings",
    group: "Databases",
    title: "Property settings (relation with a filter when choosing)",
    devices: ["desktop"],
    covers: [
      "components/relation-default-filter.tsx",
      "components/relation-sort-setting.tsx",
      "lib/relation-sort.ts",
      "components/relation-filter-bar.tsx",
      "components/database-view.tsx",
      "lib/relation-default-filter.ts",
      "lib/relation-default-filter-server.ts",
    ],
    steps: async (page, ctx) => {
      const { orders } = await relationFilterExample(ctx);
      await ctx.open(`#page=${orders}`);
      await page.locator(".data-table th").getByRole("button", { name: "Customer" }).click();
      await waitDialog(page, "Edit property");
      const setting = page.getByRole("group", { name: "Filter when choosing" });
      const condition = async (property: string, value: string) => {
        await setting.locator(".relation-filter-chips > .personal-filter-add").first().click();
        await setting.getByLabel("Filter property").selectOption({ label: property });
        await setting.getByLabel("Filter value", { exact: true }).selectOption({ label: value });
      };
      await condition("Status", "Active");
      await condition("Country", "Germany");
      const order = page.getByRole("group", { name: "Order", exact: true });
      await order.getByLabel("Order by").selectOption({ label: "Country" });
      await order.scrollIntoViewIfNeeded();
    },
  },
  // The picker of such a relation, just opened (also on phones).
  {
    id: "record-relation-default-filter",
    group: "Databases",
    title: "Relation picker – opened with the property's filter",
    covers: ["components/cell-input.tsx", "components/use-relation-filter.ts", "lib/relation-default-filter.ts", "lib/relation-order.ts"],
    steps: async (page, ctx) => {
      const { orders, order } = await relationFilterExample(ctx);
      const { database: db } = await (await ctx.api.get(`/api/pages/${orders}`)).json();
      const pickerFilter = { kind: "group", join: "and", rules: [{ kind: "condition", field: "status", op: "eq", value: "Active" }] };
      await ctx.command({ action: "database.update", pageId: orders, version: db.version, views: db.views, fields: db.fields.map((f: { id: string }) => (f.id === "customer" ? { ...f, pickerFilter, pickerSort: { field: "title", direction: "desc" } } : f)) });
      await ctx.open(`#page=${orders}&row=${order}`);
      await page.getByRole("button", { name: /^Customer: .*, change$/ }).click();
      await page.locator(".relation-picker").getByText("· 3 matches").waitFor();
    },
  },
  // The same picker without a filter: one small button.
  {
    id: "record-relation-filter-off",
    group: "Databases",
    title: "Relation picker – no filter yet",
    covers: ["components/cell-input.tsx", "components/relation-filter-bar.tsx"],
    steps: async (page, ctx) => {
      const { orders, order } = await relationFilterExample(ctx);
      await ctx.open(`#page=${orders}&row=${order}`);
      await page.getByRole("button", { name: /^Customer: .*, change$/ }).click();
      await page.locator(".relation-picker .personal-filter-add").waitFor();
    },
  },
  {
    id: "database-formula-date-calendar",
    group: "Databases",
    title: "Calendar placed by a formula",
    covers: ["components/database-calendar.tsx", "lib/database-timeline.ts"],
    steps: async (page, ctx) => {
      const db = await formulaDateExample(ctx);
      await ctx.open(`#page=${db}&view=calendar`);
      await page.getByText("records can't be moved here", { exact: false }).first().waitFor();
    },
  },
  {
    id: "database-add-view",
    group: "Databases",
    title: "Add a view",
    path: dbPath,
    steps: async (page, ctx) => {
      // The card "Flowlet" shows where one is installed; other scenes
      // install it in this workspace too, in no fixed order.
      await exampleFlowlet(ctx);
      await button(page, "Add view").click();
      await page.locator(".view-type-card").filter({ hasText: "Flowlet" }).waitFor();
    },
  },
  {
    id: "database-tools",
    group: "Databases",
    title: "More tools menu",
    path: dbPath,
    covers: ["components/database-tools.tsx"],
    steps: async (page) => {
      await button(page, "More tools").first().click();
    },
  },
  {
    id: "database-tools-rules",
    group: "Databases",
    title: "More tools menu: Rules",
    path: dbPath,
    covers: ["components/database-tools.tsx"],
    steps: async (page) => {
      await button(page, "More tools").first().click();
      await openMore(page, "Rules");
      await menu(page).getByRole("menuitem", { name: "Automations", exact: true }).waitFor();
    },
  },
  // A status opened below the table of allowed changes, the others folded.
  {
    id: "database-status-rules",
    group: "Databases",
    title: "Status rules and done",
    path: dbPath,
    covers: ["components/database-workflow.tsx"],
    steps: async (page) => {
      await button(page, "More tools").first().click();
      await openMore(page, "Rules");
      await menu(page).getByRole("menuitem", { name: /^Status rules and done/ }).click();
      await waitDialog(page, "Status rules and done");
      const rules = dialog(page, "Status rules and done");
      await rules.getByLabel("Set allowed changes and required properties", { exact: true }).check();
      await rules.locator(".workflow-statuses summary").first().click();
      await rules.locator(".workflow-statuses").scrollIntoViewIfNeeded();
    },
  },
  // The steps for each Git service folded below address and secret, which
  // are set here: a real secret is in no picture.
  {
    id: "database-git-connection",
    group: "Databases",
    title: "Git connection",
    path: dbPath,
    covers: ["components/git-settings.tsx"],
    steps: async (page) => {
      await page.route("**/api/git-config?*", (route) => route.fulfill({ json: { token: "only-an-example-7f3k9q2m", secret: "only-an-example-4821" } }));
      await button(page, "More tools").first().click();
      await openMore(page, "Connections");
      await menu(page).getByRole("menuitem", { name: /^Git connection/ }).click();
      await waitDialog(page, "Git connection");
      await dialog(page, "Git connection").locator("summary").first().click();
    },
  },
  {
    // The one menu of a record (#2032): a right click in the table, a card's
    // ⋯ on phones.
    id: "record-menu",
    group: "Databases",
    title: "Record menu",
    path: dbPath,
    covers: ["components/record-menu.tsx", "components/record-export.tsx", "components/database-view.tsx"],
    steps: async (page, ctx) => {
      // The view shown last is remembered, another scene may have left the timeline.
      if (ctx.phone) await phoneDatabase(page, ctx);
      else await openView(page, "Table");
      if (ctx.phone) await page.locator(".phone-card-more").first().click();
      else await page.locator(".data-table tbody tr[data-row-id]").first().getByRole("gridcell").first().click({ button: "right" });
      await menu(page).getByRole("menuitem", { name: "Duplicate", exact: true }).waitFor();
    },
  },
  {
    // ⋯ of an open record, its second level.
    id: "record-menu-open-more",
    group: "Databases",
    title: "Open record: ⋯, More",
    path: (c) => `#page=${c.ids.databaseId}&row=${c.ids.rowId}&full=1`,
    covers: ["components/record-menu.tsx", "components/record-export.tsx", "components/database-phone.tsx"],
    steps: async (page, ctx) => {
      await loaded(page);
      await page.locator(ctx.phone ? ".record-dialog-phone" : ".record-page").getByRole("button", { name: "More actions" }).click();
      if (ctx.phone) await page.locator(".phone-action-sheet").getByRole("button", { name: "More …", exact: true }).click();
      else {
        await openMore(page);
        await page.getByRole("menuitemcheckbox", { name: "Adjust layout" }).waitFor();
      }
    },
  },
  {
    // #1799: the switch, the -s at the end (#1965), how terms are marked and
    // by which property coloured.
    id: "database-vocabulary",
    group: "Databases",
    title: "Vocabulary settings of a database",
    covers: ["components/database-vocabulary.tsx"],
    steps: async (page, ctx) => {
      const id = await glossary(ctx);
      await ctx.open(`#page=${id}`);
      await button(page, "More tools").first().click();
      await menu(page).getByRole("menuitem", { name: /^Vocabulary/ }).click();
      await waitDialog(page, /^Vocabulary ·/);
    },
  },
  {
    // #1879: marked in chosen spaces only. A glossary of its own: the other
    // scenes show marks everywhere.
    id: "database-vocabulary-spaces",
    group: "Databases",
    title: "Vocabulary settings: only in chosen spaces",
    covers: ["components/database-vocabulary.tsx", "app/vocabulary.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "database", title: "Team terms" });
      await ctx.command({ action: "database.settings", pageId: id, settings: { vocabulary: { style: "dotted" } } });
      await ctx.open(`#page=${id}`);
      await button(page, "More tools").first().click();
      await menu(page).getByRole("menuitem", { name: /^Vocabulary/ }).click();
      await waitDialog(page, /^Vocabulary ·/);
      await page.getByRole("radio", { name: "Only in chosen spaces" }).check();
      await page.locator(".vocabulary-spaces").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "database-automations",
    group: "Databases",
    title: "Automations dialog",
    path: dbPath,
    // The dialogs of the "…" menu load with the first one opened.
    covers: ["components/database-tool-panels.tsx"],
    steps: async (page) => {
      await button(page, "More tools").first().click();
      await openMore(page, "Rules");
      await menu(page).getByRole("menuitem", { name: "Automations", exact: true }).click();
      await waitDialog(page, /^Automations ·/);
    },
  },
  {
    id: "database-automation-rule",
    group: "Databases",
    title: "Edit an automation rule",
    path: dbPath,
    covers: ["components/database-automations.tsx"],
    steps: async (page) => {
      await button(page, "More tools").first().click();
      await openMore(page, "Rules");
      await menu(page).getByRole("menuitem", { name: "Automations", exact: true }).click();
      await waitDialog(page, /^Automations ·/);
      const rules = dialog(page, /^Automations ·/).first();
      await button(rules, "Custom rule").click();
      await rules.getByLabel("Action", { exact: true }).selectOption("task");
      await rules.getByLabel("Task: text", { exact: true }).waitFor();
    },
  },
  {
    id: "database-automation-schedule",
    group: "Databases",
    title: "An automation rule on a schedule",
    path: dbPath,
    covers: ["components/database-automations.tsx", "components/automation-schedule.tsx"],
    steps: async (page) => {
      await button(page, "More tools").first().click();
      await openMore(page, "Rules");
      await menu(page).getByRole("menuitem", { name: "Automations", exact: true }).click();
      await waitDialog(page, /^Automations ·/);
      const rules = dialog(page, /^Automations ·/).first();
      await button(rules, "Custom rule").click();
      await rules.getByLabel("Trigger", { exact: true }).selectOption("schedule");
      await rules.getByLabel("Frequency", { exact: true }).selectOption("weekly");
      await rules.getByLabel("Weekday", { exact: true }).waitFor();
    },
  },
  {
    id: "database-automation-placeholders",
    group: "Databases",
    title: "Placeholder picker of a rule",
    path: dbPath,
    // The picker of the workflow editor in "Create task" (#413).
    covers: ["components/placeholder-picker.tsx"],
    steps: async (page) => {
      await button(page, "More tools").first().click();
      await openMore(page, "Rules");
      await menu(page).getByRole("menuitem", { name: "Automations", exact: true }).click();
      await waitDialog(page, /^Automations ·/);
      const rules = dialog(page, /^Automations ·/).first();
      await button(rules, "Custom rule").click();
      await rules.getByLabel("Action", { exact: true }).selectOption("task");
      await button(rules, "Insert a placeholder into “Task: text”").click();
      await page.getByRole("listbox", { name: "Placeholders" }).waitFor();
    },
  },
  {
    id: "database-export",
    group: "Databases",
    title: "Export menu",
    path: dbPath,
    steps: async (page) => {
      await button(page, "Export").first().click();
    },
  },
  {
    id: "database-calendar-sync",
    group: "Databases",
    title: "Calendar sync",
    path: dbPath,
    covers: ["components/calendar-sync-dialog.tsx"],
    steps: async (page) => {
      // In the database's "⋯" menu (#605).
      await button(page, "More tools").first().click();
      await openMore(page, "Connections");
      await page.getByRole("menuitem", { name: "Calendar sync" }).click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  // The calendar's day as hours (#1293): an hour, half an hour and a
  // quarter of an hour today – the short ones keep their title on one line.
  {
    id: "database-calendar-day-short",
    group: "Databases",
    title: "Calendar day with short entries",
    covers: ["components/database-calendar.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Day plan" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "start", name: "Start", type: "date" },
          { id: "end", name: "End", type: "date" },
        ],
        views: [
          { id: "day", name: "Day", type: "calendar", filters: [], sorts: [], default: true, dateField: "start", endDateField: "end", calendar: { mode: "day", timeZone: "UTC" } },
        ],
      });
      // The gallery's fixed day (GALLERY_DAY in seed.ts, the day of FIXED_TIME):
      // the calendar opens on it.
      const today = "2026-10-15";
      for (const [title, from, to] of [
        ["Sprint planning", "08:30", "09:30"],
        ["Admin", "09:45", "10:15"],
        ["Quick call with the printer", "10:30", "10:45"],
      ] as const)
        await ctx.command({ action: "row.create", pageId: db, cells: { title, start: `${today}T${from}`, end: `${today}T${to}` } });
      await ctx.open(`#page=${db}`);
      await page.locator(".calendar-time-event.tiny").waitFor();
      await page.locator(".calendar-time-event").first().scrollIntoViewIfNeeded();
    },
  },
  // A database's issue sync (#1184), opened by its address
  // ("&issueSync=1"): connected to a GitHub repository, a status whose
  // open/closed is suggested, and six issue fields without a property
  // ("Eigenschaft erstellen", "Alle fehlenden erstellen (6)").
  {
    id: "database-issue-sync",
    group: "Databases",
    title: "Issue sync settings",
    covers: ["components/issue-sync-database.tsx", "lib/issue-sync-mapping.ts"],
    steps: async (page, ctx) => {
      const db = await issueSyncExample(ctx);
      await ctx.open(`#page=${db}&issueSync=1`);
      await page.getByRole("dialog").last().waitFor();
      await page.getByRole("dialog").last().getByText("Create all missing (6)").waitFor();
    },
  },
  // Three repositories in one database (#1839): the list with its remove
  // buttons and "Add repository".
  {
    id: "database-issue-sync-repositories",
    group: "Databases",
    title: "Issue sync with several repositories",
    covers: ["components/issue-sync-database.tsx", "lib/issue-sync-mapping.ts"],
    steps: async (page, ctx) => {
      const db = await issueSyncExample(ctx, "All issues", ["acme/api", "acme/app", "acme/docs"]);
      await ctx.open(`#page=${db}&issueSync=1`);
      const dialog = page.getByRole("dialog").last();
      await dialog.getByText("GitHub · 3 repositories").waitFor();
      await dialog.getByRole("button", { name: "Add repository" }).waitFor();
    },
  },
  // A calendar of a phone brought in by the app (lib/device-calendars.ts):
  // the database with its notice; the events are fixed days in 2031, so the
  // month shown does not hang on today's date.
  {
    id: "database-device-calendar",
    group: "Databases",
    title: "Device calendar",
    covers: ["components/device-calendar-notice.tsx"],
    steps: async (page, ctx) => {
      const event = (uid: string, title: string, start: string, end: string, allDay = false) => ({ uid, title, start, end, allDay });
      const answer = await ctx.api.post("/api/device-calendars/sync", {
        headers: { origin: ctx.origin },
        data: {
          workspaceId: ctx.ids.workspaceId,
          source: { deviceId: "gallery-iphone", deviceName: "Anna's iPhone", platform: "ios", calendarId: "gallery-home", title: "Home", color: "#ff9500", account: "iCloud" },
          range: { start: "2031-03-01T00:00:00Z", end: "2031-04-01T00:00:00Z" },
          events: [
            event("dentist", "Dentist", "2031-03-10T08:00:00Z", "2031-03-10T09:00:00Z"),
            event("trip", "Weekend trip", "2031-03-14", "2031-03-17", true),
            event("dinner", "Dinner with Sam", "2031-03-20T18:30:00Z", "2031-03-20T21:00:00Z"),
          ],
        },
      });
      const { databaseId } = (await answer.json()) as { databaseId: string };
      await ctx.open(`#page=${databaseId}&view=table`);
      await page.locator(".device-calendar-notice").waitFor();
    },
  },
  // Entries in their option's colour (#2093): a family calendar, one colour
  // per person; the days are fixed.
  ...(["month", "week", "overview"] as const).map((mode) => ({
    id: `database-calendar-colors-${mode}`,
    group: "Databases" as const,
    title: `Calendar – ${mode} coloured by a property`,
    covers: ["components/database-calendar.tsx", "lib/timeline-groups.ts", "components/calendar-overview.tsx"],
    steps: async (page: Page, ctx: SceneContext) => {
      const db = await familyCalendar(ctx, mode);
      await ctx.open(`#page=${db}&view=cal`);
      if (ctx.phone) await page.getByRole("button", { name: "Calendar options" }).click();
      await page.getByLabel("Calendar: date", { exact: true }).fill("2031-03-13");
      if (ctx.phone) await page.getByRole("button", { name: "Calendar options" }).click();
      await page.locator(".calendar-option").first().waitFor();
    },
  })),
  {
    id: "database-calendar-colors-setting",
    group: "Databases",
    title: "Calendar – Colour by in the view settings",
    covers: ["components/database-view.tsx"],
    steps: async (page, ctx) => {
      const db = await familyCalendar(ctx, "month");
      await ctx.open(`#page=${db}&view=cal`);
      await page.getByTitle("View and properties", { exact: true }).click();
      await waitDialog(page, "Configure view");
      await page.getByRole("dialog").getByLabel(/^Colou?r by$/).first().scrollIntoViewIfNeeded();
    },
  },
  // Its month and week in the calendar's own colour (#1737); the calendar is
  // moved to the fixed days.
  ...(["month", "week", "overview"] as const).map((mode) => ({
    id: `database-device-calendar-${mode}`,
    group: "Databases" as const,
    title: `Device calendar – ${mode} in the calendar's colour`,
    covers: ["components/database-calendar.tsx", "lib/calendar-color.ts", ...(mode === "overview" ? ["components/calendar-overview.tsx"] : [])],
    steps: async (page: Page, ctx: SceneContext) => {
      const event = (uid: string, title: string, start: string, end: string, allDay = false) => ({ uid, title, start, end, allDay });
      const answer = await ctx.api.post("/api/device-calendars/sync", {
        headers: { origin: ctx.origin },
        data: {
          workspaceId: ctx.ids.workspaceId,
          source: { deviceId: "gallery-ipad", deviceName: "Anna's iPad", platform: "ios", calendarId: `gallery-family-${mode}`, title: "Family", color: "#34c759", account: "iCloud" },
          range: { start: "2031-03-01T00:00:00Z", end: "2031-04-01T00:00:00Z" },
          events: [
            event("dentist", "Dentist", "2031-03-12T08:00:00Z", "2031-03-12T09:00:00Z"),
            event("school", "School fair", "2031-03-13T13:00:00Z", "2031-03-13T16:00:00Z"),
            event("trip", "Weekend trip", "2031-03-14", "2031-03-17", true),
          ],
        },
      });
      const { databaseId } = (await answer.json()) as { databaseId: string };
      await ctx.open(`#page=${databaseId}&view=calendar`);
      if (ctx.phone) await page.getByRole("button", { name: "Calendar options" }).click();
      await page.getByLabel("Calendar: date", { exact: true }).fill("2031-03-13");
      if (mode !== "month") await page.getByLabel("Calendar: view", { exact: true }).selectOption(mode);
      // The month with its week numbers (#1904).
      if (mode === "month") await page.getByLabel("Calendar: show week numbers", { exact: true }).check();
      if (ctx.phone) await page.getByRole("button", { name: "Calendar options" }).click();
      await page.locator(".calendar-tinted").first().waitFor();
    },
  })),
  // Settings → Kalender & Issues as one list of the connected calendars
  // (components/calendar-connections.tsx): Google with two synced views,
  // a CalDAV account whose last run failed, Microsoft without a view, two
  // device calendars from the apps; below it "On iPhone, iPad and Mac"
  // unfolded with twelve views in two workspaces and the filter. The lists
  // are answered here, so no account of a provider is needed.
  {
    id: "settings-connections-calendars",
    group: "Settings",
    title: "Calendars & issues – connected calendars and the iPhone picker",
    covers: ["components/calendar-connections.tsx", "components/calendar-sync-status.tsx", "components/ical-calendars-settings.tsx", "components/device-calendars-settings.tsx", "components/caldav-profile.tsx", "components/settings/user/connections.tsx"],
    steps: async (page, ctx) => {
      const hour = 3_600_000,
        now = Date.now();
      const mapping = (id: string, connectionId: string, pageTitle: string, viewName: string, calendarName: string, extra: Record<string, unknown> = {}) => ({
        id,
        connectionId,
        pageId: "00000000-0000-4000-8000-00000000c001",
        pageTitle,
        pageDeleted: false,
        viewId: "calendar",
        viewName,
        viewMissing: false,
        calendarId: calendarName,
        calendarName,
        lastSyncAt: now - hour / 12,
        lastError: null,
        failures: 0,
        nextAt: 0,
        events: 12,
        unsynced: {},
        ...extra,
      });
      await page.route("**/api/calendar-sync/status", (route) =>
        route.fulfill({
          json: {
            providers: [
              { id: "google", configured: true },
              { id: "microsoft", configured: true },
              { id: "caldav", configured: true },
            ],
            connections: [
              { id: "c-google", provider: "google", account: "anna@example.com", lastError: null, createdAt: now - 40 * 24 * hour },
              { id: "c-caldav", provider: "caldav", account: "anna@cloud.example.org", lastError: null, createdAt: now - 10 * 24 * hour },
              { id: "c-ms", provider: "microsoft", account: "anna@contoso.example", lastError: null, createdAt: now - 2 * 24 * hour },
            ],
            mappings: [
              mapping("m1", "c-google", "Team calendar", "Month", "Work"),
              // Its first sync, under way.
              mapping("m2", "c-google", "Roadmap", "Releases", "Releases", { lastSyncAt: null, events: 120, syncing: { done: 120, total: 300 } }),
              mapping("m3", "c-caldav", "Private", "Calendar", "Personal", { lastError: "The server refused the sign-in (401).", failures: 3, nextAt: now + hour }),
            ],
            subscriptions: [
              { id: "i1", name: "Proton", color: "#7950f2", host: "calendar.proton.me", workspaceId: "w1", workspace: "Acme", state: "ok" },
              { id: "i2", name: "Bin collection", color: "#12b886", host: "city.example.org", workspaceId: "w1", workspace: "Acme", state: "failed" },
            ],
          },
        }),
      );
      await page.route("**/api/device-calendars", (route) =>
        route.fulfill({
          json: [
            { deviceId: "d1", deviceName: "Anna's iPhone", platform: "ios", calendarId: "home", title: "Home", account: "iCloud", color: "#ff9500", customColor: null, databaseId: "00000000-0000-4000-8000-00000000c002", databaseTitle: "Home (iPhone)", lastSync: now - hour / 4, count: 48 },
            { deviceId: "d2", deviceName: "MacBook Air", platform: "macos", calendarId: "birthdays", title: "Birthdays", account: null, color: "#34c759", customColor: "#af52de", databaseId: "00000000-0000-4000-8000-00000000c003", databaseTitle: "Birthdays", lastSync: now - 3 * hour, count: 1 },
            { deviceId: "d2", deviceName: "MacBook Air", platform: "macos", calendarId: "home", title: "Home", account: "iCloud", color: "#ff9500", customColor: null, databaseId: "00000000-0000-4000-8000-00000000c002", databaseTitle: "Home (iPhone)", lastSync: now - hour, count: 0, standby: true },
          ],
        }),
      );
      const view = (n: number, page: string, viewName: string, space: string, workspace: string, syncing = false) => ({ pageId: `00000000-0000-4000-8000-0000000d${String(n).padStart(4, "0")}`, viewId: "calendar", page, view: viewName, space, workspace, syncing });
      await page.route("**/api/calendar-profile", (route) =>
        route.request().method() !== "GET"
          ? route.continue()
          : route.fulfill({
              json: {
                calendars: [
                  view(1, "Busy times", "Calendar", "Design", "Acme", true),
                  view(2, "Busy times", "Calendar", "Engineering", "Acme", true),
                  view(3, "Busy times", "Calendar", "Marketing", "Acme"),
                  view(4, "Content plan", "Month", "Marketing", "Acme"),
                  view(5, "Releases", "Timeline", "Engineering", "Acme"),
                  view(6, "Team calendar", "Month", "Teamspace", "Acme", true),
                  view(7, "Team calendar", "Week", "Teamspace", "Acme"),
                  view(8, "Vacations", "Calendar", "People", "Acme"),
                  view(9, "Family", "Calendar", "Private", "Home"),
                  view(10, "Garden", "Season", "Private", "Home"),
                  view(11, "Trips", "Calendar", "Private", "Home"),
                  view(12, "Workouts", "Week", "Private", "Home"),
                ],
              },
            }),
      );
      await ctx.open("#settings/connections");
      await page.getByRole("list", { name: "Connected calendars" }).waitFor();
      await page.getByText("Choose calendar views").click();
      await page.getByRole("searchbox", { name: "Filter calendar views" }).waitFor();
    },
  },
  // "Kalender verbinden" as steps (components/calendar-wizard.tsx), from the
  // settings: the kinds, then a CalDAV account's access.
  {
    id: "calendar-connect",
    group: "Dialogs",
    title: "Connect a calendar",
    path: "#settings/connections",
    covers: ["components/calendar-wizard.tsx", "components/step-dialog.tsx"],
    steps: async (page) => {
      await button(page, "Connect a calendar").first().click();
      await page.getByRole("dialog", { name: "Connect a calendar" }).waitFor();
    },
  },
  // Where an iCal link goes: one's own calendars with name and colour (#1924).
  {
    id: "calendar-connect-ical-place",
    group: "Dialogs",
    title: "Connect a calendar: where an iCal link shows",
    path: "#settings/connections",
    covers: ["components/calendar-wizard.tsx", "app/scheduling-wizards.css"],
    steps: async (page) => {
      await button(page, "Connect a calendar").first().click();
      const wizard = page.getByRole("dialog", { name: "Connect a calendar" });
      await wizard.getByLabel("iCal link", { exact: true }).fill("https://calendar.example.org/anna.ics");
      await wizard.getByRole("button", { name: "Continue setting up" }).click();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByRole("combobox", { name: "Show in", exact: true }).waitFor();
    },
  },
  {
    id: "calendar-connect-caldav",
    group: "Dialogs",
    title: "Connect a calendar: CalDAV access",
    path: "#settings/connections",
    covers: ["components/calendar-wizard.tsx"],
    steps: async (page) => {
      await button(page, "Connect a calendar").first().click();
      const wizard = page.getByRole("dialog", { name: "Connect a calendar" });
      await wizard.locator('label[data-kind="caldav"]').click();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByLabel("Server address").waitFor();
    },
  },
  // In the phone app: the device's own calendars, chosen in its settings (#1756).
  {
    id: "calendar-connect-device",
    group: "Dialogs",
    title: "Connect a calendar: calendars on this device (app)",
    path: "#settings/connections",
    covers: ["components/calendar-wizard.tsx", "lib/native-app.ts"],
    steps: async (page) => {
      await page.addInitScript(`window.FlowplanApp = Object.freeze({ platform: "ios", version: "1.6.1", openSettings: () => {} })`);
      await page.reload();
      await button(page, "Connect a calendar").first().click();
      const wizard = page.getByRole("dialog", { name: "Connect a calendar" });
      await wizard.locator('label[data-kind="device"]').click();
      await button(page, "Open app settings").waitFor();
    },
  },
  // In the phone app: the row to its own settings (#1756).
  {
    id: "settings-devices-app",
    group: "Settings",
    title: "Settings – Offline & devices in the phone app",
    path: "#settings/devices",
    covers: ["components/settings/user/devices.tsx"],
    steps: async (page) => {
      await page.addInitScript(`window.FlowplanApp = Object.freeze({ platform: "ios", version: "1.6.1", openSettings: () => {} })`);
      await page.reload();
      await page.locator("#mobile-app").scrollIntoViewIfNeeded();
    },
  },
  // A new database for the calendar (#1752); the account and its calendars
  // are made up.
  {
    id: "calendar-connect-new-database",
    group: "Dialogs",
    title: "Connect a calendar: new database",
    path: "#settings/connections",
    covers: ["components/calendar-wizard.tsx", "app/scheduling-wizards.css"],
    steps: async (page) => {
      await page.route("**/api/calendar-sync/status", (route) =>
        route.fulfill({
          json: {
            providers: [{ id: "caldav", configured: true }],
            connections: [{ id: "00000000-0000-4000-8000-000000001752", provider: "caldav", account: "anna@cloud.example.org", lastError: null, createdAt: 0, sync: true }],
            mappings: [],
          },
        }),
      );
      await page.route("**/api/calendar-sync/calendars?*", (route) => route.fulfill({ json: { calendars: [{ id: "/cal/work/", name: "Work", primary: true }] } }));
      await button(page, "Connect a calendar").first().click();
      const wizard = page.getByRole("dialog", { name: "Connect a calendar" });
      await wizard.locator('label[data-kind="account"]').click();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByRole("combobox", { name: "Calendar", exact: true }).waitFor();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByRole("combobox", { name: "Database", exact: true }).selectOption("new");
      await wizard.getByLabel("Name of the database").waitFor();
    },
  },
  // The end of the steps while the first sync runs on the server; saving and
  // syncing are made up as well.
  {
    id: "calendar-connect-first-sync",
    group: "Dialogs",
    title: "Connect a calendar: the first sync",
    path: "#settings/connections",
    covers: ["components/calendar-wizard.tsx", "components/calendar-sync-status.tsx"],
    steps: async (page) => {
      const connectionId = "00000000-0000-4000-8000-000000001752",
        id = "00000000-0000-4000-8000-000000001753";
      let saved = false;
      await page.route("**/api/calendar-sync/status", (route) =>
        route.fulfill({
          json: {
            providers: [{ id: "caldav", configured: true }],
            connections: [{ id: connectionId, provider: "caldav", account: "anna@cloud.example.org", lastError: null, createdAt: 0, sync: true }],
            mappings: saved
              ? [{ id, connectionId, pageId: id, pageTitle: "Work", pageDeleted: false, viewId: "calendar", viewName: "Calendar", viewMissing: false, calendarId: "/cal/work/", calendarName: "Work", lastSyncAt: null, lastError: null, failures: 0, nextAt: 0, events: 120, unsynced: {}, syncing: { done: 120, total: 300 } }]
              : [],
          },
        }),
      );
      await page.route("**/api/calendar-sync/calendars?*", (route) => route.fulfill({ json: { calendars: [{ id: "/cal/work/", name: "Work", primary: true }] } }));
      await page.route("**/api/command", (route) => {
        if ((route.request().postDataJSON() as { action?: string }).action !== "calendarSync.map") return route.continue();
        saved = true;
        return route.fulfill({ json: { id } });
      });
      await page.route("**/api/calendar-sync/run", (route) => route.fulfill({ json: { lastSyncAt: null, failures: 0 } }));
      await button(page, "Connect a calendar").first().click();
      const wizard = page.getByRole("dialog", { name: "Connect a calendar" });
      await wizard.locator('label[data-kind="account"]').click();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByRole("combobox", { name: "Calendar", exact: true }).waitFor();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByRole("combobox", { name: "Database", exact: true }).selectOption("new");
      await wizard.getByLabel("Name of the database").waitFor();
      await wizard.getByRole("button", { name: "Next", exact: true }).click();
      await wizard.getByRole("button", { name: "Connect", exact: true }).click();
      await wizard.getByText("120 of 300").waitFor();
    },
  },
  {
    id: "record-checklist",
    group: "Databases",
    title: "A record's checklist, its items renamed and removed in place",
    covers: ["components/checklist-input.tsx", "components/cell-input.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Packing lists", kind: "database" });
      const { database } = await (await ctx.api.get(`/api/pages/${id}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: id,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "list", name: "To pack", type: "checklist" },
        ],
        views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [] }],
      });
      const row = await ctx.command({
        action: "row.create",
        pageId: id,
        cells: {
          title: "Weekend in the mountains",
          list: [
            { text: "Rain jacket", done: true },
            { text: "Head torch with spare batteries, and the small stove if the hut has no kitchen", done: false },
            { text: "Map", done: false },
          ],
        },
      });
      await ctx.open(`#page=${id}&row=${row.id}`);
      await page.locator(".cell-check-item").nth(2).waitFor();
    },
  },
  {
    id: "record-dialog",
    group: "Databases",
    title: "Record dialog",
    path: recordPath,
    steps: async (page) => {
      await waitDialog(page, RECORD);
    },
  },
  // Ctrl+F in an open record searches the record, not the page behind it (#2025).
  {
    id: "record-find",
    group: "Databases",
    title: "Find on page – in an open record",
    covers: ["components/find-in-page.tsx"],
    devices: ["desktop"],
    path: recordPath,
    steps: async (page) => {
      await waitDialog(page, RECORD);
      await page.keyboard.press("ControlOrMeta+f");
      const bar = page.getByRole("search", { name: "Find on page" });
      await bar.getByRole("searchbox", { name: "Find on page" }).fill("a");
      await bar.getByRole("button", { name: "Next match" }).and(page.locator(":enabled")).waitFor();
    },
  },
  // The sprints of a database with two closed ones: velocity in numbers (#2025).
  {
    id: "database-sprint-velocity",
    group: "Databases",
    title: "Sprints – planning and velocity",
    covers: ["components/database-sprints.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Website relaunch" });
      const read = async () => (await ctx.api.get(`/api/pages/${db}`)).json();
      const { database } = await read();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
        ],
        views: [...database.views, { id: "plan", name: "Planning", type: "sprint", filters: [], sorts: [] }],
      });
      await ctx.command({ action: "sprint.setup", pageId: db });
      const field = ((await read()).database.fields as { id: string; type: string }[]).find((f) => f.type === "sprint")!.id;
      const add = (title: string, status: string, sprint = "") => ctx.command({ action: "row.create", pageId: db, cells: { title, status, [field]: sprint } });
      const sprints = async () => (await read()).database.settings.sprints as { id: string; name: string }[];
      const past = [
        { start: "2026-09-14", end: "2026-09-27", rows: ["Site map", "Colours", "Header", "Footer"], done: 3 },
        { start: "2026-09-28", end: "2026-10-11", rows: ["Contact form", "Search"], done: 1 },
      ];
      for (const [i, { start, end, rows, done }] of past.entries()) {
        const { id: sprintId, name } = (await sprints())[i];
        await ctx.command({ action: "sprint.update", pageId: db, sprintId, name, start, end, goal: "" });
        for (const [n, title] of rows.entries()) await add(title, n < done ? "Done" : "Open", sprintId);
        await ctx.command({ action: "sprint.create", pageId: db });
        await ctx.command({ action: "sprint.complete", pageId: db, sprintId, moveTo: "backlog" });
      }
      const next = (await sprints())[2];
      await ctx.command({ action: "sprint.update", pageId: db, sprintId: next.id, name: next.name, start: "2026-10-12", end: "2026-10-25", goal: "The first pages are online" });
      await add("Imprint", "Done", next.id);
      await add("Blog", "Open", next.id);
      await ctx.open(`#page=${db}`);
      await openView(page, "Planning");
      await page.getByRole("region", { name: "Velocity" }).scrollIntoViewIfNeeded();
    },
  },
  // A date's panel: what it can add below the date, the reminder among it (#2080).
  {
    id: "record-date-panel",
    group: "Databases",
    title: "Date panel of a record (add a reminder)",
    path: recordPath,
    covers: ["components/database-view.tsx", "components/select.tsx"],
    steps: async (page) => {
      await waitDialog(page, RECORD);
      await button(page, /^Due: .*, change$/).click();
      await page.locator(".record-date-more, .phone-date").first().waitFor();
    },
  },
  // Previous / next record at the top of an open record (#1200), opened
  // from a page: "Back to …" above its title.
  {
    id: "record-prev-next",
    group: "Databases",
    title: "Record – previous, next and back to the page",
    devices: ["desktop"],
    covers: ["components/record-pager.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Reading list" });
      const rows = [];
      for (const title of ["Deep Work", "The Mythical Man-Month", "Shape Up"]) rows.push(await ctx.command({ action: "row.create", pageId: db, cells: { title } }));
      const notes = await ctx.fixture({ title: "Book club notes", html: "<p>Next month we read Fred Brooks.</p>" });
      await ctx.open(`#page=${notes}`);
      await editor(page).waitFor();
      await page.evaluate((hash) => (location.hash = hash), `#page=${db}&row=${rows[1].id}`);
      const record = dialog(page, RECORD);
      await record.waitFor();
      await record.locator(".record-came-from").waitFor();
      await record.getByRole("button", { name: "Next record", exact: true }).waitFor();
    },
  },
  // The record's activity beside its comments (#1091): "Verlauf" (#1440)
  // shows the changes (old → new) and a comment, grouped by day.
  {
    id: "record-activity",
    group: "Databases",
    title: "Record – comments and activity",
    covers: ["components/record-activity.tsx", "app/record-activity.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Launch plan" });
      const read = async () => (await ctx.api.get(`/api/pages/${db}`)).json();
      const { database } = await read();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          ...database.fields,
          { id: "state", name: "State", type: "select", options: ["Planned", "In progress", "Done"], optionColors: { Planned: "gray", "In progress": "blue", Done: "green" } },
          { id: "due", name: "Due", type: "date" },
          { id: "notes", name: "Notes", type: "text" },
        ],
        views: database.views,
      });
      const row = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Press release", state: "Planned" } });
      const update = async (cells: Record<string, unknown>) => {
        const version = (await read()).rows.find((r: { id: string }) => r.id === row.id).version;
        await ctx.command({ action: "row.update", pageId: db, rowId: row.id, version, cells });
      };
      await update({ state: "In progress", due: "2026-11-20" });
      await ctx.command({ action: "comment.create", pageId: db, rowId: row.id, body: "Draft is in the shared folder." });
      await update({ notes: "Quotes from the beta testers still missing; ask the support team for two short statements before Friday." });
      await ctx.open(`#page=${db}&row=${row.id}`);
      const record = dialog(page, RECORD);
      await record.waitFor();
      await record.getByRole("button", { name: "History", exact: true }).click();
      await record.locator(".record-feed-day .activity-entry").first().waitFor();
      // From its top, so no button of the properties is cut in half.
      await record.locator(".record-feed").evaluate((el) => el.scrollIntoView({ block: "start" }));
    },
  },
  // Time entries of a record: the newest five (#1773), and an owner adding
  // time for someone else (#1774). The gallery's workspace has one member,
  // so the answer gets a second one and an entry added for them.
  {
    id: "record-time-entries",
    group: "Databases",
    title: "Record – many time entries",
    covers: ["components/record-time.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Client work" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [...database.fields, { id: "estimate", name: "Estimate", type: "number" }, { id: "spent", name: "Time", type: "time", estimateField: "estimate" }],
        views: database.views,
      });
      const row = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Relaunch", estimate: 40 } });
      for (const [day, minutes, note] of [["02", 45, ""], ["03", 150, "Wireframes"], ["04", 95, ""], ["05", 210, ""], ["06", 30, "Call with the client"], ["09", 125, ""], ["10", 80, "Draft"]] as const)
        await ctx.command({ action: "time.add", pageId: db, rowId: row.id, fieldId: "spent", minutes, date: `2026-03-${day}`, note });
      await page.route(/\/api\/time-entries\?/, async (route) => {
        const answer = await route.fetch();
        const data = await answer.json();
        data.people = [{ id: "00000000-0000-4000-8000-000000000001", name: "Robin Weber" }];
        Object.assign(data.entries[0], { name: "Robin Weber", mine: false, addedBy: "Mia" });
        await route.fulfill({ response: answer, json: data });
      });
      await ctx.open(`#page=${db}&row=${row.id}`);
      const time = page.getByRole("region", { name: "Time", exact: true });
      await time.getByRole("button", { name: "Show all 7" }).waitFor();
      await time.scrollIntoViewIfNeeded();
    },
  },
  // The time report while the chosen filter's numbers are still on their way:
  // the earlier ones step back and cannot be billed.
  {
    id: "time-report-stale",
    group: "Databases",
    title: "Time report – another period is loading",
    covers: ["components/time-report.tsx"],
    steps: async (page, ctx) => {
      await page.route(/\/api\/time-reports\?/, async (route) => {
        if (route.request().url().includes("last-month")) return;
        const people = [["u1", "Mia Hoffmann", 97_200], ["u2", "Robin Weber", 61_200], ["u3", "Ada Brandt", 28_800]] as const;
        const seconds = people.reduce((sum, [, , s]) => sum + s, 0);
        await route.fulfill({
          json: {
            from: "2026-10-01",
            to: "2026-10-31",
            group: "person",
            groups: people.map(([key, label, s]) => ({ key, label, seconds: s, entries: Math.round(s / 7200), amount: null })),
            total: { seconds, entries: 26, amount: null },
            byStatus: { open: 104_400, billed: 72_000, unbillable: 10_800 },
            entries: [{ id: "e1", start: Date.UTC(2026, 9, 14, 8), end: Date.UTC(2026, 9, 14, 11), seconds: 10_800, person: "Mia Hoffmann", title: "Relaunch", projects: [], billing: "open", editable: true, amount: null, note: "" }],
            truncated: false,
            options: { people: people.map(([id, name]) => ({ id, name })), databases: [], projects: [] },
            rates: [],
            currency: "EUR",
            showAmounts: false,
            canEditRates: false,
          },
        });
      });
      await ctx.open("#settings/time");
      await page.getByRole("button", { name: "Mark as billed" }).waitFor();
      await page.getByRole("combobox", { name: "Period" }).selectOption("last-month");
      await page.locator('.time-report-body[aria-busy="true"]').waitFor();
      // The line at the top edge comes a moment later, so quick answers do not blink.
      await page.locator(".progress-line").waitFor();
    },
  },
  // SLA tracking (#1264): the traffic light in a table – at risk, on track,
  // paused, met – and in an open record's properties; the settings dialog.
  {
    id: "sla-table",
    group: "Databases",
    title: "SLA – traffic light in a table",
    realTime: true,
    covers: ["components/sla-chip.tsx", "app/sla.css"],
    steps: async (page, ctx) => {
      const { db } = await slaExample(ctx);
      await ctx.open(`#page=${db}`);
      await page.locator(".sla-chip").nth(3).waitFor();
    },
  },
  {
    id: "sla-record",
    group: "Databases",
    title: "SLA – record",
    realTime: true,
    steps: async (page, ctx) => {
      const { db, rows } = await slaExample(ctx);
      await ctx.open(`#page=${db}&row=${rows["Checkout page down"]}`);
      const record = dialog(page, RECORD);
      await record.waitFor();
      await record.locator(".sla-chip").waitFor();
    },
  },
  {
    id: "sla-settings",
    group: "Databases",
    title: "SLA settings",
    realTime: true,
    covers: ["components/database-sla.tsx"],
    steps: async (page, ctx) => {
      const { db } = await slaExample(ctx);
      await ctx.open(`#page=${db}`);
      await button(page, "More tools").first().click();
      await openMore(page, "Rules");
      await menu(page).getByRole("menuitem", { name: /^SLA \(deadlines\)/ }).click();
      await waitDialog(page, /^SLA ·/);
    },
  },
  {
    id: "button-property-table",
    group: "Databases",
    title: "Button property – table",
    covers: ["components/record-button.tsx"],
    steps: async (page, ctx) => {
      const { db } = await buttonExample(ctx);
      await ctx.open(`#page=${db}`);
      await page.locator(".record-button").nth(2).waitFor();
    },
  },
  {
    id: "button-property-board",
    group: "Databases",
    title: "Button property – board",
    covers: ["components/record-button.tsx"],
    steps: async (page, ctx) => {
      const { db } = await buttonExample(ctx);
      await ctx.open(`#page=${db}&view=board`);
      await page.locator(".record-card-wrap .record-button").nth(2).waitFor();
    },
  },
  {
    id: "button-property-record",
    group: "Databases",
    title: "Button property – record",
    covers: ["components/record-button.tsx"],
    steps: async (page, ctx) => {
      const { db, rows } = await buttonExample(ctx);
      await ctx.open(`#page=${db}&row=${rows[0]}`);
      await dialog(page, RECORD).locator(".record-button").waitFor();
    },
  },
  {
    id: "button-property-settings",
    group: "Databases",
    title: "Button property – settings",
    covers: ["components/button-field-settings.tsx"],
    steps: async (page, ctx) => {
      const { db } = await buttonExample(ctx);
      // Phones: as a table, whose heads open the settings.
      if (ctx.phone) await page.addInitScript(() => localStorage.setItem("flowplan-phone-table", '["*"]'));
      await ctx.open(`#page=${db}`);
      await page.locator(".data-table th").getByRole("button", { name: "Approve" }).click();
      await waitDialog(page, "Edit property");
      await page.locator(".button-field-uses li").waitFor();
    },
  },
  // Flowlets (#1318): the example task list in a page, bound to a database
  // and approved; and a new Flowlet waiting for its approval.
  {
    id: "flowlet-in-page",
    group: "Documents & editor",
    title: "Flowlet – task list in a page",
    covers: ["components/flowlet-block.ts"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const id = await flowletPage(ctx, flowlet, true);
      await ctx.open(`#page=${id}`);
      await page.frameLocator(".flowlet-block .plugin-block-frame").first().getByText("Record the demo video").waitFor();
    },
  },
  {
    id: "flowlet-consent",
    group: "Documents & editor",
    title: "Flowlet – approve its permissions",
    covers: ["components/flowlet-block.ts"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx, "Task list (new)");
      const id = await flowletPage(ctx, flowlet, false);
      await ctx.open(`#page=${id}`);
      await page.locator(".flowlet-consent").first().waitFor();
    },
  },
  // Its still picture (#1318): the dialog that shows it before it is stored,
  // and the published page with one and with none.
  {
    id: "flowlet-still-picture",
    group: "Documents & editor",
    title: "Flowlet – take its still picture",
    covers: ["components/flowlet-snapshot-dialog.tsx", "components/flowlet-snapshots.ts", "app/flowlet-snapshots.css"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const id = await flowletPage(ctx, flowlet, true);
      await ctx.open(`#page=${id}`);
      await page.frameLocator(".flowlet-block .plugin-block-frame").first().getByText("Record the demo video").waitFor();
      await button(page.locator(".flowlet-block").first(), "Refresh still picture").click();
      await page.locator(".flowlet-snapshot-preview .flowlet-snapshot").waitFor();
      // The dialog has a root of its own: in the reader's language too.
      await button(page.locator(".flowlet-snapshot-dialog"), "Use still picture").waitFor();
    },
  },
  {
    id: "flowlet-published",
    group: "Public",
    title: "Published page – a Flowlet's still picture and one without",
    covers: ["app/flowlet-snapshots.css", "lib/flowlet-snapshot.ts"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const block = (id: string, label: string) =>
        `<div data-block-id="${id}" data-plugin="${flowlet.id}" data-plugin-type="tasks" data-plugin-label="${label}" data-plugin-data="null" class="plugin-block">${label}</div>`;
      const id = await ctx.fixture({ title: "Launch week", html: `<p>Where we stand:</p>${block("still-1", "Task list")}<p>And the poll:</p>${block("still-2", "Team poll")}` });
      await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, pageId: id });
      await ctx.api.post("/api/flowlets/snapshot", {
        headers: { origin: ctx.origin },
        data: {
          pluginId: flowlet.id,
          pageId: id,
          blockId: "still-1",
          blockType: "tasks",
          snapshot: {
            parts: [
              { type: "heading", text: "3 open tasks", level: 2 },
              { type: "list", items: [{ text: "Write the release notes", checked: false }, { text: "Update the screenshots", checked: true }] },
              { type: "bars", title: "Hours per day", unit: "h", items: [{ label: "Monday", value: 3 }, { label: "Tuesday", value: 5 }] },
              { type: "table", columns: ["Task", "Due"], rows: [["Record the demo video", "2026-03-13"]] },
            ],
          },
        },
      });
      await ctx.command({ action: "page.publish", pageId: id, enabled: true });
      const { page: data } = await (await ctx.api.get(`/api/pages/${id}`)).json();
      await ctx.open(`/share/${data.public_token}`);
      await page.locator(".flowlet-snapshot").first().waitFor();
    },
  },
  // Flowlets on the start page (#1496): the example as a widget, bound and
  // approved for the workspace, next to one whose Flowlet is gone; and the
  // gallery's "Flowlets" group.
  {
    id: "home-flowlet-widget",
    group: "Pages",
    title: "Start page: a Flowlet widget and one whose Flowlet is gone",
    covers: ["components/home/widgets.tsx", "components/home/meta.ts", "components/flowlet-menu.tsx", "components/flowlet-block.ts", "components/plugin-block.ts", "app/flowlets.css"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const bindings = await flowletTasks(ctx);
      await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, workspaceId: ctx.ids.workspaceId });
      await withHomeLayout(
        ctx,
        [
          { id: "flowlet", kind: "flowlet", size: "m", config: { pluginId: flowlet.id, blockType: "tasks", label: "Task list", bindings: JSON.stringify(bindings) } },
          { id: "gone", kind: "flowlet", size: "s", config: { pluginId: "00000000-0000-4000-8000-000000000001", blockType: "poll", label: "Team poll" } },
          { id: "notes", kind: "notes", size: "s", config: {} },
        ],
        async () => {
          await ctx.open("#home");
          await page.locator(".home-flowlet-missing").waitFor();
          await page.frameLocator(".home-flowlet .plugin-block-frame").first().getByText("Record the demo video").waitFor();
        },
      );
    },
  },
  // A record of the start page over it (#2075); a phone goes to its database.
  {
    id: "home-record-over",
    group: "Pages",
    title: "Start page: a record shown over it",
    covers: ["components/record-over-host.tsx", "components/record-over.ts", "components/related-record.tsx", "components/use-related-record.ts"],
    steps: async (page, ctx) => {
      await withHomeLayout(ctx, [{ id: "records", kind: "database", size: "m", config: { pageId: ctx.ids.databaseId } }, { id: "notes", kind: "notes", size: "s", config: {} }], async () => {
        await ctx.open("#home");
        await page.locator('[data-widget-id="records"] li button, [data-widget-id="records"] td button').first().click();
        await page.locator(".record-dialog").first().waitFor();
        await ctx.settle();
      });
    },
  },
  {
    id: "home-flowlet-gallery",
    group: "Dialogs",
    title: "Start page: Flowlets in the widget gallery",
    path: "#home",
    covers: ["components/home/home-editor.tsx", "components/home/meta.ts", "components/screen-heading.tsx"],
    steps: async (page, ctx) => {
      await exampleFlowlet(ctx);
      await button(page, "Customize").click();
      await page.getByText("Customize home page").first().waitFor();
      await button(page, "Add widget").first().click();
      const gallery = page.locator(".home-gallery-flowlets");
      await gallery.getByText("Task list").first().waitFor();
      await gallery.scrollIntoViewIfNeeded();
    },
  },
  // Flowlets elsewhere (#1318): a dashboard's tile next to one whose Flowlet
  // is gone, a database view and a whiteboard element.
  {
    id: "flowlet-dashboard",
    group: "Pages",
    title: "Dashboard: a Flowlet tile and one whose Flowlet is gone",
    covers: ["components/flowlet-host.tsx", "components/flowlet-menu.tsx", "components/dashboard-view.tsx", "app/flowlets.css"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const bindings = JSON.stringify(await flowletTasks(ctx));
      const id = await ctx.fixture({ kind: "dashboard", title: "Launch board" });
      await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, pageId: id });
      await ctx.command({
        action: "dashboard.save",
        pageId: id,
        tiles: [
          { id: "tasks", type: "flowlet", size: "medium", title: "", pluginId: flowlet.id, blockType: "tasks", label: "Task list", bindings, data: "null" },
          { id: "gone", type: "flowlet", size: "medium", title: "Team poll", pluginId: "00000000-0000-4000-8000-000000000001", blockType: "poll", label: "Team poll", bindings: "", data: "null" },
          { id: "note", type: "text", size: "full", title: "Note", text: "Everything here is read with your own rights." },
        ],
      });
      await ctx.open(`#page=${id}`);
      await page.frameLocator(".flowlet-host .plugin-block-frame").first().getByText("Record the demo video").waitFor();
      await page.locator(".flowlet-host-note").waitFor();
      // The Flowlet's menu in the tile's heading (#1730).
      await page.locator(".dashboard-tile .flowlet-menu-button").first().click();
      await page.getByRole("menuitem").first().waitFor();
    },
  },
  {
    id: "flowlet-database-view",
    group: "Databases",
    title: "A database view shown by a Flowlet",
    covers: ["components/flowlet-host.tsx", "components/flowlet-picker.tsx"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const { tasks } = await flowletTasks(ctx);
      const { database } = await (await ctx.api.get(`/api/pages/${tasks.database}`)).json();
      await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, pageId: tasks.database });
      await ctx.command({
        action: "database.update",
        pageId: tasks.database,
        version: database.version,
        fields: database.fields,
        views: [
          ...database.views,
          { id: "flowlet", name: "Task list", type: "flowlet", filters: [], sorts: [{ field: "title", direction: "asc" }], flowlet: { pluginId: flowlet.id, blockType: "tasks", label: "Task list", bindings: JSON.stringify({ tasks: { ...tasks, view: "flowlet" } }), data: "null" } },
        ],
      });
      await ctx.open(`#page=${tasks.database}&view=flowlet`);
      await page.frameLocator(".flowlet-host .plugin-block-frame").first().getByText("Record the demo video").waitFor();
    },
  },
  // The view's Flowlet in the records too (#2092): the custom calendar's date.
  ...(["flowlet-in-record", "flowlet-in-record-change", "flowlet-in-record-setting"] as const).map((id): Scene => ({
    id,
    group: "Databases",
    title: id === "flowlet-in-record" ? "A Flowlet in a record" : id === "flowlet-in-record-change" ? "A Flowlet in a record: changing the date" : "Flowlet view: in every record",
    covers: ["components/flowlet-host.tsx", "components/flowlet-block.ts", "components/database-view.tsx"],
    steps: async (page, ctx) => {
      const { db, row } = await inventedEvents(ctx);
      if (id === "flowlet-in-record-setting") {
        await ctx.open(`#page=${db}&view=flowlet`);
        await page.frameLocator(".flowlet-host .plugin-block-frame").first().getByRole("button", { name: "Council of Nine" }).first().waitFor();
        await page.getByTitle("View and properties", { exact: true }).click();
        await waitDialog(page, "Configure view");
        await dialog(page, "Configure view").getByLabel("Show in every record too").scrollIntoViewIfNeeded();
        return;
      }
      await ctx.open(`#page=${db}&row=${row}`);
      const frame = page.frameLocator(".flowlet-host.is-record .plugin-block-frame");
      const change = frame.getByRole("button", { name: "Change date" });
      await change.waitFor();
      if (id === "flowlet-in-record-change") {
        await change.click();
        await frame.getByRole("button", { name: "Save date" }).waitFor();
      }
      await page.locator(".flowlet-host.is-record").scrollIntoViewIfNeeded();
    },
  })),
  // Many events on a day, long names on several lines, and the settings for
  // both with the two ways of writing a date (#2016).
  ...(["flowlet-calendar-full", "flowlet-calendar-settings"] as const).map((id) => ({
    id,
    group: "Databases" as const,
    title: id === "flowlet-calendar-full" ? "Custom calendar: ten events per day, long names on several lines" : "Custom calendar: its settings",
    covers: ["official-flowlets/custom-calendar/app.js", "official-flowlets/custom-calendar/style.css"],
    steps: async (page: Page, ctx: SceneContext) => {
      const { db } = await inventedEvents(ctx, true);
      await ctx.open(`#page=${db}&view=flowlet`);
      const frame = page.frameLocator(".flowlet-host .plugin-block-frame").first();
      await frame.locator(".chip.whole").first().waitFor();
      if (id === "flowlet-calendar-settings") {
        await frame.getByRole("button", { name: "Set up" }).click();
        await frame.getByRole("group", { name: "Events in the month" }).scrollIntoViewIfNeeded();
      }
    },
  })),
  {
    id: "flowlet-whiteboard",
    group: "Whiteboard",
    title: "A Flowlet on a whiteboard",
    covers: ["components/whiteboard/flowlet-item.tsx", "components/flowlet-host.tsx", "app/whiteboard-board.css"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const bindings = JSON.stringify(await flowletTasks(ctx));
      const id = await ctx.fixture({ kind: "whiteboard", title: "Launch wall" });
      await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, pageId: id });
      const Y = await import("yjs");
      const data = await (await ctx.api.get(`/api/pages/${id}`)).json();
      const doc = new Y.Doc();
      Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
      const before = Y.encodeStateVector(doc);
      for (const [key, props] of Object.entries({
        tasks: { type: "embed", x: 0, y: 0, w: 360, h: 340, z: 1, flowlet: { pluginId: flowlet.id, blockType: "tasks", label: "Task list" }, flowletBindings: bindings },
        note: { type: "sticky", x: 0, y: 370, w: 160, h: 160, z: 2, text: "Who takes the video?" },
      }))
        doc.getMap("items").set(key, new Y.Map<unknown>(Object.entries(props)));
      const update = Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64");
      await ctx.command({ action: "whiteboard.sync", pageId: id, generation: data.whiteboard.generation, update });
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await page.frameLocator(".wb-flowlet .plugin-block-frame").first().getByText("Record the demo video").waitFor();
      await page.locator('[data-item="tasks"]').getByRole("button", { name: "Use" }).click();
      await page.locator(".wb-flowlet.is-active").waitFor();
    },
  },
  {
    // A turned element's frame and handles turn with it (#1988).
    id: "whiteboard-turned",
    group: "Whiteboard",
    title: "Whiteboard: a rotated element selected",
    covers: ["components/whiteboard/whiteboard.tsx", "components/whiteboard/connect-handles.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "whiteboard", title: "Floor plan" });
      await boardItems(ctx, id, {
        shape: { type: "shape", shape: "rectangle", x: 0, y: 0, w: 240, h: 110, z: 1, rotation: 30, text: "Reception", color: "#d0ebff" },
      });
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await page.locator('[data-item="shape"]').click();
      await page.locator(".wb-selection").waitFor();
      await ctx.settle();
    },
  },
  // Size, rotation and the ends of lines without dragging (#2026).
  ...(
    [
      ["menu", "Whiteboard: the ⋯ menu of a connector", ["components/whiteboard/element-menu.tsx", "components/whiteboard/whiteboard.tsx"], ""],
      ["end", "Whiteboard: what a connector ends at", ["components/whiteboard/element-menu.tsx"], "End …"],
      ["more", "Whiteboard: More, with the element's size", ["components/whiteboard/item-tools.tsx"], ""],
      ["size", "Whiteboard: size and rotation of an element", ["components/size-dialog.tsx"], "Size …"],
    ] as const
  ).map(
    ([id, title, covers, entry]): Scene => ({
      id: `whiteboard-element-${id}`,
      group: "Whiteboard",
      title,
      covers: [...covers],
      steps: async (page, ctx) => {
        const line = id === "menu" || id === "end";
        const board = await ctx.fixture({ kind: "whiteboard", title: "Order process" });
        await boardItems(ctx, board, {
          order: { type: "shape", shape: "rounded", x: 0, y: 0, w: 180, h: 90, z: 1, text: "Order received", fill: "#dbe4ff" },
          check: { type: "shape", shape: "diamond", x: 0, y: 260, w: 180, h: 120, z: 2, rotation: line ? 0 : 15, text: "In stock?", fill: "#fff3bf" },
          ...(line ? { line: { type: "connector", x: 0, y: 0, w: 0, h: 0, z: 3, from: { id: "order", x: 90, y: 90 }, to: { id: "check", x: 90, y: 260 } } } : {}),
        });
        await ctx.open(`#page=${board}`);
        await loaded(page);
        await page.locator('[data-item="check"]').waitFor();
        // Selected by keyboard: a line is hard to hit.
        await page.locator(".whiteboard").focus();
        await page.keyboard.press(line ? "ControlOrMeta+Home" : "ControlOrMeta+End");
        if (line) await page.keyboard.press("ControlOrMeta+ArrowDown");
        await page.locator(".wb-style-bar").getByRole("button", { name: "More", exact: true }).click();
        if (entry) {
          await page.locator(".wb-arrange-menu").getByRole(line ? "menuitem" : "button", { name: entry, exact: true }).click();
          await page.getByRole("dialog").last().waitFor();
        }
        await ctx.settle();
      },
    }),
  ),
  {
    // #1799: vocabulary terms marked on a board, the same card.
    id: "vocabulary-whiteboard",
    group: "Whiteboard",
    title: "Vocabulary terms on a whiteboard",
    covers: ["components/whiteboard/rich-text.tsx"],
    steps: async (page, ctx) => {
      await glossary(ctx);
      const id = await ctx.fixture({ kind: "whiteboard", title: "Service quality" });
      await boardItems(ctx, id, {
        note: { type: "sticky", x: 0, y: 0, w: 200, h: 200, z: 1, text: "Who watches the SLA at night?" },
        text: { type: "text", x: 240, y: 10, w: 280, h: 60, z: 2, text: "Definition of Done for incidents" },
        shape: { type: "shape", shape: "rectangle", x: 240, y: 90, w: 220, h: 110, z: 3, text: "**Churn** rate\n- by month", color: "#d0ebff" },
      });
      await ctx.open(`#page=${id}`);
      await loaded(page);
      const term = page.locator('[data-item="note"] [data-vocabulary]');
      await term.waitFor();
      await (ctx.phone ? term.tap() : term.hover());
      await page.locator(".vocabulary-preview").getByText("Service Level").first().waitFor();
      await ctx.settle();
    },
  },
  {
    id: "flowlet-settings",
    group: "Settings",
    title: "Flowlets – settings with an uploaded Flowlet",
    covers: ["components/flowlet-settings.tsx"],
    steps: async (page, ctx) => {
      await exampleFlowlet(ctx);
      await fixedFlowletDates(page);
      await ctx.open(settingsHash({ area: "settings", section: "extensions" }));
      await page.getByText("Task list 1.0.0").first().waitFor();
    },
  },
  // The Flowlet editor (#1318): code beside the live preview with sample
  // records and the AI, the manifest as a form, publishing – and the choice
  // of a version below a block.
  {
    id: "flowlet-editor",
    group: "Dialogs",
    title: "Flowlet editor – code, preview and AI",
    covers: ["components/flowlet-editor.tsx", "components/flowlet-code-field.tsx", "components/flowlet-preview.ts", "components/flowlet-editor-host.tsx", "app/flowlets.css"],
    steps: async (page, ctx) => {
      const editor = await flowletEditor(page, ctx);
      await editor.locator(".tok-keyword").first().waitFor({ state: "attached" });
      if (ctx.phone) await editor.getByRole("button", { name: "Preview", exact: true }).click();
      await page.frameLocator(".flowlet-preview .plugin-block-frame").getByText("Title 1", { exact: true }).waitFor();
      await ctx.settle();
    },
  },
  {
    id: "flowlet-editor-code",
    group: "Dialogs",
    title: "Flowlet editor on a phone – code",
    devices: ["phone"],
    covers: ["components/flowlet-code-field.tsx"],
    steps: async (page, ctx) => {
      const editor = await flowletEditor(page, ctx);
      await editor.locator(".tok-keyword").first().waitFor({ state: "attached" });
      await ctx.settle();
    },
  },
  {
    id: "flowlet-editor-manifest",
    group: "Dialogs",
    title: "Flowlet editor – manifest",
    covers: ["components/flowlet-editor.tsx"],
    steps: async (page, ctx) => {
      const editor = await flowletEditor(page, ctx);
      if (ctx.phone) await editor.getByRole("button", { name: "Files", exact: true }).click();
      await editor.getByRole("button", { name: "Manifest", exact: true }).click();
      await editor.locator(".flowlet-manifest").waitFor();
      if (!ctx.phone) await page.frameLocator(".flowlet-preview .plugin-block-frame").getByText("Title 1", { exact: true }).waitFor();
      await ctx.settle();
    },
  },
  {
    id: "flowlet-publish",
    group: "Dialogs",
    title: "Flowlet editor – publish a version",
    covers: ["components/flowlet-publish.tsx"],
    steps: async (page, ctx) => {
      const editor = await flowletEditor(page, ctx);
      await editor.getByRole("button", { name: "Publish …", exact: true }).click();
      await page.locator(".flowlet-publish").waitFor();
      await ctx.settle();
    },
  },
  {
    id: "flowlet-block-version",
    group: "Documents & editor",
    title: "Flowlet – choose the block's version",
    covers: ["components/flowlet-block.ts", "components/plugin-block.ts"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const id = await flowletPage(ctx, flowlet, true);
      await ctx.open(`#page=${id}`);
      await page.frameLocator(".flowlet-block .plugin-block-frame").first().getByText("Record the demo video").waitFor();
      await page.locator(".flowlet-block").getByRole("button", { name: "Version", exact: true }).click();
      await page.locator(".flowlet-bindings option").nth(1).waitFor({ state: "attached" });
    },
  },
  // Flowlets from the Marketplace: the gallery's server trusts no key, so
  // what a signed package answers is put in here.
  {
    id: "flowlet-marketplace-settings",
    group: "Settings",
    title: "Flowlets – one from the Marketplace with an update waiting",
    covers: ["components/flowlet-settings.tsx", "app/flowlets.css"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      const from = (version: number) => ({ slug: "task-list", version, publisher: "mara" });
      await page.route("**/api/plugins?workspace=*", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        for (const p of data.plugins) if (p.id === flowlet.id) Object.assign(p, { publisher: "mara", marketplace: from(2) });
        await route.fulfill({ response, json: data });
      });
      await page.route(`**/api/flowlets/versions?plugin=${flowlet.id}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        const active = { ...data.versions.find((v: { hash: string }) => v.hash === data.active), marketplace: from(1) };
        await route.fulfill({ response, json: { ...data, versions: [{ ...active, hash: "b".repeat(64), version: "1.1.0", marketplace: from(2) }, active] } });
      });
      await ctx.open(settingsHash({ area: "settings", section: "extensions" }));
      const source = page.getByRole("link", { name: "View in the marketplace" });
      await source.waitFor();
      await source.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "flowlet-updates",
    group: "Settings",
    title: "Flowlets – looking for updates found a new version",
    covers: ["components/flowlet-settings.tsx", "lib/flowlet-updates.ts"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx);
      await fixedFlowletDates(page);
      await page.route("**/api/plugins?workspace=*", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        for (const p of data.plugins) if (p.id === flowlet.id) Object.assign(p, { publisher: "mara", marketplace: { slug: "task-list", version: 1, publisher: "mara" } });
        await route.fulfill({ response, json: data });
      });
      await page.route("**/api/flowlets/updates?workspace=*", (route) =>
        route.fulfill({ json: { may: true, daily: true, checkedAt: null, updates: { [flowlet.id]: { version: 2, needs: null } } } }),
      );
      await ctx.open(settingsHash({ area: "settings", section: "extensions" }));
      await page.getByRole("button", { name: "Get the new version" }).waitFor();
      await page.getByRole("button", { name: "Look for updates" }).scrollIntoViewIfNeeded();
    },
  },
  // Submitting straight from the publish dialog (#1542): before connecting,
  // and connected (a connection put into this browser; nothing is sent).
  {
    id: "marketplace-publish",
    group: "Dialogs",
    title: "Publish to the marketplace",
    path: (c) => `#page=${c.ids.workflowId}`,
    covers: ["components/marketplace.tsx", "components/marketplace-direct.tsx", "components/file-button.tsx", "app/marketplace.css"],
    steps: async (page) => {
      await page.getByRole("button", { name: "Publish to the marketplace …" }).click();
      await page.locator(".marketplace-direct").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "marketplace-publish-connected",
    group: "Dialogs",
    title: "Publish to the marketplace: connected, with licence and rights",
    path: (c) => `#page=${c.ids.workflowId}`,
    covers: ["components/marketplace.tsx", "components/marketplace-direct.tsx", "app/marketplace.css"],
    steps: async (page) => {
      const publish = page.getByRole("button", { name: "Publish to the marketplace …" });
      await publish.waitFor();
      await page.evaluate(async () => {
        const { user, instance } = await (await fetch("/api/bootstrap")).json();
        const grant = { origin: instance.marketplace.origin, token: `mpg_${"x".repeat(43)}`, expiresAt: Date.now() + 86_400_000, name: "Mara" };
        localStorage.setItem(`flowplan-marketplace-grant:${user.id}`, JSON.stringify(grant));
      });
      await publish.click();
      await page.locator(".marketplace-account").waitFor();
      await page.locator(".marketplace-actions").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "flowlet-marketplace-import",
    group: "Dialogs",
    title: "Install a Flowlet from the Marketplace (an update that asks for more)",
    covers: ["components/flowlet-import.tsx", "components/marketplace.tsx", "app/marketplace.css"],
    steps: async (page, ctx) => {
      await page.route("**/api/marketplace/import", (route) =>
        route.fulfill({
          json: {
            kind: "flowlet",
            title: "Task list",
            summary: { de: "", en: "Tasks of a database, to tick off right in the page." },
            tags: [],
            language: "en",
            minVersion: "0.16.0",
            license: "MIT",
            author: "mara",
            url: "https://marketplace.flowplan.org/t/task-list",
            previews: [],
            size: 9000,
            creates: { name: "Task list", files: 5 },
            flowlet: {
              version: "1.1.0",
              blocks: [{ label: "Task list", icon: "✅" }],
              files: 5,
              size: 9000,
              grants: [
                { grant: "records.read", blocked: false },
                { grant: "records.update", blocked: false },
                { grant: "network:https://api.example.org", blocked: true },
              ],
              publisher: "mara",
              problem: null,
              url: null,
              workspaces: { [ctx.ids.workspaceId]: { state: "update", installed: "1.0.0", wider: ["network:https://api.example.org"], may: true } },
            },
          },
        }),
      );
      await ctx.open(settingsHash({ area: "settings", section: "data" }));
      await page.getByLabel("Import template from file …").setInputFiles({ name: "task-list.flowplan-template", mimeType: "application/zip", buffer: Buffer.from("PK") });
      await waitDialog(page, "Install Flowlet");
      await page.getByRole("button", { name: "Get the new version" }).waitFor();
    },
  },
  {
    id: "flowlet-admin",
    group: "Admin",
    title: "Flowlets – administration",
    covers: ["components/settings/admin/flowlets.tsx"],
    steps: async (page, ctx) => {
      await exampleFlowlet(ctx);
      await page.route("**/api/admin/flowlets", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        if (data.flowlets[0]) data.flowlets[0].publisher = "mara";
        await route.fulfill({ response, json: data });
      });
      await ctx.open(settingsHash({ area: "admin", section: "extensions" }));
      await page.getByText("Flowlets of this instance").first().waitFor();
    },
  },
  {
    id: "group-edit-rights",
    group: "Settings",
    title: "Group – permissions (Create Flowlets)",
    covers: ["components/settings/user/group-edit.tsx"],
    steps: async (page, ctx) => {
      const name = "Flowlet builders";
      const groups = (await (await ctx.api.get(`/api/settings?workspace=${ctx.ids.workspaceId}`)).json().catch(() => ({})))?.groups as { name: string }[] | undefined;
      if (!groups?.some((g) => g.name === name)) await ctx.command({ action: "group.create", workspaceId: ctx.ids.workspaceId, name }).catch(() => {});
      await ctx.open(settingsHash({ area: "settings", section: "groups" }));
      await button(page, `Manage members of ${name}`).first().click();
      await page.getByText("Group permissions").first().waitFor();
    },
  },
  // Replies to requesters by e-mail (#1093): a record that came in through
  // an inbound address with replies on – "Intern | Antwort an Anfragende"
  // above its comment box; and the address in the settings with its
  // review list (a mail from an unlisted sender of an "everyone" address).
  {
    id: "record-requester-reply",
    group: "Databases",
    title: "Record – reply to requester",
    covers: ["components/record-comment-box.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Service desk" });
      const { workspaceId } = ctx.ids;
      await ctx.command({ action: "inbound.save", workspaceId, pageId: db, label: "Support", senders: ["*", "@customer.example"], replies: true });
      const listing = await (await ctx.api.get(`/api/inbound-mail?workspace=${workspaceId}`)).json();
      const address = listing.addresses.find((a: { pageId: string }) => a.pageId === db);
      await ctx.api.post(`/api/inbound-mail/${address.token}`, {
        headers: { origin: ctx.origin },
        data: { from: "Kim <kim@customer.example>", to: "support@example.test", subject: "Printer on floor 2 is offline", text: "Hello, the printer on floor 2 has been offline since this morning.", messageId: `<gallery-${db}@customer.example>` },
      });
      // An unlisted sender without a passed sender check waits for review.
      await ctx.api.post(`/api/inbound-mail/${address.token}`, {
        headers: { origin: ctx.origin },
        data: { from: "new.customer@elsewhere.example", to: "support@example.test", subject: "Question about my invoice", text: "Hi, …", messageId: `<gallery-review-${db}@elsewhere.example>` },
      });
      const { rows } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({ action: "comment.create", pageId: db, rowId: rows[0].id, body: "Checked: the network cable was unplugged. Will reply to Kim." });
      await ctx.open(`#page=${db}&row=${rows[0].id}`);
      const record = dialog(page, RECORD);
      await record.waitFor();
      await record.locator(".record-comment-kind").waitFor();
      await record.locator(".record-feed").scrollIntoViewIfNeeded();
    },
  },
  // A ticket imported with its history (#1285): notes in their original
  // order with "Name (imported)", an internal note marked "Internal" and a
  // system line of the other tool, muted like the activity. Imports need an
  // API token with write access: one is made and revoked again.
  {
    id: "record-imported-notes",
    group: "Databases",
    title: "Record – imported notes (internal, system)",
    covers: ["components/page-comment.tsx", "app/comment-content.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Service desk" });
      const made = await ctx.command({ action: "token.create", name: "Gallery import", scope: "write" });
      try {
        const response = await ctx.api.post("/api/command", {
          headers: { origin: ctx.origin, authorization: `Bearer ${made.token}` },
          data: {
            action: "row.create",
            pageId: db,
            cells: { title: "Create account for the new colleague" },
            createdAt: "2026-12-14T13:02:43+01:00",
            notes: [
              { externalId: 2000006, authorName: "Person B", createdAt: "2026-12-14T13:02:43+01:00", text: "Hi, this also needs the **approval** of the team lead." },
              { externalId: 2000007, authorName: "Person A", createdAt: "2026-12-14T13:30:00+01:00", text: "Asked the team lead, waiting for the OK.", internal: true },
              { externalId: 2000008, authorName: "Person A", createdAt: "2026-12-14T14:54:04+01:00", text: "Person A closed this request", system: true },
            ],
          },
        });
        if (!response.ok()) throw new Error(`row.create: ${response.status()} ${(await response.text()).slice(0, 200)}`);
        const row = await response.json();
        await ctx.open(`#page=${db}&row=${row.id}`);
      } finally {
        await ctx.command({ action: "token.revoke", id: made.id });
      }
      const record = dialog(page, RECORD);
      await record.waitFor();
      await record.locator(".comment-system").waitFor();
      await record.locator(".record-feed").scrollIntoViewIfNeeded();
    },
  },
  // What the server did not answer is not an empty list (#2027).
  {
    id: "members-load-failed",
    group: "Settings",
    title: "Members – the invitations did not load",
    covers: ["components/load-state.tsx", "components/settings-ui.tsx", "components/settings/user-context.tsx", "components/settings/user/members.tsx"],
    steps: async (page, ctx) => {
      await page.route("**/api/settings?workspace=*", (route) => route.fulfill({ status: 500, json: { error: "Internal error" } }));
      await ctx.open("#settings/members");
      await button(page, "Try again").scrollIntoViewIfNeeded();
    },
  },
  // Settings → Freigaben (#1232): the seeded publications, link and form,
  // plus a page with a protected edit link, a viewer link with an end date
  // and an open invitation – seeded once, every variant reuses it.
  {
    id: "sharing-overview",
    group: "Settings",
    title: "Sharing – everything you shared",
    covers: ["components/settings/user/sharing.tsx", "app/settings-sharing.css"],
    steps: async (page, ctx) => {
      await sharingExample(ctx);
      await ctx.open("#settings/sharing");
      await page.locator(".sharing-row").first().waitFor();
    },
  },
  {
    id: "sharing-overview-all",
    group: "Settings",
    title: "Sharing – everyone's (administrators)",
    covers: ["components/settings/user/sharing.tsx"],
    steps: async (page, ctx) => {
      await sharingExample(ctx);
      await ctx.open("#settings/sharing/all");
      await page.locator(".sharing-row").first().waitFor();
    },
  },
  {
    id: "inbound-mail-review",
    group: "Settings",
    title: "Inbound e-mail – replies and review list",
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Support inbox" });
      const { workspaceId } = ctx.ids;
      await ctx.command({ action: "inbound.save", workspaceId, pageId: db, label: "Support inbox", senders: ["*", "@customer.example"], replies: true });
      const listing = await (await ctx.api.get(`/api/inbound-mail?workspace=${workspaceId}`)).json();
      const address = listing.addresses.find((a: { pageId: string }) => a.pageId === db);
      await ctx.api.post(`/api/inbound-mail/${address.token}`, {
        headers: { origin: ctx.origin },
        data: { from: "unknown@elsewhere.example", to: "support@example.test", subject: "Urgent: your account", text: "…", messageId: `<gallery-settings-${db}@elsewhere.example>` },
      });
      await ctx.open("#settings/workspace");
      await page.locator(".inbound-review").first().waitFor();
      await page.locator(".inbound-review").first().scrollIntoViewIfNeeded();
    },
  },
  // A property of the record opened for editing (#519): the panel below
  // the compact value.
  {
    id: "record-property-edit",
    group: "Databases",
    title: "Record – edit a property",
    path: recordPath,
    covers: ["components/record-property-value.tsx"],
    steps: async (page) => {
      await waitDialog(page, RECORD);
      await page.locator("button.record-value").first().click();
      await page.locator(".record-value-popover").first().waitFor();
    },
  },
  // Flashcards (docs/specs/flashcards.md): a database without a card
  // mapping gets "Set up cards" with a study view; the focus mode with
  // a revealed card and the rating buttons.
  {
    id: "study-setup",
    group: "Databases",
    title: "Flashcards: set up cards",
    covers: ["components/database-study.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Spanish A1" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Spanish", type: "text" },
          { id: "answer", name: "English", type: "text" },
        ],
        views: [{ id: "study", name: "Study", type: "study", filters: [], sorts: [], default: true }],
      });
      for (const [title, answer] of [["el perro", "the dog"], ["la ventana", "the window"]]) await ctx.command({ action: "row.create", pageId: db, cells: { title, answer } });
      await ctx.open(`#page=${db}`);
      await waitDialog(page, "Set up cards");
    },
  },
  {
    id: "study-focus",
    group: "Databases",
    title: "Flashcards: focus mode",
    covers: ["components/study/focus.tsx", "components/study/focus-core.tsx", "app/study.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Spanish A1" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Front", type: "text" },
          { id: "back", name: "Back", type: "text" },
        ],
        views: [{ id: "study", name: "Study", type: "study", filters: [], sorts: [], default: true }],
      });
      await ctx.command({ action: "study.settings", pageId: db, settings: { version: 1, front: { field: "title" }, back: { field: "back" } } });
      await ctx.command({ action: "row.create", pageId: db, cells: { title: "¿Dónde está la estación?", back: "Where is the station?" } });
      await ctx.open(`#page=${db}`);
      await button(page, "Start studying").click();
      await button(dialog(page, /^Study: /), /^Show answer/).click();
      await page.locator(".study-ratings").waitFor();
    },
  },
  // The last card's rating is on its way: what comes next depends on it.
  {
    id: "study-rating-late",
    group: "Databases",
    title: "Flashcards: the server is slow to take the last rating",
    covers: ["components/study/focus-core.tsx", "components/study/rating-queue.ts"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish A1", {});
      await ctx.command({ action: "row.create", pageId: db, cells: { title: "el puente", back: "the bridge" } });
      await page.route("**/api/command", async (route) => {
        if (route.request().postDataJSON()?.action === "study.review") return;
        await route.continue();
      });
      await ctx.open(`#page=${db}`);
      await button(page, "Start studying").click();
      await button(dialog(page, /^Study: /), /^Show answer/).click();
      await page.locator(".study-ratings button").last().click();
      await page.locator(".study-focus-loading").waitFor();
    },
  },
  // Card actions (#811): the card list with a flagged, a suspended and a
  // studied card, and the card info with its history.
  {
    id: "study-card-list",
    group: "Databases",
    title: "Flashcards: card list",
    covers: ["components/study/card-list.tsx", "components/study/search-help.tsx"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish A1", { leechThreshold: 4 });
      const rows: string[] = [];
      for (const [title, back] of [["el perro", "the dog"], ["la ventana", "the window"], ["el gato", "the cat"], ["la casa", "the house"]])
        rows.push((await ctx.command({ action: "row.create", pageId: db, cells: { title, back } })).id);
      const zone = "Europe/Berlin";
      await ctx.command({ action: "study.review", pageId: db, rowId: rows[0], sub: "", rating: 4, id: crypto.randomUUID(), zone });
      await ctx.command({ action: "study.card", pageId: db, op: "flag", flag: 1, cards: [{ rowId: rows[0], sub: "" }], zone });
      await ctx.command({ action: "study.card", pageId: db, op: "suspend", cards: [{ rowId: rows[2], sub: "" }], zone });
      await ctx.open(`#page=${db}`);
      await button(page, "Card list").click();
      await dialog(page, "Card list").locator(".study-list-table tbody tr").first().waitFor();
    },
  },
  {
    id: "study-card-menu",
    group: "Databases",
    title: "Flashcards: a card's menu",
    covers: ["components/study/card-menu.tsx"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish A1");
      await ctx.command({ action: "row.create", pageId: db, cells: { title: "el perro", back: "the dog" } });
      await ctx.open(`#page=${db}`);
      await button(page, "Card list").click();
      await button(dialog(page, "Card list"), /^Actions for /).first().click();
      await page.getByRole("menuitem", { name: "Card info" }).waitFor();
    },
  },
  {
    id: "study-card-info",
    group: "Databases",
    title: "Flashcards: card info",
    covers: ["components/study/card-dialogs.tsx"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish A1");
      const row = (await ctx.command({ action: "row.create", pageId: db, cells: { title: "¿Dónde está la estación?", back: "Where is the station?" } })).id;
      const zone = "Europe/Berlin";
      for (const rating of [3, 3]) await ctx.command({ action: "study.review", pageId: db, rowId: row, sub: "", rating, id: crypto.randomUUID(), zone });
      await ctx.open(`#page=${db}`);
      await button(page, "Card list").click();
      const list = dialog(page, "Card list");
      await button(list, /^Actions for /).first().click();
      await page.getByRole("menuitem", { name: "Card info" }).click();
      await dialog(page, "Card info").locator(".study-info-table").waitFor();
    },
  },
  // Flashcards phase 2/3a: cloze, typed and multiple choice cards, the wait
  // screen, the import wizard, the statistics, #study and the widget.
  {
    id: "study-import",
    group: "Databases",
    title: "Flashcards: import cards",
    covers: ["components/study/import.tsx"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Vocabulary");
      await ctx.open(`#page=${db}`);
      await button(page, "Import cards").click();
      const wizard = dialog(page, "Import cards");
      await wizard.getByLabel("Text", { exact: true }).fill("Word\tTranslation\nhola\thello\nperro\tdog\ngato\t\nla casa\tthe house");
      await wizard.locator(".study-import-preview").waitFor();
    },
  },
  // Flashcards phase 3b: the Anki import with its preview and mapping.
  {
    id: "study-anki-import",
    group: "Databases",
    title: "Flashcards: import from Anki",
    covers: ["components/study/anki-import.tsx"],
    steps: async (page, ctx) => {
      const { ankiPackage } = await import("../../tests/helpers/anki-fixture");
      await ctx.open("#study");
      await button(page, "Import from Anki").click();
      const wizard = dialog(page, "Import from Anki");
      await wizard.getByLabel("Anki file").setInputFiles({ name: "Languages.apkg", mimeType: "application/octet-stream", buffer: await ankiPackage(await englishAnkiFixture()) });
      await wizard.locator(".study-anki-notetype").first().waitFor({ timeout: 30_000 });
    },
  },
  {
    id: "study-cloze",
    group: "Databases",
    title: "Flashcards: cloze card",
    covers: ["components/study/card-parts.tsx"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Geography");
      await ctx.command({ action: "row.create", pageId: db, cells: { title: "{{c1::Paris}} lies on the {{c2::Seine::river}}.", back: "Capital of France" } });
      await ctx.open(`#page=${db}`);
      await button(page, "Start studying").click();
      await page.locator(".cloze-gap").first().waitFor();
    },
  },
  // Flashcards phase 6: the mask editor of image occlusion and a card.
  {
    id: "study-occlusion-editor",
    group: "Databases",
    title: "Flashcards: image occlusion editor",
    covers: ["components/study/occlusion-editor.tsx"],
    steps: async (page, ctx) => {
      const { db, rowId } = await occlusionDeck(ctx, "Map regions");
      await ctx.open(`#page=${db}&row=${rowId}`);
      const image = dialog(page, RECORD).locator(".ProseMirror img").first();
      await image.waitFor();
      await image.click();
      await button(page, "More image actions").first().click();
      await page.getByRole("menuitem", { name: "Edit image occlusion (flashcards)" }).click();
      const editor = dialog(page, "Edit image occlusion");
      await editor.locator(".occlusion-edit-layer").waitFor();
      await editor.getByRole("button", { name: /^Card 2: select Rectangle/ }).click();
    },
  },
  {
    id: "study-occlusion",
    group: "Databases",
    title: "Flashcards: image occlusion card",
    covers: ["components/study/occlusion-image.tsx"],
    steps: async (page, ctx) => {
      const { db } = await occlusionDeck(ctx, "Learn the map");
      await ctx.open(`#page=${db}`);
      await button(page, "Start studying").click();
      await page.locator(".occlusion-card .occlusion-mask.asked").first().waitFor();
    },
  },
  {
    id: "study-typed",
    group: "Databases",
    title: "Flashcards: typed answer",
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish typing", { type: { fixed: "typed" } });
      await ctx.command({ action: "row.create", pageId: db, cells: { title: "la estación", back: "the station" } });
      await ctx.open(`#page=${db}`);
      await button(page, "Start studying").click();
      await page.getByLabel("Your answer").fill("the staton");
      await page.getByLabel("Your answer").press("Enter");
      await page.locator(".study-typed-result").waitFor();
    },
  },
  {
    id: "study-choice",
    group: "Databases",
    title: "Flashcards: multiple choice",
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Capitals", { type: { fixed: "choice" } });
      for (const [title, back] of [["Capital of Spain?", "Madrid"], ["Capital of Italy?", "Rome"], ["Capital of Poland?", "Warsaw"], ["Capital of Portugal?", "Lisbon"]])
        await ctx.command({ action: "row.create", pageId: db, cells: { title, back } });
      await ctx.open(`#page=${db}`);
      await button(page, "Start studying").click();
      await page.locator(".study-choice").first().click();
      await page.locator(".study-ratings").waitFor();
    },
  },
  {
    id: "study-stats",
    group: "Databases",
    title: "Flashcards: statistics",
    covers: ["components/study/stats.tsx"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish B1");
      await studied(ctx, db);
      await ctx.open(`#page=${db}`);
      await button(page.locator(".study-deck"), "Statistics").click();
      await page.locator(".study-stats").waitFor();
    },
  },
  {
    // Flashcards phase 8: the FSRS parameters fitted to 1161 synthetic
    // ratings in the browser, with before/after and the recommended retention.
    id: "study-optimize",
    group: "Databases",
    title: "Flashcards: optimise FSRS parameters",
    covers: ["components/study/optimize.tsx"],
    steps: async (page, ctx) => {
      const { syntheticReviews } = await import("../../tests/helpers/fsrs-synthetic");
      const db = await studyDeck(ctx, "Spanish C1");
      await ctx.command({ action: "rows.import", pageId: db, rows: Array.from({ length: 150 }, (_, i) => ({ title: `palabra ${i + 1}`, back: `word ${i + 1}` })) });
      const { rows } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      const ids = (rows as { id: string; cells: { title: string } }[]).sort((a, b) => Number(a.cells.title.split(" ")[1]) - Number(b.cells.title.split(" ")[1])).map((r) => r.id);
      const reviews = syntheticReviews(db, ids);
      for (let i = 0; i < reviews.length; i += 500) await ctx.command({ action: "study.reviews", reviews: reviews.slice(i, i + 500) });
      await ctx.open(`#page=${db}`);
      await button(page.locator(".study-deck"), "My settings").click();
      await button(dialog(page, "My settings"), "Optimize parameters …").click();
      const optimize = dialog(page, "Optimize parameters");
      await button(optimize, "Optimize").click();
      await optimize.locator(".study-optimize-result").waitFor({ timeout: 60_000 });
    },
  },
  {
    id: "study-screen",
    group: "Pages",
    title: "Flashcards: #study",
    covers: ["components/study/screen.tsx"],
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish A1");
      await studied(ctx, db);
      await ctx.open("#study");
      await page.locator(".study-deck-list").waitFor();
    },
  },
  {
    id: "home-study-widget",
    group: "Pages",
    title: "Start page: cards for today",
    steps: async (page, ctx) => {
      const db = await studyDeck(ctx, "Spanish A1");
      for (const [title, back] of [["hola", "hello"], ["perro", "dog"], ["gato", "cat"]]) await ctx.command({ action: "row.create", pageId: db, cells: { title, back } });
      await withHomeLayout(ctx, [{ id: "cards", kind: "study", size: "m", config: {} }], async () => {
        await ctx.open("#home");
        await page.locator(".home-study-total").waitFor();
      });
    },
  },
  {
    // A due date with a time ("+ Time", #314) and a weekly repeating task
    // that counts on from it, with a second date property to choose from.
    id: "record-date-time-repeat",
    group: "Databases",
    title: "Record with a time and a repeating task",
    covers: ["components/record-repeat.tsx", "components/skip-occurrence.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Appointments" });
      const read = async () => (await ctx.api.get(`/api/pages/${db}`)).json();
      const { database } = await read();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [...database.fields, { id: "start", name: "Start", type: "date" }],
        views: database.views,
      });
      const row = await ctx.command({
        action: "row.create",
        pageId: db,
        cells: { title: "Weekly report", date: "2026-10-12T07:30:00Z", start: "2026-10-05" },
      });
      const version = (await read()).rows.find((r: { id: string }) => r.id === row.id).version;
      await ctx.command({
        action: "row.repeat",
        pageId: db,
        rowId: row.id,
        version,
        repeat: { freq: "weekly", interval: 1, weekdays: [1], field: "date", timeZone: "UTC" },
      });
      await ctx.open(`#page=${db}&row=${row.id}`);
      await waitDialog(page, RECORD);
    },
  },
  {
    id: "record-share",
    group: "Databases",
    title: "Share a record",
    path: recordPath,
    covers: ["components/record-share-dialog.tsx", "components/share-links.tsx"],
    steps: async (page, ctx) => {
      const record = dialog(page, RECORD);
      if (ctx.phone) {
        await button(record, "More actions").click();
        await button(page.locator(".phone-action-sheet"), "Share").click();
      } else await record.getByRole("button", { name: "Share" }).first().click();
      await waitDialog(page, "Share record");
    },
  },
  {
    id: "record-select-cell",
    group: "Databases",
    title: "Select cell editor",
    path: dbPath,
    devices: ["desktop"],
    covers: ["components/option-picker.tsx", "components/inline-cell-editor.tsx"],
    steps: async (page) => {
      await page.locator(".data-table tbody tr").first().getByRole("gridcell", { name: "In progress" }).click();
      await page.keyboard.press("Enter");
    },
  },
  // A record's multi-select open: the chosen values above the search, each
  // with its ✕ (#2099) – on phones in the sheet, in more than one line.
  {
    id: "record-multi-select",
    group: "Databases",
    title: "Multi-select of a record: the chosen values",
    covers: ["components/option-picker.tsx", "app/option-colors.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Campaign" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      const options = ["Design", "Product", "Engineering", "Marketing", "Customer support", "Legal", "Sales"];
      await ctx.command({ action: "database.update", pageId: db, version: database.version, fields: [database.fields[0], { id: "teams", name: "Teams", type: "multiselect", options }], views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true }] });
      const { id: row } = await ctx.command({ action: "row.create", pageId: db, cells: { [database.fields[0].id]: "Spring campaign", teams: options.slice(0, 6) } });
      await ctx.open(`#page=${db}&row=${row}`);
      await waitDialog(page, RECORD);
      await page.getByRole("button", { name: /^Teams: .*, change$/ }).click();
      await page.getByRole("group", { name: "Chosen: Teams" }).waitFor();
    },
  },
  // The cell the arrow keys reached, with its focus ring (#2033).
  {
    id: "record-cell-focus",
    group: "Databases",
    title: "Table cell reached with the arrow keys",
    path: dbPath,
    devices: ["desktop"],
    covers: ["components/table-cell-keys.ts"],
    steps: async (page) => {
      await page.locator(".data-table tbody .row-title-link").first().focus();
      await page.keyboard.press("ArrowRight");
      await page.locator(".data-table tbody td:focus-visible").waitFor();
    },
  },
  // A table's date opens its editor in a popover beside the cell (#607),
  // also with "+ Time" (date, time, buttons and time zone). Phones open the
  // date sheet ("phone-database-table-date").
  {
    id: "record-date-cell",
    group: "Databases",
    title: "Date cell editor",
    path: dbPath,
    devices: ["desktop"],
    covers: ["components/cell-popover.tsx"],
    steps: async (page) => {
      await page.locator(".data-table tbody tr").first().getByRole("gridcell", { name: "Oct 12, 2026" }).click();
      await page.locator(".cell-popover input[type=date]").waitFor();
    },
  },
  {
    id: "record-date-cell-time",
    group: "Databases",
    title: "Date cell editor with a time",
    path: dbPath,
    devices: ["desktop"],
    steps: async (page) => {
      await page.locator(".data-table tbody tr").first().getByRole("gridcell", { name: "Oct 12, 2026" }).click();
      await page.locator(".cell-popover").getByRole("button", { name: /^Time|^Add time/ }).click();
      await page.locator(".cell-popover input[type=time]").waitFor();
    },
  },
  // The shared month grid (#1137) below a date property's field, behind
  // "Calendar".
  {
    id: "record-date-cell-calendar",
    group: "Databases",
    title: "Date cell editor with the calendar",
    path: dbPath,
    devices: ["desktop"],
    steps: async (page) => {
      await page.locator(".data-table tbody tr").first().getByRole("gridcell", { name: "Oct 12, 2026" }).click();
      await page.locator(".cell-popover .date-calendar-toggle").click();
      await page.locator(".cell-popover .dp-day.selected").waitFor();
    },
  },
  // "Wrap cells" (#638): long notes and several tags on more than one line,
  // each row as tall as its tallest cell (ten lines at most).
  {
    id: "database-table-wrapped",
    group: "Databases",
    title: "Table with wrapped cells",
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Release plan" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [...database.fields, { id: "notes", name: "Notes", type: "text" }],
        views: database.views.map((v: { type: string }) => (v.type === "table" ? { ...v, wrapCells: true } : v)),
      });
      const long = "Check the migration on a copy of the production data first, then write down every step that needed a manual fix. ";
      for (const cells of [
        { title: "Prepare the release notes for the next version", status: "In progress", tags: ["Design", "Product", "Engineering"], notes: long.repeat(2) },
        { title: "Short one", status: "Done", tags: ["Design"], notes: "Done." },
        { title: "A very long note", status: "Not started", notes: long.repeat(8) },
      ])
        await ctx.command({ action: "row.create", pageId: db, cells });
      await ctx.open(`#page=${db}`);
      if (ctx.phone) await button(page, "Show as a table").click();
      await page.locator(".data-table.wrap-cells tbody tr").nth(2).waitFor();
    },
  },
  // One column wrapped, the others on one line, and a property with a
  // description (#2136).
  {
    id: "database-column-description",
    group: "Databases",
    title: "One wrapped column and a property's description",
    covers: ["components/description-tip.ts", "components/column-header-menu.tsx", "components/database-view.tsx", "lib/wrap-columns.ts"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Release plan" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      const about = "The step in our release process.\nOnly the release lead sets it to Done.";
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          ...database.fields.map((f: { id: string }) => (f.id === "status" ? { ...f, description: about } : f)),
          { id: "notes", name: "Notes", type: "text" },
          { id: "log", name: "Log", type: "text" },
        ],
        views: database.views.map((v: { type: string }) => (v.type === "table" ? { ...v, description: "Everything that ships next", wrapFields: { notes: true } } : v)),
      });
      const long = "Check the migration on a copy of the production data first, then write down every step that needed a manual fix. ";
      const { id: row } = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Prepare the release notes", status: "In progress", notes: long, log: long } });
      await ctx.command({ action: "row.create", pageId: db, cells: { title: "Short one", status: "Done", notes: "Done.", log: long } });
      if (ctx.phone) {
        await ctx.open(`#page=${db}&row=${row}`);
        await page.getByRole("button", { name: "Status", exact: true }).tap();
      } else {
        await ctx.open(`#page=${db}`);
        await page.locator('.data-table thead th[data-field-id="status"] button').first().hover();
      }
      await page.locator(".description-tip").waitFor();
    },
  },
  // Files cells with "Wrap cells" (#1311): several product photos of a
  // record as thumbnails side by side, wrapping, as big as the column
  // allows; a PDF stays a chip after them.
  {
    id: "database-table-wrapped-files",
    group: "Databases",
    title: "Table with wrapped cells – image thumbnails",
    covers: ["components/file-thumbnails.tsx", "lib/file-thumbnails.ts"],
    steps: async (page, ctx) => {
      await productPhotos(page, ctx);
      await page.locator(".data-table.wrap-cells .file-thumb img").nth(5).waitFor();
    },
  },
  // A thumbnail opens the viewer with all of the record's photos (#1311).
  {
    id: "database-table-wrapped-files-viewer",
    group: "Databases",
    title: "Table with wrapped cells – photos in the viewer",
    covers: ["components/file-image-viewer.tsx", "components/expand-viewer.tsx", "components/expand-viewer-picture.ts", "components/image-viewer.tsx", "components/expand-host.tsx"],
    steps: async (page, ctx) => {
      await productPhotos(page, ctx);
      await page.locator(".data-table.wrap-cells .file-thumb").nth(1).click();
      await page.locator(".image-viewer .expand-viewer-count").waitFor();
      await page.locator(".image-viewer .expand-viewer-frame[data-placed]:not([data-loading])").waitFor();
    },
  },
  // The same while the photo itself is on its way (held here): its small
  // version in the frame's final size, a quiet spinner in the corner.
  {
    id: "picture-viewer-loading",
    group: "Databases",
    title: "A photo in the viewer while it loads – the small version in its place",
    covers: ["components/expand-viewer-picture.ts", "components/expand-viewer-loading.tsx", "components/expand-viewer.tsx"],
    steps: async (page, ctx) => {
      await productPhotos(page, ctx);
      await page.route(/\/api\/files\/[0-9a-f-]{36}$/, () => {});
      await page.locator(".data-table.wrap-cells .file-thumb").nth(1).click();
      await page.locator(".image-viewer .expand-viewer-frame[data-placed] > span.expand-viewer-content").waitFor();
      await page.locator(".image-viewer .expand-viewer-wait[data-over]").waitFor();
    },
  },
  // And when it does not come, nor its small version.
  {
    id: "picture-viewer-failed",
    group: "Databases",
    title: "A photo in the viewer that did not load",
    covers: ["components/expand-viewer.tsx", "components/load-state.tsx"],
    steps: async (page, ctx) => {
      await page.route(/\/api\/files\/(placeholders|[0-9a-f-]{36}$|[0-9a-f-]{36}\?small=480$)/, (route) => route.abort());
      await productPhotos(page, ctx);
      await page.locator(".data-table.wrap-cells .file-thumb").nth(1).click();
      await page.locator(".image-viewer .expand-viewer-failed [role=alert]").waitFor();
    },
  },
  // Several frozen columns (#1172) and pages (#1173) of a wide table with
  // its compact footer (#1174), scrolled sideways by the Status column: it
  // has gone under the frozen ones, Amount comes right after them.
  // Zebra rows ("Alternate row shading") and "select all" with pages: the
  // header box takes the page, the selection bar offers every record.
  {
    id: "database-table-zebra-select-page",
    group: "Databases",
    title: "Table with zebra rows and “Select all 45”",
    covers: ["lib/table-selection.ts", "components/database-view.tsx"],
    steps: async (page, ctx) => {
      await frozenTable(page, ctx, { zebra: true });
      await page.getByRole("checkbox", { name: "Select all visible records" }).check();
      await page.getByRole("button", { name: "Select all 45", exact: true }).waitFor();
      await page.mouse.move(0, 0);
    },
  },
  {
    id: "database-table-frozen-pages",
    group: "Databases",
    title: "Table with frozen columns and pages",
    covers: ["components/table-pager.tsx"],
    steps: async (page, ctx) => {
      await frozenTable(page, ctx);
      await page.locator(".data-table-scroll").evaluate((el) => {
        el.scrollLeft = el.querySelector("th[data-field-id=status]")?.getBoundingClientRect().width ?? 180;
      });
      await page.waitForTimeout(200);
    },
  },
  {
    id: "database-column-freeze-menu",
    group: "Databases",
    title: "Column header menu with “Freeze column”",
    devices: ["desktop"],
    covers: ["components/column-header-menu.tsx"],
    steps: async (page, ctx) => {
      await frozenTable(page, ctx);
      await page.locator(".configurable-table th[data-field-id=status]").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Freeze column" }).waitFor();
    },
  },
  // "Add filter" there (#1793): the filters with the column chosen.
  {
    id: "database-column-add-filter",
    group: "Databases",
    title: "Filters opened from a column header, the column chosen",
    devices: ["desktop"],
    covers: ["components/column-header-menu.tsx", "components/database-toolbar.tsx"],
    steps: async (page, ctx) => {
      await frozenTable(page, ctx);
      await page.locator(".configurable-table th[data-field-id=status]").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Add filter" }).click();
      await page.getByRole("dialog", { name: "Filters" }).getByRole("group", { name: "Condition 1" }).waitFor();
    },
  },
  {
    id: "form-public",
    group: "Public",
    title: "Form (public)",
    path: (c) => `/forms/${c.ids.formToken}`,
    signedOut: true,
    covers: ["app/forms/[token]/page.tsx", "components/form-client.tsx", "components/public-brand.tsx"],
  },
  // Sent without any answer (#1564): the form asks for at least one.
  {
    id: "form-public-empty",
    group: "Public",
    title: "Form (public) – sent empty",
    signedOut: true,
    covers: ["components/form-flow.tsx"],
    steps: async (page, ctx) => {
      const { token } = await richTextForm(ctx, []);
      await ctx.open(`/forms/${token}`);
      await button(page, "Send answer").click();
      await page.getByText("Please fill in at least one field.").scrollIntoViewIfNeeded();
    },
  },
  // A long text question with formatting and a picture (#1269), next to a
  // plain long text question: both use the form's full width.
  {
    id: "form-public-rich-text",
    group: "Public",
    title: "Form (public) – long text with formatting and pictures",
    signedOut: true,
    fullPage: true,
    covers: [
      "components/form-rich-answer-editor.tsx",
      "components/form-rich-answer.tsx",
      "components/form-questions.tsx",
      "components/form-client.tsx",
      "components/public-brand.tsx",
      "app/form-rich-text.css",
    ],
    steps: async (page, ctx) => {
      const { diagramPng } = await import("../../tests/helpers/png");
      const { token } = await richTextForm(ctx);
      await ctx.open(`/forms/${token}`);
      await page.getByRole("textbox", { name: "Subject" }).fill("Printer on floor 2 is offline");
      const editor = page.getByRole("textbox", { name: "Description" });
      await editor.waitFor();
      await editor.click();
      await page.keyboard.type("Since this morning the printer ");
      await button(page, /^Bold/).click();
      await page.keyboard.type("does not answer");
      await button(page, /^Bold/).click();
      await page.keyboard.type(". What I tried:");
      await page.keyboard.press("Enter");
      await page.keyboard.type("- Switched it off and on");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Checked the cable");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(page, "Insert picture").click()]);
      await chooser.setFiles({ name: "printer-display.png", mimeType: "image/png", buffer: diagramPng(480, 300) });
      await page.locator(".form-rich-image").waitFor();
      await page.locator(".form-rich-image").evaluate((img: HTMLImageElement) => img.decode().catch(() => {}));
    },
  },
];

const whiteboardScenes: Scene[] = [
  {
    id: "whiteboard-insert",
    group: "Whiteboard",
    title: "Insert and more",
    covers: ["components/whiteboard/whiteboard.tsx"],
    steps: async (page, ctx) => {
      // "Flowlet" is offered where one is installed (as in "Add a view").
      await exampleFlowlet(ctx);
      await ctx.open(`#page=${ctx.ids.whiteboardId}`);
      await loaded(page);
      await boardInsert(page);
      await page.locator(".wb-plus, .wb-sheet").getByRole("button", { name: "Flowlet", exact: true }).waitFor();
    },
  },
  {
    id: "whiteboard-moderation",
    group: "Whiteboard",
    title: "Moderation",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    covers: ["components/whiteboard/whiteboard.tsx", "components/whiteboard/render.tsx", "components/whiteboard/board-cursors.tsx", "components/whiteboard/board-timer.tsx"],
    steps: async (page) => {
      await button(page, "Facilitation").click();
      await waitDialog(page, "Facilitation");
    },
  },
  {
    id: "whiteboard-view",
    group: "Whiteboard",
    title: "View and actions",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    steps: async (page) => {
      await button(page, "View and actions").click();
      await waitDialog(page, "View and actions");
    },
  },
  // The page's title card over the board (#994): the scene "whiteboard"
  // shows it open on a computer and collapsed on a phone; this one the
  // other way round.
  {
    id: "whiteboard-title-card",
    group: "Whiteboard",
    title: "Title card (toggled)",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    covers: ["components/whiteboard/title-card.tsx", "app/whiteboard-title-card.css"],
    steps: async (page) => {
      await page.locator(".wb-canvas").first().waitFor({ timeout: 20_000 });
      await page.locator(".wb-title-card-toggle").click();
      await loaded(page);
    },
  },
  {
    id: "whiteboard-export",
    group: "Whiteboard",
    title: "Export the board",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    covers: ["components/whiteboard/export-dialog.tsx"],
    steps: async (page) => {
      await button(page, "View and actions").click();
      await waitDialog(page, "View and actions");
      await page.getByText("Export … (PNG, SVG, PDF)", { exact: true }).first().click();
      await waitDialog(page, "Export");
    },
  },
  {
    id: "whiteboard-templates",
    group: "Whiteboard",
    title: "Board templates",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    covers: ["components/whiteboard/template-gallery.tsx"],
    steps: async (page) => {
      await boardInsert(page, "Templates");
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    id: "whiteboard-shapes",
    group: "Whiteboard",
    title: "Shape library",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    covers: ["components/whiteboard/shape-library.tsx", "app/whiteboard-diagrams.css"],
    steps: async (page) => {
      await boardInsert(page, "Shape library");
      await waitDialog(page, "Shape library");
    },
  },
  ...(
    [
      ["media", "Search images and icons", "Images and symbols", "components/whiteboard/media-search.tsx"],
      ["media-icons", "Search images and icons", "Icons and their colours", "components/whiteboard/media-search.tsx"],
      ["embed", "Embed", "Embed", "components/whiteboard/embed-dialog.tsx"],
      ["mermaid", "Import Mermaid/PlantUML …", "Import Mermaid/PlantUML", "components/whiteboard/diagram-panels.tsx"],
      ["racks", "Racks", "Racks and devices", "components/whiteboard/rack-panels.tsx"],
      ["relations", "Relations as diagram …", "Relations as diagram", "components/whiteboard/relation-graph.tsx"],
      ["emoji", "Emoji", "Emoji", ""],
      ["stamp", "Stamp", "Stamps", ""],
    ] as const
  ).map(
    ([id, name, title, cover]): Scene => ({
      id: `whiteboard-${id}`,
      group: "Whiteboard",
      title,
      path: (c) => `#page=${c.ids.whiteboardId}`,
      ...(cover ? { covers: [cover] } : {}),
      steps: async (page) => {
        await boardInsert(page, name);
        // Stamps and emoji open a panel at the rail, the others a dialog.
        if (id !== "stamp" && id !== "emoji") await page.getByRole("dialog").last().waitFor();
        if (id === "media-icons") await page.getByRole("tab", { name: "Icons", exact: true }).click();
      },
    }),
  ),
  // Tables (#455): the colour popover of a table, and a video from a cell.
  {
    id: "whiteboard-table-colours",
    group: "Whiteboard",
    title: "Table colours",
    covers: ["components/whiteboard/table-tools.tsx"],
    steps: async (page, ctx) => {
      await boardTable(page, ctx);
      await button(page, "Color of row or column").click();
      await waitDialog(page, "Table colors");
    },
  },
  {
    id: "whiteboard-cell-player",
    group: "Whiteboard",
    title: "Video from a table cell",
    covers: ["components/whiteboard/player-dialog.tsx"],
    steps: async (page, ctx) => {
      const table = await boardTable(page, ctx);
      await table.locator("[data-cell='1:0']").dblclick();
      await page.keyboard.type("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
      await page.keyboard.press("Escape");
      await button(page, "Play YouTube").click();
      await waitDialog(page, "YouTube");
    },
  },
  // Mind maps (docs/specs/mind-maps.md): a map with a folded branch and a
  // selected topic – on phones with the topic's bar at the bottom – its
  // context menu and the shortcut column.
  {
    id: "whiteboard-mindmap",
    group: "Whiteboard",
    title: "Mind map",
    covers: ["components/whiteboard/mindmap.tsx"],
    steps: async (page, ctx) => {
      await boardMindMap(page, ctx);
    },
  },
  {
    id: "whiteboard-mindmap-menu",
    group: "Whiteboard",
    title: "Mind map: topic menu",
    devices: ["desktop"],
    covers: ["components/whiteboard/mindmap.tsx"],
    steps: async (page, ctx) => {
      const topic = await boardMindMap(page, ctx);
      await topic.click({ button: "right" });
      await page.locator(".wb-mind-menu").getByRole("menu").waitFor();
    },
  },
  {
    id: "whiteboard-mindmap-help",
    group: "Whiteboard",
    title: "Mind map: shortcuts",
    devices: ["desktop"],
    covers: ["components/whiteboard/mindmap.tsx"],
    steps: async (page, ctx) => {
      await boardMindMap(page, ctx);
      await button(page, "Shortcuts").click();
      await page.getByLabel("Mind map shortcuts").waitFor();
    },
  },
  {
    id: "whiteboard-draw",
    group: "Whiteboard",
    title: "Pen options",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    covers: ["components/whiteboard/pen-options.tsx", "components/whiteboard/pen-draft.tsx"],
    steps: async (page) => {
      await button(page, "Draw").click();
    },
  },
  {
    // The colour wheel besides the palettes (#455), here in the pen's options.
    id: "whiteboard-own-color",
    group: "Whiteboard",
    title: "Custom colour",
    path: (c) => `#page=${c.ids.whiteboardId}`,
    covers: ["components/whiteboard/board-color-picker.tsx"],
    steps: async (page) => {
      await button(page, "Draw").click();
      await page.locator(".wb-pen-menu").getByRole("button", { name: "Custom color", exact: true }).click();
      await page.locator(".wb-own-color-panel .color-picker").waitFor();
    },
  },
];

// On the real day: opening a journal creates today's page, and the server
// takes no day but its own.
const journalScenes: Scene[] = [
  {
    // #2015: the heatmap with earlier years, the list by month and year with
    // a tracker and a relation on each day.
    id: "journal-years",
    group: "Journal",
    title: "Journal of several years",
    covers: ["components/journal-view.tsx", "components/journal-heatmap.tsx", "components/journal-list.tsx", "app/journal-overview.css"],
    steps: async (page, ctx) => {
      await longJournal(page, ctx);
      await page.getByRole("button", { name: "Earlier year" }).waitFor();
      await ctx.shot("list", "The days by month and year");
      await page.getByLabel("Jump to a month or year").selectOption("2025");
      await page.getByRole("button", { name: /^2025, / }).waitFor();
    },
  },
  {
    // #2015: what the journal's page and its list show.
    id: "journal-settings-overview",
    group: "Journal",
    title: "Journal settings: overview",
    path: (c) => `#page=${c.ids.journalId}`,
    covers: ["components/journal-overview-settings.tsx", "app/journal-overview.css"],
    steps: async (page) => {
      await button(page, "Set up journal").click();
      await waitDialog(page, "Set up journal");
      const settings = dialog(page, "Set up journal").first();
      await settings.getByRole("tab", { name: "Overview" }).click();
      await settings.getByRole("group", { name: "Above the days" }).waitFor();
    },
  },
  {
    // #2015: the heatmap above a day, unfolded.
    id: "journal-day-heatmap",
    group: "Journal",
    title: "Heatmap above a day",
    covers: ["components/journal-nav.tsx", "components/journal-heatmap.tsx"],
    realTime: true,
    steps: async (page, ctx) => {
      const journal = await ctx.fixture({ kind: "journal", title: "Diary" });
      await ctx.command({ action: "journal.settings", pageId: journal, options: { dayOverview: true } });
      await ctx.open(`#page=${journal}`);
      await page.locator(".journal-today").click();
      await editor(page).waitFor();
      await page.getByRole("button", { name: "Heatmap", exact: true }).click();
      await page.locator(".journal-heatmap").waitFor();
    },
  },
  {
    id: "journal-today",
    group: "Journal",
    title: "Today's page",
    path: (c) => `#page=${c.ids.journalId}`,
    realTime: true,
    steps: async (page) => {
      await page.locator(".journal-today").click();
      await editor(page).waitFor();
    },
  },
  {
    id: "journal-pick-day",
    group: "Journal",
    title: "Pick a day",
    path: (c) => `#page=${c.ids.journalId}`,
    covers: ["components/journal-nav.tsx"],
    realTime: true,
    steps: async (page) => {
      await page.locator(".journal-today").click();
      await editor(page).waitFor();
      await page.getByRole("button", { name: /^Choose a day/ }).click();
      await waitDialog(page, "Choose a day in the journal");
    },
  },
  {
    id: "journal-settings",
    group: "Journal",
    title: "Journal settings",
    path: (c) => `#page=${c.ids.journalId}`,
    covers: ["components/journal-parts.tsx"],
    realTime: true,
    steps: async (page) => {
      await button(page, "Set up journal").click();
      await waitDialog(page, "Set up journal");
    },
  },
  {
    // The lock screen of a journal with a PIN (components/lock-screen.tsx):
    // one box per digit, three typed; an owner sees "Forgot PIN?".
    id: "journal-lock",
    group: "Journal",
    title: "Journal locked with a PIN",
    covers: ["components/journal-parts.tsx", "components/lock-screen.tsx"],
    steps: async (page, ctx) => {
      await lockedJournal(page, ctx);
      const pin = page.getByLabel("PIN", { exact: true });
      await pin.pressSequentially("246");
      await page.locator(".pin-box.filled").nth(2).waitFor();
    },
  },
  {
    // A wrong PIN: the boxes empty, the message below them.
    id: "journal-lock-wrong",
    group: "Journal",
    title: "Journal locked with a PIN (wrong PIN)",
    covers: ["components/journal-parts.tsx", "components/lock-screen.tsx"],
    steps: async (page, ctx) => {
      await lockedJournal(page, ctx);
      await page.getByLabel("PIN", { exact: true }).fill("135791");
      await page.locator(".journal-lock-error").waitFor();
      await page.locator(".pin-field:not(.shaking)").waitFor();
    },
  },
  {
    // The lock screen of a journal with a PIN, as the person who set it sees
    // it: the PIN, and "Unlock with passkey" (components/passkey-unlock.ts).
    // The seeded account has no passkey: the server's answer says it has.
    id: "journal-lock-passkey",
    group: "Journal",
    title: "Journal locked with a PIN (passkey)",
    covers: ["components/journal-parts.tsx", "components/passkey-unlock.ts", "components/lock-screen.tsx"],
    steps: async (page, ctx) => {
      await lockedJournal(page, ctx, (locked) => {
        locked.passkey = true;
      });
      await button(page, "Unlock with passkey").waitFor();
    },
  },
  {
    // The lock screen of a protected page (#950, components/protected-lock.tsx):
    // the space's password, a passkey as the main way in and the reset for
    // an owner. The server's answer says the page is protected – no password
    // is set on the seeded space, so the other scenes stay as they are.
    id: "protected-lock",
    group: "Pages",
    title: "Protected page locked (password and passkey)",
    covers: ["components/protected-lock.tsx", "app/protected-pages.css", "components/lock-screen.tsx"],
    steps: async (page, ctx) => {
      const pageId = await ctx.fixture({ title: "Salaries 2027" });
      const boot = (await (await ctx.api.get("/api/bootstrap")).json()) as { spaces?: { id: string; name: string }[] };
      const spaceName = boot.spaces?.find((s) => s.id === ctx.ids.spaceId)?.name ?? "Team";
      await page.route(
        (url) => url.pathname === `/api/pages/${pageId}`,
        async (route) => {
          const response = await route.fetch();
          const data = await response.json();
          data.locked = {
            journalId: "",
            protected: { spaceId: ctx.ids.spaceId, spaceName, password: true, passkey: true, canReset: true, canManage: true },
          };
          data.html = "";
          data.state = null;
          await route.fulfill({ response, json: data });
        },
      );
      await ctx.open(`#page=${pageId}`);
      await button(page, "Unlock with passkey").waitFor();
    },
  },
  {
    // The same lock screen in the iPhone app with Face ID set up there
    // (components/app-unlock.tsx, lib/app-unlock.ts): "Unlock with Face ID".
    id: "journal-lock-app-unlock",
    group: "Journal",
    title: "Journal locked with a PIN (Face ID in the app)",
    covers: ["components/journal-parts.tsx", "components/app-unlock.tsx", "components/lock-screen.tsx"],
    steps: async (page, ctx) => {
      await lockedJournalWithApp(page, ctx, { allowed: true, key: true, ready: true });
      await button(page, "Unlock with Face ID").waitFor();
    },
  },
  {
    // Not set up yet: the offer below the PIN.
    id: "journal-lock-app-offer",
    group: "Journal",
    title: "Journal locked with a PIN (offer Face ID in the app)",
    covers: ["components/journal-parts.tsx", "components/app-unlock.tsx", "components/lock-screen.tsx"],
    steps: async (page, ctx) => {
      await lockedJournalWithApp(page, ctx, { allowed: true, key: false, ready: false });
      await page.getByLabel("Unlock with Face ID in this app from now on").waitFor();
    },
  },
  {
    // The "Days" tab: how new days are named (#560, #571).
    id: "journal-settings-days",
    group: "Journal",
    title: "Journal settings: days",
    path: (c) => `#page=${c.ids.journalId}`,
    realTime: true,
    steps: async (page) => {
      await button(page, "Set up journal").click();
      await waitDialog(page, "Set up journal");
      const settings = dialog(page, "Set up journal").first();
      await settings.getByRole("tab", { name: "Days" }).click();
      await settings.getByRole("group", { name: "Day title" }).scrollIntoViewIfNeeded();
    },
  },
  {
    id: "journal-review",
    group: "Journal",
    title: "Review",
    path: (c) => `#page=${c.ids.journalId}`,
    realTime: true,
    steps: async (page) => {
      await button(page, "Review").click();
      await waitDialog(page, "Review");
    },
  },
  {
    id: "journal-calendar",
    group: "Journal",
    title: "Journal as a calendar",
    path: (c) => `#page=${c.ids.journalId}`,
    realTime: true,
    steps: async (page) => {
      await page.getByRole("group", { name: "Display" }).getByRole("button", { name: "Calendar" }).click();
    },
  },
];

// The settings of many tags at once (#1874), see manyTags.
const TAG_BULK_COVERS = ["components/settings/user/tags.tsx", "components/settings/user/tag-bulk.tsx", "app/page-properties.css"];
const dialogScenes: Scene[] = [
  {
    id: "search-palette",
    group: "Dialogs",
    title: "Search palette",
    covers: ["components/workspace-app.tsx"],
    path: "#home",
    steps: async (page) => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill("Pro");
      await dialog(page, "Quick search").getByText("Project brief").first().waitFor();
    },
  },
  {
    // Only a filter hides the hit: one click drops it; and a page of the name.
    id: "search-nothing-found",
    group: "Dialogs",
    title: "Quick search: nothing found with a filter, create a page",
    covers: ["components/command-palette.tsx", "app/command-palette.css"],
    path: "#home",
    steps: async (page) => {
      await page.keyboard.press("ControlOrMeta+k");
      const search = dialog(page, "Quick search");
      await search.getByRole("radio", { name: "Whiteboards" }).click();
      await page.getByLabel("Search or command").fill("Project brief");
      await search.getByText("without the filter").waitFor();
      await search.getByText("Create page “Project brief”").waitFor();
    },
  },
  {
    // Phones: space, order, tag and "Save as collection" behind one icon.
    id: "search-options",
    group: "Dialogs",
    title: "Quick search: search options (phone)",
    covers: ["components/command-palette.tsx", "app/command-palette.css"],
    devices: ["phone"],
    path: "#home",
    steps: async (page) => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill("Pro");
      await page.getByRole("button", { name: "Search options" }).click();
      await waitDialog(page, "Search options");
    },
  },
  {
    id: "command-palette",
    group: "Dialogs",
    title: "Command palette (>)",
    covers: ["components/command-palette.tsx", "app/command-palette.css"],
    path: "#home",
    steps: async (page) => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill(">");
    },
  },
  {
    // Tab sets (#1961): opened from the quick search with one tab, then the
    // menu at the end of the tab bar. The sets are added to the answer, so
    // the account of the other scenes has none.
    id: "tab-sets-menu",
    group: "Dialogs",
    title: "Tab sets: the menu at the end of the tab bar",
    devices: ["desktop"],
    covers: ["components/tab-sets.tsx", "components/frame-tabs.tsx", "lib/tab-sets.ts"],
    steps: async (page, ctx) => {
      const tab = (id: string) => ({ stack: [`page=${id}`], index: 0 });
      const { documentId, databaseId, whiteboardId } = ctx.ids;
      const design = { v: 1, focused: 0, frames: [{ active: 0, tabs: [{ ...tab(databaseId), pinned: true }, { ...tab(documentId), group: 0 }, { ...tab(whiteboardId), group: 0 }], groups: [{ name: "Sketches", color: "green" }] }] };
      await page.route(
        (url) => url.pathname === "/api/bootstrap",
        async (route) => {
          const response = await route.fetch();
          if (response.status() !== 200) return route.fulfill({ response });
          const boot = await response.json();
          boot.tabSets = ["Design", "Development", "Weekly planning"].map((name, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, name, layout: design }));
          await route.fulfill({ response, json: boot });
        },
      );
      await ctx.open("#home");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill(">Open tab set: Design");
      await page.getByRole("option", { name: "Open tab set: Design" }).waitFor();
      await page.getByLabel("Search or command").press("Enter");
      await loaded(page);
      await button(page, "Tab sets").click();
      await menu(page).waitFor();
    },
  },
  {
    // A feature the person has hidden is found by name and switched on
    // right there (a new account starts with the everyday ones).
    id: "command-palette-hidden-feature",
    group: "Dialogs",
    title: "Quick search: switch on a hidden feature",
    covers: ["components/command-palette.tsx", "components/palette-features.ts"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, await ctx.fixture({ title: "Ideas" }), calmStart);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill("flashcards");
      await dialog(page, "Quick search").getByText("Switch on “Flashcards”").waitFor();
    },
  },
  {
    // A new account's kinds, with the way to the others.
    id: "new-page-calm",
    group: "Dialogs",
    title: "New page: a new account, with “More features …”",
    covers: ["components/new-page-dialog.tsx"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, await ctx.fixture({ title: "Ideas" }), calmStart);
      await page.evaluate(() => {
        location.hash = "new";
      });
      await waitDialog(page, "New page");
      await dialog(page, "New page").getByRole("link", { name: "More features …" }).waitFor();
    },
  },
  {
    // The checklist after the introduction: each line starts what it names,
    // only the box ticks it off.
    id: "getting-started",
    group: "Pages",
    title: "Sidebar – getting started, open",
    covers: ["components/getting-started.tsx", "components/workspace-app.tsx"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, await ctx.fixture({ title: "Ideas" }), checklist());
      if (ctx.phone) await openDrawer(page);
      await page.locator(".getting-started").getByRole("button", { name: "Write a first page" }).waitFor();
    },
  },
  {
    // Folded to one line after the first step.
    id: "getting-started-folded",
    group: "Pages",
    title: "Sidebar – getting started, folded after the first step",
    covers: ["components/getting-started.tsx", "components/active-page-scroll.ts"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, await ctx.fixture({ title: "Ideas" }), checklist("page"));
      if (ctx.phone) await openDrawer(page);
      await page.locator(".getting-started-toggle[aria-expanded=false]").waitFor();
    },
  },
  {
    id: "new-page",
    group: "Dialogs",
    title: "New page",
    path: "#new",
    covers: ["components/new-page-dialog.tsx"],
    steps: async (page) => {
      await waitDialog(page, "New page");
    },
  },
  {
    // "Database" with its kinds as one segmented row (#314: "Documents"
    // sat on its border).
    id: "new-page-database",
    group: "Dialogs",
    title: "New page: database kinds",
    path: "#new",
    steps: async (page) => {
      await waitDialog(page, "New page");
      await dialog(page, "New page").getByRole("radio", { name: /^Database/ }).click();
      await page.locator(".np-kind").waitFor();
    },
  },
  {
    // A saved template with page properties (#653): "Property values", an
    // input per property with the template's value. Nothing is made.
    id: "new-page-template-values",
    group: "Dialogs",
    title: "New page: a template's property values",
    steps: async (page, ctx) => {
      // Shared by the variants: whoever comes second finds them there.
      const properties: [string, string, string[]?][] = [
        ["Client", "text"],
        ["Deal size", "number"],
        ["Stage", "select", ["Lead", "Proposal", "Won"]],
        ["Kickoff date", "date"],
        ["Signed", "checkbox"],
        ["Website", "url"],
      ];
      for (const [name, type, options] of properties)
        await ctx.command({ action: "property.save", workspaceId: ctx.ids.workspaceId, name, type, ...(options ? { options } : {}) }).catch(() => undefined);
      const source = await ctx.fixture({ title: "Kickoff {{Client}}", html: "<h1>Kickoff with {{Client}}</h1><p>Deal size {{Deal size}}, stage {{Stage}}.</p>" });
      await ctx.command({
        action: "page.properties",
        pageId: source,
        values: { Client: "ACME", "Deal size": 1500, Stage: "Lead", "Kickoff date": "2026-05-04", Signed: true, Website: "https://acme.example" },
      });
      const template = await ctx.command({ action: "template.save", pageId: source, name: `Customer kickoff ${ctx.variant.id}` });
      await ctx.open(`/?useTemplate=${template.id}#home`);
      await waitDialog(page, "New page");
      await page.locator(".np-props .np-prop").first().waitFor();
    },
  },
  {
    // "Upload file…" with the kind Database (#779): a workbook with several
    // sheets asks which one becomes the database. Nothing is made.
    id: "new-page-sheet-database",
    group: "Dialogs",
    title: "New page: a workbook as a database",
    path: "#new",
    covers: ["components/sheet-records-import.tsx"],
    steps: async (page) => {
      await waitDialog(page, "New page");
      await dialog(page, "New page").getByRole("radio", { name: /^Database/ }).click();
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(dialog(page, "New page"), "Upload file …").click()]);
      await chooser.setFiles({
        name: "Budget 2026.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: await excelWorkbook({
          Expenses: [["Item", "Amount"], ["Rent", "950"], ["Power", "52.5"]],
          Income: [["Item", "Amount"], ["Salary", "3200"]],
        }),
      });
      await dialog(page, "“Budget 2026.xlsx” as a database").getByRole("group", { name: "Which sheet?" }).waitFor({ timeout: 15_000 });
    },
  },
  {
    // "Convert to table" on a spreadsheet card (#790): which sheet, the
    // header row, keep or replace the file. Nothing is made.
    id: "sheet-to-table",
    group: "Dialogs",
    title: "Spreadsheet card: convert to table",
    covers: ["components/sheet-to-table.tsx"],
    steps: async (page, ctx) => {
      const upload = await ctx.api.post("/api/upload", {
        headers: { origin: ctx.origin },
        multipart: {
          pageId: ctx.ids.documentId,
          file: {
            name: "Budget 2026.xlsx",
            mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            buffer: await excelWorkbook({
              Expenses: [["Item", "Amount"], ["Rent", "950"], ["Power", "52.5"]],
              Income: [["Item", "Amount"], ["Salary", "3200"]],
            }),
          },
        },
      });
      if (!upload.ok()) throw new Error(`upload: ${upload.status()}`);
      const { url } = await upload.json();
      await editorWith(page, ctx, `<p>Budget</p><div data-sheet-file="true" data-title="Budget 2026.xlsx"><a href="${url}">Budget 2026.xlsx</a></div><p>End</p>`);
      const handle = page.getByRole("button", { name: "Block actions: Media · Budget 2026.xlsx", exact: true });
      if (ctx.phone) {
        // Phones show the handle of the block with the caret: up onto the card.
        await editor(page).getByText("End", { exact: true }).click();
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowUp");
      } else await editor(page).locator(".sheet-block").hover();
      await handle.click();
      await page.getByRole("menuitem", { name: "Convert to table", exact: true }).click();
      await dialog(page, "Convert “Budget 2026.xlsx” to table").getByRole("group", { name: "Which sheet?" }).waitFor({ timeout: 15_000 });
    },
  },
  {
    id: "new-workspace",
    group: "Dialogs",
    title: "New workspace",
    path: "#home",
    covers: ["components/workspace-wizard.tsx", "components/step-dialog.tsx"],
    steps: async (page, ctx) => {
      await accountMenu(page, ctx);
      await menu(page).getByRole("menuitem", { name: "Create workspace" }).click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  // The configurator's later steps: the purpose, then spaces and members.
  {
    id: "new-workspace-purpose",
    group: "Dialogs",
    title: "New workspace: purpose",
    path: "#home",
    covers: ["components/workspace-wizard.tsx", "components/step-dialog.tsx"],
    steps: async (page, ctx) => {
      await accountMenu(page, ctx);
      await menu(page).getByRole("menuitem", { name: "Create workspace" }).click();
      const wizard = page.getByRole("dialog").last();
      await wizard.getByRole("textbox", { name: "Name" }).fill("Design team");
      await wizard.getByRole("button", { name: "Continue setting up" }).click();
      await wizard.locator('label[data-purpose="team"]').click();
    },
  },
  {
    id: "new-workspace-spaces",
    group: "Dialogs",
    title: "New workspace: spaces & members",
    path: "#home",
    covers: ["components/workspace-wizard.tsx", "components/step-dialog.tsx", "app/workspace-wizard.css"],
    steps: async (page, ctx) => {
      await accountMenu(page, ctx);
      await menu(page).getByRole("menuitem", { name: "Create workspace" }).click();
      const wizard = page.getByRole("dialog").last();
      await wizard.getByRole("textbox", { name: "Name" }).fill("Design team");
      await wizard.getByRole("button", { name: "Continue setting up" }).click();
      await wizard.locator('label[data-purpose="team"]').click();
      await wizard.getByRole("button", { name: "Next" }).click();
      await wizard.getByRole("button", { name: "Next" }).click();
      await wizard.getByRole("heading", { name: /Spaces & members/ }).waitFor();
    },
  },
  // The import assistant: the sources, then a CSV dropped (the quick path).
  {
    id: "import-wizard",
    group: "Dialogs",
    title: "Import",
    path: "#settings/data",
    covers: ["components/import-wizard.tsx", "components/step-dialog.tsx", "app/mobile-ux.css"],
    steps: async (page) => {
      await page.getByRole("button", { name: "Import …" }).click();
      await page.getByRole("dialog", { name: "Import" }).waitFor();
    },
  },
  {
    id: "import-wizard-csv",
    group: "Dialogs",
    title: "Import: a CSV recognised",
    path: "#settings/data",
    covers: ["components/import-wizard.tsx", "components/step-dialog.tsx"],
    steps: async (page) => {
      await page.getByRole("button", { name: "Import …" }).click();
      const wizard = page.getByRole("dialog", { name: "Import" });
      await wizard
        .getByLabel("File to import")
        .setInputFiles({ name: "Customers.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Revenue,Since\nACME,10,2024-01-02\nGlobex,20,2023-05-06\nInitech,7,2022-11-30\n") });
      await wizard.getByRole("region", { name: "Preview of the import" }).getByText("3 records, 3 columns", { exact: false }).waitFor();
    },
  },
  // Another import still runs (#1819): its progress, and cancelling it.
  {
    id: "import-wizard-running",
    group: "Dialogs",
    title: "Import: another one still running",
    path: "#settings/data",
    covers: ["components/import-running.tsx", "components/import-client.ts", "app/import-wizard.css"],
    steps: async (page) => {
      const job = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
      await page.route("**/api/import/source?*", (route) => route.fulfill({ status: 409, json: { error: "Es läuft schon ein Import. Bitte warte, bis er fertig ist.", running: { job, label: "Notion" } } }));
      await page.route("**/api/import/source/job?*", (route) => route.fulfill({ json: { status: "running", progress: 0.42, cancellable: true } }));
      await page.getByRole("button", { name: "Import …" }).click();
      const wizard = page.getByRole("dialog", { name: "Import" });
      await wizard.getByLabel("File to import").setInputFiles({ name: "Notes.enex", mimeType: "application/xml", buffer: Buffer.from("<en-export></en-export>") });
      await wizard.getByRole("button", { name: "Cancel import" }).waitFor();
    },
  },
  // An archive being restored: the files it is saving, with the share of the
  // whole. Cancel is there until it starts to write.
  {
    id: "archive-restore-running",
    group: "Pages",
    title: "Import & export: an archive being restored",
    path: "#settings/data",
    covers: ["components/restore-progress.tsx", "components/import-running.tsx", "components/settings/user/data.tsx"],
    steps: async (page) => {
      await page.route("**/api/backup?*", (route) => route.fulfill({ status: 202, json: { job: "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00" } }));
      await page.route("**/api/import/source/job?*", (route) => route.fulfill({ json: { status: "running", progress: 0.77, step: { phase: "files", done: 146, total: 312 }, cancellable: false } }));
      await page.locator('input[type=file][accept=".zip"]').last().setInputFiles({ name: "flowplan-archive.zip", mimeType: "application/zip", buffer: Buffer.from("PK") });
      await page.getByText("Saving file 146 of 312 … 77 %").first().scrollIntoViewIfNeeded();
    },
  },
  {
    id: "workspace-switcher",
    group: "Dialogs",
    title: "Workspace switcher",
    path: "#home",
    devices: ["desktop"],
    // The menu (#1374) and, below, the sidebar's "Install the app" card.
    covers: ["components/workspace-app.tsx", "components/install-hint.tsx"],
    steps: async (page) => {
      await page.getByRole("button", { name: /My workspace/ }).first().click();
      await menu(page).waitFor();
    },
  },
  // "Arrange" of the workspaces, for a finger: handles and, beside them, up
  // and down (#2033). Two more workspaces, in this page only.
  {
    id: "workspace-arrange",
    group: "Mobile-only",
    title: "Workspace menu: arrange the workspaces",
    devices: ["phone"],
    covers: ["components/workspace-menu-list.tsx"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, ctx.ids.documentId, (boot) => {
        const [own] = boot.workspaces as { id: string }[];
        const more = ["Allotment garden association", "Family"].map((name, i) => ({ ...own, id: `00000000-0000-4000-8000-0000000000d${i}`, name, icon: "" }));
        return { workspaces: [own, ...more] };
      });
      await accountMenu(page, ctx);
      await page.getByRole("menuitem", { name: "Arrange", exact: true }).click();
      await page.getByRole("menuitem", { name: "Move down: Family", exact: true }).waitFor();
    },
  },
  {
    id: "share",
    group: "Dialogs",
    title: "Share page",
    path: docPath,
    covers: ["components/share-dialog.tsx", "components/share-links.tsx"],
    steps: async (page, ctx) => {
      await openShare(page, ctx);
      await waitDialog(page, "Share page");
    },
  },
  // An address without an account, on an instance without e-mail: the
  // invitation's link to pass on. A stand-in answers, so no invitation of the
  // seeded workspace stays behind.
  {
    id: "share-invite-link",
    group: "Dialogs",
    title: "Share page: invited without e-mail, copy the link",
    covers: ["components/page-people.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Travel plan" });
      const shares = { manage: true, people: [], pending: [{ email: "lena@example.com", role: "viewer", inviteToken: "example" }] };
      await page.route("**/api/command", async (route) => {
        const body = route.request().postDataJSON() as { action?: string } | null;
        if (body?.action !== "page.share") return route.fallback();
        await route.fulfill({ json: { ...shares, status: "invited", mailed: false } });
      });
      await ctx.open(`#page=${id}`);
      await openShare(page, ctx);
      const share = dialog(page, "Share page");
      await share.getByLabel("The person's e-mail address").fill("lena@example.com");
      await button(share, "Add").click();
      await share.getByRole("button", { name: "Copy invitation link for lena@example.com" }).waitFor();
    },
  },
  // The Web tab of a page published with its sub-pages: the side bar
  // switch among the options (lib/public-site.ts).
  {
    id: "share-web-published",
    group: "Dialogs",
    title: "Share page: published with sub-pages",
    covers: ["components/share-dialog.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Team handbook" });
      await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, parentId: id, title: "Onboarding" });
      await ctx.command({ action: "page.publish", pageId: id, enabled: true, includeChildren: true, autoChildren: true });
      await ctx.open(`#page=${id}`);
      await openShare(page, ctx);
      await waitDialog(page, "Share page");
      await page.getByRole("tab", { name: /Web/ }).click();
      await page.getByRole("switch", { name: "Side bar with all published pages" }).waitFor();
    },
  },
  // Switching "Publish on the web" off asks first (#1413): every link
  // already sent stops working; on again brings back the same address.
  {
    id: "share-web-unpublish",
    group: "Dialogs",
    title: "Share page: stop publishing asks first",
    covers: ["components/share-dialog.tsx", "components/space-publish-dialog.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Client delivery" });
      await ctx.command({ action: "page.publish", pageId: id, enabled: true });
      await ctx.open(`#page=${id}`);
      await openShare(page, ctx);
      await waitDialog(page, "Share page");
      await page.getByRole("tab", { name: /Web/ }).click();
      await page.getByRole("switch", { name: "Publish on the web" }).click();
      await page.getByRole("alertdialog").waitFor();
    },
  },
  // "Publish on the web …" of a space: the whole space as one website,
  // published, with its start page and options.
  {
    id: "space-publish",
    group: "Dialogs",
    title: "Publish a space on the web",
    devices: ["desktop"],
    covers: ["components/space-publish-dialog.tsx", "components/workspace-app.tsx"],
    steps: async (page, ctx) => {
      const name = `Company wiki ${ctx.variant.id}`;
      const spaceId = (await ctx.command({ action: "space.create", workspaceId: ctx.ids.workspaceId, name, private: true })).id as string;
      for (const title of ["Welcome", "Handbook", "Policies"]) await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId, title });
      await ctx.command({ action: "space.publish", spaceId, enabled: true });
      await ctx.open("#home");
      await page.getByRole("button", { name: `Manage space ${name}` }).click();
      await openMore(page);
      await page.getByRole("menuitem", { name: "Publish on the web …" }).click();
      await waitDialog(page, "Publish space on the web");
      await page.getByRole("textbox", { name: "Public link" }).waitFor();
    },
  },
  {
    id: "move-page",
    group: "Dialogs",
    title: "Move page",
    path: docPath,
    covers: ["components/move-page-dialog.tsx"],
    steps: async (page) => {
      await pageAction(page, "Move …");
      await waitDialog(page, "Move page");
    },
  },
  {
    id: "page-to-records",
    group: "Dialogs",
    title: "Move into a database",
    path: docPath,
    covers: ["components/page-to-record.tsx"],
    steps: async (page) => {
      await pageAction(page, "Move into database …");
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    id: "export-page",
    group: "Dialogs",
    title: "Export page",
    path: docPath,
    covers: ["components/page-export.tsx"],
    steps: async (page) => {
      await pageAction(page, "Export …");
      await waitDialog(page, "Export page");
    },
  },
  {
    id: "print",
    group: "Dialogs",
    title: "Print / PDF",
    path: docPath,
    covers: ["components/print-dialog.tsx", "app/print-options.css"],
    steps: async (page) => {
      await pageAction(page, "Print / PDF");
      await waitDialog(page, "Print / PDF");
    },
  },
  {
    id: "save-as-template",
    group: "Dialogs",
    title: "Save as template",
    path: docPath,
    steps: async (page) => {
      await pageAction(page, "Save as template …");
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    id: "templates",
    group: "Dialogs",
    title: "Templates",
    path: "#home",
    steps: async (page, ctx) => {
      await sidebarTool(page, ctx, "Templates");
      await waitDialog(page, "Templates");
    },
  },
  {
    id: "keyboard-shortcuts",
    group: "Dialogs",
    title: "Keyboard shortcuts",
    path: "#home",
    covers: ["components/keyboard-shortcuts.tsx", "components/shortcut-labels.ts"],
    steps: async (page, ctx) => {
      await sidebarTool(page, ctx, "Keyboard shortcuts");
      await waitDialog(page, "Keyboard shortcuts");
    },
  },
  // The two for an incoming call, to change or switch off like the others (#2099).
  {
    id: "keyboard-shortcuts-call",
    group: "Dialogs",
    title: "Keyboard shortcuts – the two for an incoming call",
    path: "#home",
    covers: ["components/keyboard-shortcuts.tsx", "components/shortcut-labels.ts"],
    steps: async (page, ctx) => {
      await sidebarTool(page, ctx, "Keyboard shortcuts");
      await waitDialog(page, "Keyboard shortcuts");
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("searchbox").fill("incoming call");
      await dialog.locator('[data-action="callDecline"]').waitFor();
    },
  },
  {
    id: "account-menu",
    group: "Dialogs",
    title: "Account menu",
    path: "#home",
    steps: async (page, ctx) => {
      await accountMenu(page, ctx);
    },
  },
  {
    id: "whats-new",
    group: "Dialogs",
    title: "What's new",
    path: "#home",
    covers: ["components/whats-new.tsx"],
    steps: async (page, ctx) => {
      await accountMenu(page, ctx);
      await page.getByRole("menuitem", { name: "What’s new" }).first().click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    // "Start introduction" sits in the tab "Editor" of Appearance &
    // language: only the chosen tab is drawn, so the address names it.
    id: "onboarding",
    group: "Dialogs",
    title: "Introduction (onboarding)",
    path: "#settings/appearance/introduction",
    covers: ["components/onboarding.tsx", "components/theme-swatch.tsx", "app/onboarding-migrate.css"],
    steps: async (page) => {
      await button(page, "Start introduction").click();
      await waitDialog(page, "Welcome to Flowplan");
    },
  },
  {
    // Coming from another tool: where its export is, the import and, folded,
    // what things are called here.
    id: "onboarding-source",
    group: "Dialogs",
    title: "Introduction: where you come from",
    path: "#settings/appearance/introduction",
    covers: ["components/onboarding.tsx"],
    steps: async (page) => {
      await button(page, "Start introduction").click();
      const intro = dialog(page, "Welcome to Flowplan");
      await intro.waitFor();
      await button(intro, "Continue").click();
      await intro.getByRole("radio", { name: "Notion" }).check();
      await intro.getByText(/^What you know from Notion/).waitFor();
    },
  },
  {
    // The one question about the purpose: what each answer switches on.
    id: "onboarding-purpose",
    group: "Dialogs",
    title: "Introduction: what you use Flowplan for",
    path: "#settings/appearance/introduction",
    covers: ["components/onboarding.tsx"],
    steps: async (page) => {
      await button(page, "Start introduction").click();
      const intro = dialog(page, "Welcome to Flowplan");
      await intro.waitFor();
      await button(intro, "Continue").click();
      await intro.getByRole("heading", { name: "Where are you coming from?" }).waitFor();
      await button(intro, "Continue").click();
      await intro.getByRole("radio", { name: "Projects & tickets" }).check();
    },
  },
  {
    // A new administrator's step: who may create an account, and what is
    // still red. The seeded account has been through the introduction, so the
    // page's own data says it has not.
    id: "onboarding-setup",
    group: "Dialogs",
    title: "Introduction: set up the instance (first administrator)",
    covers: ["components/onboarding-admin.tsx", "components/onboarding.tsx"],
    steps: async (page, ctx) => {
      await page.route((url) => url.pathname === "/", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace(/(\\?"onboarding\\?":)false/g, "$1true") });
      });
      await ctx.open("/");
      const intro = dialog(page, "Welcome to Flowplan");
      await intro.waitFor();
      await button(intro, "Continue").click();
      await intro.getByRole("radiogroup", { name: "Who may create an account?" }).waitFor();
    },
  },
  {
    // "Set up the instance" from the quick search: the whole list on one
    // screen, with the way to the feature assistant.
    id: "onboarding-setup-all",
    group: "Dialogs",
    title: "Set up the instance (from the quick search)",
    path: "#home",
    covers: ["components/onboarding-admin.tsx"],
    steps: async (page) => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill(">Set up the instance");
      await page.getByLabel("Search or command").press("Enter");
      const setup = dialog(page, "Set up the instance");
      await setup.waitFor();
      await button(setup, "Open assistant").waitFor();
    },
  },
  {
    // "Skip introduction" after the first screen asks first (#1374).
    id: "onboarding-skip-confirm",
    group: "Dialogs",
    title: "Introduction: end it?",
    path: "#settings/appearance/introduction",
    covers: ["components/onboarding.tsx"],
    steps: async (page) => {
      await button(page, "Start introduction").click();
      const intro = dialog(page, "Welcome to Flowplan");
      await intro.waitFor();
      await button(intro, "Continue").click();
      await button(intro, "Skip introduction").click();
      await page.getByRole("alertdialog").last().waitFor();
    },
  },
  {
    // Settings → About Flowplan → "Terms for switchers" (#1374): the
    // introduction's term table at any time.
    id: "migration-terms",
    group: "Dialogs",
    title: "Terms for switchers",
    path: "#settings/about",
    covers: ["components/migration-terms.tsx", "components/settings/user/about.tsx"],
    steps: async (page) => {
      await button(page, "Show terms").click();
      const terms = dialog(page, "Terms for switchers");
      await terms.waitFor();
      await terms.getByRole("table").waitFor();
    },
  },
  {
    id: "space-manager",
    group: "Dialogs",
    title: "Manage a space",
    path: "#home",
    covers: ["components/space-manager.tsx", "components/space-protection.tsx"],
    steps: async (page, ctx) => {
      if (ctx.phone) await openDrawer(page);
      await button(page, "Manage space Teamspace").click();
      await page.getByRole("menuitem", { name: "Space settings …" }).click();
      await waitDialog(page, "Space settings");
    },
  },
  // "Parent space" in a space's settings and its question about access (#2014).
  ...([["space-parent", false], ["space-parent-question", true]] as const).map(([id, part]) => ({
    id,
    group: "Dialogs" as const,
    title: part ? "Move a space into another: who gets or loses access" : "Space settings: parent space",
    covers: ["components/space-parent.tsx", ...(part ? [] : ["components/space-manager.tsx"])],
    steps: async (page: Page, ctx: SceneContext) => {
      const at = { workspaceId: ctx.ids.workspaceId };
      const name = `Travel guides ${ctx.variant.id}`;
      await ctx.command({ action: "space.create", ...at, name });
      const parent = (await ctx.command({ action: "space.create", ...at, name: `Libraries ${ctx.variant.id}`, private: true })).id as string;
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await openSpaceMenu(page, name);
      await page.getByRole("menuitem", { name: "Space settings …" }).click();
      const settings = dialog(page, "Space settings").first();
      const choice = settings.getByRole("combobox", { name: "Parent space" });
      await choice.locator(`option[value="${parent}"]`).waitFor({ state: "attached" });
      await choice.selectOption(parent);
      if (!part) return void (await choice.scrollIntoViewIfNeeded());
      await settings.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Move", exact: true }).waitFor();
    },
  })),
  // Git export of a space (#35) with its switch for sub-spaces (#1708).
  {
    id: "space-git-export",
    group: "Dialogs",
    title: "Space settings: Git export",
    covers: ["components/space-git-export.tsx"],
    steps: async (page, ctx) => {
      const name = `Runbooks ${ctx.variant.id}`;
      await ctx.command({ action: "space.create", workspaceId: ctx.ids.workspaceId, name });
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await openSpaceMenu(page, name);
      await page.getByRole("menuitem", { name: "Space settings …" }).click();
      await waitDialog(page, "Space settings");
      await page.getByText("Git export", { exact: true }).click();
      await page.getByRole("checkbox", { name: /Include sub-spaces/ }).scrollIntoViewIfNeeded();
    },
  },
  {
    // The content manager of a space (#806): pages that need upkeep.
    id: "content-manager",
    group: "Dialogs",
    title: "Content upkeep",
    path: "#home",
    covers: ["components/content-manager.tsx", "app/content-manager.css"],
    steps: async (page, ctx) => {
      if (ctx.phone) await openDrawer(page);
      await button(page, "Manage space Teamspace").click();
      await openMore(page);
      await page.getByRole("menuitem", { name: "Content upkeep …" }).click();
      await waitDialog(page, "Content upkeep");
      await page.getByRole("dialog").last().getByRole("tab", { name: "No owner" }).click();
    },
  },
  {
    id: "add-space",
    group: "Dialogs",
    title: "Add a space",
    path: "#home",
    steps: async (page, ctx) => {
      if (ctx.phone) await openDrawer(page);
      await button(page, "Add space").click();
      await waitDialog(page, "Add space");
    },
  },
  {
    id: "capture",
    group: "Dialogs",
    title: "Quick capture",
    path: "#capture",
    covers: ["components/quick-capture.tsx"],
    steps: captureInto,
  },
  {
    id: "capture-properties",
    group: "Dialogs",
    title: "Quick capture: properties of the new record",
    path: "#capture",
    covers: ["components/capture-properties.tsx", "app/capture-properties.css"],
    steps: async (page, ctx) => {
      await captureInto(page, ctx);
      const sheet = dialog(page, "Capture");
      const add = sheet.getByRole("button", { name: "Property", exact: true });
      for (let i = 0; i < 3; i++) {
        await add.click();
        await page.getByRole("menuitem").first().click();
        await page.getByRole("menu").waitFor({ state: "detached" });
      }
    },
  },
  {
    id: "capture-entry",
    group: "Dialogs",
    title: "Quick capture into an existing record",
    path: "#capture",
    covers: ["components/capture-entry.tsx", "app/capture-entry.css"],
    steps: async (page, ctx) => {
      await captureInto(page, ctx);
      const sheet = dialog(page, "Capture");
      await sheet.getByRole("button", { name: "Into an existing record …" }).click();
      await sheet.getByRole("combobox", { name: "Search record …" }).fill("re");
      await sheet.getByRole("listbox", { name: "Records" }).waitFor();
    },
  },
  {
    id: "trash-toast",
    group: "Dialogs",
    title: "Toast: moved to the trash, with undo",
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML, "Throwaway");
      await pageAction(page, "Move to trash");
      await page.getByRole("status").filter({ hasText: "moved to the trash" }).waitFor();
    },
  },
  // While a page with many sub-pages is copied: the message with how far it
  // is and Cancel. Both are answered here, no copy is made.
  {
    id: "duplicate-busy-toast",
    group: "Dialogs",
    title: "Toast: a page is being duplicated",
    covers: ["components/toast.tsx", "components/busy-toast.ts", "components/duplicate-page.ts", "components/copy-run.ts"],
    steps: async (page, ctx) => {
      await copyRunning(page, "page.duplicate");
      await editorWith(page, ctx, RICH_HTML, "Team handbook");
      await pageAction(page, "Duplicate");
      await page.getByRole("status").filter({ hasText: "312 of 1,240 pages" }).waitFor();
    },
  },
  {
    id: "space-duplicate-running",
    group: "Dialogs",
    title: "Duplicate a space: how far it is",
    path: "#home",
    covers: ["components/copy-progress.tsx", "components/copy-run.ts", "components/space-manager.tsx"],
    steps: async (page, ctx) => {
      await copyRunning(page, "space.duplicate");
      if (ctx.phone) await openDrawer(page);
      await button(page, "Manage space Teamspace").click();
      await page.getByRole("menuitem", { name: "Space settings …" }).click();
      await waitDialog(page, "Space settings");
      await button(page, "Duplicate space").click();
      await button(page, "Create copy").click();
      await page.getByText("312 of 1,240 pages").waitFor();
    },
  },
  // On a phone the same message keeps off the entries of an open sheet.
  {
    id: "toast-over-sheet",
    group: "Dialogs",
    title: "Toast: above the open menu on a phone",
    covers: ["components/toast.tsx"],
    devices: ["phone"],
    steps: async (page, ctx) => {
      await page.route(
        (url) => url.pathname === "/api/command",
        async (route) => {
          if (route.request().postDataJSON()?.action !== "page.duplicate") return await route.fallback();
        },
      );
      await editorWith(page, ctx, RICH_HTML, "Team handbook");
      await pageAction(page, "Duplicate");
      await page.getByRole("status").filter({ hasText: "Duplicating …" }).waitFor();
      await button(page, "Page actions").click();
      await menu(page).first().waitFor();
    },
  },
  // A record restored meanwhile: the others come back, the toast names why
  // one did not.
  {
    id: "undo-partly",
    group: "Dialogs",
    title: "Toast: undone, except for one record",
    covers: ["components/run-undo.ts"],
    devices: ["desktop"],
    steps: async (page, ctx) => {
      const { db } = await packingList(ctx);
      const { rows } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.open(`#page=${db}`);
      await page.getByRole("checkbox", { name: "Select all visible records" }).check();
      await page.getByRole("toolbar", { name: "Selected records" }).getByRole("button", { name: "Move to trash", exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Move to trash", exact: true }).click();
      const undo = page.locator(".toast").getByRole("button", { name: /^Undo/ });
      await undo.waitFor();
      await ctx.command({ action: "row.trash.restore", trashId: rows[0].id });
      await undo.click();
      await page.getByText("1 could not be undone", { exact: false }).first().waitFor();
    },
  },
  {
    id: "trash-public-link",
    group: "Dialogs",
    title: "Confirm: a page with a public link goes to the trash",
    covers: ["lib/trash-question.ts"],
    steps: async (page, ctx) => {
      const pageId = await ctx.fixture({ title: "Notice board" });
      await ctx.command({ action: "share.create", pageId, name: "Visitors", role: "viewer" });
      await ctx.open(`#page=${pageId}`);
      await pageAction(page, "Move to trash");
      await page.getByRole("alertdialog").waitFor();
    },
  },
  {
    id: "home-add-widget",
    group: "Dialogs",
    title: "Start page: add a widget",
    path: "#home",
    steps: async (page) => {
      await button(page, "Customize").click();
      await page.locator(".home-editor, [class*=home-edit]").getByRole("button").first().click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    id: "space-export",
    group: "Dialogs",
    title: "Export a space",
    path: "#home",
    covers: ["components/space-export.tsx"],
    steps: async (page, ctx) => {
      // With a sub-space: the dialog says that it comes along (#1708).
      const name = `Handbook export ${ctx.variant.id}`;
      const spaceId = (await ctx.command({ action: "space.create", workspaceId: ctx.ids.workspaceId, name })).id as string;
      await ctx.command({ action: "space.create", workspaceId: ctx.ids.workspaceId, name: "Safety", parentId: spaceId });
      await ctx.open("#home");
      if (ctx.phone) await openDrawer(page);
      await openSpaceMenu(page, name);
      await openMore(page);
      await page.getByRole("menuitem", { name: "Export as Markdown …" }).click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  // While the server makes the file: the page it is at, and Cancel.
  {
    id: "space-export-running",
    group: "Dialogs",
    title: "Export a space: page 120 of 300",
    path: "#settings/data",
    covers: ["components/export-run.tsx", "components/export-download.ts", "components/space-export.tsx"],
    steps: async (page) => {
      await page.route("**/api/markdown-export?background=1", (route) => route.fulfill({ status: 202, json: { job: "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00" } }));
      await page.route("**/api/import/source/job?*", (route) => route.fulfill({ json: { status: "running", progress: 0.36, step: { phase: "prepare", done: 120, total: 300 }, cancellable: true } }));
      await button(page, "Export space …").click();
      const space = dialog(page, "Export space");
      await button(space, "Download").click();
      await space.getByRole("progressbar").waitFor();
    },
  },
  {
    id: "page-tree-select",
    group: "Dialogs",
    title: "Page tree: select pages",
    path: "#home",
    steps: async (page, ctx) => {
      if (ctx.phone) await openDrawer(page);
      // Library spaces of other scenes have the button too: the first space's.
      await button(page, "Select pages").first().click();
    },
  },
  {
    id: "new-collection",
    group: "Dialogs",
    title: "New collection",
    path: "#home",
    covers: ["components/collection-editor.tsx", "app/collections.css"],
    // The quick conditions: a name, a "Type is Document" chip, the picker
    // of "Last changed" open below the chips; "Advanced" folded.
    steps: async (page) => {
      // The sidebar has the section once there is a collection.
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill(">New collection");
      await page.getByLabel("Search or command").press("Enter");
      const editor = page.getByRole("dialog").last();
      await editor.waitFor();
      await editor.getByLabel("Name", { exact: true }).fill("Projects");
      const quick = editor.getByRole("group", { name: "Add a condition" });
      await quick.getByRole("button", { name: "Type", exact: true }).click();
      await editor.getByRole("group", { name: "Type", exact: true }).getByRole("button", { name: "Document", exact: true }).click();
      await quick.getByRole("button", { name: "Last changed", exact: true }).click();
      await editor.getByRole("group", { name: "Last changed", exact: true }).waitFor();
    },
  },
  {
    // The feature assistant for the instance (#838): Administration →
    // Name & version → "Open assistant", the proposal with the choice
    // "Hide for new accounts only" / "Switch off for everyone" and the
    // protective settings to tick.
    id: "feature-assistant-admin",
    group: "Admin",
    title: "Feature assistant for the instance",
    path: "#settings/instance/general/features",
    steps: async (page) => {
      await page.locator("#modules-off").getByRole("button", { name: "Open assistant …" }).click();
      const assistant = dialog(page, "What does your instance need?");
      await assistant.waitFor();
      await assistant.getByText("Club & community", { exact: true }).click();
      for (let i = 0; i < 10; i++) await button(assistant, "Next question").click(); // purpose … ai (team unanswered: chat, calls and guests are asked)
      await assistant.getByText("Anyone", { exact: true }).click();
      await button(assistant, "Next question").click();
      await assistant.getByText("More than 100", { exact: true }).click();
      await button(assistant, "Show proposal").click();
      await assistant.getByRole("group", { name: "Protective settings" }).waitFor();
    },
  },
  {
    // Settings → Features (#836): switching a block off names what goes
    // along ("More views" takes "Calendar sync").
    id: "feature-cards-warning",
    group: "Dialogs",
    title: "Switch off a building block",
    path: "#settings/features",
    // The cards themselves, with the mail client's block "Email".
    covers: ["components/feature-cards.tsx", "app/feature-cards.css"],
    steps: async (page) => {
      await page.locator("#modules").getByRole("switch", { name: "More views", exact: true }).click();
      await page.getByRole("alertdialog").last().waitFor();
    },
  },
  {
    // The feature assistant (#838): Settings → Features → "Open assistant",
    // the first question with two answers ticked.
    id: "feature-assistant-question",
    group: "Dialogs",
    title: "Feature assistant: a question",
    path: "#settings/features",
    covers: ["components/feature-assistant.tsx", "app/feature-assistant.css"],
    steps: async (page) => {
      await button(page, "Open assistant …").click();
      const assistant = dialog(page, "What do you need?");
      await assistant.waitFor();
      await assistant.getByText("Work & projects", { exact: true }).click();
      await assistant.getByText("Learning", { exact: true }).click();
    },
  },
  {
    // The proposal: cards with their reasons, "6 of 20 features for you".
    id: "feature-assistant-proposal",
    group: "Dialogs",
    title: "Feature assistant: the proposal",
    path: "#settings/features",
    steps: async (page) => {
      await button(page, "Open assistant …").click();
      const assistant = dialog(page, "What do you need?");
      await assistant.waitFor();
      const answer = async (text: string) => assistant.getByText(text, { exact: true }).click();
      const next = async () => button(assistant, "Next question").click();
      await answer("Learning");
      await next();
      await answer("On my own");
      await next();
      await answer("With a pen");
      await next();
      await answer("Tasks");
      await next();
      // The mail client.
      await answer("Yes, my mailboxes here");
      await next();
      await answer("No");
      await next();
      await answer("No");
      await button(assistant, "Show proposal").click();
      await assistant.locator(".feature-card").first().waitFor();
    },
  },
  {
    // A setup link (#839) that was cut off while copying: the dialog says
    // what is wrong and nothing else happens.
    id: "setup-link-damaged",
    group: "Dialogs",
    title: "Setup link: damaged",
    path: "#setup?config=v1.eyJsZXZlbCI6",
    covers: ["components/setup-link-dialog.tsx"],
    steps: async (page) => {
      await dialog(page, "Setup link").waitFor();
    },
  },
  {
    id: "invite-member",
    group: "Dialogs",
    title: "Invite a member",
    path: "#settings/members",
    covers: ["components/settings/user/members.tsx"],
    steps: async (page) => {
      await page.getByRole("button", { name: /Invite member|Invite/ }).first().click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  {
    id: "e2ee-setup",
    group: "Dialogs",
    title: "Set up end-to-end encryption",
    path: "#settings/account/encryption",
    covers: ["components/e2ee.tsx"],
    steps: async (page) => {
      await page.getByRole("button", { name: /Set up encryption/ }).first().click();
      await waitDialog(page, "Set up encryption");
    },
  },
  {
    id: "workspace-icon",
    group: "Dialogs",
    title: "Workspace icon",
    path: "#settings/workspace",
    covers: ["components/workspace-icon.tsx"],
    steps: async (page) => {
      await page.getByRole("button", { name: /Emoji or icon/ }).first().click();
      await page.getByRole("dialog").last().waitFor();
      // The emoji picker loads on demand ("Loading emojis …").
      await page.getByRole("dialog").last().getByLabel(/Search emoji/).waitFor();
    },
  },
  {
    id: "empty-trash",
    group: "Dialogs",
    title: "Confirm: empty the trash",
    covers: ["components/trash-view.tsx"],
    steps: async (page, ctx) => {
      await ctx.command({ action: "page.delete", pageId: await ctx.fixture({ title: "Old draft" }) });
      await ctx.open("#trash");
      await button(page, "Empty trash").click();
      await page.getByRole("dialog").or(page.getByRole("alertdialog")).last().waitFor();
    },
  },
  {
    id: "move-records",
    group: "Dialogs",
    title: "Move selected records",
    path: dbPath,
    devices: ["desktop"],
    covers: ["components/record-transfer.tsx"],
    steps: async (page) => {
      await openView(page, "Table");
      await page.getByRole("checkbox", { name: "Select Simplify onboarding" }).check();
      await page.getByRole("checkbox", { name: "Select Mobile navigation" }).check();
      await page.getByRole("button", { name: /Move/ }).first().click();
      await page.getByRole("dialog").or(page.getByRole("menu")).last().waitFor();
    },
  },
  {
    id: "space-menu",
    group: "Dialogs",
    title: "Space menu",
    path: "#home",
    covers: ["components/space-menu.tsx"],
    steps: async (page, ctx) => {
      if (ctx.phone) await openDrawer(page);
      await button(page, "Manage space Teamspace").click();
      await page.getByRole("menu", { name: "Actions for Teamspace" }).waitFor();
    },
  },
  // "Show all pages" in a space's menu opens the document list (#1374): it
  // never opens from a click in the tree.
  {
    id: "space-all-pages",
    group: "Pages",
    title: "Document list opened from the space menu",
    path: "#home",
    covers: ["components/document-list.tsx"],
    steps: async (page, ctx) => {
      if (ctx.phone) await openDrawer(page);
      await button(page, "Manage space Teamspace").click();
      await openMore(page);
      await page.getByRole("menuitem", { name: "Show all pages" }).click();
      await page.getByRole("complementary", { name: "Document list" }).waitFor();
    },
  },
  // The "?" (#846) with the instance's pages at its end (#1704).
  {
    id: "help-menu",
    group: "Dialogs",
    title: "Help menu",
    path: "#home",
    devices: ["desktop"],
    covers: ["components/help-menu.tsx"],
    steps: async (page) => {
      await page.locator("aside.sidebar .sidebar-tools").getByRole("button", { name: "Help & feedback", exact: true }).click();
      await page.getByRole("menu", { name: "Help" }).waitFor();
    },
  },
  // The page tree's filter, opened by its button beside the search (#1374;
  // on phones the magnifier beside the tabs).
  {
    id: "sidebar-filter",
    group: "Pages",
    title: "Sidebar – page filter opened",
    path: "#home",
    covers: ["app/sidebar.css"],
    steps: async (page, ctx) => {
      if (ctx.phone) await openDrawer(page);
      const toggle = page.locator(".sidebar").getByRole("button", { name: "Filter pages" });
      if (await toggle.count()) await toggle.first().click();
      await page.locator(".sidebar").getByRole("searchbox", { name: "Filter pages" }).first().fill("road");
    },
  },
  // A filter that fits hundreds of pages shows the first ones, the rest under
  // the tree. The pages are put into the server's answer.
  {
    id: "sidebar-filter-more",
    group: "Pages",
    title: "Sidebar – page filter with more matches than it shows",
    path: "#home",
    covers: ["components/workspace-app.tsx"],
    steps: async (page, ctx) => {
      await page.route(
        (url) => url.pathname === "/api/bootstrap",
        async (route) => {
          const response = await wholeBootstrap(route);
          const data = await response.json();
          const like = data.pages?.find((p: { parent_id: string | null; kind: string }) => !p.parent_id && p.kind === "document");
          if (like) for (let i = 0; i < 640; i++) data.pages.push({ ...like, id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`, title: `Protocol ${i + 1}`, icon: "", position: 1000 + i });
          await route.fulfill({ response, json: data });
        },
      );
      await page.evaluate(() => window.dispatchEvent(new Event("flowplan:pages-changed")));
      if (ctx.phone) await openDrawer(page);
      const toggle = page.locator(".sidebar").getByRole("button", { name: "Filter pages" });
      if (await toggle.count()) await toggle.first().click();
      await page.locator(".sidebar").getByRole("searchbox", { name: "Filter pages" }).first().fill("protocol");
      const more = button(page, "Show 200 more of 440");
      await more.waitFor();
      await more.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "subspace-overview",
    group: "Pages",
    title: "Overview of a sub-space with separate access",
    covers: ["components/subspace-overview.tsx", "app/subspaces.css"],
    steps: async (page, ctx) => {
      const { workspaceId, spaceId } = ctx.ids;
      const id = (await ctx.command({ action: "space.create", workspaceId, name: `Purchasing ${ctx.variant.id}`, parentId: spaceId, private: true })).id as string;
      for (const title of ["Suppliers", "Orders", "Budget"]) await ctx.command({ action: "page.create", workspaceId, spaceId: id, kind: "document", title });
      await ctx.open(`#space/${id}`);
      await page.locator("h1 .subspace-lock").waitFor();
    },
  },
  // A sub-space's menu in the sidebar (#909): right click on its row.
  {
    id: "subspace-menu",
    group: "Dialogs",
    title: "Sub-space menu",
    path: "#home",
    devices: ["desktop"],
    covers: ["components/space-menu.tsx", "components/menu-switch.tsx"],
    steps: async (page, ctx) => {
      const name = `Handbook ${ctx.variant.id}`;
      await ctx.command({ action: "space.create", workspaceId: ctx.ids.workspaceId, name, parentId: ctx.ids.spaceId });
      await ctx.open("#home");
      await page.locator(`aside.sidebar [role="treeitem"][aria-label="${name}"]`).click({ button: "right" });
      await page.getByRole("menu", { name: `Actions for ${name}` }).waitFor();
    },
  },
  {
    id: "home-customize",
    group: "Dialogs",
    title: "Customise the start page",
    path: "#home",
    covers: ["components/home/home-editor.tsx"],
    steps: async (page) => {
      await button(page, "Customize").click();
      // The editor loads on demand: wait for it, not an empty page.
      await page.getByText("Customize home page").first().waitFor();
    },
  },
  {
    id: "workflow-dry-run",
    group: "Dialogs",
    title: "Workflow: dry run",
    devices: ["desktop"],
    path: (c) => `#page=${c.ids.workflowId}`,
    covers: ["components/workflow/dialogs.tsx"],
    steps: async (page) => {
      await button(page, "Dry run").click();
      await waitDialog(page, "Dry run");
    },
  },
  {
    id: "workflow-more",
    group: "Dialogs",
    title: "Workflow: More",
    // No editor on phones.
    devices: ["desktop"],
    path: (c) => `#page=${c.ids.workflowId}`,
    covers: ["components/workflow/workflow-view.tsx"],
    steps: async (page) => {
      await button(page.locator(".wf-actions"), "More").click();
      await page.getByRole("menuitem", { name: "Workflow settings" }).waitFor();
    },
  },
  {
    id: "workflow-settings",
    group: "Dialogs",
    title: "Workflow: settings",
    devices: ["desktop"],
    path: (c) => `#page=${c.ids.workflowId}`,
    covers: ["components/workflow/dialogs.tsx"],
    steps: async (page) => {
      await button(page.locator(".wf-actions"), "More").click();
      await page.getByRole("menuitem", { name: "Workflow settings" }).click();
      await waitDialog(page, "Workflow settings");
    },
  },
  {
    id: "workflow-activate",
    group: "Dialogs",
    title: "Workflow: activate",
    devices: ["desktop"],
    path: (c) => `#page=${c.ids.workflowId}`,
    covers: ["components/workflow/workflow-view.tsx", "components/workflow/canvas.tsx"],
    steps: async (page) => {
      await button(page, "Activate").click();
      await waitDialog(page, "Activate the workflow");
    },
  },
  {
    id: "workflow-add-node",
    group: "Dialogs",
    title: "Workflow: add a node",
    devices: ["desktop"],
    covers: ["components/workflow/canvas.tsx", "components/workflow/node-card.tsx", "app/workflow.css"],
    path: (c) => `#page=${c.ids.workflowId}`,
    steps: async (page) => {
      await page.getByRole("button", { name: /^Insert a node between “/ }).first().click();
      await waitDialog(page, "Insert a node in between");
    },
  },
  // What a dry run did, step by step, one of them opened.
  {
    id: "workflow-run",
    group: "Dialogs",
    title: "Workflow: a run with its steps",
    devices: ["desktop"],
    covers: ["components/workflow/runs.tsx"],
    path: (c) => `#page=${c.ids.workflowId}`,
    steps: async (page) => {
      await button(page, "Dry run").click();
      await button(dialog(page, "Dry run"), "Start the dry run").click();
      await button(page, "View the run").click({ timeout: 20_000 });
      const step = page.locator(".wf-timeline summary").first();
      await step.waitFor();
      await step.click();
    },
  },
  {
    // An hourly schedule (#2119): the gap in hours and the minute, no time.
    id: "workflow-hourly",
    group: "Dialogs",
    title: "Workflow: hourly schedule",
    devices: ["desktop"],
    covers: ["components/workflow/config-form.tsx", "components/workflow/node-panel.tsx", "components/workflow/model.ts"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "workflow", title: "Check the queue" });
      await ctx.command({
        action: "workflow.draft",
        pageId: id,
        graph: { nodes: [{ id: "n_hour0001", type: "trigger.schedule", typeVersion: 1, label: "Every two hours", note: "", position: { x: 0, y: 0 }, disabled: false, config: { freq: "hourly", interval: 2, minute: 15, timeZone: "UTC" } }], edges: [] },
      });
      await ctx.open(`#page=${id}`);
      await page.locator(".react-flow__node", { hasText: "Every two hours" }).click();
      await page.locator(".wf-panel").getByLabel("At minute (0–59)").waitFor();
    },
  },
  {
    // Conditions of "Find records": several values, a range and a period.
    id: "workflow-conditions",
    group: "Dialogs",
    title: "Workflow: conditions",
    devices: ["desktop"],
    covers: ["components/workflow/config-form.tsx", "components/workflow/node-panel.tsx", "components/moving-date.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Support requests" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Request", type: "text" },
          { id: "status", name: "Status", type: "select", options: ["Open", "Waiting", "Closed"] },
          { id: "hours", name: "Hours", type: "number" },
          { id: "due", name: "Due", type: "date" },
        ],
        views: database.views,
      });
      const id = await ctx.fixture({ kind: "workflow", title: "Remind about open requests" });
      const rule = (left: string, op: string, more: Record<string, unknown>) => ({ kind: "condition", left, op, value: "", ...more });
      const rules = [rule("status", "none_of", { values: ["Closed"] }), rule("hours", "between", { value: "2", to: "8" }), rule("due", "in_relative", { value: "next_days", days: 14 }), rule("due", "on_or_after", { value: "@today-30" })];
      await ctx.command({
        action: "workflow.draft",
        pageId: id,
        graph: {
          nodes: [
            { id: "n_start001", type: "trigger.manual", typeVersion: 1, label: "Start", note: "", position: { x: 0, y: 0 }, disabled: false, config: { inputs: [] } },
            { id: "n_find0001", type: "action.record.find", typeVersion: 1, label: "Find open requests", note: "", position: { x: 320, y: 0 }, disabled: false, config: { database: db, filter: { kind: "group", join: "and", rules }, limit: 10 } },
          ],
          edges: [{ id: "e_1", from: { node: "n_start001", port: "out" }, to: { node: "n_find0001", port: "in" } }],
        },
      });
      await ctx.open(`#page=${id}`);
      await page.locator(".react-flow__node", { hasText: "Find open requests" }).click();
      await page.locator(".wf-panel").getByLabel("Waiting").waitFor();
      await page.locator(".wf-conditions").scrollIntoViewIfNeeded();
    },
  },
  // Flowlets in workflows (#1318): the event that starts it and the action
  // it runs, with the Flowlet of sdk/flowlet-cli/template.
  ...(["Item completed", "Add a follow-up"] as const).map((label, i): Scene => ({
    id: i ? "workflow-flowlet-action" : "workflow-flowlet-event",
    group: "Dialogs",
    title: i ? "Workflow: Flowlet action" : "Workflow: Flowlet event",
    devices: ["desktop"],
    covers: ["components/workflow/flowlet-config.tsx", "components/workflow/canvas.tsx", "components/workflow/model.ts"],
    steps: async (page, ctx) => {
      const flowlet = await exampleFlowlet(ctx, "Checklist", "sdk/flowlet-cli/template");
      await ctx.command({ action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, workspaceId: ctx.ids.workspaceId });
      const { tasks } = await flowletTasks(ctx);
      const id = await ctx.fixture({ kind: "workflow", title: "Follow up on finished items" });
      const node = (key: string, type: string, name: string, x: number, config: Record<string, unknown>) => ({ id: key, type, typeVersion: 1, label: name, note: "", position: { x, y: 0 }, disabled: false, config });
      await ctx.command({
        action: "workflow.draft",
        pageId: id,
        graph: {
          nodes: [
            node("n_event001", "trigger.flowlet.event", "Item completed", 0, { flowlet: flowlet.id, event: "completed", fields: [{ name: "title", label: "Title", type: "text" }] }),
            node("n_action01", "action.flowlet.run", "Add a follow-up", 320, { flowlet: flowlet.id, action: "add", database: tasks.database, properties: { title: "title", done: "done" }, inputs: { title: "Follow up: {{n_event001.values.title}}" } }),
          ],
          edges: [{ id: "e_1", from: { node: "n_event001", port: "out" }, to: { node: "n_action01", port: "in" } }],
        },
      });
      await ctx.open(`#page=${id}`);
      await page.locator(".react-flow__node", { hasText: label }).click();
      await page.locator(".wf-panel").getByLabel(i ? "Action *" : "Event *").waitFor();
    },
  })),
  {
    // A booking as the trigger (#1657), the booking pages made up.
    id: "workflow-booking",
    group: "Dialogs",
    title: "Workflow: an appointment is booked",
    devices: ["desktop"],
    covers: ["components/workflow/booking-config.tsx", "components/workflow/node-icon.tsx"],
    steps: async (page, ctx) => {
      const team = "00000000-0000-4000-8000-0000000000e1";
      const types = [
        { id: "00000000-0000-4000-8000-0000000000e2", name: "First advice", questions: ["What is it about?"] },
        { id: "00000000-0000-4000-8000-0000000000e3", name: "Job interview", questions: [] },
      ];
      await page.route("**/api/workflows/*/resources", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...((await response.json()) as object), bookingPages: [{ id: "", name: "", types }, { id: team, name: "Advice team", types }] } });
      });
      const id = await ctx.fixture({ kind: "workflow", title: "Prepare first advice" });
      await ctx.command({
        action: "workflow.draft",
        pageId: id,
        graph: { nodes: [{ id: "n_booked01", type: "trigger.booking.made", typeVersion: 1, label: "Appointment booked", note: "", position: { x: 0, y: 0 }, disabled: false, config: { team, types: [types[0].id] } }], edges: [] },
      });
      await ctx.open(`#page=${id}`);
      await page.locator(".react-flow__node", { hasText: "Appointment booked" }).click();
      await page.locator(".wf-panel").getByLabel("First advice").waitFor();
    },
  },
  {
    // Settings → Webhooks → Create webhook: every event with its switch.
    id: "settings-webhook-new",
    group: "Settings",
    title: "Webhooks – a new one",
    path: "#settings/webhooks/new",
    fullPage: true,
    covers: ["components/webhook-settings.tsx"],
    steps: async (page) => {
      await page.getByText("booking.created").waitFor();
    },
  },
  {
    id: "dashboard-add-tile",
    group: "Dialogs",
    title: "Dashboard: add a tile",
    path: (c) => `#page=${c.ids.dashboardId}`,
    covers: ["components/dashboard-view.tsx"],
    steps: async (page) => {
      await button(page, "Add the first tile").click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  // The look of metric tiles (#1809): coloured tiles, and the settings.
  {
    id: "dashboard-metric-looks",
    group: "Pages",
    title: "Dashboard: metric tiles with colours, page links and a chart with two lines",
    covers: ["components/dashboard-view.tsx", "components/dashboard-links.tsx", "lib/tile-look.ts", "app/tile-look.css"],
    steps: async (page, ctx) => {
      const id = await metricLooks(ctx);
      await ctx.open(`#page=${id}`);
      await page.locator(".dashboard-tile.colored").first().waitFor();
    },
  },
  {
    id: "dashboard-links-settings",
    group: "Dialogs",
    title: "Dashboard: the pages of a links tile",
    covers: ["components/dashboard-links.tsx"],
    steps: async (page, ctx) => {
      const id = await metricLooks(ctx);
      await ctx.open(`#page=${id}`);
      await button(page, "Edit").first().click();
      await page.locator(".dashboard-tile").nth(4).getByRole("button", { name: "Tile menu" }).click();
      await page.getByRole("menuitem", { name: "Configure" }).click();
      await page.locator(".dashboard-link-row").first().waitFor();
    },
  },
  // A long series fits the width (#1813), its values are folded on a dashboard (#1814).
  {
    id: "dashboard-chart-long",
    group: "Databases",
    title: "Dashboard: charts over 34 months, as a line, columns and bars",
    covers: ["components/database-chart.tsx", "lib/chart-text.ts"],
    steps: async (page, ctx) => {
      const source = await ctx.fixture({ kind: "database", title: "Salary history" });
      const { database } = await (await ctx.api.get(`/api/pages/${source}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: source,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "month", name: "Month", type: "date" },
          { id: "amount", name: "Amount", type: "number", format: "eur" },
        ],
        views: [{ id: "all", name: "All", type: "table", filters: [], sorts: [] }],
      });
      for (let i = 0; i < 34; i++) {
        const month = `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
        await ctx.command({ action: "row.create", pageId: source, cells: { title: month, month, amount: 1800 + i * 20 + (i % 5) * 90 } });
      }
      const id = await ctx.fixture({ kind: "dashboard", title: "Salary" });
      const chart = (tile: string, kind: string, title: string) => ({ id: tile, type: "chart", size: "medium", title, source, view: "", kind, xField: "month", aggregate: "sum", yField: "amount" });
      await ctx.command({ action: "dashboard.save", pageId: id, tiles: [chart("line", "line", "As a line"), chart("bar", "bar", "As columns"), chart("horizontal", "horizontal", "As bars")] });
      await ctx.open(`#page=${id}`);
      await page.locator(".database-chart svg text").nth(1).waitFor();
    },
  },
  {
    id: "dashboard-chart-settings",
    group: "Dialogs",
    title: "Dashboard: a chart tile with several values",
    covers: ["components/chart-measures.tsx"],
    steps: async (page, ctx) => {
      const id = await metricLooks(ctx);
      await ctx.open(`#page=${id}`);
      await button(page, "Edit").first().click();
      await page.locator(".dashboard-tile").nth(5).getByRole("button", { name: "Tile menu" }).click();
      await page.getByRole("menuitem", { name: "Configure" }).click();
      await page.locator(".chart-measure-add").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "dashboard-metric-settings",
    group: "Dialogs",
    title: "Dashboard: the appearance of a metric tile",
    covers: ["components/tile-look-fields.tsx", "app/tile-look.css"],
    steps: async (page, ctx) => {
      const id = await metricLooks(ctx);
      await ctx.open(`#page=${id}`);
      await button(page, "Edit").first().click();
      await page.locator(".dashboard-tile").nth(2).getByRole("button", { name: "Tile menu" }).click();
      await page.getByRole("menuitem", { name: "Configure" }).click();
      await page.locator(".tile-look-rule").first().scrollIntoViewIfNeeded();
      await page.locator(".tile-look-add").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "notebook-paper",
    group: "Dialogs",
    title: "Notebook: paper",
    path: (c) => `#page=${c.ids.notebookId}`,
    covers: ["components/notebook/paper-dialog.tsx"],
    steps: async (page) => {
      await button(page, "Change paper").click();
      await waitDialog(page, "Paper");
    },
  },
  {
    id: "notebook-pen",
    group: "Dialogs",
    title: "Notebook: pen settings",
    path: (c) => `#page=${c.ids.notebookId}`,
    covers: ["components/ink/ink-panel.tsx", "components/ink/ink-toolbar.tsx", "components/ink/ink-sheet.tsx", "components/ink/panel-parts.tsx", "components/notebook/notebook-view.tsx", "components/ink/ink-layer.tsx", "app/notebook-panels.css"],
    steps: async (page) => {
      await button(page, "Pen settings").click();
      await page.getByRole("dialog").last().waitFor();
    },
  },
  // A new sheet on its way: the button turns and takes no second press.
  {
    id: "notebook-sheet-adding",
    group: "Dialogs",
    title: "Notebook: a sheet is being added",
    path: (c) => `#page=${c.ids.notebookId}`,
    covers: ["components/notebook/notebook-view.tsx"],
    steps: async (page) => {
      await page.route("**/api/command", async (route) => {
        // Never answered, so nothing is added to the page the other scenes show.
        if (route.request().postDataJSON()?.action === "notebook.sheet.add") return;
        await route.continue();
      });
      await page.locator(".notebook-add-end").click();
      await page.locator(".notebook-add-end[aria-busy=true]").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "notebook-insert",
    group: "Dialogs",
    title: "Notebook: image or sticker",
    path: (c) => `#page=${c.ids.notebookId}`,
    covers: ["components/notebook/notebook-insert.tsx", "components/ink/ink-menu.tsx"],
    steps: async (page) => {
      await button(page, "Insert picture or sticker").click();
      await page.getByRole("dialog").or(page.getByRole("menu")).last().waitFor();
    },
  },
  // Size and rotation of what is selected, without dragging (#2026).
  ...(["menu", "dialog"] as const).map(
    (id): Scene => ({
      id: `notebook-size-${id}`,
      group: "Dialogs",
      title: id === "menu" ? "Notebook: More, over a selection" : "Notebook: size and rotation of a selection",
      covers: id === "menu" ? ["components/ink/ink-size-menu.tsx", "components/ink/ink-selection-bar.tsx", "components/ink/menu-placement.ts"] : ["components/size-dialog.tsx"],
      steps: async (page, ctx) => {
        const notebook = await ctx.fixture({ kind: "notebook", title: "Biology" });
        await ctx.open(`#page=${notebook}`);
        const sheet = page.locator(".notebook-sheet").first();
        await sheet.waitFor();
        await sheet.focus();
        await page.keyboard.press("t");
        await page.keyboard.press("Enter");
        const field = page.getByRole("textbox", { name: "Text on the page" });
        await field.fill("Cells divide");
        await field.press("Enter");
        await page.keyboard.press("l");
        await page.keyboard.press("Enter");
        await page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "More", exact: true }).click();
        if (id === "dialog") {
          await page.getByRole("menuitem", { name: "Size …" }).click();
          await page.getByRole("dialog").last().waitFor();
        }
        await ctx.settle();
      },
    }),
  ),
  // The arrow: its one measure, its length (#2099).
  ...(["picture", "shape", "arrow"] as const).map(
    (id): Scene => ({
      id: `notebook-size-${id}`,
      group: "Dialogs",
      title: id === "arrow" ? "Notebook: length and rotation of an arrow" : `Notebook: More, over a ${id}`,
      covers: { picture: ["components/ink/ink-picture.tsx", "components/ink/menu-placement.ts"], shape: ["components/ink/shape-editor.tsx"], arrow: ["components/size-dialog.tsx", "components/ink/ink-size-menu.tsx"] }[id],
      steps: async (page, ctx) => {
        const notebook = await ctx.fixture({ kind: "notebook", title: "Biology" });
        const surface = (await (await ctx.api.get(`/api/pages/${notebook}`)).json()).notebook.sheets[0].id as string;
        const item = {
          picture: { id: "heart", type: "image", sticker: "heart", x: 160, y: 200, w: 120, h: 120 },
          shape: { id: "box", type: "pen", color: "#1f1f1f", width: 2, shape: { kind: "rect", box: [260, 250, 200, 100, 0] }, points: [160, 200, 0.5, 360, 200, 0.5, 360, 300, 0.5, 160, 300, 0.5, 160, 200, 0.5] },
          arrow: { id: "arrow", type: "pen", color: "#1f1f1f", width: 2, shape: { kind: "line", pts: [160, 200, 360, 200], arrow: "end" }, points: [160, 200, 0.5, 360, 200, 0.5] },
        }[id];
        const doc = { format: "flowplan-ink", version: 1, unit: "pt", pages: { [surface]: [item] } };
        const saved = await ctx.api.post(`/api/pages/${notebook}/ink?surface=${surface}`, { headers: { origin: ctx.origin }, data: { base: 0, doc } });
        if (!saved.ok()) throw new Error(await saved.text());
        await ctx.open(`#page=${notebook}`);
        const sheet = page.locator(".notebook-sheet").first();
        await sheet.waitFor();
        await sheet.focus();
        await page.keyboard.press("l");
        await page.keyboard.press("Enter");
        await page.getByRole("toolbar", { name: id === "picture" ? "Sticker" : "Edit shape" }).getByRole("button", { name: "More", exact: true }).click();
        const size = page.getByRole("menuitem", { name: "Size …" });
        await size.waitFor();
        if (id === "arrow") {
          await size.click();
          await page.getByRole("spinbutton", { name: "Length" }).waitFor();
        }
        await ctx.settle();
      },
    }),
  ),
  // Settings → Appearance & language → Editor: where the page's comments go
  // (#1282); Appearance: the sub-page list (#1283).
  {
    id: "settings-page-comments",
    group: "Settings",
    title: "Appearance: page comments on the right or above the text",
    path: "#settings/appearance/page-comments",
    steps: async (page) => {
      await page.getByRole("radiogroup", { name: "Page comments" }).waitFor();
    },
  },
  // What "Linked from" and its neighbours show (#2011).
  {
    id: "settings-discovery-lists",
    group: "Settings",
    title: "Appearance: related pages and backlinks",
    path: "#settings/appearance/discovery-group",
    covers: ["components/settings/user/discovery-lists.tsx"],
    steps: async (page) => {
      await page.getByRole("radiogroup", { name: "Group the lists" }).waitFor();
    },
  },
  {
    id: "settings-discovery-spaces",
    group: "Settings",
    title: "Appearance: spaces in the backlink lists",
    path: "#settings/appearance/discovery-spaces",
    covers: ["components/settings/user/discovery-lists.tsx"],
    steps: async (page) => {
      await page.locator("#discovery-spaces").getByRole("button").click();
      await waitDialog(page, "Spaces in these lists");
    },
  },
  {
    id: "settings-week-numbers",
    group: "Settings",
    title: "Appearance: week numbers",
    path: "#settings/appearance/week-numbers",
    covers: ["components/settings/user/appearance.tsx"],
    steps: async (page) => {
      await page.getByRole("switch", { name: "Week numbers" }).waitFor();
    },
  },
  {
    id: "settings-subpage-list",
    group: "Settings",
    title: "Appearance: sub-page list",
    path: "#settings/appearance/subpage-list",
    steps: async (page) => {
      await page.getByRole("radiogroup", { name: "Sub-page list" }).waitFor();
    },
  },
  // "Corners" (#1374): the whole app sharp and round – the settings' panels,
  // buttons, fields and the sidebar; "Medium" is every other scene. Set on
  // the page only, so other scenes of the same account keep the default.
  ...(["sharp", "round"] as const).map(
    (corners): Scene => ({
      id: `corners-${corners}`,
      group: "Settings",
      title: `Corners: ${corners}`,
      path: "#settings/appearance/corners",
      covers: ["components/settings/user/appearance.tsx", "components/install-hint.tsx"],
      steps: async (page) => {
        await page.locator(".corner-tiles").waitFor();
        // The tile is chosen as a person would, but the choice is not saved:
        // the other scenes share the account and keep the default corners.
        await page.route("**/api/command", async (route) => {
          if (route.request().postDataJSON()?.action === "profile.corners") await route.fulfill({ json: { ok: true } });
          else await route.fallback();
        });
        await page.locator(`.corner-tile:has(.corner-tile-preview[data-corner="${corners}"])`).click();
        await page.locator(`html[data-corners="${corners}"]`).waitFor({ state: "attached" });
      },
    }),
  ),
  // Apps connected by signing in (#1862), with fixed times: a website's and
  // a program on the person's device.
  {
    id: "settings-connected-apps",
    group: "Settings",
    title: "API: connected apps",
    covers: ["components/connected-apps.tsx", "components/integration-settings.tsx"],
    steps: async (page, ctx) => {
      const at = (day: number, hour: number) => Date.UTC(2026, 9, day, hour, 12);
      await page.route("**/api/oauth/apps", (route) =>
        route.fulfill({
          json: {
            available: "yes",
            address: `${ctx.origin}/api/mcp`,
            apps: [
              { id: "a1", name: "ChatGPT", scope: "read", host: "chat.example.com", createdAt: at(2, 8), lastUsedAt: at(15, 7) },
              { id: "a2", name: "Code editor", scope: "write", host: null, createdAt: at(12, 14), lastUsedAt: null },
            ],
          },
        }),
      );
      await ctx.open("#settings/api/connected-apps");
      await page.getByRole("heading", { name: "Connected apps" }).scrollIntoViewIfNeeded();
    },
  },
  // A copy button right after its click (#1844): green, with the check mark.
  // It goes back after two seconds, so that timer never fires here.
  {
    id: "settings-api-copied",
    group: "Settings",
    title: "API: a copied address",
    path: "#settings/api",
    covers: ["components/confirm-button.tsx", "app/confirm-button.css", "components/integration-settings.tsx"],
    steps: async (page) => {
      const copy = page.locator(".confirm-button").first();
      await copy.waitFor();
      // As text: compiled, a named function in here would ask for a helper
      // that the page does not have.
      await page.evaluate(`{
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } });
        const later = window.setTimeout.bind(window);
        window.setTimeout = (run, ms, ...rest) => (ms === 2000 ? 0 : later(run, ms, ...rest));
      }`);
      await copy.click();
      await page.locator('.confirm-button[data-confirm="done"]').waitFor();
    },
  },
  {
    id: "delete-account",
    group: "Dialogs",
    title: "Confirm: delete account",
    path: "#settings/account/delete-account",
    covers: ["components/delete-own-account.tsx"],
    steps: async (page) => {
      await button(page, "Delete account …").or(button(page, "Delete account")).first().click();
      await waitDialog(page, "Delete your account?");
    },
  },
  // Several tags at once (#1874): chosen in the list, merged into one, and
  // the unused ones with what counts as used.
  {
    id: "settings-tags-selected",
    group: "Settings",
    title: "Tags: several selected",
    covers: TAG_BULK_COVERS,
    steps: async (page, ctx) => {
      await manyTags(page, ctx);
      await pickTags(page);
      await page.getByRole("region", { name: "Actions for several tags" }).scrollIntoViewIfNeeded();
    },
  },
  {
    id: "settings-tags-merge",
    group: "Settings",
    title: "Tags: merge several",
    covers: TAG_BULK_COVERS,
    steps: async (page, ctx) => {
      await manyTags(page, ctx);
      await pickTags(page);
      await page.getByRole("region", { name: "Actions for several tags" }).getByRole("button", { name: "Merge …", exact: true }).click();
      await waitDialog(page, "Merge 3 tags");
      await dialog(page, "Merge 3 tags").getByRole("radio", { name: "Client Workspace", exact: true }).check();
      await dialog(page, "Merge 3 tags").getByText("Affects:").waitFor();
    },
  },
  {
    id: "settings-tags-unused",
    group: "Settings",
    title: "Tags: delete unused ones",
    covers: TAG_BULK_COVERS,
    steps: async (page, ctx) => {
      await manyTags(page, ctx);
      await button(page, "Delete unused tags …").click();
      await waitDialog(page, "Delete unused tags");
      await button(dialog(page, "Delete unused tags"), "Delete 4 tags").waitFor();
    },
  },
];

// Settings → Tags & properties with more tags than anybody wants (#1874):
// tags and how much they are used as stand-ins, in this browser only.
async function manyTags(page: Page, ctx: SceneContext) {
  const tags = (
    [
      ["Client", "blue", 14, 31],
      ["client-old", "gray", 0, 0],
      ["Clients", "blue", 2, 6],
      ["customer", "teal", 1, 0],
      ["Health", "green", 5, 0],
      ["Health/Skin", "green", 3, 2],
      ["import 2024", "gray", 0, 0],
      ["import 2025", "gray", 0, 0],
      ["Idea", "yellow", 9, 4],
      ["tmp", "red", 0, 0],
    ] as const
  ).map(([name, color, pages, records], position) => ({ id: `00000000-0000-4000-8000-0000001874${10 + position}`, name, color, position, spaceId: null, pages, records }));
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { action?: string; tagIds?: string[] };
    if (body?.action !== "tag.usage") return route.fallback();
    const wanted = body.tagIds ? tags.filter((x) => body.tagIds!.includes(x.id)) : tags;
    await route.fulfill({ json: { tags: wanted.map(({ id, name, pages, records }) => ({ id, name, spaceId: null, pages, records, elsewhere: 0, below: 0, unused: !pages && !records })) } });
  });
  const id = await ctx.fixture({ title: "Many tags" });
  await withBootstrap(page, ctx, id, (boot) => ({ taxonomy: { ...(boot.taxonomy as object), tags: tags.map(({ id, name, color, position, spaceId }) => ({ id, name, color, position, spaceId })) } }));
  await page.evaluate(() => {
    location.hash = "settings/tags";
  });
  await page.locator(".tag-settings-row").nth(9).waitFor();
}
// The AI settings (`path`) with an active provider and two that wait (#1912).
async function savedAiProviders(page: Page, path: string) {
  const provider = (baseUrl: string, model: string, kind = "openai") => ({ kind, baseUrl, model, embeddingModel: "" });
  const active = provider("https://openrouter.example.com/api/v1", "writer-large");
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      const response = await route.fetch();
      const d = await response.json();
      d.settings = { ...d.settings, enabled: true, provider: active, source: "user" };
      d.key = { stored: true, hint: "4f2a", unreadable: false };
      if (d.instance) d.instance = { ...d.instance, enabled: true, provider: true, userProviders: true };
      d.providers = {
        max: 10,
        active: { id: "active", name: "", rev: "1" },
        others: [
          { id: "mistral", name: "Mistral", provider: provider("https://api.mistral.example.com/v1", "medium-latest"), key: { stored: true, hint: "91bc", unreadable: false }, rev: "2" },
          { id: "local", name: "", provider: provider("https://ollama.example.com", "llama3.1", "ollama"), key: { stored: false, hint: "", unreadable: false }, rev: "3" },
        ],
      };
      await route.fulfill({ response, json: d });
    },
  );
}
const pickTags = async (page: Page) => {
  for (const name of ["client-old", "Clients", "customer"]) await page.getByRole("checkbox", { name: `Select ${name}`, exact: true }).check();
};

// One scene per section of the settings and the administration
// (lib/settings-sections.ts), so a new section shows up by itself.
// The files whose look a section page shows, where the file's name does
// not lead to the section's scene (scripts/gallery/pr-scenes.ts).
const SECTION_COVERS: Record<string, string[]> = {
  "admin-threats": ["components/settings/admin/security-center.tsx", "components/settings/settings-tabs.tsx"],
  "admin-mail": ["components/settings/admin/mail.tsx"],
  "admin-push": ["components/settings/admin/push.tsx"],
  "admin-messengers": ["components/settings/admin/messengers.tsx"],
  "admin-maintenance": ["components/settings/admin/maintenance.tsx", "components/settings/admin/banners.tsx"],
  "admin-monitoring": ["components/settings/admin/monitoring.tsx", "components/settings/admin/monitoring-errors.tsx", "components/settings/admin/monitoring-parts.tsx", "components/settings/admin/monitoring-advice.tsx", "components/settings/admin/live.tsx", "app/admin-monitoring.css"],
  "admin-general": ["components/settings/admin/branding.tsx", "components/settings/admin/parts.tsx", "components/settings/admin/update-check-now.tsx", "components/settings/diagnostics-copy.tsx", "app/branding.css", "components/settings/admin/settings-file.tsx", "components/settings/admin/modules-default.tsx"],
  "admin-limits": ["components/settings/admin/limits-file.tsx"],
  "admin-reports": ["components/settings/admin/reports.tsx"],
  "admin-workspaces": ["components/settings/admin/workspaces.tsx"],
  "admin-extensions": ["components/settings/admin/flowlets.tsx", "components/settings/admin/image-library.tsx"],
  "admin-users": ["app/admin-users.css", "components/settings/admin-context.tsx"],
  "admin-signin": ["components/settings/admin/signin.tsx", "components/admin-directory.tsx"],
  "admin-storage": ["components/admin-storage.tsx", "components/settings/admin/storage.tsx", "components/settings/admin/sftp-backup.tsx"],
  "admin-audit": ["components/settings/admin/audit.tsx"],
  "admin-ai": ["components/ai-settings.tsx", "components/settings/admin/ai-quotas.tsx", "components/settings/admin/ai-rule.tsx", "components/settings/admin/ai-statistics.tsx", "app/ai-quota.css"],
  "settings-security": ["components/settings/user/security.tsx", "components/two-factor.tsx"],
  "settings-tags": ["components/settings/user/tags.tsx", "app/page-properties.css"],
  "settings-ai": ["components/ai-settings.tsx", "components/ai-provider-fields.tsx"],
  // #1374: "Theme" and the whiteboard canvas's three choices; storage
  // without the AI when it is off; the API section; the feature assistant.
  "settings-appearance": ["components/settings/user/appearance.tsx", "components/settings/user/look-pickers.tsx", "components/select.tsx", "components/settings/user/sidebar-tools-settings.tsx"],
  "settings-usage": ["components/settings/user/usage.tsx", "components/settings/previews.tsx", "app/settings-usage.css"],
  "settings-api": ["components/integration-settings.tsx", "components/connected-apps.tsx"],
  "settings-features": ["components/settings/user/feature-modules.tsx"],
  "settings-account": ["components/settings/user/account.tsx", "components/emergency-access.tsx"],
  "settings-devices": ["components/offline-settings.tsx", "components/settings/user/devices.tsx", "components/settings/user/displays.tsx"],
  "settings-connections": ["components/settings/user/connections.tsx", "components/issue-sync-settings.tsx"],
  "settings-workspace": ["components/settings/user/workspace.tsx", "components/inbound-mail-settings.tsx"],
  "settings-notifications": ["components/messenger-settings.tsx", "components/push-test.tsx", "components/push-settings.tsx", "components/notification-settings.tsx"],
  "settings-clipper": ["components/clipper-settings.tsx"],
  "settings-autolinks": ["app/link-rules.css"],
  "settings-data": ["components/settings/user/slack-import.tsx", "components/settings/user/data.tsx"],
  "settings-meetings": ["components/settings/user/meetings.tsx"],
  "settings-time": ["components/time-report.tsx"],
  "settings-drive": ["components/settings/user/drive.tsx", "app/network-drive.css"],
};

// A page's call of its own, joined. Left again once the picture is taken:
// closing the window alone leaves it open for a while, and later scenes show
// its page with a call going on.
async function openSentCall(page: Page, ctx: SceneContext) {
  const pageId = await ctx.fixture({ title: "Weekly meeting" });
  await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["calls"] });
  await ctx.open(`#page=${pageId}`);
  // Phones do not show the button (they join from a meeting or a chat).
  await page.locator(".call-start").first().dispatchEvent("click");
  ctx.later(async () => {
    const leave = page.locator(".side-panel-call .call-toolbar .call-control.leave");
    // Never joined (the scene failed before): nothing to end.
    if (!(await leave.count())) return;
    // Not a click: a dialog, a sheet or a menu of the scene may lie over it.
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/calls/leave")), leave.dispatchEvent("click")]);
  });
  await page.locator(".side-panel-call").getByRole("button", { name: /^(Join right away|Direkt beitreten)$/ }).click();
}
// Paired displays (#1473): one online with a playlist and a schedule, one
// offline, one signed out – stand-ins with times that never change.
// `own`: those a member paired (#1516), with pairing switched on or off.
async function pairedDisplays(page: Page, ctx: SceneContext, own: "" | "on" | "off" = "") {
  const workspace = { id: "00000000-0000-4000-8000-0000000000aa", name: "Example GmbH", member: true };
  const by = (name: string, mine: boolean) => ({ sharedBy: { id: name, name }, mine, unavailable: false });
  const always = { power: [], slots: [] };
  const base = {
    workspace, owner: { id: "a", name: "Anna Berg" }, room: null, platform: "tvos", model: "Apple TV 4K", appVersion: "1.5.0", osVersion: "19.1", lastSeenAt: Date.UTC(2026, 10, 20, 9, 30),
    showing: "", error: "", lang: null, present: true, deviceLang: "en", zone: "Europe/Berlin", appearance: "dark", rotateSeconds: 30, screenShare: false, receiveCalls: true, message: null, items: [], schedule: always,
  };
  const days = [1, 2, 3, 4, 5];
  const view = {
    enabled: true,
    own: false,
    pairing: true,
    mediaServer: true,
    workspaces: [{ id: workspace.id, name: workspace.name }],
    rooms: [{ id: "r1", name: "Alster", workspaces: null }],
    displays: [
      {
        ...base, id: "d1", name: "Reception", kind: "wall", status: "online", showing: "i1",
        schedule: { power: [{ days, from: "07:00", to: "19:00" }], slots: [{ id: "am", name: "Morning", days, from: "07:00", to: "10:00" }] },
        items: [
          { id: "i1", type: "dashboard", config: { pageId: "p1" }, title: "Sales", seconds: 45, slot: "", ...by("Anna Berg", true) },
          { id: "i2", type: "welcome", config: { headline: "Welcome", guests: ["Ms. Novak, ACME"], text: "" }, title: "Welcome", seconds: null, slot: "", ...by("Anna Berg", true) },
          { id: "i3", type: "announcements", config: { pageId: "p2", viewId: "v1" }, title: "News", seconds: null, slot: "am", ...by("Ben Okafor", false) },
        ],
      },
      { ...base, id: "d2", name: "Meeting room Alster", kind: "room", room: { id: "r1", name: "Alster" }, status: "offline" },
      { ...base, id: "d3", name: "Kitchen", kind: "wall", status: "signedOut", model: "", platform: "web", owner: { id: "b", name: "Ben Okafor" } },
    ],
  };
  if (own) {
    const home = { owner: view.displays[0].owner, present: false, room: null, kind: "wall" };
    const displays = [
      { ...view.displays[0], ...home, name: "Living room" },
      { ...view.displays[1], ...home, name: "Kitchen tablet", platform: "web", model: "" },
    ];
    await page.route("**/api/displays", (route) => route.fulfill({ json: { ...view, own: true, pairing: own === "on", mediaServer: false, rooms: [], displays } }));
    await ctx.open(settingsHash({ area: "settings", section: "devices", anchor: "displays" }));
    await page.locator(".display-list li").first().waitFor();
    await page.locator("#displays").scrollIntoViewIfNeeded();
    return;
  }
  await page.route("**/api/admin/displays", (route) => route.fulfill({ json: view }));
  await ctx.open(settingsHash({ area: "admin", section: "displays" }));
  await page.locator(".display-list li").first().waitFor();
}

const sectionScenes: Scene[] = SETTINGS_SECTIONS.map((s) => ({
  id: `${s.area}-${s.id}`,
  group: s.area === "admin" ? "Admin" : "Settings",
  title: englishText(s.title.en),
  path: settingsHash({ area: s.area, section: s.id }),
  ...(SECTION_COVERS[`${s.area}-${s.id}`] ? { covers: SECTION_COVERS[`${s.area}-${s.id}`] } : {}),
  // Only there while the administration has it on (#1663).
  ...(s.id === "drive" ? { instanceSettings: { webdav: true } } : {}),
  steps: async (page: Page) => {
    await page.getByRole("heading", { name: englishText(s.title.en), level: 1 }).first().waitFor();
  },
}));

// Folders as a network drive (#1663): app passwords with days that never
// change; nothing is stored.
const drivePasswords = {
  on: true,
  address: "https://flowplan.example.org/api/webdav/",
  username: "anna@example.org",
  spaces: [
    { id: "00000000-0000-4000-8000-0000000000b1", name: "Projects", workspace: "Example GmbH" },
    { id: "00000000-0000-4000-8000-0000000000b2", name: "Accounting", workspace: "Example GmbH" },
    { id: "00000000-0000-4000-8000-0000000000b3", name: "Family", workspace: "Home" },
  ],
  passwords: [
    { id: "p1", name: "MacBook", scope: "write", spaces: null, createdAt: Date.UTC(2026, 9, 1), expiresAt: null, lastUsedAt: Date.UTC(2026, 10, 20, 9) },
    { id: "p2", name: "Scanner in the hall with a rather long name", scope: "write", spaces: ["Accounting"], createdAt: Date.UTC(2026, 9, 3), expiresAt: Date.UTC(2099, 9, 3, 12), lastUsedAt: null },
    { id: "p3", name: "Backup", scope: "read", spaces: ["Projects", "Family"], createdAt: Date.UTC(2025, 9, 3), expiresAt: Date.UTC(2026, 0, 3, 12), lastUsedAt: Date.UTC(2026, 0, 2, 12) },
  ],
};
const driveScenes: Scene[] = [
  {
    id: "settings-drive-passwords",
    group: "Settings",
    title: "Network drive: a new app password, for chosen spaces",
    instanceSettings: { webdav: true },
    fullPage: true,
    covers: ["components/settings/user/drive.tsx", "app/network-drive.css"],
    steps: async (page, ctx) => {
      await page.route("**/api/webdav-passwords", (route) => route.fulfill({ json: drivePasswords }));
      await page.route("**/api/command", async (route) =>
        route.request().postDataJSON()?.action === "webdav.create" ? await route.fulfill({ json: { id: "p4", password: "only-an-example-0123456789abcdef", username: drivePasswords.username, address: drivePasswords.address } }) : await route.continue(),
      );
      await ctx.open(settingsHash({ area: "settings", section: "drive" }));
      const group = page.locator("#drive-passwords");
      await group.getByRole("textbox", { name: "Name", exact: true }).fill("MacBook");
      await button(group, "Create app password").click();
      await group.getByText("visible only now").waitFor();
      await group.getByRole("combobox", { name: "App password spaces" }).selectOption("some");
      await group.getByRole("checkbox", { name: /^Accounting/ }).check();
    },
  },
  {
    id: "admin-webdav",
    group: "Admin",
    title: "Extensions & domains: folders as a network drive",
    covers: ["components/settings/admin/extensions.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(settingsHash({ area: "admin", section: "extensions", anchor: "webdav" }));
      await page.locator("#webdav").getByRole("switch").waitFor();
      await page.locator("#webdav").scrollIntoViewIfNeeded();
    },
  },
];

// Settings → Account & security with an app that unlocks with Face ID
// (components/app-unlocks.tsx).
const appUnlockScenes: Scene[] = [
  {
    id: "settings-account-app-unlock",
    group: "Settings",
    title: "Account & security: unlocking in the app",
    covers: ["components/app-unlocks.tsx", "components/settings/user/account.tsx"],
    steps: async (page, ctx) => {
      await page.route("**/api/auth/app-unlocks", (route) =>
        route.fulfill({
          json: { keys: [{ id: "k1", label: "Flowplan app · iPhone", createdAt: Date.UTC(2026, 10, 2, 9, 30), lastUsedAt: Date.UTC(2026, 10, 20, 18, 5), locks: 2, current: false }] },
        }),
      );
      await ctx.open(settingsHash({ area: "settings", section: "account" }));
      await page.locator("#app-unlock").scrollIntoViewIfNeeded();
    },
  },
  // The Apple Watch and its pinned quick actions (#1471, components/watch-devices.tsx).
  {
    id: "settings-account-watches",
    group: "Settings",
    title: "Account: watches and quick actions",
    covers: ["components/watch-devices.tsx", "components/settings/user/account.tsx"],
    steps: async (page, ctx) => {
      // Asked for in the iPhone app only (#1580).
      await page.addInitScript(`window.FlowplanApp = Object.freeze({ platform: "ios", version: "1.6.0" })`);
      await page.route("**/api/watch/devices", (route) =>
        route.fulfill({
          json: { watches: [{ id: "w1", name: "Anna's Apple Watch", model: "Apple Watch Series 11", platform: "watchos", appVersion: "1.5.0", createdAt: Date.UTC(2026, 10, 2, 9, 30), lastUsedAt: Date.UTC(2026, 10, 20, 18, 5), approvals: true }] },
        }),
      );
      await page.route("**/api/watch/pins", (route) =>
        route.fulfill({
          json: {
            pins: [
              { id: "p1", kind: "field", pageId: "00000000-0000-4000-8000-000000000001", rowId: "00000000-0000-4000-8000-000000000002", fieldId: "f1", label: "Water", database: "Health", field: "Glasses", createdAt: 0 },
              { id: "p2", kind: "habits", pageId: "00000000-0000-4000-8000-000000000003", label: "", database: "Habits", field: "", createdAt: 0 },
            ],
          },
        }),
      );
      await ctx.open(settingsHash({ area: "settings", section: "account" }));
      await page.locator("#watches").scrollIntoViewIfNeeded();
    },
  },
  // Displays (#1473, components/settings/admin/displays.tsx), with stand-ins for paired screens.
  {
    id: "admin-displays-paired",
    group: "Settings",
    title: "Instance: displays",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays.tsx", "components/settings/admin/displays/shared.tsx", "components/settings/admin/displays/names.ts", "app/displays.css"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
    },
  },
  // Displays a member paired themselves (#1516).
  {
    id: "settings-own-displays",
    group: "Settings",
    title: "Offline & devices: displays of one's own",
    instanceSettings: { displays: true },
    covers: ["components/settings/user/displays.tsx", "components/settings/user/devices.tsx", "components/settings/admin/displays/shared.tsx", "app/displays.css"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx, "on");
    },
  },
  {
    id: "settings-own-displays-pair",
    group: "Settings",
    title: "Offline & devices: pairing the TV at home",
    instanceSettings: { displays: true },
    covers: ["components/settings/user/displays.tsx", "components/settings/admin/displays/shared.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx, "on");
      await page.route("**/api/displays", (route) =>
        route.request().method() === "POST" ? route.fulfill({ json: { device: { knownAs: null, platform: "tvos", model: "Apple TV 4K", appVersion: "1.5.0", osVersion: "19.1", lang: "en", expiresAt: 0 } } }) : route.fallback(),
      );
      await page.getByLabel("Code on the display").fill("K7QM2WPD");
      await page.locator("#pair").getByRole("button", { name: "Continue" }).click();
      await page.locator("#displays").getByLabel("Name").fill("Bedroom");
      await page.locator("#displays").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "settings-own-displays-off",
    group: "Settings",
    title: "Offline & devices: displays of one's own, switched off for members",
    instanceSettings: { displays: true },
    covers: ["components/settings/user/displays.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx, "off");
    },
  },
  {
    id: "settings-own-display-general",
    group: "Settings",
    title: "Offline & devices: a display of one's own, without room and presenting",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays/edit.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx, "on");
      await button(page, "Edit Living room").click();
      await page.getByRole("tab", { name: "General" }).click();
      await page.getByRole("dialog").getByLabel("Language").waitFor();
    },
  },
  {
    id: "admin-display-content",
    group: "Settings",
    title: "Instance: a display's content",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays/edit.tsx", "app/displays.css"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
      await button(page, "Edit Reception").click();
      await page.getByRole("tab", { name: "Content" }).click();
      await page.getByRole("group", { name: "Otherwise" }).waitFor();
    },
  },
  {
    id: "admin-display-general",
    group: "Settings",
    title: "Instance: a display's room and presenting on it",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays/edit.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
      await button(page, "Edit Reception").click();
      await page.getByRole("tab", { name: "General" }).click();
      await page.getByLabel("Open for presenting").waitFor();
    },
  },
  // A display in a room: laptops may share to it only when switched on.
  {
    id: "admin-display-room",
    group: "Settings",
    title: "Instance: a room's display, sharing a screen and presenting",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays/edit.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
      await button(page, "Edit Meeting room Alster").click();
      await page.getByRole("tab", { name: "General" }).click();
      await page.getByLabel("Laptops may share to this display").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "admin-display-welcome-picture",
    group: "Settings",
    title: "Instance: the picture of a display's welcome screen",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays/item-form.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
      const png = diagramPng(640, 400);
      const items = ["Foyer.png", "Fair stand.png", "Team.png"].map((name, i) => ({
        id: `00000000-0000-4000-8000-0000000000f${i}`, name, mime: "image/png", size: 48_000, kind: "image", url: `/api/files/00000000-0000-4000-8000-0000000000f${i}`,
        created_at: "2026-10-12T09:00:00Z", pageId: "00000000-0000-4000-8000-0000000000f9", pageTitle: "Pictures", unused: false, canDelete: false,
      }));
      await page.route("**/api/media?*", (route) => route.fulfill({ json: { items, total: items.length } }));
      await page.route("**/api/files/00000000-0000-4000-8000-0000000000f*", (route) => route.fulfill({ contentType: "image/png", body: png }));
      await button(page, "Edit Reception").click();
      await page.getByRole("tab", { name: "Content" }).click();
      await page.getByRole("button", { name: "Add content" }).first().click();
      await page.getByLabel("What", { exact: true }).selectOption("welcome");
      await page.getByRole("button", { name: "Choose picture" }).click();
      await page.getByText("Foyer.png").first().waitFor();
    },
  },
  {
    id: "admin-display-qr",
    group: "Settings",
    title: "Instance: QR codes on a display, one too long",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/qr-codes.tsx", "components/settings/admin/displays/item-form.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
      await button(page, "Edit Reception").click();
      await page.getByRole("tab", { name: "Content" }).click();
      await page.getByRole("button", { name: "Add content" }).first().click();
      await page.getByLabel("What", { exact: true }).selectOption("qr");
      const content = page.getByLabel("Content of the QR code").first();
      await content.fill(`https://flowplan.example/${"welcome/".repeat(30)}`);
      await page.getByText(/^Too long for a QR code/).first().scrollIntoViewIfNeeded();
    },
  },
  {
    id: "admin-display-add",
    group: "Settings",
    title: "Instance: adding content to a display",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays/item-form.tsx", "components/settings/admin/qr-codes.tsx", "app/settings-dialog.css"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
      await button(page, "Edit Reception").click();
      await page.getByRole("tab", { name: "Content" }).click();
      await page.getByRole("button", { name: "Add content" }).first().click();
      await page.getByLabel("What", { exact: true }).selectOption("welcome");
      await page.getByLabel("Heading").waitFor();
    },
  },
  // The page a laptop shares its screen from (#1477): no account; the code,
  // then the name. Its API is a stand-in, the gallery has no media server.
  {
    id: "share-screen-code",
    group: "Settings",
    title: "Share a screen to a display: the code",
    path: "/share-screen/7K4M2QXP",
    signedOut: true,
    covers: ["components/displays/share-screen.tsx", "app/share-screen/[[...code]]/page.tsx"],
    steps: async (page) => {
      await page.getByRole("heading", { name: "Share to a display" }).waitFor();
    },
  },
  {
    id: "share-screen-name",
    group: "Settings",
    title: "Share a screen to a display: who shares",
    path: "/share-screen/7K4M2QXP",
    signedOut: true,
    covers: ["components/displays/share-screen.tsx"],
    steps: async (page) => {
      await page.route("**/api/share-screen/open", (route) => route.fulfill({ json: { ticket: "t", display: "Meeting room Alster", expiresAt: 0 } }));
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByLabel("Your name").fill("Ben Okafor");
    },
  },
  {
    id: "admin-display-times",
    group: "Settings",
    title: "Instance: a display's times",
    instanceSettings: { displays: true },
    covers: ["components/settings/admin/displays/edit.tsx"],
    steps: async (page, ctx) => {
      await pairedDisplays(page, ctx);
      await button(page, "Edit Reception").click();
      await page.getByRole("tab", { name: "Times" }).click();
      await page.getByRole("group", { name: "Time window 1" }).waitFor();
    },
  },
];

// Presenting a page on a display (#1479, components/displays/), with a
// display that only exists for the scene.
const PRESENTED =
  '<h1>Quarterly review</h1><p>Where we stand, and what comes next.</p><aside data-callout="note"><p>Welcome everyone, thank Ben for the numbers.</p></aside>' +
  '<h1>Numbers</h1><ul><li><p>12 new customers</p></li><li><p>€62,000 in open offers</p></li></ul><aside data-callout="note"><p>Pause here for questions.</p></aside>' +
  "<h1>Outlook</h1><p>Two hires in spring.</p>";
// One account presents in all scenes, side by side: without its own runs named
// (`ends`), the server neither asks about the others' nor ends them.
const besideOthers = (route: Route) => {
  const { ends: _ends, ...data } = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
  return route.request().method() === "POST" ? { postData: JSON.stringify(data) } : {};
};
async function onDisplay(page: Page, ctx: SceneContext) {
  const display = await fakeDisplay(ctx.api, ctx.origin, ctx.ids.workspaceId, "Meeting room Alster");
  // Not those of the scenes beside this one.
  await page.route("**/api/displays/present?page=*", async (route) => {
    const answer = await route.fetch();
    const { displays } = (await answer.json()) as { displays: { id: string }[] };
    await route.fulfill({ response: answer, json: { displays: displays.filter((d) => d.id === display.id) } });
  });
  await page.route("**/api/displays/present", (route) => route.continue(besideOthers(route)));
  const pageId = await ctx.fixture({ title: "Quarterly review", html: PRESENTED });
  await ctx.open(`#page=${pageId}`);
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("flowplan:show-on-display", { detail: { pageId: id } })), pageId);
  await page.getByRole("dialog").getByText(display.name).first().waitFor();
  return display;
}
const presentScenes: Scene[] = [
  {
    id: "present-choose-display",
    group: "Dialogs",
    title: "Show on a display: choosing it",
    instanceSettings: { displays: true },
    covers: ["components/displays/present-dialog.tsx", "components/displays/present-host.tsx", "components/displays/show-on-display.ts", "app/present-remote.css"],
    steps: async (page, ctx) => {
      await (await onDisplay(page, ctx)).remove().catch(() => {});
    },
  },
  // One of one's own runs already on another display: asked first (#2099).
  {
    id: "present-own-running",
    group: "Dialogs",
    title: "Show on a display: the question before one's own running presentation ends",
    instanceSettings: { displays: true },
    covers: ["components/displays/present-dialog.tsx", "app/present-remote.css"],
    steps: async (page, ctx) => {
      const display = await onDisplay(page, ctx);
      await page.route("**/api/displays/present", (route) =>
        route.fulfill({ status: 409, json: { error: "You are already presenting on “Foyer”.", code: "own_running", running: { id: "00000000-0000-4000-8000-0000000000e2", display: "Foyer" } } }),
      );
      await page.getByRole("dialog").getByRole("button", { name: display.name }).first().click();
      await page.getByRole("alertdialog").getByText("You are already presenting").waitFor();
      await display.remove().catch(() => {});
    },
  },
  {
    id: "present-remote",
    group: "Pages",
    title: "The remote of a presentation on a display",
    instanceSettings: { displays: true },
    covers: ["components/displays/present-remote.tsx", "components/displays/present-alive.ts", "components/displays/remote-page.tsx", "components/displays/render-blocks.tsx", "app/remote/[id]/page.tsx", "app/present-remote.css"],
    steps: async (page, ctx) => {
      const display = await onDisplay(page, ctx);
      await page.getByRole("dialog").getByRole("button", { name: display.name }).first().click();
      await page.locator(".present-remote-current").getByText("Where we stand").waitFor();
      await page.locator(".present-remote-forward").click();
      await page.locator(".present-remote-current").getByText("12 new customers").waitFor();
      await page.locator(".present-remote-notes").getByText("Pause here").waitFor();
    },
  },
  {
    id: "present-remote-left",
    group: "Pages",
    title: "A presentation on a display goes on while its remote is left",
    instanceSettings: { displays: true },
    covers: ["components/displays/present-bar.tsx", "components/displays/present-host.tsx", "app/present-remote.css"],
    steps: async (page, ctx) => {
      const display = await onDisplay(page, ctx);
      await page.getByRole("dialog").getByRole("button", { name: display.name }).first().click();
      await page.locator(".present-remote-current").getByText("Where we stand").waitFor();
      await page.getByRole("button", { name: "Back to Flowplan" }).click();
      await page.getByRole("button", { name: "Go on controlling" }).waitFor();
    },
  },
  {
    id: "present-remote-phone",
    group: "Dialogs",
    title: "The remote of a presentation: control it with a phone",
    devices: ["desktop"],
    instanceSettings: { displays: true },
    covers: ["components/displays/present-remote.tsx", "app/present-remote.css"],
    steps: async (page, ctx) => {
      const display = await onDisplay(page, ctx);
      // The code holds the presentation's id: the same picture every night.
      const fixed = "00000000-0000-4000-8000-0000000000e1";
      let real = "";
      await page.route(/\/api\/displays\/present(\/|$)/, async (route) => {
        if (route.request().url().endsWith("/events")) return await route.fulfill({ contentType: "text/event-stream", body: ": connected\n\n" });
        const answer = await route.fetch({ url: route.request().url().replace(fixed, real), ...(real ? {} : besideOthers(route)) });
        const text = await answer.text();
        if (!real) real = (JSON.parse(text) as { id?: string }).id ?? "";
        await route.fulfill({ response: answer, body: real ? text.replaceAll(real, fixed) : text });
      });
      await page.getByRole("dialog").getByRole("button", { name: display.name }).first().click();
      await page.getByRole("button", { name: "Control with a phone" }).click();
      await page.getByRole("img", { name: "QR code of the remote" }).waitFor();
    },
  },
];

// Settings → Appointments (#1655): one's own booking page and its types,
// the answers made up (the gallery's server sends no e-mail).
// With connected calendars (#1666); `closed`: one of them not reached for over an hour.
async function openAppointmentSettings(page: Page, ctx: SceneContext, closed = false) {
  // On for this page only: other scenes run in the same workspace.
  await page.route(/\/api\/bootstrap(\?|$)/, async (route) => {
    const response = await route.fetch();
    const boot = (await response.json()) as { modules?: { workspaceOff?: string[] } };
    if (boot.modules?.workspaceOff) boot.modules.workspaceOff = boot.modules.workspaceOff.filter((m) => !["scheduling", "appointments"].includes(m));
    await route.fulfill({ response, json: boot });
  });
  const workday = [["09:00", "12:00"], ["13:00", "17:00"]];
  const config = {
    description: "We talk about what you have in mind.",
    color: "teal",
    duration: 30,
    timeZone: "Europe/Berlin",
    weekly: { "1": workday, "2": workday, "3": workday, "4": workday, "5": [["09:00", "12:00"]] },
    exceptions: [{ date: "2026-12-24", ranges: [] }],
    bufferBefore: 0,
    bufferAfter: 10,
    notice: 1440,
    horizon: 60,
    perDay: 4,
    place: { kind: "call", value: "" },
    roomId: null,
    questions: [{ id: "topic", label: "What is it about?", kind: "short", required: true, options: [] }],
    confirm: true,
    reminders: [1440, 60],
    holidays: { country: "DE", region: "BY", open: [] },
    after: { kind: "text", text: "How to find us: https://example.com/way", url: "" },
    thanksMail: { on: true, text: "Thank you! Tell us how it was: [short survey](https://example.com/survey)", minutes: 1440 },
    noShowMail: { on: true, text: "" },
    contact: { pageId: "00000000-0000-4000-8000-0000000000aa" },
  };
  // Databases visitors can be entered in (#1657).
  const targets = [{ id: "00000000-0000-4000-8000-0000000000aa", title: "Contacts" }];
  const start = Date.UTC(2026, 9, 20, 8);
  const google = "00000000-0000-4000-8000-0000000000c1",
    dav = "00000000-0000-4000-8000-0000000000c2";
  // A team booking page (#1656) one manages, and one that asks.
  const crew = [
    { id: "00000000-0000-4000-8000-0000000000d1", name: "Mara Plan", hosts: true, agreed: true, manages: true },
    { id: "00000000-0000-4000-8000-0000000000d2", name: "Jonas Weber", hosts: true, agreed: true, manages: false },
    { id: "00000000-0000-4000-8000-0000000000d3", name: "Alexandra Konstantinidis-Brandt", hosts: true, agreed: false, manages: false },
  ];
  const person = ({ id, name }: { id: string; name: string }) => ({ id, name });
  const teamPage = {
    id: "00000000-0000-4000-8000-0000000000e1",
    page: { slug: "advice", title: "Advice team", intro: "One of us has time for you.", enabled: true, people: true, websites: [] },
    targets,
    base: "https://flowplan.example.com/book/",
    owner: true,
    types: [
      { id: "00000000-0000-4000-8000-0000000000e2", slug: "advice", name: "First advice", enabled: true, together: false, open: true, hosts: [{ id: crew[0].id, priority: 2 }, { id: crew[1].id, priority: 1 }], config },
      { id: "00000000-0000-4000-8000-0000000000e3", slug: "interview", name: "Job interview", enabled: "link", together: true, open: false, hosts: crew.map((m) => ({ id: m.id, priority: 1 })), config: { ...config, color: "purple", duration: 60 } },
    ],
    members: crew,
    candidates: [{ id: "00000000-0000-4000-8000-0000000000d4", name: "Noor Haddad" }],
    upcoming: [
      { id: "t1", meetingId: "00000000-0000-4000-8000-0000000000f1", type: "First advice", name: "Eva Guest", start, end: start + 1_800_000, state: "confirmed", hosts: [person(crew[1])], others: [person(crew[0])] },
      { id: "t2", meetingId: "00000000-0000-4000-8000-0000000000f2", type: "First advice", name: "Jo Visitor", start: start + 7_200_000, end: start + 9_000_000, state: "confirmed", hosts: [person(crew[0]), person(crew[1])], others: [person(crew[2])] },
    ],
    rooms: [],
    mail: true,
    calls: true,
    links: [],
    numbers: [{ typeId: "00000000-0000-4000-8000-0000000000e2", type: "First advice", month: "2026-10", bookings: 31, cancellations: 3, moves: 4, noShows: 2 }],
  };
  await page.route("**/api/scheduling/appointments?*", (route) =>
    route.fulfill({
      json: route.request().url().includes("team=") ? teamPage : {
        teams: [
          { id: "00000000-0000-4000-8000-0000000000e1", title: "Advice team", slug: "advice", enabled: true, people: true, manages: true, asked: false, agreed: true },
          { id: "00000000-0000-4000-8000-0000000000e4", title: "Support", slug: "support", enabled: false, people: true, manages: false, asked: true, agreed: false },
        ],
        owner: true,
        page: { slug: "mara", title: "Mara Plan", intro: "Nice to have you here.", enabled: true, websites: ["https://www.example.com", "https://example.org"] },
        targets,
        base: "https://flowplan.example.com/book/",
        types: [
          { id: "00000000-0000-4000-8000-0000000000a1", slug: "introduction", name: "Introduction", enabled: true, config },
          { id: "00000000-0000-4000-8000-0000000000a2", slug: "visit", name: "Visit", enabled: "link", config: { ...config, color: "orange", duration: 90, place: { kind: "address", value: "Main Street 1" } } },
        ],
        upcoming: [
          { id: "b1", meetingId: "00000000-0000-4000-8000-0000000000b1", type: "Introduction", name: "Eva Guest", email: "eva@example.com", start, end: start + 1_800_000, state: "confirmed", question: { found: "moved", start: start + 3_600_000, end: start + 5_400_000, canMove: true } },
          { id: "b2", meetingId: null, type: "Introduction", name: "Jo Visitor", email: "jo@example.com", start: start + 7_200_000, end: start + 9_000_000, state: "held", question: null },
        ],
        rooms: [],
        mail: true,
        calls: true,
        links: [
          { id: "l1", typeId: "00000000-0000-4000-8000-0000000000a1", note: "For the application of Eva", expires: start + 9 * 86_400_000, state: "open" },
          { id: "l2", typeId: "00000000-0000-4000-8000-0000000000a1", note: "", expires: start + 5 * 86_400_000, state: "used" },
        ],
        past: [
          { id: "p1", type: "Introduction", name: "Kim Late", start: start - 86_400_000, end: start - 84_600_000, noShow: true, mailAt: null },
          { id: "p2", type: "Introduction", name: "Robin There", start: start - 2 * 86_400_000, end: start - 171_000_000, noShow: false, mailAt: null },
        ],
        numbers: [
          { typeId: "00000000-0000-4000-8000-0000000000a1", type: "Introduction", month: "2026-10", bookings: 18, cancellations: 2, moves: 3, noShows: 1 },
          { typeId: "00000000-0000-4000-8000-0000000000a2", type: "Visit", month: "2026-10", bookings: 4, cancellations: 0, moves: 1, noShows: 0 },
          { typeId: "00000000-0000-4000-8000-0000000000a1", type: "Introduction", month: "2026-09", bookings: 11, cancellations: 1, moves: 0, noShows: 0 },
        ],
        calendars: {
          off: false,
          providers: ["google", "microsoft", "caldav"],
          accounts: [
            { id: google, provider: "google", account: "mara@example.com", reads: true, enters: true, ended: false, synced: false },
            { id: dav, provider: "caldav", account: "mara@cloud.example.org", reads: true, enters: true, ended: closed, synced: false },
          ],
          calendars: [
            { connection: google, calendar: "main", name: "Mara Plan", busy: true, target: true, failing: false, closed: false },
            { connection: dav, calendar: "https://cloud.example.org/cal/family/", name: "Family", busy: true, target: false, failing: closed, closed },
          ],
        },
      },
    }),
  );
  await page.route("**/api/calendar-sync/account?*", (route) =>
    route.fulfill({
      json: {
        calendars: route.request().url().includes(google)
          ? [{ id: "main", name: "Mara Plan", writable: true }, { id: "team", name: "Team holidays", writable: false }]
          : [{ id: "https://cloud.example.org/cal/family/", name: "Family", writable: true }, { id: "https://cloud.example.org/cal/sports/", name: "Sports", writable: true }],
      },
    }),
  );
  await ctx.open("#settings/appointments");
  await page.getByText("Eva Guest").waitFor();
  await page.getByLabel("Team holidays").waitFor();
}
const appointmentSettingsCovers = ["components/settings/user/appointments.tsx", "components/appointments/calendar-settings.tsx", "components/appointments/calendar-question.tsx", "components/appointments/page-settings.tsx", "components/appointments/team-list.tsx", "components/appointments/one-time-links.tsx", "components/appointments/embed-settings.tsx", "components/appointments/past-bookings.tsx", "lib/appointments/shared.ts", "components/appointments/labels.ts", "lib/settings-sections.ts", "app/appointments.css"];
async function openAppointmentType(page: Page, ctx: SceneContext, tab?: string) {
  await openAppointmentSettings(page, ctx);
  await button(page, /^Introduction/).click();
  await waitDialog(page, "Introduction");
  if (tab) await dialog(page, "Introduction").getByRole("tab", { name: tab }).click();
}
async function openTeamPage(page: Page, ctx: SceneContext) {
  await openAppointmentSettings(page, ctx);
  await button(page, "Manage: Advice team").click();
  await page.getByText("Jonas Weber").first().waitFor();
}
const appointmentScenes: Scene[] = [
  {
    id: "settings-appointment-team",
    group: "Settings",
    title: "Appointments – a team's booking page, handing a booking over",
    fullPage: true,
    covers: ["components/appointments/team-page.tsx", "components/appointments/host-change.tsx", "components/appointments/page-settings.tsx", "components/appointments/embed-settings.tsx", "app/appointments.css"],
    steps: async (page, ctx) => {
      await openTeamPage(page, ctx);
      await button(page, "Hand over: Jo Visitor").click();
      await page.getByLabel("Who takes over").waitFor();
    },
  },
  {
    id: "settings-appointment-team-type",
    group: "Settings",
    title: "Appointments – a team's type: in turn or together, with whom",
    covers: ["components/appointments/type-editor.tsx", "app/appointments.css"],
    steps: async (page, ctx) => {
      await openTeamPage(page, ctx);
      await button(page, /^First advice/).click();
      await waitDialog(page, "First advice");
      await dialog(page, "First advice").getByRole("tab", { name: "Team" }).click();
    },
  },
  { id: "settings-appointments-page", group: "Settings", title: "Appointments – your booking page", fullPage: true, covers: appointmentSettingsCovers, steps: (page, ctx) => openAppointmentSettings(page, ctx) },
  {
    id: "settings-appointment-calendars",
    group: "Settings",
    title: "Appointments – a calendar that is not reached, connecting CalDAV",
    fullPage: true,
    covers: ["components/appointments/calendar-settings.tsx", "app/appointments.css"],
    steps: async (page, ctx) => {
      await openAppointmentSettings(page, ctx, true);
      await button(page, "Connect CalDAV").click();
      await page.getByLabel("App password").waitFor();
    },
  },
  {
    id: "settings-appointment-type",
    group: "Settings",
    title: "Appointments – an appointment type",
    covers: ["components/appointments/type-editor.tsx", "app/appointments.css"],
    steps: (page, ctx) => openAppointmentType(page, ctx),
  },
  {
    id: "settings-appointment-times",
    group: "Settings",
    title: "Appointments – times of a type, public holidays",
    covers: ["components/appointments/type-editor.tsx", "components/appointments/holiday-settings.tsx", "components/appointments/labels.ts", "lib/appointments/holidays.ts", "app/appointments.css"],
    steps: (page, ctx) => openAppointmentType(page, ctx, "Times"),
  },
  {
    id: "settings-appointment-booking",
    group: "Settings",
    title: "Appointments – rules of booking",
    covers: ["components/appointments/type-editor.tsx", "app/appointments.css"],
    steps: (page, ctx) => openAppointmentType(page, ctx, "Booking"),
  },
  {
    id: "settings-appointment-holidays",
    group: "Settings",
    title: "Appointments – public holidays, one by one",
    covers: ["components/appointments/holiday-settings.tsx", "app/appointments.css"],
    steps: async (page, ctx) => {
      await openAppointmentType(page, ctx, "Times");
      await page.getByRole("list", { name: "Public holidays" }).scrollIntoViewIfNeeded();
    },
  },
  {
    id: "settings-appointment-questions",
    group: "Settings",
    title: "Appointments – questions, filled in through the link",
    covers: ["components/appointments/type-editor.tsx", "app/appointments.css"],
    steps: (page, ctx) => openAppointmentType(page, ctx, "Questions"),
  },
  {
    id: "settings-appointment-after",
    group: "Settings",
    title: "Appointments – afterwards: thank-you page and e-mails",
    covers: ["components/appointments/after-settings.tsx", "app/appointments.css"],
    steps: (page, ctx) => openAppointmentType(page, ctx, "Afterwards"),
  },
  {
    id: "settings-appointment-websites",
    group: "Settings",
    title: "Appointments – websites that may show the page",
    covers: ["components/appointments/embed-settings.tsx"],
    steps: async (page, ctx) => {
      await openAppointmentSettings(page, ctx);
      await button(page, "Show code").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "settings-appointment-contacts",
    group: "Settings",
    title: "Appointments – entering visitors as contacts",
    covers: ["components/appointments/type-editor.tsx"],
    steps: async (page, ctx) => {
      await openAppointmentType(page, ctx, "Booking");
      await page.getByText(/^Entered with the rights/).scrollIntoViewIfNeeded();
    },
  },
  {
    id: "settings-appointment-embed",
    group: "Settings",
    title: "Appointments – the code for one's own website",
    covers: ["components/appointments/embed-settings.tsx", "lib/appointments/embed.ts", "app/appointments.css"],
    steps: async (page, ctx) => {
      await openAppointmentSettings(page, ctx);
      await button(page, "Show code").click();
      await waitDialog(page, "Embed on your website");
    },
  },
  {
    id: "settings-appointment-link",
    group: "Settings",
    title: "Appointments – a link for one booking, just made",
    covers: ["components/appointments/one-time-links.tsx", "app/appointments.css"],
    steps: async (page, ctx) => {
      await openAppointmentSettings(page, ctx);
      await page.route("**/api/command", async (route) => {
        if ((route.request().postDataJSON() as { action?: string }).action !== "appointments.link") return await route.fallback();
        await route.fulfill({ json: { id: "l3", url: "https://flowplan.example.com/book/link/Zq3vT8mLk2WxYb7NcR4sHd9JfGa1PeUo5iVtKy6MnQw", expires: Date.UTC(2026, 10, 19) } });
      });
      await button(page, "Create link").click();
      const made = page.getByText("Copy the link now");
      await made.scrollIntoViewIfNeeded();
    },
  },
];

const authScenes: Scene[] = [
  { id: "sign-in", group: "Auth", title: "Sign-in", path: "/login", signedOut: true, covers: ["components/login.tsx", "components/auth-screen.tsx", "app/login/page.tsx"] },
  // The language menu of the sign-in page: a popover, a sheet on phones.
  {
    id: "sign-in-language",
    group: "Auth",
    title: "Sign-in – language menu",
    path: "/login",
    signedOut: true,
    covers: ["components/i18n.tsx"],
    steps: async (page) => {
      await page.getByRole("button", { name: /^Language: / }).click();
      await menu(page).waitFor();
    },
  },
  {
    id: "sign-in-password",
    group: "Auth",
    title: "Sign-in with e-mail and password",
    path: "/login",
    signedOut: true,
    steps: async (page) => {
      await page.locator(".login-ways:not([data-pending])").waitFor();
      const link = button(page, "With e-mail and password");
      if (await link.isVisible()) await link.click();
      await page.locator("input[name=email]").waitFor();
    },
  },
  // An app asks to be connected (#1862): the consent for a website and for a
  // program on the person's device, and a request that leads nowhere.
  ...(
    [
      ["connect-app", "Connect an app – consent", "ChatGPT", "https://chat.example.com/connector/callback"],
      ["connect-app-device", "Connect an app – program on this device", "Code editor", "http://127.0.0.1/callback"],
    ] as const
  ).map(
    ([id, title, name, uri]): Scene => ({
      id,
      group: "Auth",
      title,
      fullPage: true,
      covers: ["components/connect-app.tsx", "app/oauth/authorize/page.tsx"],
      steps: async (page, ctx) => {
        const { client_id } = await (await ctx.api.post("/api/oauth/register", { data: { client_name: name, redirect_uris: [uri] } })).json();
        await ctx.open(`/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: uri, code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", state: "gallery" })}`);
        await button(page, "Allow access").waitFor();
      },
    }),
  ),
  { id: "connect-app-problem", group: "Auth", title: "Connect an app – unknown app", path: "/oauth/authorize?client_id=app_unknown", covers: ["components/connect-app.tsx"] },
  { id: "connect-app-sign-in", group: "Auth", title: "Connect an app – sign in first", path: "/oauth/authorize?client_id=app_unknown", signedOut: true, covers: ["components/login.tsx"] },
  { id: "register", group: "Auth", title: "Register", path: "/register", signedOut: true, covers: ["app/register/page.tsx"] },
  { id: "reset", group: "Auth", title: "Reset password", path: "/reset", signedOut: true, covers: ["app/reset/page.tsx"] },
  {
    id: "reset-password",
    group: "Auth",
    title: "Reset password: the new password",
    signedOut: true,
    // The page looks at its link first (app/reset): a real one. A newer link
    // for the same account ends the one before, the other device's scene asks
    // for one as well.
    steps: async (page, ctx) => {
      const { user } = await (await ctx.api.get("/api/bootstrap")).json();
      const field = page.getByLabel(/^New password/).first();
      for (let i = 0; i < 4 && !(await field.isVisible()); i++) {
        const { url } = await ctx.command({ action: "admin.resetLink", userId: user.id });
        await ctx.open(new URL(url).pathname + new URL(url).search);
      }
      await field.waitFor();
    },
    covers: ["components/reset-password.tsx", "components/password-input.tsx"],
  },
  // The links of a change of the e-mail address (#405): nothing happens before the button.
  { id: "email-change-confirm", group: "Auth", title: "Confirm new e-mail address", path: "/email-change?token=gallery-example", signedOut: true, covers: ["app/email-change/page.tsx"] },
  { id: "email-change-cancel", group: "Auth", title: "Cancel e-mail address change", path: "/email-change?token=gallery-example&cancel=1", signedOut: true },
  // The links about a dormant account (lib/dormant-accounts.ts): nothing happens before the button.
  { id: "reactivate", group: "Auth", title: "Reactivate a dormant account", path: "/reactivate?token=gallery-example", signedOut: true, covers: ["app/reactivate/page.tsx"] },
  { id: "keep-account", group: "Auth", title: "Keep the account before its deletion", path: "/reactivate?token=gallery-example&keep=1", signedOut: true },
];

// The guest page of a meeting's link (/meet/<token>): the start with the
// name and the device check, and the waiting room (its answers made up).
async function openGuestPage(page: Page, ctx: SceneContext) {
  const [id] = await seedMeetings(ctx);
  await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["scheduling", "calls", "guestlinks"] });
  const link = (await ctx.command({ action: "scheduling.guestLink", meetingId: id, mode: "on" })) as { url: string };
  await ctx.open(new URL(link.url).pathname);
  await page.locator(".meet-join").waitFor();
}
// A visitor's appointment (#1655) with made-up answers: the page itself is
// real, the gallery's server sends no e-mail and so has no booking pages.
const APPOINTMENT_START = Date.UTC(2026, 9, 20, 8);
async function openAppointment(page: Page, ctx: SceneContext, state: "held" | "confirmed") {
  const half = 30 * 60_000;
  const lastDay = Date.UTC(2026, 11, 14);
  const booking = { state, type: "Introduction", color: "teal", host: "Mara Plan", start: APPOINTMENT_START, end: APPOINTMENT_START + half, timeZone: "Europe/Berlin", place: "call", again: { page: "mara", type: "introduction" }, canMove: true, lastDay };
  // Weekdays from 9:00 to 12:00 in Berlin (UTC+2 in October).
  const starts: number[] = [];
  for (let day = Date.UTC(2026, 9, 16); day < Date.UTC(2026, 9, 24); day += 86_400_000)
    if (![0, 6].includes(new Date(day).getUTCDay())) for (let i = 0; i < 6; i++) starts.push(day + 7 * 3_600_000 + i * half);
  await page.route("**/api/book/booking?*", (route) => route.fulfill({ json: booking }));
  await page.route("**/api/book/move-slots?*", (route) => route.fulfill({ json: { starts } }));
  await ctx.open("/book/m/gallery-example");
  await page.locator(".booking-state").waitFor();
}
const appointmentCovers = ["components/appointments/booking-manage.tsx", "components/appointments/booking-head.tsx", "components/appointments/booking-frame.tsx", "app/book/m/[token]/page.tsx", "app/appointments.css"];
const publicScenes: Scene[] = [
  {
    id: "appointment-confirm",
    group: "Public",
    title: "Appointment: confirm what is held",
    signedOut: true,
    covers: appointmentCovers,
    steps: (page, ctx) => openAppointment(page, ctx, "held"),
  },
  {
    id: "booking-not-found",
    notFound: true,
    group: "Public",
    title: "Booking page – nothing to book here (a used one-time link, too)",
    path: "/book/link/used",
    signedOut: true,
    covers: ["app/book/not-found.tsx", "components/theme-on-mount.tsx", "app/book/link/[token]/page.tsx", "components/appointments/booking-frame.tsx"],
  },
  {
    id: "appointment-after",
    group: "Public",
    title: "Appointment: firm, with the member's own words",
    signedOut: true,
    covers: [...appointmentCovers, "components/appointments/after-booking.tsx", "lib/appointments/links.ts"],
    steps: async (page, ctx) => {
      await openAppointment(page, ctx, "held");
      await page.route("**/api/book/confirm", (route) =>
        route.fulfill({
          json: { state: "confirmed", type: "Introduction", color: "teal", host: "Mara Plan", start: APPOINTMENT_START, end: APPOINTMENT_START + 30 * 60_000, timeZone: "Europe/Berlin", place: "call", again: null, canMove: true, lastDay: Date.UTC(2026, 11, 14), after: { text: "Good to know before we talk:\n[How to prepare](https://example.com/prepare)" } },
        }),
      );
      await button(page, "Confirm appointment").click();
      await page.getByRole("link", { name: "How to prepare" }).waitFor();
    },
  },
  {
    id: "appointment-move",
    group: "Public",
    title: "Appointment: choose another time",
    signedOut: true,
    fullPage: true,
    covers: [...appointmentCovers, "components/appointments/slot-picker.tsx"],
    steps: async (page, ctx) => {
      await openAppointment(page, ctx, "confirmed");
      await button(page, "Move").click();
      await page.locator(".booking-time").first().click();
      await page.getByText(/^New time:/).waitFor();
    },
  },
  // The free times did not load (#2027): not "no free times".
  {
    id: "appointment-load-failed",
    group: "Public",
    title: "Appointment: the free times did not load",
    signedOut: true,
    covers: [...appointmentCovers, "components/appointments/slot-picker.tsx", "components/appointments/ask.ts", "components/load-state.tsx"],
    steps: async (page, ctx) => {
      await openAppointment(page, ctx, "confirmed");
      await page.route("**/api/book/move-slots?*", (route) => route.fulfill({ status: 500, json: { error: "Internal error" } }));
      await button(page, "Move").click();
      await button(page, "Try again").waitFor();
    },
  },
  {
    id: "reset-link-expired",
    group: "Auth",
    title: "Password reset: a link that no longer works",
    path: "/reset?token=gallery-expired",
    signedOut: true,
    covers: ["app/reset/page.tsx", "components/reset-password.tsx"],
  },
  {
    // The HTML reference of the OpenAPI document (/api/docs) at an upload:
    // its Idempotency-Key parameter and error answers are shared
    // components the page resolves.
    id: "api-docs",
    group: "Public",
    title: "API documentation: an operation with its parameters and answers",
    devices: ["desktop"],
    covers: ["app/api/docs/page.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("/api/docs");
      const upload = page.locator("article#uploadFile");
      await upload.getByText("Idempotency-Key", { exact: true }).waitFor();
      await upload.evaluate((el) => el.scrollIntoView({ block: "start" }));
    },
  },
  {
    id: "meet-guest-start",
    group: "Public",
    title: "Meeting guest link: start page",
    signedOut: true,
    covers: ["components/scheduling/guest-meeting.tsx", "app/meet/[token]/page.tsx", "app/scheduling.css"],
    realTime: true,
    steps: openGuestPage,
  },
  // The answer link of an invitation by e-mail, with a made-up invitation.
  {
    id: "meet-invitation",
    group: "Public",
    title: "Meeting invitation: accept or decline",
    signedOut: true,
    covers: ["components/scheduling/invitation-answer.tsx", "app/meet/r/[token]/page.tsx", "app/scheduling.css"],
    steps: async (page, ctx) => {
      const invitation = { title: "Quarterly review", organizer: "Mara Plan", agenda: "Numbers, plans, questions", status: "scheduled", allDay: false, startsAt: Date.UTC(2026, 9, 20, 8), duration: 45, timeZone: "Europe/Berlin", response: "accepted", poll: null, join: null };
      await page.route("**/api/meet/invite?*", (route) => route.fulfill({ json: invitation }));
      await ctx.open("/meet/r/gallery");
      await page.getByRole("group", { name: "Your answer" }).waitFor();
    },
  },
  {
    id: "meet-guest-waiting",
    group: "Public",
    title: "Meeting guest link: waiting room",
    signedOut: true,
    realTime: true,
    steps: async (page, ctx) => {
      await page.route("**/api/meet/guest/knock", (route) => route.fulfill({ json: { guest: "00000000-0000-4000-8000-000000000001", key: "gallery", name: "Gina Gast" } }));
      await page.route("**/api/meet/guest/wait?*", (route) => route.fulfill({ json: { state: "waiting", call: false, position: 2 } }));
      await page.route("**/api/meet/guest/leave", (route) => route.fulfill({ json: { ok: true } }));
      await openGuestPage(page, ctx);
      await page.locator(".meet-name input").fill("Gina Gast");
      await page.locator(".meet-join button[type=submit]").click();
      await page.locator(".meet-pulse").waitFor();
    },
  },
  { id: "public-document", group: "Public", title: "Published document", path: (c) => `/share/${c.ids.publicDocToken}`, signedOut: true },
  { id: "public-database", group: "Public", title: "Published database", path: (c) => `/share/${c.ids.publicDbToken}`, signedOut: true },
  // More views than a phone is wide: one row that scrolls to the shown one,
  // a checklist with its completed records folded (#2060).
  {
    id: "public-database-views",
    group: "Public",
    title: "Published database with many views, a checklist shown",
    signedOut: true,
    covers: ["components/public-view-tabs.tsx", "components/public-views.tsx", "components/scroll-fade.tsx", "components/public-page.tsx", "app/checklist-view.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Office move" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      const views = [["Everything", "table"], ["This week", "list"], ["By person", "table"], ["Pictures", "gallery"], ["Packing list", "checklist"], ["Archive", "list"]].map(([name, type], i) => ({ id: `v${i}`, name, type, filters: [], sorts: [] }));
      await ctx.command({ action: "database.update", pageId: db, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "done", name: "Done", type: "checkbox" }], views });
      for (const [title, done] of [["Screens", false], ["Whiteboard pens", false], ["Coffee machine", true], ["Plants", true]] as const) await ctx.command({ action: "row.create", pageId: db, cells: { title, done } });
      await ctx.command({ action: "page.publish", pageId: db, enabled: true });
      const token = (await (await ctx.api.get(`/api/pages/${db}`)).json()).page.public_token as string;
      await ctx.open(`/share/${token}?view=v4`);
      await page.locator(".checklist-done summary").waitFor();
    },
  },
  // The app's timeline, read-only (#390): bars, a milestone at the end and
  // the arrows between them.
  {
    id: "public-timeline",
    group: "Public",
    title: "Published database, a timeline with links shown",
    signedOut: true,
    covers: ["components/public-timeline.tsx"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Autumn fair" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "start", name: "Start", type: "date" },
          { id: "end", name: "End", type: "date" },
          { id: "after", name: "After", type: "relation", relationPage: db },
        ],
        views: [{ id: "plan", name: "Plan", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end", timeline: { scale: "month", range: { from: "2026-10-01", to: "2026-10-31" }, showWeekends: true, dependencyField: "after" } }],
      });
      let before: string[] = [];
      for (const [title, start, end] of [["Book the hall", "2026-10-02", "2026-10-07"], ["Invite the stands", "2026-10-08", "2026-10-14"], ["Print the posters", "2026-10-15", "2026-10-21"], ["Opening", "2026-10-26", "2026-10-26"]])
        before = [(await ctx.command({ action: "row.create", pageId: db, cells: { title, start, end, after: before } })).id as string];
      await ctx.command({ action: "page.publish", pageId: db, enabled: true });
      const token = (await (await ctx.api.get(`/api/pages/${db}`)).json()).page.public_token as string;
      await ctx.open(`/share/${token}?view=plan`);
      await page.locator(".public-timeline-app .timeline-range").first().waitFor();
    },
  },
  { id: "share-link", group: "Public", title: "Share link (editor)", covers: ["components/public-parts.tsx", "components/shared-interactions.tsx"], path: (c) => `/share/${c.ids.shareLinkToken}`, signedOut: true },
  { id: "public-templates", group: "Public", title: "Template gallery", path: "/templates", signedOut: true, covers: ["app/templates/page.tsx", "components/public-brand.tsx"] },
  { id: "public-template", group: "Public", title: "A template of the gallery", path: "/templates/starter-meeting", signedOut: true, covers: ["app/templates/[id]/page.tsx", "components/public-brand.tsx"] },
  // "Inhalt melden" (lib/content-reports.ts): the form a visitor opens from
  // the link under a published page.
  { id: "report-content", group: "Public", title: "Report content: form", path: (c) => `/report?share=${c.ids.publicDocToken}`, signedOut: true, covers: ["components/report-form.tsx", "app/content-reports.css", "app/report/page.tsx", "components/public-brand.tsx"] },
  // The pictures of a published page on their way: each has its room and its
  // blurred picture, the text stands where it stays.
  {
    id: "public-pictures-arriving",
    group: "Public",
    title: "Published document: a picture on its way",
    signedOut: true,
    covers: ["components/read-only-document.tsx", "components/read-only-pictures.ts", "components/shared-reading.tsx"],
    steps: async (page, ctx) => {
      const { diagramPng } = await import("../../tests/helpers/png");
      const { htmlState } = await import("../../lib/document-server");
      const pageId = await ctx.fixture({ title: "Our workshop" });
      const upload = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId, file: { name: "sketch.png", mimeType: "image/png", buffer: diagramPng() } } });
      const { url } = await upload.json();
      const { generation } = await (await ctx.api.get(`/api/pages/${pageId}`)).json();
      const html = `<p>The sketch of the new bench:</p><img src="${url}" alt="Sketch"><p>We start on Monday with the worktop.</p>`;
      await ctx.command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
      await ctx.command({ action: "page.publish", pageId, enabled: true });
      const token = (await (await ctx.api.get(`/api/pages/${pageId}`)).json()).page.public_token as string;
      await page.route("**/api/share/*/files/*", () => undefined);
      await ctx.open(`/share/${token}`);
      await page.locator('.document-editor img[data-thumb][style*="background"]').waitFor();
    },
  },
  // Copying a publication with a page a copy cannot hold (#1414): the
  // copy names it before it opens. The command's answer is set here, so
  // the gallery's workspace gets no copy.
  {
    id: "publication-copy-skipped",
    group: "Public",
    title: "Copy a publication: pages left out",
    covers: ["components/publication-copy.tsx"],
    steps: async (page, ctx) => {
      await page.route("**/api/command", (route) => {
        const body = route.request().postDataJSON() as { action?: string } | null;
        if (body?.action !== "publication.copy") return route.continue();
        return route.fulfill({ json: { id: ctx.ids.workspaceId, pages: 3, skipped: [{ title: "Team dashboard", kind: "dashboard" }] } });
      });
      await ctx.open(`/share/${ctx.ids.publicDocToken}`);
      await button(page, "Copy to my workspace").click();
      await button(page, "Create copy").click();
      await page.locator(".publication-copy-done").waitFor();
    },
  },
  // A published list with more records than one page holds: its end.
  {
    id: "public-database-more",
    group: "Public",
    title: "Published database: more records",
    signedOut: true,
    covers: ["components/public-page.tsx", "app/public-site.css"],
    steps: async (page, ctx) => {
      const db = await ctx.fixture({ kind: "database", title: "Plant list" });
      await ctx.command({ action: "rows.import", pageId: db, rows: Array.from({ length: 620 }, (_, i) => ({ title: `Plant no. ${i + 1}` })) });
      await ctx.command({ action: "page.publish", pageId: db, enabled: true });
      const token = (await (await ctx.api.get(`/api/pages/${db}`)).json()).page.public_token as string;
      await ctx.open(`/share/${token}`);
      const more = page.getByRole("link", { name: "Show more (120)" });
      await more.scrollIntoViewIfNeeded();
      await more.waitFor();
    },
  },
  // A published deck: its cards to browse (one turned over) and the
  // practice without an account (state in the browser only).
  {
    id: "public-study-browse",
    group: "Public",
    title: "Published deck: browse",
    signedOut: true,
    covers: ["components/public-study.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`/share/${await publishedDeck(ctx)}`);
      await page.locator(".public-flashcard").first().click();
      await page.locator(".public-flashcard.flipped").waitFor();
    },
  },
  {
    id: "public-study-practice",
    group: "Public",
    title: "Published deck: practise",
    signedOut: true,
    covers: ["components/study/public-practice.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`/share/${await publishedDeck(ctx)}`);
      await button(page, "Practice").click();
      await page.locator(".public-study-note").waitFor();
      await button(page, /^Show answer/).click();
      await page.locator(".study-ratings").waitFor();
    },
  },
  // A publication with sub-pages: the side bar with the tree (the current
  // page two levels down, its parents open), the path and the outline; on
  // a phone the menu button in the top bar.
  {
    id: "public-site",
    group: "Public",
    title: "Published pages with side bar",
    signedOut: true,
    covers: ["components/public-site-nav.tsx", "components/public-page.tsx", "components/local-day.tsx", "components/document-outline.tsx", "app/public-site.css"],
    steps: async (page, ctx) => {
      await publishedSite(ctx);
      if (!ctx.phone) await page.getByRole("navigation", { name: "Pages of the publication" }).waitFor();
    },
  },
  // A reader's full width (#2084), beside the light/dark button; phones
  // have no such button.
  {
    id: "public-full-width",
    group: "Public",
    title: "Published page at the reader's full width",
    signedOut: true,
    devices: ["desktop"],
    covers: ["components/public-page.tsx", "components/public-width-toggle.tsx"],
    steps: async (page, ctx) => {
      await ctx.open(`/share/${ctx.ids.publicDocToken}`);
      await page.getByRole("button", { name: "Full width" }).click();
      await page.getByRole("button", { name: "Normal width" }).waitFor();
    },
  },
  // A published folder: its files read-only, the pages below it as links.
  ...(["list", "tiles"] as const).map((view): Scene => ({
    id: `public-folder-${view}`,
    group: "Public",
    title: `Published folder as ${view === "list" ? "a list" : "tiles"}`,
    signedOut: true,
    fullPage: true,
    covers: ["components/public-folder.tsx", "components/public-page.tsx", "components/file-thumb.tsx", "app/folder.css"],
    steps: async (page, ctx) => {
      const { id } = await folderFixture(ctx, "Renovation documents");
      await ctx.command({ action: "page.publish", pageId: id, enabled: true, includeChildren: true });
      const token = (await (await ctx.api.get(`/api/pages/${id}`)).json()).page.public_token as string;
      await ctx.open(`/share/${token}${view === "tiles" ? "?view=tiles" : ""}`);
      await page.getByRole("link", { name: "Floor plan.png", exact: true }).waitFor();
      await folderDates(page);
    },
  })),
  {
    id: "public-site-search",
    group: "Public",
    title: "Published pages: search in the side bar",
    signedOut: true,
    covers: ["components/public-site-nav.tsx"],
    steps: async (page, ctx) => {
      await publishedSite(ctx);
      if (ctx.phone) await button(page, "Show pages").click();
      await page.getByRole("searchbox", { name: "Search pages" }).fill("coffee");
      await page.getByRole("list", { name: "Search results" }).getByRole("link").first().waitFor();
    },
  },
  {
    id: "public-site-drawer",
    group: "Public",
    title: "Published pages: side bar as a drawer",
    signedOut: true,
    devices: ["phone"],
    covers: ["components/public-site-nav.tsx"],
    steps: async (page, ctx) => {
      await publishedSite(ctx);
      await button(page, "Show pages").click();
      await page.getByRole("dialog", { name: "Pages" }).waitFor();
    },
  },
];

const errorScenes: Scene[] = [
  { id: "not-found", group: "Errors", title: "404", path: "/does-not-exist", notFound: true, signedOut: true, covers: ["app/not-found.tsx"] },
  { id: "not-found-signed-in", group: "Errors", title: "404 (signed in)", path: "/does-not-exist", notFound: true },
  {
    id: "unknown-page",
    group: "Errors",
    title: "Unknown page link",
    path: "#page=00000000-0000-4000-8000-000000000000",
  },
  {
    id: "offline-copy-old",
    group: "Errors",
    title: "Offline copy not up to date (sidebar)",
    path: "#home",
    devices: ["desktop"],
    // A stored copy from long ago (the gallery's clock stands at 15 October)
    // whose update fails (#1514).
    steps: async (page) => {
      await page.context().route("**/api/offline/changes**", (route) => route.fulfill({ status: 503, body: "" }));
      await page.evaluate(async () => {
        const { user, workspace } = await (await fetch("/api/bootstrap")).json();
        const marker = { user: user.id, workspace: workspace.id, since: Date.UTC(2026, 8, 28), lastRefresh: Date.UTC(2026, 8, 28), pages: 12, bytes: 1 };
        await (await caches.open("flowplan-settings")).put("/__flowplan-offline", new Response(JSON.stringify(marker), { headers: { "Content-Type": "application/json" } }));
      });
      await page.reload();
      await page.locator(".offline-copy-warning").waitFor({ timeout: 30_000 });
    },
    covers: ["components/offline-refresh.tsx"],
  },
  {
    id: "offline-copy-missed",
    group: "Errors",
    title: "Offline & devices: items the last update could not store",
    path: "#settings/devices/offline",
    // A copy updated just now without two pages and a large file (#1741).
    steps: async (page) => {
      await page.evaluate(async () => {
        const { user, workspace, pages } = await (await fetch("/api/bootstrap")).json();
        const [a, b, c] = pages.filter((p: { kind: string; title: string }) => p.kind === "document" && p.title);
        const failed = [
          { url: `/api/pages/${a.id}`, reason: "server", status: 500 },
          { url: `/api/pages/${b.id}`, reason: "failed" },
          { url: "/api/files/00000000-0000-4000-8000-000000000001", reason: "size", page: c.id },
        ];
        const marker = { user: user.id, workspace: workspace.id, since: Date.now(), lastRefresh: Date.now(), pages: pages.length, bytes: 4_200_000, failed };
        await (await caches.open("flowplan-settings")).put("/__flowplan-offline", new Response(JSON.stringify(marker), { headers: { "Content-Type": "application/json" } }));
      });
      await page.reload();
      await page.getByTestId("offline-missed").waitFor({ timeout: 30_000 });
    },
    covers: ["components/offline-settings.tsx"],
  },
  // Offline use offered on a device that was not asked yet: on a phone a
  // card of one sentence (#2060).
  {
    id: "offline-offer",
    group: "Pages",
    title: "Offline use offered on this device",
    covers: ["components/offline-offer.tsx"],
    steps: async (page, ctx) => {
      await withBootstrap(page, ctx, await ctx.fixture({ title: "Ideas" }), checklist("page"));
      await page.locator(".offline-offer").waitFor();
    },
  },
  {
    id: "offline-banner",
    group: "Errors",
    title: "Offline banner",
    path: docPath,
    steps: async (page) => {
      await page.context().setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      // The icon comes after a few seconds offline (lib/calm-offline.ts).
      await page.locator(".offline-status-button").waitFor({ timeout: 15_000 });
      await page.waitForTimeout(500);
    },
    covers: ["components/offline-status.tsx"],
  },
  {
    id: "offline-unsent",
    group: "Errors",
    title: "Changes not sent",
    path: docPath,
    // Two pages whose changes wait: one for the connection, one deleted (#1561).
    steps: async (page) => {
      const user = await page.evaluate(async () => (await (await fetch("/api/bootstrap")).json()).user.id as string);
      await page.route("**/api/command", (route) => (/\.sync"/.test(route.request().postData() || "") ? route.abort() : route.fallback()));
      await page.evaluate((userId) => {
        // Not due for a while: the sender would find no text for them.
        const at = Date.now() + 50_000;
        for (const [pageId, title, more] of [
          ["00000000-0000-4000-8000-000000000001", "Travel notes", {}],
          ["00000000-0000-4000-8000-000000000002", "Old draft", { reason: "gone", tried: Date.now() }],
        ] as const)
          localStorage.setItem(`flowplan:unsent:${userId}:${pageId}#scene`, JSON.stringify({ kind: "document", name: pageId, pageId, generation: "1", title, since: Date.now() - 60_000, at, ...more }));
        window.dispatchEvent(new Event("flowplan:unsent"));
      }, user);
      await page.locator(".unsent-note-button").click({ timeout: 15_000 });
      await page.locator(".unsent-list li").nth(1).waitFor();
    },
    covers: ["components/unsent-note.tsx", "components/unsent-panel.tsx"],
  },
];

const mobileScenes: Scene[] = [
  // Moving blocks on a phone (#1315): a faint handle at every block (no
  // caret, no keyboard), "Arrange blocks" with its rows and grips, and
  // "Move to …" listing every place of the page.
  {
    id: "phone-block-handles",
    group: "Mobile-only",
    title: "Faint block handles on a phone",
    devices: ["phone"],
    covers: ["components/document-block-controls.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML, "Handles");
      await page.getByRole("button", { name: /^Block actions: [^·]+ · Alpha$/ }).waitFor();
    },
  },
  {
    id: "phone-block-menu",
    group: "Mobile-only",
    title: "Block menu: the first level",
    devices: ["phone"],
    covers: ["components/document-block-controls.tsx", "components/block-menu.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML, "Block menu");
      await page.getByRole("button", { name: /^Block actions: [^·]+ · Alpha$/ }).click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).waitFor();
    },
  },
  {
    id: "phone-block-arrange",
    group: "Mobile-only",
    title: "Arrange blocks",
    devices: ["phone"],
    covers: ["components/block-arrange.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML, "Arrange");
      await page.getByRole("button", { name: /^Block actions: [^·]+ · Alpha$/ }).click();
      await page.getByRole("menuitem", { name: "Move", exact: true }).click();
      await page.getByRole("menuitem", { name: "Arrange blocks", exact: true }).click();
      await waitDialog(page, "Arrange blocks");
    },
  },
  {
    id: "phone-block-move-to",
    group: "Mobile-only",
    title: "Block menu: move to …",
    devices: ["phone"],
    covers: ["components/document-block-controls.tsx"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML, "Move to");
      await page.getByRole("button", { name: /^Block actions: [^·]+ · Alpha$/ }).click();
      await page.getByRole("menuitem", { name: "Move", exact: true }).click();
      await page.getByRole("menuitem", { name: "Move to …", exact: true }).click();
      await page.getByRole("menuitem", { name: "To the end", exact: true }).waitFor();
    },
  },
  {
    id: "phone-drawer",
    group: "Mobile-only",
    title: "Navigation drawer",
    path: "#home",
    devices: ["phone"],
    // The drawer slides and the page dims with the tap (#1314).
    covers: ["components/mobile-tab-bar.tsx", "components/phone-new-action.ts", "components/drawer-swipe.ts", "app/drawer-swipe.css", "app/sidebar.css"],
    steps: async (page) => {
      await openDrawer(page);
    },
  },
  {
    id: "phone-more",
    group: "Mobile-only",
    title: "\"More\" sheet",
    path: "#home",
    devices: ["phone"],
    covers: ["components/sidebar-tools.tsx"],
    steps: async (page) => {
      await openDrawer(page);
      await page.locator("aside.sidebar .sidebar-more").click();
      await waitDialog(page, "More");
    },
  },
  {
    id: "phone-new-page",
    group: "Mobile-only",
    title: "New page sheet (tab bar)",
    path: "#home",
    devices: ["phone"],
    steps: async (page) => {
      await page.locator(".mobile-tab-bar").getByRole("button", { name: "New page" }).click();
      await waitDialog(page, "New page");
    },
  },
  {
    id: "phone-page-menu",
    group: "Mobile-only",
    title: "Page menu sheet",
    path: docPath,
    covers: ["components/page-menu.tsx"],
    devices: ["phone"],
    steps: async (page) => {
      await button(page, "Page actions").click();
      await menu(page).waitFor();
    },
  },
  {
    id: "phone-page-menu-more",
    group: "Mobile-only",
    title: "Page menu sheet: More",
    path: docPath,
    covers: ["components/page-menu.tsx"],
    devices: ["phone"],
    steps: async (page) => {
      await button(page, "Page actions").click();
      await menu(page).getByRole("menuitem", { name: "More …", exact: true }).click();
      await menu(page).getByRole("menuitem", { name: "Copy link", exact: true }).waitFor();
    },
  },
  {
    id: "phone-slash-menu-sheet",
    group: "Mobile-only",
    title: "Block insert on phones",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML);
      await editor(page).getByText("Bravo", { exact: true }).tap();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/");
      await page.locator(".slash-menu").waitFor();
    },
  },
  // Editing on phones: the toolbar on the keyboard holds what fits what one
  // is doing; the rest is behind "More formatting", a sheet.
  {
    id: "phone-editor-toolbar",
    group: "Mobile-only",
    title: "Formatting toolbar on a phone",
    devices: ["phone"],
    covers: ["components/editor.tsx", "app/mobile-ux.css"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML, "Toolbar");
      await editor(page).getByText("Bravo", { exact: true }).tap();
      await page.getByRole("toolbar", { name: "Text formatting" }).getByRole("button", { name: "More formatting" }).waitFor();
    },
  },
  {
    id: "phone-editor-more",
    group: "Mobile-only",
    title: "Formatting toolbar on a phone: More",
    devices: ["phone"],
    covers: ["components/format-menus.tsx", "components/menu-sheet-chrome.tsx", "app/mobile-ux.css"],
    steps: async (page, ctx) => {
      await editorWith(page, ctx, RICH_HTML, "Toolbar");
      await editor(page).getByText("Bravo", { exact: true }).tap();
      await page.getByRole("toolbar", { name: "Text formatting" }).getByRole("button", { name: "More formatting" }).tap();
      await menu(page).waitFor();
    },
  },
  // A table cell's date on a phone (#2063): the date sheet of a record, not a
  // small box beside the cell; the table ends above the round "+".
  {
    id: "phone-database-table-date",
    group: "Mobile-only",
    title: "Date cell editor as a sheet",
    devices: ["phone"],
    covers: ["components/database-phone-date.tsx", "app/database-phone.css"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      await page.getByRole("button", { name: "Show as a table", exact: true }).click();
      const cell = page.locator(".data-table tbody tr").first().locator("td:has(.date-cell)").first();
      await cell.evaluate((el) => el.scrollIntoView({ block: "center", inline: "end" }));
      const box = (await cell.boundingBox())!;
      await cell.click({ position: { x: box.width - 12, y: box.height / 2 } });
      await page.locator(".phone-date").waitFor();
    },
  },
  {
    id: "phone-database-record",
    group: "Mobile-only",
    title: "Record sheet",
    path: recordPath,
    devices: ["phone"],
    steps: async (page) => {
      await waitDialog(page, RECORD);
    },
  },
  // Databases on phones (#992): a table view as cards and what goes with it.
  {
    id: "phone-database-cards",
    group: "Mobile-only",
    title: "Database as cards",
    devices: ["phone"],
    covers: ["components/database-phone.tsx"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
    },
  },
  {
    id: "phone-database-cards-grouped",
    group: "Mobile-only",
    title: "Database as cards, grouped",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx, { groupBy: "status" });
      await page.locator(".phone-group-head button").filter({ hasText: "Done" }).click();
    },
  },
  {
    id: "phone-database-record-full",
    group: "Mobile-only",
    title: "Record from the cards (full screen)",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      await page.locator(".phone-card-main").nth(1).click();
      await waitDialog(page, RECORD);
      await page.locator(".phone-record-position").waitFor();
    },
  },
  {
    id: "phone-database-property-sheet",
    group: "Mobile-only",
    title: "Date sheet (quick choices, month, time, reminder)",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      await page.locator(".phone-card-main").first().click();
      await waitDialog(page, RECORD);
      await button(page, /^Due: .*, change$/).click();
      await waitDialog(page, /Due/);
      await page.locator(".phone-date .dp-day.selected").waitFor();
    },
  },
  {
    id: "phone-database-record-menu",
    group: "Mobile-only",
    title: "Record ⋯ sheet (full screen)",
    devices: ["phone"],
    covers: ["components/record-menu.tsx", "components/database-phone.tsx", "app/database-phone.css"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      await page.locator(".phone-card-main").nth(1).click();
      await waitDialog(page, RECORD);
      await button(page, "More actions").click();
      await waitDialog(page, "Final check of the landing page");
    },
  },
  {
    id: "phone-database-swipe",
    group: "Mobile-only",
    title: "Card swiped open (More)",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      const box = (await page.locator(".phone-card").nth(1).boundingBox())!;
      await touchSwipe(page, { x: box.x + box.width - 30, y: box.y + box.height / 2 }, { x: box.x + 40, y: box.y + box.height / 2 + 3 });
      await page.locator(".phone-card-wrap.revealed").waitFor();
    },
  },
  {
    id: "phone-database-quick-add",
    group: "Mobile-only",
    title: "Quick add sheet",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      await page.locator(".mobile-tab-bar").getByRole("button", { name: "New record", exact: true }).click();
      await waitDialog(page, "New record");
      await dialog(page, "New record").getByLabel("Name", { exact: true }).fill("Book the venue");
    },
  },
  {
    id: "phone-database-quick-add-date",
    group: "Mobile-only",
    title: "Quick add: a property's own sheet (date)",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      await page.locator(".mobile-tab-bar").getByRole("button", { name: "New record", exact: true }).click();
      await waitDialog(page, "New record");
      await dialog(page, "New record").getByLabel("Name", { exact: true }).fill("Book the venue");
      await dialog(page, "New record").getByRole("button", { name: /^Due/ }).click();
      await page.locator(".phone-date").waitFor();
    },
  },
  {
    id: "phone-database-select",
    group: "Mobile-only",
    title: "Multi-select bar",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      const box = (await page.locator(".phone-card").first().boundingBox())!;
      await touchHold(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await page.locator(".phone-card-main").nth(2).click();
      await page.getByRole("toolbar", { name: "Selected records" }).waitFor();
    },
  },
  {
    id: "phone-database-filter-sheet",
    group: "Mobile-only",
    title: "Filter sheet",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx, { filters: [{ field: "status", op: "neq", value: "Done" }] });
      await page.getByRole("toolbar", { name: "View tools" }).getByRole("button", { name: "Filter" }).click();
      await waitDialog(page, "Filters");
    },
  },
  {
    id: "phone-database-group-sheet",
    group: "Mobile-only",
    title: "Group sheet",
    devices: ["phone"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx, { groupBy: "status" });
      await page.getByRole("toolbar", { name: "View tools" }).getByRole("button", { name: "Group" }).click();
      await waitDialog(page, "Grouping");
    },
  },
  // One sheet for dialogs and menus on phones (#1354, mobile track): the
  // same grab handle and heading (SheetHeader) everywhere.
  {
    id: "phone-dialog-sheet",
    group: "Mobile-only",
    title: "A dialog as the sheet (Invite member)",
    path: "#settings/members",
    devices: ["phone"],
    covers: ["components/ui.tsx", "components/ui-kit/panels.tsx"],
    steps: async (page) => {
      await page.getByRole("button", { name: /Invite member|Invite/ }).first().click();
      await page.locator(".modal.modal-sheet > .sheet-handle + .modal-heading").last().waitFor();
    },
  },
  {
    id: "phone-menu-sheet",
    group: "Mobile-only",
    title: "A dropdown menu as the sheet (a card's ⋯)",
    devices: ["phone"],
    covers: ["components/menu-sheet.tsx"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      await page.locator(".phone-card-more").first().click();
      await page.locator(".menu-sheet > .sheet-handle + .modal-heading").waitFor();
      await ctx.settle();
    },
  },
  {
    id: "phone-context-menu-sheet",
    group: "Mobile-only",
    title: "A view's context menu as the sheet (long press)",
    devices: ["phone"],
    covers: ["components/context-menu.tsx", "components/context-menu-sheet.tsx"],
    steps: async (page, ctx) => {
      await phoneDatabase(page, ctx);
      const chip = page.locator('.phone-view-chip[aria-current="true"]');
      const box = (await chip.boundingBox())!;
      await touchHold(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await page.locator(".context-menu-sheet").waitFor();
    },
  },
  // The keyboard never covers a sheet's fields or buttons: the comment's
  // reply with the keyboard up (the viewport shortened as Android's web
  // view does) – "Hide keyboard" keeps clear of "Send".
  {
    id: "phone-comment-reply-keyboard",
    group: "Mobile-only",
    title: "Comment reply above the keyboard",
    devices: ["phone"],
    covers: ["components/hide-keyboard-button.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Launch plan", html: "<p>We ship the new version in the autumn, after the beta has run for four weeks.</p>" });
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await selectText(page, "We ship the new version in the autumn, after the beta has run for four weeks.");
      await page.locator(".tiptap.document-editor").evaluate((el) => el.dispatchEvent(new CustomEvent("comment-create")));
      const form = page.locator(".inline-comment-new").filter({ visible: true });
      await form.getByLabel("Comment on the passage", { exact: true }).fill("Four weeks or three?");
      await button(form, "Send comment").click();
      const sheet = page.locator(".comment-popover");
      await sheet.locator(".inline-comment-message").waitFor();
      await button(sheet, "Reply").click();
      await sheet.getByRole("textbox", { name: "Reply", exact: true }).fill("Three should be enough.");
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: size.width, height: Math.round(size.height * 0.58) });
      await page.locator(".hide-keyboard-fab").waitFor();
      await ctx.settle();
    },
  },
  // Pull to refresh (#1354): the indicator held down over the inbox, armed.
  {
    id: "phone-pull-to-refresh",
    group: "Mobile-only",
    title: "Pull to refresh (Inbox)",
    path: "#inbox",
    devices: ["phone"],
    covers: ["components/pull-to-refresh.tsx"],
    steps: async (page) => {
      await page.locator(".inbox-header").waitFor();
      const box = (await page.locator(".inbox-header").boundingBox())!;
      const from = { x: box.x + box.width / 2, y: box.y + 10 };
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
      for (let i = 1; i <= 12; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: from.y + (240 * i) / 12 }] });
        await page.waitForTimeout(16);
      }
      // The mark itself has no height, its ring shows.
      await page.locator(".pull-refresh[data-armed] .pull-refresh-ring").waitFor();
    },
  },
];

// An order overview with ticket, order number and customer frozen, in pages
// of 20 (#1172, #1173); phones see the table, not cards.
async function frozenTable(page: Page, ctx: SceneContext, view: Record<string, unknown> = {}) {
  const db = await ctx.fixture({ kind: "database", title: "Orders" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  const title = database.fields[0].id as string;
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { ...database.fields[0], name: "Ticket" },
      { id: "order", name: "Order no.", type: "text" },
      { id: "customer", name: "Customer", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["New", "Shipped", "Returned"], optionColors: { New: "blue", Shipped: "green", Returned: "orange" } },
      { id: "amount", name: "Amount", type: "number" },
      { id: "city", name: "City", type: "text" },
      { id: "phone", name: "Phone", type: "text" },
      { id: "notes", name: "Notes", type: "text" },
    ],
    views: [
      {
        id: "table",
        name: "All orders",
        type: "table",
        filters: [],
        sorts: [],
        default: true,
        frozenFields: [title, "order", "customer"],
        pageSize: 20,
        calculations: { amount: "sum" },
        columnWidths: { [title]: 120, order: 120, customer: 170 },
        ...view,
      },
    ],
  });
  const cities = ["Berlin", "Hamburg", "Munich", "Cologne", "Leipzig"];
  const people = ["Anna Becker", "Jonas Weber", "Mia Schulz", "Lukas Fischer", "Lea Wagner", "Paul Hoffmann"];
  for (let i = 1; i <= 45; i++)
    await ctx.command({
      action: "row.create",
      pageId: db,
      cells: { [title]: `T-${4100 + i}`, order: `A-${20260 + i * 7}`, customer: people[i % people.length], status: ["New", "Shipped", "Returned"][i % 3], amount: 40 + ((i * 37) % 260), city: cities[i % cities.length], phone: `+49 30 ${1000 + i * 13}`, notes: i % 4 ? "" : "Call back after delivery" },
    });
  // Before the app loads (the page is still about:blank here, where
  // localStorage throws and the scene ended with an empty screenshot).
  if (ctx.phone) await page.addInitScript(() => localStorage.setItem("flowplan-phone-table", '["*"]'));
  await ctx.open(`#page=${db}`);
  await page.locator(".table-pager").waitFor();
}
// A task database of its own for the phone scenes (#992), opened as cards.
async function phoneDatabase(page: Page, ctx: SceneContext, view: Record<string, unknown> = {}) {
  const db = await ctx.fixture({ kind: "database", title: "Launch plan" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["To do", "In progress", "Done"], optionColors: { "To do": "gray", "In progress": "blue", Done: "green" } },
      { id: "due", name: "Due", type: "date" },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Design", "Web", "Press"] },
      { id: "notes", name: "Notes", type: "text" },
    ],
    views: [
      { id: "table", name: "All tasks", type: "table", filters: [], sorts: [], default: true, ...view },
      { id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "status" },
      { id: "calendar", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "due" },
    ],
  });
  for (const [title, status, due, tags] of [
    ["Write the press release", "In progress", "2026-12-09", ["Press"]],
    ["Final check of the landing page", "To do", "2026-12-11", ["Web", "Design"]],
    ["Send invitations", "To do", "2026-12-14", []],
    ["Order the banners", "Done", "2026-12-02", ["Design"]],
    ["Book the photographer", "To do", "", []],
    ["Update the FAQ", "In progress", "2026-12-12", ["Web"]],
  ] as const)
    await ctx.command({ action: "row.create", pageId: db, cells: { title, status, ...(due ? { due } : {}), tags, notes: "" } });
  await ctx.open(`#page=${db}`);
  await page.locator(".phone-card").first().waitFor();
}
// A one-finger swipe and a long press, as the touch screen sends them.
async function touchSwipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(350);
}
async function touchHold(page: Page, at: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await page.waitForTimeout(800);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
}

// The shared UI building blocks (#1354, components/ui-kit): every block in
// its variants and states on the page /ui-kit, which only shows them.
const designSystemScenes: Scene[] = [
  {
    id: "ui-kit",
    group: "Design system",
    title: "UI building blocks",
    path: "/ui-kit",
    fullPage: true,
    covers: ["components/ui-kit/controls.tsx", "components/ui-kit/rows.tsx", "components/ui-kit/panels.tsx", "components/ui-kit/gallery.tsx", "app/ui-kit.css", "components/confirm-button.tsx", "app/confirm-button.css", "components/settings-ui.tsx"],
    steps: async (page) => {
      await page.locator(".ui-kit-page").waitFor();
    },
  },
];

// The mail client (docs/specs/mail.md, components/mail), switched on only
// while its scenes run (Scene.instanceSettings). Setting up shows in
// every build (the vault answered as missing); the inbox, reader, editor,
// account and settings dialogs need the e2e build's fake mail server
// (scripts/gallery/mail-seed.ts) and the real clock (its certificate is
// made at run time).
// The mail client (off by default) only for these scenes, which run side by
// side on one account: with the usual 4 connections some got "Too many".
const MAIL_ON = { mailClient: true, mailClientAi: true, mailRelayConnections: 50 };
const MAIL_FILES = ["components/mail/mail-view.tsx", "components/mail/mail-sidebar.tsx", "components/mail/runtime.ts", "components/mail/use-mail.ts", "components/mail/folder-icon.tsx", "app/mail.css"];
// A contact for the CRM scenes (#1439, #1440): a record with an e-mail
// property and a mail attached on purpose (its card, lib/mail-card.ts).
async function crmContact(ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Contacts" });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [...database.fields, { id: "company", name: "Company", type: "text" }, { id: "email", name: "Email", type: "email" }],
    views: database.views,
  });
  const row = await ctx.command({ action: "row.create", pageId: db, cells: { title: "Anna Berger", company: "Berger Design", email: "anna@berger-design.example" } });
  const card = { account: "gallery01", folder: "0123456789abcdef", message: "fedcba9876543210", uid: 812, subject: "Quote for the new website", from: "Anna Berger <anna@berger-design.example>", date: "2026-11-03T09:15:00.000Z", excerpt: "Thanks for the call. Here is the quote we talked about, valid until the end of the month." };
  await ctx.api.post("/api/record-history", { headers: { origin: ctx.origin }, data: { action: "attachMail", pageId: db, rowId: row.id, card } });
  return { db, row: row.id as string };
}

const mailScenes: Scene[] = [
  {
    // "Letzter Kontakt" and "Nächster Schritt" (#1440) as table columns next
    // to the name: a call, and a meeting of another database to come (far
    // ahead, so the scene does not change with today's date).
    id: "crm-properties",
    instanceSettings: MAIL_ON,
    group: "Databases",
    title: "CRM – last contact and next step",
    devices: ["desktop"],
    covers: ["components/field-type-icon.tsx", "components/database-view.tsx", "lib/record-contact-server.ts"],
    steps: async (page, ctx) => {
      const { db, row } = await crmContact(ctx);
      await ctx.api.post("/api/record-history", { headers: { origin: ctx.origin }, data: { action: "add", pageId: db, rowId: row, kind: "call", at: "2026-11-05T14:30:00.000Z", text: "Quote" } });
      await ctx.command({ action: "row.create", pageId: db, cells: { title: "Ben Okafor", company: "Okafor & Partner", email: "ben@okafor.example" } });
      const read = async (pageId: string) => (await (await ctx.api.get(`/api/pages/${pageId}`)).json()).database;
      const table = (views: { type: string }[]) => views.filter((v) => v.type === "table").slice(0, 1);
      const meetings = await ctx.fixture({ kind: "database", title: "Meetings" });
      const theirs = await read(meetings);
      await ctx.command({
        action: "database.update",
        pageId: meetings,
        version: theirs.version,
        fields: [theirs.fields[0], { id: "when", name: "When", type: "date" }, { id: "contact", name: "Contact", type: "relation", relationPage: db }],
        views: table(theirs.views),
      });
      await ctx.command({ action: "row.create", pageId: meetings, cells: { title: "Kick-off workshop", when: "2030-01-15T10:00", contact: [row] } });
      // Only the contact's own columns, so both new ones are in the picture.
      const database = await read(db);
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { ...database.fields[0], name: "Name" },
          { id: "company", name: "Company", type: "text" },
          { id: "last", name: "Last contact", type: "last_contact" },
          { id: "next", name: "Next step", type: "next_step" },
          { id: "email", name: "Email", type: "email" },
        ],
        views: table(database.views),
      });
      await ctx.open(`#page=${db}`);
      await page.locator(".date-cell").nth(1).waitFor();
    },
  },
  {
    // "Verlauf" on a contact (#1440): a call and a note typed on the record,
    // the attached mail, a meeting of another database that links it, last
    // contact and next step above; locked mail adds the live mails later.
    id: "record-history",
    instanceSettings: MAIL_ON,
    group: "Databases",
    title: "Record – history of a contact",
    covers: ["components/record-history.tsx", "components/record-activity.tsx", "lib/record-contact.ts", "app/record-crm.css"],
    steps: async (page, ctx) => {
      const { db, row } = await crmContact(ctx);
      const entry = (kind: string, at: string, text: string) => ctx.api.post("/api/record-history", { headers: { origin: ctx.origin }, data: { action: "add", pageId: db, rowId: row, kind, at, text } });
      await entry("call", "2026-11-05T14:30:00.000Z", "Talked through the quote; she wants a second option without the shop.");
      await entry("note", "2026-11-06T08:00:00.000Z", "Prefers short mails, decides with her partner.");
      const meetings = await ctx.fixture({ kind: "database", title: "Meetings" });
      const { database } = await (await ctx.api.get(`/api/pages/${meetings}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: meetings,
        version: database.version,
        fields: [...database.fields, { id: "when", name: "When", type: "date" }, { id: "contact", name: "Contact", type: "relation", relationPage: db }],
        views: database.views,
      });
      await ctx.command({ action: "row.create", pageId: meetings, cells: { title: "Kick-off workshop", when: "2026-11-12T10:00", contact: [row] } });
      await ctx.open(`#page=${db}&row=${row}`);
      const record = dialog(page, RECORD);
      await record.waitFor();
      await record.getByRole("button", { name: "History", exact: true }).click();
      await record.locator(".record-history .history-entry").first().waitFor();
      await record.locator(".record-feed").scrollIntoViewIfNeeded();
    },
  },
  {
    // "Mail" on a contact (#1439): locked mail offers to unlock; the mail
    // attached on purpose shows as a card for everyone with the record.
    id: "record-mail",
    instanceSettings: MAIL_ON,
    group: "Databases",
    title: "Record – mails with a contact",
    covers: ["components/record-mail.tsx", "components/record-mail-live.ts", "components/record-entries-store.ts", "app/record-crm.css"],
    steps: async (page, ctx) => {
      const { db, row } = await crmContact(ctx);
      await ctx.open(`#page=${db}&row=${row}`);
      const record = dialog(page, RECORD);
      await record.waitFor();
      await record.locator(".record-mail .record-mail-locked").waitFor();
      await record.locator(".record-mail .record-mail-row").first().waitFor();
      await record.locator(".record-mail").scrollIntoViewIfNeeded();
    },
  },
  {
    // #mail while the mail client is off, the default (#1615): administrators
    // get the way to its switch.
    id: "mail-off",
    group: "Pages",
    title: "Mail: switched off for the instance",
    covers: ["components/workspace-app.tsx"],
    steps: async (page, ctx) => {
      await ctx.open("#mail");
      await page.getByRole("heading", { name: "The mail client is switched off" }).waitFor();
      await button(page, /Switch on the mail client/).waitFor();
    },
  },
  {
    id: "mail-loading",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: while it loads, rows where the list will be",
    covers: ["components/mail/mail-view.tsx", "app/mail.css"],
    steps: (page, ctx) => holdLoading(page, ctx, "**/api/mail/vault", "mail", ".mail-loading .skeleton-list"),
  },
  {
    id: "mail-setup",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: set up (passphrase and recovery key)",
    covers: ["components/mail/vault-screens.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await page.route("**/api/mail/vault", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { vault: null } }) : route.fallback()));
      await ctx.open("#mail");
      await page.getByRole("heading", { name: "Set up mail" }).waitFor();
      await page.getByLabel("Mail passphrase").fill("correct horse battery");
    },
  },
  {
    // Locked mail in the iPhone app with Face ID set up for the vault
    // (lib/mail-vault.ts devices, lib/app-biometric.ts).
    id: "mail-unlock-app",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: unlock with Face ID in the app",
    covers: ["components/mail/vault-screens.tsx", "components/app-unlock.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      const wrap = { alg: "HKDF-SHA256/AES-256-GCM", v: 1, salt: "AA==", iv: "AA==", ct: "AA==" };
      const vault = {
        version: 1,
        updatedAt: 0,
        format: 1,
        passphrase: { alg: "PBKDF2-SHA256/AES-256-GCM", v: 1, salt: "AA==", iterations: 600000, iv: "AA==", ct: "AA==" },
        recovery: wrap,
        prf: [],
        devices: [{ id: "gallery-iphone", label: "Flowplan app · iPhone", createdAt: 0, wrap }],
        data: { alg: "AES-256-GCM", v: 1, iv: "AA==", ct: "AA==" },
      };
      await page.route("**/api/mail/vault", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { vault } }) : route.fallback()));
      await fakeBiometricApp(page, ["mail"]);
      await ctx.open("#mail");
      await page.getByRole("heading", { name: "Unlock mail" }).waitFor();
      await button(page, "Unlock with Face ID").waitFor();
    },
  },
  {
    id: "mail-inbox",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: inbox",
    e2eBuild: true,
    realTime: true,
    covers: MAIL_FILES,
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
    },
  },
  // Several rows chosen, with the bar at the end of the list (#1902).
  {
    id: "mail-selected",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: several messages selected",
    devices: ["desktop"],
    e2eBuild: true,
    realTime: true,
    covers: MAIL_FILES,
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      const rows = page.locator(".mail-list .mail-row > a");
      await rows.first().click({ modifiers: ["ControlOrMeta"] });
      await rows.nth(1).click({ modifiers: ["ControlOrMeta"] });
      await page.locator(".mail-chosen").waitFor();
    },
  },
  // Website icons beside the messages (#1903): one icon, the others with
  // their initials. Switched on in the browser only – the vault is not
  // saved – and the icons are answered here.
  {
    id: "mail-site-icons",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: website icons beside messages",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/row-avatar.tsx", "components/mail/mail-settings.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await page.route("**/api/mail/vault", async (route) => {
        const body = route.request().method() === "PUT" ? (route.request().postDataJSON() as { baseVersion: number | null }) : null;
        if (body) await route.fulfill({ json: { version: (body.baseVersion ?? 0) + 1, updatedAt: Date.now() } });
        else await route.fallback();
      });
      const icon = `data:image/png;base64,${diagramPng(64, 64).toString("base64")}`;
      await page.route("**/api/mail/icons", async (route) => {
        const { domains } = route.request().postDataJSON() as { domains: string[] };
        await route.fulfill({ json: { icons: Object.fromEntries(domains.map((d) => [d, d === "partner.test" ? icon : null])), pending: [] } });
      });
      await openGalleryMail(page, ctx);
      await page.getByRole("button", { name: "Mail settings" }).first().click();
      const settings = dialog(page, "Mail settings");
      await settings.getByLabel("Show website icons beside messages").check();
      await page.keyboard.press("Escape");
      await settings.waitFor({ state: "detached" });
      await page.locator(".mail-row-avatar img").first().waitFor();
    },
  },
  // Mail checked by the server (#1981): both switches on, the server's
  // answers given here (nothing is handed over).
  {
    id: "mail-server-fetch",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail settings: checking for new mail on the server",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/server-fetch-settings.tsx", "components/mail/server-fetch.ts", "components/mail/mail-settings.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      let account: object | null = null;
      await page.route("**/api/mail/fetch", async (route) => {
        const body = route.request().method() === "POST" ? (route.request().postDataJSON() as { action: string; accountId: string }) : null;
        if (body) account = { accountId: body.accountId, state: "ok", unread: 3, checkedAt: Date.now(), attachments: body.action === "attachments", note: null, folder: body.action === "attachments" ? { id: "f", title: "Mail attachments" } : null };
        await route.fulfill({ json: { accounts: account ? [account] : [] } });
      });
      await openGalleryMail(page, ctx);
      await page.getByRole("button", { name: "Mail settings" }).first().click();
      const settings = dialog(page, "Mail settings");
      await settings.getByLabel("Check for new mail on the server").click();
      await settings.getByLabel("Save attachments on the server").click();
      await settings.getByText("Folder “Mail attachments”").waitFor();
      await settings.getByTestId("mail-server-fetch").scrollIntoViewIfNeeded();
    },
  },
  {
    // Switched off for the instance (#1995): the person's switch says why.
    id: "mail-site-icons-off",
    instanceSettings: { ...MAIL_ON, mailClientIcons: false },
    group: "Pages",
    title: "Mail settings: website icons switched off by the administrators",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-settings.tsx"],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("button", { name: "Mail settings" }).first().click();
      await dialog(page, "Mail settings").getByText("Not available: the administrators").scrollIntoViewIfNeeded();
    },
  },
  {
    id: "mail-reader",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: reading a conversation with an attachment",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-reader.tsx", "components/mail/omitted-row.tsx", "components/mail/mail-actions.tsx", "components/list-back.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click();
      await page.locator(".mail-attachment").first().waitFor();
    },
  },
  // A PDF attachment open in the viewer after a click on its name (#1985);
  // the mail lies in the archive, so the inbox stays as other scenes know it.
  {
    id: "mail-attachment-viewer",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: a PDF attachment open in the viewer",
    e2eBuild: true,
    realTime: true,
    covers: ["components/local-file-viewer.tsx", "components/mail/mail-reader.tsx", "components/pdf-viewer-dialog.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      const { samplePdf } = await import("../../tests/helpers/pdf");
      const file = (type: string, name: string, data: Buffer) =>
        `--files\nContent-Type: ${type}; name="${name}"\nContent-Disposition: attachment; filename="${name}"\nContent-Transfer-Encoding: base64\n\n${data.toString("base64")}\n`;
      const mail = galleryMailOnce(
        "attachments",
        "Archive",
        `From: Lena Hoffmann <lena@partner.test>\nTo: Ada Lovelace <ada@mail-gallery.flowplan.test>\nSubject: Floor plan\nDate: ${new Date().toUTCString()}\nMessage-ID: <files-gallery@fake.test>\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="files"\n\n--files\nContent-Type: text/plain; charset=utf-8\n\nHi Ada,\n\nhere is the floor plan with a picture.\n${file("image/png", "Room.png", diagramPng(320, 200))}${file("application/pdf", "Floor plan.pdf", samplePdf(["Floor plan, first floor", "Floor plan, second floor"]))}--files--\n`,
        ["\\Seen"],
      );
      await page.evaluate((uid) => (location.hash = `mail/gallery1/Archive/${uid}`), mail.uid);
      await page.getByRole("button", { name: "Open Floor plan.pdf" }).click({ timeout: 20_000 });
      await page.locator(".pdf-viewer canvas").first().waitFor({ timeout: 20_000 });
    },
  },
  // A large mail opens without its attachment; the first piece of it is here,
  // the next one is held back. In the trash, so no other scene shows the mail.
  {
    id: "mail-attachment-progress",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: a large attachment on its way",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/omitted-row.tsx", "components/upload-bar.tsx"],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      const data = Buffer.alloc(3 << 20).toString("base64").replace(/.{76}/g, "$&\n");
      const mail = galleryMailOnce(
        "large",
        "Trash",
        `From: Lena Hoffmann <lena@partner.test>\nTo: Ada Lovelace <ada@mail-gallery.flowplan.test>\nSubject: Engine drawings\nDate: ${new Date().toUTCString()}\nMessage-ID: <large-gallery@fake.test>\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="files"\n\n--files\nContent-Type: text/plain; charset=utf-8\n\nHi Ada,\n\nall drawings are in the archive.\n--files\nContent-Type: application/zip; name="Drawings.zip"\nContent-Disposition: attachment; filename="Drawings.zip"\nContent-Transfer-Encoding: base64\n\n${data}\n--files--\n`,
        ["\\Seen"],
      );
      const later = new RegExp(`^UID FETCH ${mail.uid} .*BODY\\.PEEK\\[2\\]<(?!0\\.)`);
      galleryMailServer()!.hold = (command) => (later.test(command) ? new Promise(() => {}) : undefined);
      await page.evaluate((uid) => (location.hash = `mail/gallery1/Trash/${uid}`), mail.uid);
      await page.getByRole("button", { name: "Download Drawings.zip" }).click();
      await page.locator(".mail-attachment [role=progressbar]:not([aria-valuenow='0'])").waitFor();
    },
  },
  {
    // An iPad upright with the sidebar open (#1986): list and mail take turns.
    id: "mail-reader-ipad",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: reading on an iPad held upright",
    devices: ["desktop"],
    viewport: { width: 834, height: 1194 },
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-reader.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click();
      await page.locator(".mail-attachment").first().waitFor();
    },
  },
  // Conversations (docs/specs/mail.md "Conversations"): the offer's two
  // mails in one row with its count; opened, the older one folded to a
  // line, the newest open with its own actions.
  {
    id: "mail-thread-list",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: conversations in the list",
    e2eBuild: true,
    realTime: true,
    covers: ["lib/mail-app/threads.ts", "lib/mail-app/inbox.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator(".mail-row-count").waitFor();
    },
  },
  {
    id: "mail-conversation",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: a conversation open",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-thread.tsx", "components/mail/mail-reader.tsx", "lib/mail-app/quotes.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click();
      await page.locator(".mail-thread .mail-thread-line").first().waitFor();
      await page.locator(".mail-thread .mail-text").first().waitFor({ timeout: 20_000 });
    },
  },
  {
    id: "mail-images",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: HTML mail with blocked images",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-reader.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "New in December" }).locator("a").click();
      await page.getByText("External images were blocked").waitFor();
    },
  },
  // Selecting on a phone (#1902): a long press on one row, a tap on another;
  // the bar of the selection above the tab bar.
  {
    id: "mail-select-phone",
    instanceSettings: MAIL_ON,
    group: "Mobile-only",
    title: "Mail: several messages selected on a phone",
    devices: ["phone"],
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-select-bar.tsx", "lib/mail-app/selection.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      const rows = page.locator(".mail-list .mail-row > a");
      // The finger that stays: the row takes the check while it is held.
      const at = { pointerType: "touch", isPrimary: true, clientX: 160, clientY: 300 };
      await rows.nth(0).dispatchEvent("pointerdown", at);
      const bar = page.getByRole("toolbar", { name: "Selected mail" });
      await bar.waitFor();
      await rows.nth(0).dispatchEvent("pointercancel", at);
      await rows.nth(1).click();
      await bar.getByText("2 selected").waitFor();
    },
  },
  // A right-click on a row (on phones "More" of a selected one): the
  // reader's actions for it without opening it – a sheet on phones.
  {
    id: "mail-context-menu",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: context menu of a row",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-menu.tsx", "components/mail/mail-row-menu.tsx", "components/context-menu.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click({ button: "right" });
      await page.getByRole("menu", { name: /Website relaunch proposal/ }).getByRole("menuitem", { name: "Move to trash" }).waitFor();
      await secondLevel(page);
      await page.getByRole("menuitem", { name: "Download as .eml" }).waitFor();
    },
  },
  {
    id: "mail-compose",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: writing a reply",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-compose.tsx", "components/mail/sending.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Retro on Thursday" }).locator("a").click();
      await page.getByRole("button", { name: /^Reply/ }).first().click();
      await page.getByTestId("mail-compose").waitFor();
    },
  },
  // A reply with the account's HTML signature below the quote and the
  // text snippets after "/" (components/mail/compose-helpers.tsx).
  {
    id: "mail-compose-signature",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: a reply with signature and text snippets",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-compose.tsx", "components/mail/compose-helpers.tsx", "lib/mail-app/compose.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Retro on Thursday" }).locator("a").click();
      await page.getByRole("button", { name: /^Reply/ }).first().click();
      const compose = page.getByTestId("mail-compose");
      const body = compose.getByLabel("Text of the mail");
      await body.press("Control+Home");
      await body.pressSequentially("Sure. /");
      await compose.getByRole("option", { name: /thanks/ }).waitFor();
    },
  },
  // Serial mail to a database view (#1441): unlocking mail in the dialog,
  // the recipients of the view, a template with placeholders and the
  // preview of one recipient's mail with the unsubscribe line.
  {
    id: "mail-serial-dialog",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: serial mail to a database view",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/serial-mail-dialog.tsx", "lib/mail-app/serial.ts", "lib/mail-app/placeholders.ts", "app/serial-mail.css", "components/database-view.tsx", "lib/mail-known.ts", "components/mail/background.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      const fake = galleryMailServer();
      if (!fake) throw new Error("No fake mail server: run the gallery with --dist .next-e2e (and openssl).");
      await galleryMailVault(ctx);
      await page.addInitScript((pem) => {
        (window as unknown as Record<string, string>).__FLOWPLAN_E2E_MAIL_ROOTS__ = pem;
      }, fake.caPem);
      const db = await ctx.fixture({ kind: "database", title: "Leads" });
      const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
      await ctx.command({
        action: "database.update",
        pageId: db,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "first", name: "First name", type: "text" },
          { id: "company", name: "Company", type: "text" },
          { id: "mail", name: "E-mail", type: "email" },
          { id: "out", name: "Unsubscribed", type: "checkbox" },
        ],
        views: database.views,
      });
      for (const cells of [
        { title: "Grace Hopper", first: "Grace", company: "Navy Labs", mail: "grace@example.org" },
        { title: "Alan Turing", first: "Alan", company: "", mail: "alan@example.org" },
        { title: "Katherine Johnson", first: "Katherine", company: "Langley", mail: "katherine@example.org", out: true },
      ])
        await ctx.command({ action: "row.create", pageId: db, cells });
      await ctx.open(`#page=${db}`);
      await page.getByRole("button", { name: "Send to this view …" }).click();
      await waitDialog(page, "Send to this view");
      const box = dialog(page, "Send to this view");
      await box.getByLabel("Mail passphrase").fill(GALLERY_MAIL.passphrase);
      await box.getByRole("button", { name: "Unlock", exact: true }).click();
      await box.getByTestId("serial-mail-count").waitFor({ timeout: 30_000 });
      await box.getByLabel("Template").selectOption({ label: "newsletter" });
      await box.getByTestId("serial-mail-preview-subject").getByText("News for Navy Labs").waitFor();
    },
  },
  // The unsubscribe link of a serial mail, signed out (nothing happens before the button).
  { id: "serial-unsubscribe", group: "Auth", title: "Unsubscribe from serial mail", path: "/unsubscribe?token=gallery-example-token-0000", signedOut: true, covers: ["components/serial-unsubscribe.tsx", "app/unsubscribe/page.tsx"] },
  {
    id: "mail-signature",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: an account's HTML signature",
    e2eBuild: true,
    realTime: true,
    devices: ["desktop"],
    covers: ["components/mail/account-dialog.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.locator(".mail-sidebar").getByRole("button", { name: /^Actions for / }).first().click();
      await page.getByRole("menuitem", { name: "Edit account" }).click();
      await waitDialog(page, "Edit account");
      const edit = dialog(page, "Edit account");
      await edit.locator(".mail-signature-preview").scrollIntoViewIfNeeded();
    },
  },
  // An account's aliases, chosen under "From" while writing.
  {
    id: "mail-aliases",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: an account's aliases",
    e2eBuild: true,
    realTime: true,
    devices: ["desktop"],
    covers: ["components/mail/account-dialog.tsx", "lib/mail-app/accounts.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.locator(".mail-sidebar").getByRole("button", { name: /^Actions for / }).first().click();
      await page.getByRole("menuitem", { name: "Edit account" }).click();
      await waitDialog(page, "Edit account");
      await dialog(page, "Edit account").getByLabel("More sender addresses (aliases)").scrollIntoViewIfNeeded();
    },
  },
  // A saved draft opened from its address: the reader offers "Edit"
  // (flowplan#1409); a click on its row opens the editor directly.
  {
    id: "mail-draft-reader",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: a saved draft with Edit",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-reader.tsx", "components/mail/mail-compose.tsx", "lib/mail-app/draft.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      // Delivered once per run: a second copy (the next variant's) would
      // join it as a conversation of the same subject.
      const draft = galleryMailOnce(
        "draft-reader",
        "Drafts",
        `From: Ada Lovelace <ada@mail-gallery.flowplan.test>\nTo: Jonas Weber <jonas@team.test>\nSubject: Budget 2027\nDate: ${new Date().toUTCString()}\nMessage-ID: <draft-gallery@fake.test>\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\nHi Jonas,\n\nhere is the first part of the budget.\n`,
        ["\\Draft", "\\Seen"],
      );
      await page.evaluate((uid) => (location.hash = `mail/gallery1/Drafts/${uid}`), draft.uid);
      // Enabled once the draft is loaded.
      await page.locator(".mail-reader-bar button.ui-button-primary:enabled").waitFor({ timeout: 20_000 });
    },
  },
  {
    id: "mail-ai-notice",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: the notice before AI",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-actions.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Retro on Thursday" }).locator("a").click();
      await page.getByRole("button", { name: "Summarize" }).click();
      await waitDialog(page, "AI for mail");
    },
  },
  {
    id: "mail-tab",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: the sidebar's Mail tab with accounts and folders",
    e2eBuild: true,
    realTime: true,
    devices: ["desktop"],
    covers: ["components/mail/mail-sidebar.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.locator(".mail-sidebar .ui-list-row", { hasText: "Inbox" }).first().waitFor();
    },
  },
  {
    id: "mail-account",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: add an account",
    e2eBuild: true,
    realTime: true,
    // The Mail tab of the sidebar (on phones a sheet of the same dialog).
    devices: ["desktop"],
    covers: ["components/mail/account-dialog.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.getByText("Add account").last().click();
      await waitDialog(page, "Add account");
      await dialog(page, "Add account").getByLabel("E-mail address").fill("ada@example.org");
    },
  },
  // Passkeys made easy to find: the lock screen's hint while none unlocks
  // the vault, and the offer after unlocking with the passphrase (on a
  // device with a built-in authenticator, stubbed here).
  {
    id: "mail-unlock-passkey-hint",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: unlock, with the hint to set up a passkey",
    covers: ["components/mail/passkey-offer.tsx", "lib/mail-app/passkey-offer.ts", "components/mail/vault-screens.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await stubPlatformAuthenticator(page);
      await galleryMailVault(ctx);
      await ctx.open("#mail");
      await page.getByRole("heading", { name: "Unlock mail" }).waitFor({ timeout: 20_000 });
      await page.getByTestId("mail-passkey-hint").waitFor();
    },
  },
  {
    id: "mail-passkey-offer",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: after unlocking, the offer to unlock with Touch ID next time",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/passkey-offer.tsx", "lib/mail-app/passkey-offer.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await stubPlatformAuthenticator(page);
      await openGalleryMail(page, ctx);
      await page.getByTestId("mail-passkey-offer").waitFor();
    },
  },
  {
    id: "mail-settings",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: settings",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-settings.tsx", "components/mail/compose-helpers.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("button", { name: "Mail settings" }).first().click();
      await waitDialog(page, "Mail settings");
    },
  },
  // Organising (docs/specs/mail.md "Organising"): a filter rule being
  // written, "Scheduled" (empty: nothing is stored by the scene), choosing
  // a time to send later and to snooze, "Unsubscribe" of the newsletter and
  // the invitation's card with "Add to calendar".
  {
    id: "mail-rules",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: a filter rule",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/organise-ui.tsx", "components/mail/organise.ts", "components/mail/mail-settings.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("button", { name: "Mail settings" }).first().click();
      await page.getByRole("button", { name: "Filter rules …" }).click();
      await dialog(page, "Filter rules").getByRole("button", { name: "New rule" }).click();
      const editor = dialog(page, "New rule");
      await editor.getByLabel("Text of condition 1").fill("newsletter.test");
      await editor.getByLabel("Mark as read").check();
      await editor.getByLabel("Label (optional)").fill("Newsletter");
      await editor.getByLabel("Move to").selectOption({ label: "Archive" });
    },
  },
  {
    id: "mail-scheduled",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: scheduled, snoozed and reminders",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/organise-ui.tsx", "components/mail/organise.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("button", { name: /^Scheduled/ }).first().click();
      await waitDialog(page, "Scheduled");
    },
  },
  {
    id: "mail-send-later",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: send later",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-compose.tsx", "components/mail/organise-ui.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Retro on Thursday" }).locator("a").click();
      await page.getByRole("button", { name: /^Reply/ }).first().click();
      // Opened with the keyboard: on phones the menu rises as a sheet under
      // the button at the bottom edge, and the mouse button's release (a
      // click; a real finger's is held back, components/menu-sheet-chrome.tsx)
      // would choose the sheet's last item, "After 14 days".
      await page.getByTestId("mail-compose").getByRole("button", { name: "More send options" }).press("Enter");
      await page.getByRole("menuitem", { name: "Send later …" }).click();
      await waitDialog(page, "Send later");
    },
  },
  {
    id: "mail-snooze",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: snooze a mail",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-reader.tsx", "components/mail/organise-ui.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Retro on Thursday" }).locator("a").click();
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Snooze …" }).click();
      await waitDialog(page, "Snooze until …");
    },
  },
  {
    id: "mail-unsubscribe",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: unsubscribe from a newsletter",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-extras.tsx", "components/mail/mail-reader.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "New in December" }).locator("a").click();
      await page.getByRole("button", { name: "Unsubscribe" }).click();
      await waitDialog(page, "Unsubscribe");
    },
  },
  {
    id: "mail-invite",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: an invitation as a card",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-extras.tsx", "components/mail/mail-reader.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click();
      await page.getByRole("region", { name: "Invitation" }).getByRole("button", { name: "Add to calendar" }).waitFor();
    },
  },
  // In the desktop app (docs/specs/mail.md "Desktop watch"): the switch per
  // account for new mail while Flowplan is closed, with a stand-in for the
  // app's bridge (window.FlowplanDesktop.mailWatch) that takes the account.
  {
    id: "mail-settings-desktop",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: settings in the desktop app",
    e2eBuild: true,
    realTime: true,
    devices: ["desktop"],
    covers: ["components/mail/mail-settings.tsx", "components/mail/desktop-watch.ts", "lib/mail-desktop-watch.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      // As text (fakeBiometricApp above): tsx wraps arrow functions in
      // `__name(…)`, which the page lacks, so a function threw and the page
      // never had a bridge.
      await page.addInitScript(`(() => {
        const watched = new Set();
        Object.defineProperty(window, "FlowplanDesktop", {
          value: {
            os: "darwin",
            mailWatch: {
              version: 1,
              status: async () => ({ version: 1, available: true, accounts: [...watched].map((accountId) => ({ accountId, state: "watching", unread: 2 })) }),
              enable: async (payload) => (watched.add(payload.accountId), { ok: true }),
              disable: async (accountId) => watched.delete(accountId),
              reset: async () => (watched.clear(), true),
              active: () => undefined,
            },
          },
        });
      })();`);
      await openGalleryMail(page, ctx);
      await page.getByRole("button", { name: "Mail settings" }).first().click();
      await waitDialog(page, "Mail settings");
      await page.getByTestId("mail-desktop-watch").getByRole("checkbox").first().check();
      await page.getByTestId("mail-desktop-watch").getByText("active").first().waitFor();
    },
  },
  // "Add to calendar" with the attendees matched to a contacts database
  // (#1445): Lena is a contact and ticked, Tom can be added as one.
  {
    id: "mail-invite-contacts",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: an invitation's attendees linked to contacts",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/invite-contacts.tsx", "components/mail/mail-extras.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      const database = async (title: string, fields: Record<string, unknown>[], rows: Record<string, unknown>[] = []) => {
        const id = await ctx.fixture({ kind: "database", title });
        const { database: db } = await (await ctx.api.get(`/api/pages/${id}`)).json();
        await ctx.command({ action: "database.update", pageId: id, version: db.version, fields, views: db.views });
        for (const cells of rows) await ctx.command({ action: "row.create", pageId: id, cells });
        return id;
      };
      const clients = await database(
        "Clients",
        [
          { id: "title", name: "Name", type: "text" },
          { id: "mail", name: "E-mail", type: "email" },
        ],
        [{ title: "Lena Hoffmann", mail: "lena@partner.test" }],
      );
      const meetings = await database("Client meetings", [
        { id: "title", name: "Title", type: "text" },
        { id: "when", name: "When", type: "date" },
        { id: "people", name: "Contacts", type: "relation", relationPage: clients },
      ]);
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click();
      await page.getByRole("region", { name: "Invitation" }).getByRole("button", { name: "Add to calendar" }).click();
      const add = dialog(page, "Add to calendar");
      await add.getByLabel(/^Database/).selectOption(meetings);
      await add.getByLabel("Contacts database").selectOption(clients);
      await add.getByRole("button", { name: "Add as contact" }).waitFor();
      await add.getByRole("checkbox", { name: /Lena Hoffmann/ }).waitFor();
    },
  },
  // In the iPhone/Android app: "Neue Mails im Hintergrund prüfen
  // (nur auf diesem Gerät)" with one inbox watched (lib/mail-app/app-watch.ts).
  // The app's bridge is a stand-in, put in after the page has loaded so
  // nothing else of the page takes it for the app.
  {
    id: "mail-app-watch",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: settings in the app (background check)",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/app-watch.tsx", "components/mail/app-watch-sync.ts", "lib/mail-app/app-watch.ts", "components/mail/mail-settings.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      // As text: tsx wraps arrow functions in `__name(…)`, which the page lacks.
      await page.evaluate(`(() => {
        const ok = async () => ({ ok: true });
        const status = async () => ({ ok: true, available: true, permission: "granted", accounts: [{ accountId: "gallery1", revision: "gallery", checkedAt: Date.UTC(2026, 0, 15, 9, 12), error: null }] });
        window.FlowplanApp = { mailWatch: { version: 1, status, watch: ok, unwatch: ok, unwatchAll: ok, quiet: ok } };
      })()`);
      await page.getByRole("button", { name: "Mail settings" }).first().click();
      await waitDialog(page, "Mail settings");
      const section = page.getByTestId("mail-app-watch");
      await section.getByText("Last checked").waitFor();
      await section.scrollIntoViewIfNeeded();
    },
  },
  // Shared mailboxes (docs/specs/mail.md "Shared mailboxes"): the owner's
  // dialog with people and a workspace to choose, and a mailbox shared
  // with the gallery account under its own heading in the Mail tab.
  {
    id: "mail-share-dialog",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: share a mailbox",
    e2eBuild: true,
    realTime: true,
    devices: ["desktop"],
    covers: ["components/mail/share-dialog.tsx", "lib/mail-shares.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.locator(".mail-sidebar").getByRole("button", { name: /^Actions for / }).first().click();
      await page.getByRole("menuitem", { name: "Share …" }).click();
      const share = page.getByRole("dialog");
      // People appear once a name is typed; the first one found is ticked.
      await share.getByRole("searchbox").fill("a");
      const person = share.getByRole("checkbox").first();
      await person.waitFor({ timeout: 5000 }).catch(() => undefined);
      if (await person.count()) await person.check();
    },
  },
  {
    id: "mail-shared-tab",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: a shared mailbox in the Mail tab",
    e2eBuild: true,
    realTime: true,
    devices: ["desktop"],
    covers: ["components/mail/mail-sidebar.tsx", "components/mail/share-dialog.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await routeGallerySharedMailbox(page, ctx);
      await openGalleryMail(page, ctx);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.getByRole("heading", { name: "Shared mailboxes" }).waitFor({ timeout: 20_000 });
      await page.getByText("Shared by Grace Hopper").waitFor();
    },
  },
  // Collapsed accounts (#1911): one's own to "Sent", so the unread mail of
  // the hidden inbox counts beside its name; the shared one to its inbox.
  // Chosen in the browser only – the vault is not saved.
  {
    id: "mail-collapsed",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: collapsed accounts in the Mail tab",
    e2eBuild: true,
    realTime: true,
    covers: ["lib/mail-app/sidebar-folders.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await page.route("**/api/mail/vault", async (route) => {
        const body = route.request().method() === "PUT" ? (route.request().postDataJSON() as { baseVersion: number | null }) : null;
        // The key pair for shared mailboxes is stored as always.
        if (body && choosing) await route.fulfill({ json: { version: (body.baseVersion ?? 0) + 1, updatedAt: Date.now() } });
        else await route.fallback();
      });
      let choosing = false;
      await routeGallerySharedMailbox(page, ctx);
      await openGalleryMail(page, ctx);
      if (ctx.phone) await openDrawer(page);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.getByRole("heading", { name: "Shared mailboxes" }).waitFor({ timeout: 20_000 });
      await page.locator(".mail-sidebar .ui-list-row", { hasText: "Trash" }).nth(1).waitFor({ timeout: 20_000 });
      choosing = true;
      await page.locator(".mail-sidebar").getByRole("button", { name: /^Actions for / }).first().click();
      await page.getByRole("menuitem", { name: "Folders when collapsed …" }).click();
      const folders = dialog(page, "Folders when collapsed");
      await folders.getByLabel("Sent").check();
      await folders.getByLabel("Inbox").uncheck();
      await folders.getByRole("button", { name: "Save" }).click();
      await folders.waitFor({ state: "detached" });
      for (const heading of await page.locator(".mail-sidebar .ui-section-header-label").all()) await heading.click();
      await page.locator(".mail-sidebar .ui-list-row", { hasText: "Trash" }).first().waitFor({ state: "detached" });
    },
  },
  {
    id: "mail-collapsed-folders",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: choose the folders of a collapsed account",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/collapsed-folders-dialog.tsx", "lib/mail-app/sidebar-folders.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      if (ctx.phone) await openDrawer(page);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.locator(".mail-sidebar .ui-list-row", { hasText: "Trash" }).waitFor({ timeout: 20_000 });
      await page.locator(".mail-sidebar").getByRole("button", { name: /^Actions for / }).click();
      await page.getByRole("menuitem", { name: "Folders when collapsed …" }).click();
      const folders = dialog(page, "Folders when collapsed");
      await folders.getByLabel("Sent").check();
    },
  },
  // The team inbox of a shared mailbox (#1442, docs/specs/mail.md "Team
  // inbox"): the views over the list, rows with assignee and status, the
  // open conversation's panel with an internal note; and the Mail tab's
  // "assigned to you".
  {
    id: "mail-team-inbox",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: team inbox of a shared mailbox",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/team-views.tsx", "components/mail/team-inbox.tsx", "lib/mail-app/team-inbox.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await routeGallerySharedMailbox(page, ctx, { team: galleryTeamInbox });
      await openGalleryMail(page, ctx);
      await page.evaluate(() => {
        location.hash = "mail/gallery2/INBOX";
      });
      await page.locator(".mail-team-views").waitFor({ timeout: 20_000 });
      await page.locator(".mail-row .mail-row-team").first().waitFor({ timeout: 20_000 });
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click();
      await page.locator(".mail-team").waitFor({ timeout: 20_000 });
      await page.getByRole("button", { name: /Internal notes/ }).click();
      await page.locator(".mail-team-notes li").first().waitFor();
    },
  },
  {
    id: "mail-team-assigned",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail: conversations assigned to you in the Mail tab",
    e2eBuild: true,
    realTime: true,
    devices: ["desktop"],
    covers: ["components/mail/mail-sidebar.tsx", "components/mail/team-views.tsx", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await routeGallerySharedMailbox(page, ctx, { team: galleryTeamInbox });
      await openGalleryMail(page, ctx);
      await page.getByRole("tab", { name: "Mail" }).click();
      await page.getByRole("button", { name: "1 conversation assigned to you" }).waitFor({ timeout: 20_000 });
    },
  },
  // Mail cards in pages (docs/specs/mail.md "Mail cards"): the dialog of
  // "Insert into a page …" and a card in a document.
  {
    id: "mail-card-dialog",
    instanceSettings: MAIL_ON,
    group: "Dialogs",
    title: "Mail: insert a mail card into a page",
    e2eBuild: true,
    realTime: true,
    covers: ["components/mail/mail-actions.tsx", "lib/mail-card.ts", ...MAIL_FILES],
    steps: async (page, ctx) => {
      await openGalleryMail(page, ctx);
      await page.locator(".mail-row", { hasText: "Website relaunch proposal" }).locator("a").click();
      await page.locator(".mail-attachment").first().waitFor();
      await page.getByRole("button", { name: "More actions" }).first().click();
      await secondLevel(page, "Add to Flowplan");
      await page.getByRole("menuitem", { name: "Insert into a page …" }).click();
      await waitDialog(page, "Insert into a page");
      await dialog(page, "Insert into a page").getByLabel("Show a short excerpt of the text").check();
    },
  },
  {
    id: "mail-card-document",
    instanceSettings: MAIL_ON,
    group: "Pages",
    title: "Mail card in a document",
    covers: ["components/mail-card-view.ts", "lib/mail-card.ts", "lib/mail-known.ts", "lib/document-schema.ts", "components/editor.tsx"],
    steps: async (page, ctx) => {
      const card = await mailCardFor({
        account: "gallery1",
        folder: "INBOX",
        uid: 3,
        messageId: "<relaunch@example.org>",
        subject: "Website relaunch proposal",
        from: "Grace Hopper <grace@example.org>",
        date: new Date(Date.UTC(2026, 10, 18, 9, 30)),
        excerpt: "Here is the proposal for the relaunch: three phases, the first one starts in January.",
      });
      const id = await ctx.fixture({
        title: "Relaunch notes",
        html: `<p>The proposal came in by mail:</p>${mailCardHtml(card, { noSubject: "(no subject)" })}<p>Next step: go through the phases on Thursday.</p>`,
      });
      await ctx.open(`#page=${id}`);
      await page.locator(".document-editor .mail-card").waitFor();
    },
  },
  // The sidebar's tab strip with all six tabs on (Mail needs the mail
  // client): where not every full name fits, the tabs show their icons and
  // the chosen one its whole name – never "Sei…", "Kal…". A wider desktop
  // sidebar (320 px: icons and the chosen name), the default-narrow one
  // (200 px: icons only, sharing the row) and the phone's drawer. The
  // layout goes into this browser's bootstrap only (the account's layout
  // stays as the other scenes expect it).
  ...([
    { id: "sidebar-tabs-all", title: "Sidebar – all six tabs on: icons, the chosen tab named", width: 320, devices: undefined },
    { id: "sidebar-tabs-all-narrow", title: "Sidebar – all six tabs on, narrow sidebar: icons only", width: 200, devices: ["desktop"] as Device[] },
  ] as const).map(
    (v): Scene => ({
      id: v.id,
      instanceSettings: MAIL_ON,
      group: "Pages",
      title: v.title,
      ...(v.devices ? { devices: v.devices } : {}),
      covers: ["components/sidebar-tabs.tsx", "lib/sidebar-tabs.ts", "app/mobile-ux.css"],
      steps: async (page, ctx) => {
        await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat", "scheduling"] });
        await page.addInitScript((width) => localStorage.setItem("flowplan-sidebar-width", String(width)), v.width);
        const id = await ctx.fixture({ title: "Tab strip" });
        await withBootstrap(page, ctx, id, {
          sidebarTabs: true,
          sidebarTabLayout: { order: ["pages", "chat", "calendar", "tasks", "favorites", "mail"], hidden: [] },
        });
        if (ctx.phone) await openDrawer(page);
        const tablist = page.locator("aside.sidebar").getByRole("tablist", { name: "Sidebar" });
        await tablist.locator("[data-sidebar-tab=mail]").waitFor();
        await tablist.locator("[data-sidebar-tab=calendar]").click();
        await page.locator("aside.sidebar #sidebar-panel-calendar").waitFor();
        await page.waitForFunction(() => !!document.querySelector<HTMLElement>("aside.sidebar [role=tablist][data-labels]"));
      },
    }),
  ),
];

// The display in a browser (#1474, /display): the server's answers come from
// scripts/gallery/display-seed.ts. "auto" follows the variant's light or dark.
const DISPLAY_CLIENT = ["main", "scene", "clock", "dom", "media", "api", "events", "store", "call"].map((name) => `lib/displays/web/client/${name}.ts`);
const DISPLAY_FILES = [...DISPLAY_CLIENT, "lib/displays/web/client/display.css", "lib/displays/web/page.ts", "lib/displays/web/texts.ts", "app/display/route.ts"];
function displayScene(id: string, title: string, seen: string, make: () => DisplayState | null, covers: string[], upright = false, notes: DisplayServer["notes"] = null, more: (page: Page, server: DisplayServer) => Promise<void> = async () => {}): Scene[] {
  const scene: Scene = {
    id,
    group: "Public",
    title,
    devices: ["desktop"],
    viewport: upright ? { width: 800, height: 1280 } : { width: 1280, height: 720 },
    signedOut: true,
    covers: [...DISPLAY_FILES, ...covers.map((name) => `lib/displays/web/client/${name}.ts`)],
    steps: async (page, ctx) => {
      const state = make();
      const server = await routeDisplay(page, state && { ...state, appearance: "auto" });
      server.notes = notes;
      await more(page, server);
      await ctx.open("/display");
      await page.locator(".scene:last-child").getByText(seen).first().waitFor();
    },
  };
  return [scene];
}
const displayScenes: Scene[] = [
  ...displayScene("display-pair", "Display in a browser: the pairing code", "K7QM 2WPD", () => null, ["pair"]),
  ...displayScene("display-room", "Display in a browser: a room in use", "Sprint planning", () => displayState({ room: displayRoom(displayBooking()) }), ["room"]),
  ...displayScene("display-door", "Display in a browser: a tablet beside the door", "Free until 11:30", () => displayState({ display: { id: "d", name: "Door", kind: "door" }, room: displayRoom(null) }), ["room"], true),
  ...displayScene("display-door-checkin", "Display in a browser: check-in beside the door", "Please check in by", () => displayState({ display: { id: "d", name: "Door", kind: "door" }, room: displayRoom(displayBooking({ checkin: { required: true, done: false, by: DISPLAY_AT + 360_000 } })) }), ["room"], true),
  ...displayScene("display-dashboard", "Display in a browser: a dashboard", "Requests per day", () => displayState({}, ["dashboard"]), ["content", "charts"]),
  ...displayScene("display-board", "Display in a browser: a team board", "Release 2.4", () => displayState({}, ["board"]), ["content"]),
  ...displayScene("display-calendar", "Display in a browser: the next days", "Trade fair", () => displayState({}, ["calendar"]), ["content"]),
  ...displayScene("display-news", "Display in a browser: announcements", "Summer party on Thursday", () => displayState({}, ["announcements"]), ["content"]),
  ...displayScene("display-welcome", "Display in a browser: the welcome screen", "Mr. Lind, ACME", () => displayState({}, ["welcome"]), ["content"]),
  ...displayScene("display-page", "Display in a browser: a document, with a message below", "Fourth rule", () => displayState({ message: { id: "m", text: "Fresh fruit in the kitchen", level: "info", until: null } }, ["page"]), ["content", "blocks"]),
  ...displayScene("display-present", "Display in a browser: somebody presents", "12 new customers", () => displayState({ present: { ...DISPLAY_PRESENT, index: 1 } }), ["present", "blocks"]),
  ...displayScene("display-notes", "Display in a browser: the meeting's notes in the room", "Send the offer to ACME", () => displayState({ room: displayRoom(displayBooking()), features: { book: true, checkin: true, notes: true } }), ["notes", "room"], false, DISPLAY_NOTES),
  // Calls and laptops (#1475, #1477), with a stand-in for the media server.
  ...displayScene("display-room-call", "Display in a browser: a room whose call can be joined, with the code to share a screen", "7K4M 2QXP", () => displayState({ room: displayRoom(callBooking()), features: CALL_FEATURES, share: displayShare() }), ["room"]),
  ...withVideo(displayScene("display-laptop", "Display in a browser: a laptop's screen", "Stop sharing", () => displayState({ room: displayRoom(callBooking()), features: CALL_FEATURES, share: displayShare("Laptop of Ben") }), [], false, null, (page) => routeLive(page, { me: "Alster", screens: [{ name: "Ben" }] }))),
  ...inCall("display-call", "Display in a browser: the room in a call that somebody wants to record", { recording: { status: "asking", kind: "av", by: "Ben Short" } }),
  ...inCall("display-call-screen", "Display in a browser: the room in a call with a shared screen", {}, true),
  ...sentHere("display-sent-room", "Display in a browser: a call somebody sent to the room, nothing switched on yet", false),
  ...sentHere("display-sent-own", "Display in a browser: a call sent to one's own display, with a shared screen", true),
];
// A call somebody sent here (#1518): it began by itself.
function sentHere(id: string, title: string, listens: boolean): Scene[] {
  const make = () => displayState({ sent: displaySent({ listens }), features: CALL_FEATURES, ...(listens ? { display: { id: "d", name: "Living room", kind: "wall" as const } } : { room: displayRoom(displayBooking({ private: true, title: undefined, organizer: undefined, checkin: null })) }) });
  return withVideo(
    displayScene(id, title, "Sent by Ben Short", make, ["call", "live"], false, null, async (page, server) => {
      await routeLive(page, { me: listens ? "Living room" : "Alster", quiet: true, people: ["Ben Short", "Cem Yilmaz", "Dora Lind"], cameras: ["Ben Short", "Cem Yilmaz"], speaking: "Ben Short", screens: listens ? [{ name: "Ben Short" }] : [] });
      server.answer = (path) => (path === "call/join" ? { status: 200, json: joinedSent(!listens, { me: "me" }) } : null);
    }),
  );
}
// Taken when the picture is there.
function withVideo([scene]: Scene[]): Scene[] {
  const shown: Scene = {
    ...scene,
    steps: async (page, ctx) => {
      await scene.steps!(page, ctx);
      await page.locator("video:visible").first().waitFor();
    },
  };
  return [shown];
}
function inCall(id: string, title: string, more: Record<string, unknown>, screen = false): Scene[] {
  const [scene] = displayScene(id, title, "Join the meeting", () => displayState({ room: displayRoom(callBooking()), features: CALL_FEATURES, share: displayShare() }), [], false, null, async (page, server) => {
    await routeLive(page, { me: "Alster", people: ["Ben Short", "Cem Yilmaz", "Dora Lind", "Eva Novak"], cameras: ["Ben Short", "Cem Yilmaz", "Dora Lind"], speaking: "Cem Yilmaz", screens: screen ? [{ name: "Ben Short" }] : [] });
    server.answer = (path) => (path === "call/join" ? { status: 200, json: joined(more) } : null);
  });
  const inIt: Scene = {
    ...scene,
    steps: async (page, ctx) => {
      await scene.steps!(page, ctx);
      await page.getByRole("button", { name: "Join the meeting" }).click();
      await page.getByRole("button", { name: "Leave", exact: true }).waitFor();
      await page.locator("video:visible").first().waitFor();
    },
  };
  return [inIt];
}
// ------------------------------------------------------------------ themes
// Themes (docs/specs/themes.md): the customizer, and the app in each shipped
// theme. The theme goes into this browser's bootstrap only (the seeded
// account is shared by every scene): the first bootstrap comes with the
// page, the start page loads it again through the route.
const SHIPPED_THEMES: [string, ThemeFile][] = [
  ["clear", CLEAR_THEME],
  ["lagoon", LAGOON_THEME],
  ["atelier", ATELIER_THEME],
];
async function withTheme(page: Page, ctx: SceneContext, id: string, theme: ThemeFile, hash: string) {
  const patch = {
    uiTheme: { id, source: "person", theme, choice: id, workspaceDefault: null, background: themeBackground(theme), fonts: [] },
    formattingToolbar: switchesOf(theme.switches).formattingToolbar === "on-demand" ? "hide" : "show",
  };
  await page.route("**/api/bootstrap?*", async (route) => {
    const response = await wholeBootstrap(route);
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...(await response.json()), ...patch } });
  });
  await ctx.open("#tasks");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/bootstrap?")),
    page.evaluate(() => {
      location.hash = "home";
    }),
  ]);
  await page.locator("style[data-ui-theme]").waitFor({ state: "attached" });
  if (hash !== "home")
    await page.evaluate((h) => {
      location.hash = h;
    }, hash);
  await ctx.settle();
}
const THEME_COVERS = ["app/ui-theme.css", "components/ui-theme-style.tsx", "components/topbar-edited.tsx", "components/page-starters.tsx"];
const themeScenes: Scene[] = [
  {
    id: "settings-themes",
    group: "Settings",
    title: "Appearance: themes",
    path: "#settings/appearance/theme-gallery",
    covers: ["components/settings/user/themes.tsx", "components/theme-swatch.tsx", "app/theme-swatch.css", "app/themes.css"],
    steps: async (page) => {
      await page.locator(".theme-list .theme-card").first().waitFor();
    },
  },
  {
    // The person's own theme covers the workspace's look: the page says so (#1905).
    id: "settings-look-hidden",
    group: "Settings",
    title: "Workspace appearance: hidden by the person's own theme",
    path: "#settings/look",
    covers: ["components/settings/user/workspace-look.tsx", "components/settings/user/look-pickers.tsx", "app/workspace-look.css"],
    steps: async (page, ctx) => {
      await withTheme(page, ctx, "atelier", ATELIER_THEME, "settings/look");
      await page.getByRole("button", { name: "Show it for me" }).waitFor();
    },
  },
  {
    // Windows' contrast themes (#2024): switches, focus and what is chosen in system colours.
    id: "settings-forced-colors",
    group: "Settings",
    title: "Notifications in a contrast theme",
    path: "#settings/notifications",
    covers: ["app/forced-colors.css"],
    steps: async (page) => {
      await page.emulateMedia({ forcedColors: "active" });
      await page.locator(".sv-scope").first().waitFor();
    },
  },
  {
    id: "settings-theme-editor",
    group: "Settings",
    title: "Appearance: theme editor with live preview",
    path: "#settings/appearance/theme-gallery",
    covers: ["components/settings/user/theme-editor.tsx", "components/settings/user/theme-preview.tsx", "app/themes.css"],
    steps: async (page) => {
      await page.locator('.theme-card[data-theme-id="clear"]').getByRole("button", { name: "Duplicate and edit Clear" }).click();
      await page.locator(".theme-editor .theme-preview-pane").first().waitFor();
    },
  },
  // "Same as the workspace" (#1882) for two of the three typefaces: the
  // look comes with this browser's bootstrap only, as in withTheme.
  {
    id: "settings-theme-editor-fonts",
    group: "Settings",
    title: "Appearance: theme editor, typefaces of the workspace",
    covers: ["components/settings/user/theme-editor.tsx", "components/settings/user/theme-preview.tsx"],
    steps: async (page, ctx) => {
      await page.route("**/api/bootstrap?*", async (route) => {
        const response = await wholeBootstrap(route);
        if (!response.ok()) return route.fulfill({ response });
        await route.fulfill({ response, json: { ...(await response.json()), look: { theme: { fonts: { ui: "lora", display: "eb-garamond" } }, fonts: [] } } });
      });
      await ctx.open("#tasks");
      await Promise.all([page.waitForResponse((r) => r.url().includes("/api/bootstrap?")), page.evaluate(() => void (location.hash = "home"))]);
      await page.locator("style[data-workspace-theme]").waitFor({ state: "attached" });
      await page.evaluate(() => void (location.hash = "settings/appearance/theme-gallery"));
      await page.locator('.theme-card[data-theme-id="clear"]').getByRole("button", { name: "Duplicate and edit Clear" }).click();
      const fonts = page.locator(".theme-editor fieldset").filter({ has: page.locator("legend", { hasText: "Typefaces" }) });
      await fonts.locator("select").nth(0).selectOption("workspace");
      await fonts.locator("select").nth(1).selectOption("workspace");
      await fonts.evaluate((el) => el.scrollIntoView({ block: "start" }));
    },
  },
  ...SHIPPED_THEMES.flatMap(([id, theme]): Scene[] => [
    {
      id: `theme-${id}-home`,
      group: "Pages",
      title: `Theme ${theme.name.en}: start page`,
      covers: THEME_COVERS,
      steps: async (page, ctx) => withTheme(page, ctx, id, theme, "home"),
    },
    {
      id: `theme-${id}-document`,
      group: "Pages",
      title: `Theme ${theme.name.en}: document and sidebar`,
      covers: THEME_COVERS,
      steps: async (page, ctx) => {
        await withTheme(page, ctx, id, theme, `page=${ctx.ids.documentId}`);
        await documentReady(page);
      },
    },
    {
      id: `theme-${id}-database`,
      group: "Pages",
      title: `Theme ${theme.name.en}: database`,
      covers: THEME_COVERS,
      steps: async (page, ctx) => {
        await withTheme(page, ctx, id, theme, `page=${ctx.ids.databaseId}`);
        await loaded(page);
      },
    },
  ]),
  // quietTree (#1704): the arrow of a page with sub-pages over its icon.
  {
    id: "theme-clear-tree",
    group: "Pages",
    title: "Theme Clear: page tree, a row with sub-pages pointed at",
    covers: THEME_COVERS,
    steps: async (page, ctx) => {
      await withTheme(page, ctx, "clear", CLEAR_THEME, "home");
      if (ctx.phone) return openDrawer(page);
      await page.locator("aside.sidebar .page-nav:has(> button.tree-toggle)").first().hover();
    },
  },
  // The screen of the knote fork the Notion-style theme follows (the
  // maintainer's reference): an empty page "Test" with "Get started with".
  {
    id: "theme-clear-empty-page",
    group: "Pages",
    title: "Theme Clear: empty page (as the knote reference)",
    devices: ["desktop"],
    viewport: { width: 1904, height: 1010 },
    covers: THEME_COVERS,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Test", html: "<p></p>" });
      await withTheme(page, ctx, "clear", CLEAR_THEME, `page=${id}`);
      await documentReady(page);
      await page.locator(".page-starters").waitFor();
    },
  },
];

// An encrypted space with a folder (#1662), made once with keys of the
// seeded account. Last of all (instanceSettings), so that no other
// screenshot shows the space or an account with keys.
const SECRET_PASSPHRASE = "gallery secret passphrase";
let secretFolder: Promise<{ id: string; contracts: string }> | null = null;
function secretFolderFixture(ctx: SceneContext) {
  return (secretFolder ??= (async () => {
    const e2ee = await import("../../lib/e2ee");
    const { diagramPng, DIAGRAM_REGIONS } = await import("../../tests/helpers/png");
    const { samplePdf } = await import("../../tests/helpers/pdf");
    const { user } = (await (await ctx.api.get("/api/bootstrap")).json()) as { user: { id: string } };
    const made = await e2ee.createIdentity(SECRET_PASSPHRASE);
    await ctx.command({ action: "e2ee.identity.setup", ...made.identity });
    const spaceId = crypto.randomUUID();
    const key = await e2ee.newSpaceKey(1);
    await ctx.command({
      action: "space.create",
      workspaceId: ctx.ids.workspaceId,
      id: spaceId,
      name: "Vault",
      private: true,
      encrypted: { key: await e2ee.sealKey(key.raw, made.identity.publicKey, e2ee.spaceKeyContext(spaceId, 1, user.id)), encryptTitles: false },
    });
    const folder = async (title: string, parentId: string | null) => (await ctx.command({ action: "page.create", workspaceId: ctx.ids.workspaceId, spaceId, parentId, kind: "folder", title })).id as string;
    const id = await folder("Family documents", null);
    const contracts = await folder("Contracts", id);
    const files: [string, string, Uint8Array][] = [
      ["Passport Anna.png", "image/png", diagramPng(480, 360, DIAGRAM_REGIONS)],
      ["Tax return 2025.pdf", "application/pdf", samplePdf(["Tax return"])],
      ["Account numbers.txt", "text/plain", Buffer.from("Savings: DE00 0000 0000\n")],
      ["Living will and power of attorney, signed copy of March.pdf", "application/pdf", samplePdf(["Living will"])],
    ];
    for (const [name, mimeType, bytes] of files) {
      const fileId = crypto.randomUUID();
      const response = await ctx.api.post("/api/upload", {
        headers: { origin: ctx.origin },
        multipart: {
          pageId: id,
          purpose: "e2ee",
          fileId,
          cipher: await e2ee.encryptFileMeta(key, spaceId, fileId, { name, mime: mimeType, size: bytes.length }),
          file: { name: "encrypted.bin", mimeType: "application/octet-stream", buffer: Buffer.from(await e2ee.encryptFolderFile(key, spaceId, fileId, new Uint8Array(bytes))) },
        },
      });
      if (!response.ok()) throw new Error(`upload: ${response.status()}`);
      // The app draws the small picture when it uploads.
      if (mimeType.startsWith("image/")) await ctx.command({ action: "e2ee.file.meta", pageId: id, fileId, version: 1, thumb: await e2ee.encryptThumb(key, spaceId, fileId, new Uint8Array(bytes)) });
    }
    return { id, contracts };
  })());
}
async function openSecretFolder(page: Page, ctx: SceneContext, view: "list" | "tiles") {
  const { id } = await secretFolderFixture(ctx);
  await folderLook(page, view);
  await ctx.open(`#page=${id}`);
  await page.locator(".e2ee-gate").getByRole("button", { name: "Unlock" }).click();
  const dialog = page.getByRole("dialog", { name: "Unlock encrypted spaces" });
  await dialog.getByLabel("Passphrase").fill(SECRET_PASSPHRASE);
  await dialog.getByRole("button", { name: "Unlock", exact: true }).click();
  await page.getByText("Passport Anna.png").waitFor({ timeout: 20_000 });
  await folderDates(page);
}
const secretCovers = ["components/encrypted-folder.tsx", "components/encrypted-files.ts", "app/folder.css"];
const secretScenes: Scene[] = [
  {
    id: "encrypted-folder",
    group: "Pages",
    title: "Folder in an encrypted space",
    covers: [...secretCovers, "components/e2ee.tsx"],
    instanceSettings: {},
    steps: (page, ctx) => openSecretFolder(page, ctx, "list"),
  },
  {
    id: "encrypted-folder-tiles",
    group: "Pages",
    title: "Folder in an encrypted space as tiles",
    covers: secretCovers,
    instanceSettings: {},
    steps: (page, ctx) => openSecretFolder(page, ctx, "tiles"),
  },
  {
    // Decrypted here: the viewer without what needs the server.
    id: "encrypted-folder-pdf",
    group: "Pages",
    title: "A PDF of an encrypted folder open in the viewer",
    covers: ["components/encrypted-folder.tsx", "components/local-file-viewer.tsx", "components/pdf-viewer-dialog.tsx"],
    instanceSettings: {},
    steps: async (page, ctx) => {
      await openSecretFolder(page, ctx, "list");
      await page.getByRole("button", { name: "Tax return 2025.pdf", exact: true }).click();
      await page.locator(".pdf-viewer canvas").first().waitFor({ timeout: 20_000 });
    },
  },
  {
    id: "encrypted-folder-versions",
    group: "Dialogs",
    title: "Versions of a file in an encrypted folder",
    covers: ["components/encrypted-folder-dialogs.tsx", "app/file-versions.css"],
    instanceSettings: {},
    steps: async (page, ctx) => {
      await openSecretFolder(page, ctx, "list");
      await button(page, "Actions for Tax return 2025.pdf").click();
      await secondLevel(page);
      await page.getByRole("menuitem", { name: "Versions …" }).click();
      await waitDialog(page, "Versions");
      await page.locator(".file-version").first().waitFor();
    },
  },
  {
    // Out of the encrypted space: what that means is said first.
    id: "encrypted-folder-move",
    group: "Dialogs",
    title: "Copy a file out of an encrypted folder",
    covers: ["components/folder-target-dialog.tsx"],
    instanceSettings: {},
    steps: async (page, ctx) => {
      const target = `Shared papers (${ctx.variant.id})`;
      await ctx.fixture({ kind: "folder", title: target });
      await openSecretFolder(page, ctx, "list");
      await button(page, "Actions for Living will and power of attorney, signed copy of March.pdf").click();
      await secondLevel(page);
      await page.getByRole("menuitem", { name: "Copy to folder …" }).click();
      await waitDialog(page, "Copy to a folder");
      await page.getByLabel("Search folder").fill(target);
      await page.getByRole("option").filter({ hasText: target }).first().click();
      await page.getByText("stored readable").waitFor();
    },
  },
  {
    // The copy arrived, but the original could not be removed.
    id: "encrypted-folder-left",
    group: "Pages",
    title: "Moving out of an encrypted folder: the original was left",
    covers: ["components/encrypted-transfers.tsx"],
    instanceSettings: {},
    steps: async (page, ctx) => {
      const target = `Shared papers (${ctx.variant.id})`;
      await ctx.fixture({ kind: "folder", title: target });
      await openSecretFolder(page, ctx, "list");
      await page.route("**/api/command", async (route) => {
        if (!route.request().postData()?.includes("file.delete")) return await route.fallback();
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Seite ist schreibgeschützt" }) });
      });
      await button(page, "Actions for Tax return 2025.pdf").click();
      await page.getByRole("menuitem", { name: "Move …" }).click();
      await waitDialog(page, "Move to a folder");
      await page.getByLabel("Search folder").fill(target);
      await page.getByRole("option").filter({ hasText: target }).first().click();
      await page.getByText("stored readable").waitFor();
      await page.getByRole("dialog").getByRole("button", { name: "Move", exact: true }).click();
      await page.getByText("the original is still there").waitFor({ timeout: 20_000 });
    },
  },
];

export const SCENES: Scene[] = [
  ...pages,
  ...folderScenes,
  ...folderTreeScenes,
  ...meetingScenes,
  ...collectScenes,
  ...officeScenes,
  ...fileVersionScenes,
  ...uploadScenes,
  ...editorScenes,
  ...databaseScenes,
  ...whiteboardScenes,
  ...journalScenes,
  ...dialogScenes,
  ...sectionScenes,
  ...driveScenes,
  ...appUnlockScenes,
  ...authScenes,
  ...appointmentScenes,
  ...publicScenes,
  ...errorScenes,
  ...mobileScenes,
  ...loadingScenes,
  ...designSystemScenes,
  ...mailScenes,
  ...displayScenes,
  ...presentScenes,
  ...themeScenes,
  ...secretScenes,
  ...whiteboardToolScenes,
  ...notebookScenes,
  ...aiScenes,
  ...recordScenes,
  ...fileScenes,
  ...accountScenes,
  ...chatScenes,
];
