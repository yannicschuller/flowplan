// The main views in the states the nightly gallery does not show (npm run
// gallery -- --set states): with nothing in them, full of untidy content
// (seed.ts), while their data loads, when it does not come, when saving
// fails, for someone who may only read, locked, and in the languages with
// long words. Only on request – see .github/workflows/interface-check.yml.
//
// The 22 views are the ones people open every day (the bar at the bottom of
// a phone, the sidebar, every kind of page) and the dialogs everyone needs
// (search, quick capture, share).
import type { Locator, Page } from "@playwright/test";
import type { Scene, SceneContext } from "../types";
import type { StateIds } from "./seed";

const S = (ctx: SceneContext) => ctx.ids as StateIds;
const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("button", { name, exact: typeof name === "string" });

// ------------------------------------------------------------------ views

type Where = {
  // Whose content: the untidy workspace or the empty one.
  ids: (ctx: SceneContext) => Pick<StateIds, "documentId" | "databaseId" | "whiteboardId" | "journalId" | "dashboardId" | "folderId" | "channelId">;
};
const UNTIDY: Where = { ids: S };
const NOTHING: Where = { ids: (ctx) => S(ctx).none };

type View = {
  id: string;
  name: string;
  hash: (ctx: SceneContext, where: Where) => string;
  // What stands on the screen once it is loaded; language-neutral.
  ready?: string;
  // What to do after opening (a dialog over a page, the drawer).
  then?: (page: Page, ctx: SceneContext) => Promise<void>;
  // States that make no sense for the view.
  skip?: ("empty" | "loading" | "error" | "viewer" | "locked")[];
};

const pageOf = (key: "documentId" | "databaseId" | "whiteboardId" | "journalId" | "dashboardId" | "folderId", more = "") => (ctx: SceneContext, where: Where) => `#page=${where.ids(ctx)[key]}${more}`;

async function openDrawer(page: Page) {
  await page.locator(".mobile-tab-bar button, .topbar button").and(page.locator("[aria-label='Open navigation'],[aria-label='Navigation öffnen'],[aria-label='Открыть навигацию'],[aria-label='Otwórz nawigację']")).first().click();
  await page.locator(".nav-open .sidebar").waitFor();
}
async function openShare(page: Page, ctx: SceneContext) {
  if (!ctx.phone) return await page.locator(".topbar .share-button").first().click();
  await button(page, "Page actions").click();
  const menu = page.getByRole("menu").last();
  const entry = menu.getByRole("menuitem", { name: "Share", exact: true });
  if (!(await entry.count())) await menu.getByRole("menuitem", { name: "More …", exact: true }).click();
  await entry.click();
}

const VIEWS: View[] = [
  { id: "home", name: "Start page", hash: () => "#home", skip: ["locked"] },
  { id: "sidebar", name: "Sidebar", hash: (ctx, where) => (where === UNTIDY ? `#page=${S(ctx).deepId}` : "#home"), then: async (page, ctx) => void (ctx.phone && (await openDrawer(page))), skip: ["loading", "error", "locked"] },
  { id: "document", name: "Document", hash: pageOf("documentId"), ready: ".ProseMirror, .read-only-document, .document-body" },
  { id: "table", name: "Database: table", hash: pageOf("databaseId", "&view=table") },
  { id: "board", name: "Database: board", hash: pageOf("databaseId", "&view=board"), skip: ["loading", "error", "locked"] },
  { id: "db-gallery", name: "Database: gallery", hash: pageOf("databaseId", "&view=gallery"), skip: ["loading", "error", "locked"] },
  { id: "calendar", name: "Database: calendar", hash: pageOf("databaseId", "&view=calendar"), skip: ["loading", "error", "locked"] },
  { id: "timeline", name: "Database: timeline", hash: pageOf("databaseId", "&view=timeline"), skip: ["loading", "error", "locked"] },
  { id: "record", name: "Record", hash: (ctx) => `#page=${S(ctx).databaseId}&row=${S(ctx).longTaskRow}&full=1`, skip: ["empty"] },
  { id: "tasks", name: "My tasks", hash: () => "#tasks", skip: ["locked"] },
  { id: "journal", name: "Journal", hash: pageOf("journalId") },
  { id: "inbox", name: "Inbox", hash: () => "#inbox", skip: ["locked"] },
  { id: "search", name: "Search", hash: (_, where) => `#search=${where === UNTIDY ? "Verkehrssicherungspflicht" : "budget"}`, ready: "#palette-list", skip: ["viewer", "locked"] },
  { id: "capture", name: "Quick capture", hash: () => "#capture", skip: ["loading", "error", "locked"] },
  { id: "whiteboard", name: "Whiteboard", hash: pageOf("whiteboardId"), ready: ".wb-canvas" },
  { id: "sheet", name: "Spreadsheet", hash: (ctx) => `#office/${S(ctx).spreadsheetId}`, skip: ["empty", "locked"] },
  { id: "slides", name: "Presentation", hash: (ctx) => `#office/${S(ctx).presentationId}`, skip: ["empty", "locked"] },
  { id: "dashboard", name: "Dashboard", hash: pageOf("dashboardId") },
  { id: "chat", name: "Chat", hash: (ctx, where) => (where.ids(ctx).channelId ? `#chat/${where.ids(ctx).channelId}` : "#chat"), skip: ["locked"] },
  { id: "settings", name: "Settings: members", hash: () => "#settings/members", skip: ["locked"] },
  { id: "share", name: "Share dialog", hash: pageOf("documentId"), then: openShare, skip: ["loading", "error", "locked"] },
  { id: "files", name: "Files (folder)", hash: pageOf("folderId") },
];

const loaded = (page: Page) => page.waitForFunction(() => !document.querySelector(".page-skeleton"), undefined, { timeout: 20_000 });

async function show(page: Page, ctx: SceneContext, view: View, where: Where, { action = true } = {}) {
  await ctx.open(view.hash(ctx, where));
  await loaded(page);
  if (view.ready) await page.locator(view.ready).first().waitFor({ timeout: 20_000 });
  if (action) await view.then?.(page, ctx);
}

// The view opened from another place in the app, as a click does, after
// `prepare` has changed how the server answers. What an earlier visit left
// behind does not help: every context is new.
async function arrive(page: Page, ctx: SceneContext, view: View, prepare: () => Promise<void>) {
  await ctx.open(view.id === "home" ? "#trash" : "#home");
  await prepare();
  await page.evaluate((hash) => (location.hash = hash), view.hash(ctx, UNTIDY));
}
// The page's own data; the app itself (its code, the bootstrap) is there.
const isData = (url: URL) => url.pathname.startsWith("/api/") && !/^\/api\/(health|bootstrap|branding)/.test(url.pathname);
const failing = (page: Page) => page.route(isData, (route) => route.fulfill({ status: 500, json: { error: "Der Server hat einen Fehler gemeldet." } }));

const wants = (state: NonNullable<View["skip"]>[number]) => VIEWS.filter((v) => !v.skip?.includes(state));
const scene = (state: string, view: View, title: string, more: Partial<Scene>): Scene => ({ id: `${state}-${view.id}`, group: "States", title: `${view.name} – ${title}`, ...(view.id === "journal" ? { realTime: true } : {}), ...more });

const LANGUAGES = [
  { id: "de", language: "de-DE", name: "German" },
  { id: "ru", language: "ru-RU", name: "Russian" },
  { id: "pl", language: "pl-PL", name: "Polish" },
];

// ----------------------------------------------------------- saving fails

const failSaving = (page: Page) =>
  page.route("**/api/command", (route) => (/"action":"(chat\.typing|profile\.|page\.visit)/.test(route.request().postData() || "") ? route.fallback() : route.fulfill({ status: 500, json: { error: "Der Server hat einen Fehler gemeldet." } })));

const saving: Scene[] = [
  {
    id: "unsaved-document", group: "States", title: "Document – what was typed cannot be saved", realTime: true,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: "Notizen", html: "<p>Alt</p>" });
      await ctx.open(`#page=${id}`);
      await page.locator(".ProseMirror p").first().waitFor();
      await failSaving(page);
      await page.locator(".ProseMirror p").first().click();
      await page.keyboard.type(" und dieser Satz kommt nicht an.");
      await page.waitForTimeout(9000);
    },
  },
  {
    id: "unsaved-task", group: "States", title: "My tasks – a new task cannot be saved",
    steps: async (page, ctx) => {
      await ctx.open("#tasks");
      await failSaving(page);
      const field = page.getByRole("combobox", { name: "Add a task" });
      if (!(await field.count())) await button(page, /Add a task|New task/).first().click();
      await field.fill("Rückruf Hafenmeisterin morgen");
      await field.press("Enter");
      await page.waitForTimeout(1500);
    },
  },
  {
    id: "unsaved-capture", group: "States", title: "Quick capture – cannot be saved",
    steps: async (page, ctx) => {
      await ctx.open("#capture");
      const dialog = page.getByRole("dialog").last();
      await dialog.getByRole("textbox").first().fill("Idee für das Hafenfest");
      await failSaving(page);
      await dialog.locator("button.primary").last().click();
      await page.waitForTimeout(1500);
    },
  },
  {
    id: "unsaved-chat", group: "States", title: "Chat – a message cannot be sent",
    steps: async (page, ctx) => {
      await ctx.open(`#chat/${S(ctx).channelId}`);
      await failSaving(page);
      const field = page.locator(".chat-composer textarea, .chat-composer [contenteditable]").first();
      await field.click();
      await page.keyboard.type("Kommt das an?");
      await (ctx.phone ? page.locator(".chat-composer button").last().click() : page.keyboard.press("Enter"));
      await page.waitForTimeout(1500);
    },
  },
  {
    id: "unsaved-share", group: "States", title: "Share dialog – adding a person fails",
    steps: async (page, ctx) => {
      await ctx.open(`#page=${S(ctx).documentId}`);
      await loaded(page);
      await openShare(page, ctx);
      await failSaving(page);
      await page.getByLabel("The person's e-mail address").fill("hafen@example.org");
      await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
      await page.waitForTimeout(1500);
    },
  },
  {
    id: "unsaved-record", group: "States", title: "Record – a changed title cannot be saved",
    steps: async (page, ctx) => {
      await ctx.open(`#page=${S(ctx).databaseId}`);
      await loaded(page);
      await failSaving(page);
      await button(page, /^New (row|record|entry)|^New$/).first().click();
      await page.waitForTimeout(1500);
    },
  },
];

// ------------------------------------------------------------- everything

export const STATE_SCENES: Scene[] = [
  ...VIEWS.map((v) => scene("full", v, "untidy content", { steps: (page, ctx) => show(page, ctx, v, UNTIDY) })),
  // Further down and across: what does not fit shows at the edges.
  scene("full", VIEWS[2], "untidy content, further down", {
    id: "full-document-down",
    steps: async (page, ctx) => {
      await show(page, ctx, VIEWS[2], UNTIDY);
      await page.locator(".ProseMirror pre").first().scrollIntoViewIfNeeded();
    },
  }),
  scene("full", VIEWS[3], "untidy content, one record selected in the middle of 2,000", {
    id: "full-table-end",
    steps: async (page, ctx) => {
      await show(page, ctx, VIEWS[3], UNTIDY);
      // By the wheel over the table, so whatever scrolls there scrolls.
      const { width, height } = page.viewportSize()!;
      await page.mouse.move(width / 2 + 100 * Number(width > 800), height * 0.7);
      await page.mouse.wheel(900, 0);
      for (let i = 0; i < 40; i++) {
        await page.mouse.wheel(0, 4000);
        await page.waitForTimeout(150);
      }
    },
  }),
  ...wants("empty").map((v) => scene("empty", v, "nothing there yet", { session: "none", steps: (page, ctx) => show(page, ctx, v, NOTHING, { action: v.id !== "sidebar" || ctx.phone }) })),
  // Eleven seconds without an answer: what does it say by then?
  ...wants("loading").map((v) => scene("loading", v, "no answer for eleven seconds", {
    realTime: true,
    steps: async (page, ctx) => {
      await arrive(page, ctx, v, async () => void (await page.route(isData, () => {})));
      await page.waitForTimeout(11_000);
    },
  })),
  ...wants("error").map((v) => scene("error", v, "its data does not come (error 500)", {
    realTime: true,
    steps: async (page, ctx) => {
      await arrive(page, ctx, v, async () => void (await failing(page)));
      await page.waitForTimeout(4000);
    },
  })),
  ...saving,
  ...wants("viewer").map((v) => scene("viewer", v, "someone who may only read", { session: "viewer", steps: (page, ctx) => show(page, ctx, v, UNTIDY) })),
  ...wants("locked").filter((v) => v.id !== "record").map((v) => scene("locked", v, "set to read-only", {
    steps: async (page, ctx) => {
      const kind = { document: "document", table: "database", whiteboard: "whiteboard", journal: "journal", dashboard: "dashboard", files: "folder" }[v.id] as "document";
      const pageId = await ctx.fixture({ kind, title: "Schreibgeschützt", ...(kind === "document" ? { html: "<h2>Satzung</h2><p>Beschlossen am 14. Oktober.</p><ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"false\"><p>Unterschreiben</p></li></ul>" } : {}) });
      if (v.id === "journal") await ctx.command({ action: "journal.lock", pageId, pin: "246810" }).then(() => ctx.command({ action: "journal.relock", pageId }));
      else await ctx.command({ action: "page.update", pageId, patch: { locked: true } });
      await ctx.open(`#page=${pageId}`);
      await loaded(page);
    },
  })),
  // Chat is off until the owners switch it on; a link to it still exists.
  { id: "off-chat", group: "States", title: "Chat – switched off in this workspace", session: "none", path: "#chat" },
  { id: "gone-page", group: "States", title: "A page someone has no access to", session: "none", steps: async (_, ctx) => await ctx.open(`#page=${S(ctx).documentId}`) },
  // Long words of the interface itself, over the same untidy content.
  ...LANGUAGES.flatMap(({ id, language, name }) =>
    VIEWS.filter((v) => v.id !== "share" && v.id !== "slides").map((v) => scene(id, v, name, { language, themes: ["light"], steps: (page, ctx) => show(page, ctx, v, UNTIDY) })),
  ),
];
