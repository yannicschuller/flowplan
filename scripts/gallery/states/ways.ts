// Five complete ways through the app, a picture per step (npm run gallery --
// --set ways): the first shared page of a new account, an import that
// becomes a database, a task from its creation to its end, a guest, and
// writing without a connection. Each on a phone and a computer, in real time
// (saving, reminders and coming back online wait for it). Only on request –
// see .github/workflows/interface-check.yml.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ZipFile } from "yazl";
// @ts-ignore – plain JavaScript module
import { ACCOUNT, seedAccount } from "../../production-server.mjs";
import { commandFor } from "../seed";
import type { Ids, Scene, SceneContext, Seeded } from "../types";
import { PASSWORD } from "./seed";

export async function seedWays(api: APIRequestContext, origin: string, { dataDir }: { fresh: boolean; dataDir?: string }): Promise<Seeded> {
  if (!dataDir) throw new Error("--set ways starts its own server (no --url)");
  const base = await seedAccount(api, origin, ACCOUNT, { language: "en" });
  const command = commandFor(api, origin);
  // As an instance is after its setup: sign-up open, new accounts start calm.
  await command({ action: "admin.settings", settings: { allowSignup: true } });
  const { id: sandboxId } = await command({ action: "page.create", workspaceId: base.workspaceId, spaceId: base.spaceId, kind: "document", title: "Sandbox" });
  const sqlite = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  const id = randomUUID();
  const colleague = randomBytes(32).toString("hex");
  try {
    sqlite.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout = 15000");
    sqlite.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(id, `ways:${id}`, "Jonas Weber", "jonas@example.test", Date.now());
    sqlite.prepare("INSERT INTO members VALUES(?,?,?)").run(base.workspaceId, id, "editor");
    sqlite.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(colleague).digest("hex"), id, "[]", Date.now() + 6 * 3_600_000);
  } finally {
    sqlite.close();
  }
  return { ids: { ...base, sandboxId } as Ids, sessions: { colleague } };
}

const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });
const LONG_WAIT = { timeout: 30_000 };

async function signUp(page: Page, ctx: SceneContext, name: string) {
  const email = `${name.split(" ")[0].toLowerCase()}-${ctx.variant.id}@example.test`;
  const response = await page.request.post(`${ctx.origin}/api/auth/register`, { headers: { origin: ctx.origin }, data: { name, email, password: PASSWORD } });
  if (!response.ok()) throw new Error(`register: ${response.status()}`);
  await page.request.post(`${ctx.origin}/api/command`, { headers: { origin: ctx.origin }, data: { action: "profile.onboarded" } });
}
// `shot`: a way that opens it twice takes the menu's picture once.
async function share(page: Page, ctx: SceneContext, shot = true) {
  if (!ctx.phone) return await page.locator(".topbar .share-button").first().click();
  await button(page, "Page actions").click();
  if (shot) await ctx.shot("phone-page-menu", "where a phone has “Share”");
  const menu = page.getByRole("menu").last();
  const entry = menu.getByRole("menuitem", { name: "Share", exact: true });
  if (!(await entry.count())) await menu.getByRole("menuitem", { name: "More …", exact: true }).click();
  await entry.click();
}
function notionZip(): Promise<Buffer> {
  const root = "tests/fixtures/import/notion-html";
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
  const zip = new ZipFile();
  for (const path of files(root)) zip.addBuffer(readFileSync(path), relative(root, path));
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
const way = (id: string, title: string, steps: NonNullable<Scene["steps"]>, more: Partial<Scene> = {}): Scene => ({ id: `way-${id}`, group: "Ways", title, realTime: true, themes: ["light"], timeout: 300_000, steps, ...more });

export const WAY_SCENES: Scene[] = [
  way("first-page", "From a new account to the first shared page", async (page, ctx) => {
    await ctx.open("/");
    await ctx.shot("01-start", "the address opened for the first time");
    await button(page, "Create account").first().click();
    await page.getByLabel("Name").fill("Nora Umzug");
    await page.getByLabel("E-mail address").fill(`nora-${ctx.variant.id}@example.test`);
    await page.locator("input[name=password]").fill(PASSWORD);
    await ctx.shot("02-account", "the account filled in");
    await button(page, "Create account").last().click();
    const intro = dialog(page, "Welcome to Flowplan");
    await intro.waitFor({ timeout: 60_000 });
    await ctx.shot("03-welcome", "the introduction, first step");
    await button(intro, "Continue").click();
    await ctx.shot("04-source", "where from");
    await intro.getByRole("radio", { name: /fresh|new/i }).first().check().catch(() => {});
    await button(intro, "Continue").click();
    await ctx.shot("05-purpose", "what for");
    await intro.getByRole("radio", { name: "Personal" }).check().catch(() => {});
    await button(intro, /Continue/).last().click();
    await intro.getByRole("heading", { name: "All set!" }).waitFor(LONG_WAIT);
    await ctx.shot("06-all-set", "all set");
    await button(intro, "Let's go").click();
    await intro.waitFor({ state: "hidden" });
    await page.waitForTimeout(4000);
    await ctx.shot("07-home", "the start page after it");
    if (ctx.phone) {
      await page.locator(".mobile-tab-bar").getByRole("button", { name: "Open navigation", exact: true }).click();
      await page.locator(".nav-open .sidebar").waitFor();
      await page.waitForTimeout(500);
      await ctx.shot("07b-drawer", "the navigation with getting started");
    }
    await page.locator(".getting-started").getByRole("button", { name: "Write a first page" }).click();
    const create = dialog(page, "New page");
    await create.waitFor();
    await ctx.shot("08-new-page", "new page");
    await create.getByRole("textbox", { name: "Name" }).fill("Packing list for the island");
    await button(create, "Create page").click();
    await create.waitFor({ state: "hidden" });
    await page.locator(".ProseMirror").first().waitFor(LONG_WAIT);
    await page.waitForTimeout(1500);
    await ctx.shot("09-page", "the new page, empty");
    await page.locator(".ProseMirror").first().click();
    await page.keyboard.type("Tent, stove, rain jackets.");
    await page.waitForTimeout(300);
    await ctx.shot("10-written", "right after writing: is it saved?");
    await page.waitForTimeout(3000);
    await share(page, ctx);
    const sheet = dialog(page, "Share page");
    await sheet.waitFor();
    await ctx.shot("11-share", "share");
    await sheet.getByRole("tab", { name: /Links/ }).click();
    await ctx.shot("12-links", "share: links");
    await button(sheet, /New link/).first().click();
    await ctx.shot("13-new-link", "share: the new link's form");
    await sheet.getByLabel("Link name").fill("Family");
    const [response] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/command") && /share\.create/.test(r.request().postData() ?? "")), button(sheet, "Create link").click()]);
    const { token } = (await response.json()) as { token: string };
    await page.waitForTimeout(800);
    await ctx.shot("14-link-made", "share: the link is there");
    const visitor = await ctx.person();
    await visitor.goto(`${ctx.origin}/share/${token}`);
    await visitor.getByText("Tent, stove").first().waitFor(LONG_WAIT);
    await ctx.shot("15-visitor", "what the family sees", visitor);
  }, { signedOut: true }),

  way("import", "From a Notion export to a database that works", async (page, ctx) => {
    await signUp(page, ctx, "Ines Import");
    await ctx.open("#home");
    await page.waitForTimeout(3500);
    await ctx.shot("01-home", "a new account: where is the import?");
    await ctx.open("#settings/data");
    await ctx.shot("02-settings", "Settings → Import & Export");
    await button(page, "Import …").click();
    const wizard = dialog(page, "Import");
    await wizard.waitFor();
    await ctx.shot("03-wizard", "the assistant");
    await wizard.getByLabel("File to import").setInputFiles({ name: "Export-7f3a.zip", mimeType: "application/zip", buffer: await notionZip() });
    await wizard.getByRole("region", { name: "Preview of the import" }).waitFor(LONG_WAIT);
    await ctx.shot("04-recognised", "the file recognised");
    await button(wizard, "Import now").click();
    await page.waitForTimeout(250);
    await ctx.shot("05-running", "while it runs");
    await button(wizard, "Done").waitFor({ timeout: 60_000 });
    await ctx.shot("06-finished", "finished");
    await button(wizard, "Done").click();
    await page.waitForTimeout(1500);
    await ctx.shot("07-after", "after “Done”: where are my things?");
    const boot = await (await page.request.get(`${ctx.origin}/api/bootstrap`)).json();
    const database = (boot.pages as { id: string; kind: string; title: string }[]).find((p) => p.kind === "database" && /Aufgaben/.test(p.title));
    if (!database) throw new Error(`No database came in: ${boot.pages.map((p: { title: string }) => p.title).join(", ")}`);
    await ctx.open(`#page=${database.id}`);
    await page.waitForTimeout(1500);
    await ctx.shot("08-database", "the imported database");
    await button(page, "Add view").first().click();
    await page.waitForTimeout(600);
    await ctx.shot("09-add-view", "adding a board");
    await page.locator(".view-type-card").filter({ hasText: /^Board/ }).first().click();
    await button(page, "Create view").click();
    await page.waitForTimeout(2000);
    await ctx.shot("10-board", "the board");
  }, { signedOut: true }),

  way("task", "A task: made, given away, reminded of, done", async (page, ctx) => {
    await ctx.open("#tasks");
    await ctx.shot("01-tasks", "My tasks");
    const field = page.getByRole("combobox", { name: "Add a task" });
    if (!(await field.isVisible().catch(() => false))) {
      await page.locator(".mobile-tab-bar button, .my-tasks button").filter({ hasText: /new|add|\+/i }).first().click();
      await ctx.shot("01b-phone-new", "where a phone adds a task");
    }
    // Due in two minutes, with a reminder ("!").
    const due = await page.evaluate(() => {
      const d = new Date(Date.now() + 130_000);
      return { at: d.getTime() - (d.getTime() % 60_000), text: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` };
    });
    const mine = `Order the tent ${ctx.variant.device}`;
    await field.fill(`${mine} today ${due.text} !`);
    await page.waitForTimeout(400);
    await ctx.shot("02-typed", "typed with a date and “!”");
    await field.press("Enter");
    const row = (scope: Page, text: string) => scope.locator(".my-tasks-group li", { hasText: text }).first();
    await row(page, mine).waitFor(LONG_WAIT);
    await ctx.shot("03-added", "added");
    const theirs = `Call the harbour ${ctx.variant.device}`;
    await field.fill(`${theirs} tomorrow`);
    await field.press("Enter");
    await row(page, theirs).waitFor(LONG_WAIT);
    // No button for it in the row: the context menu (a long press on phones).
    const more = page.getByRole("menuitem", { name: "Assign …" });
    if (ctx.variant.device === "phone") {
      // Disabled (no focus) while the new task is still being saved.
      await row(page, theirs).locator('input[type="checkbox"]:enabled').press("Shift+F10");
    } else await row(page, theirs).locator(".my-task-text").click({ button: "right" });
    await page.waitForTimeout(400);
    await ctx.shot("04-menu", "the task's menu");
    // By key: on a phone the bottom sheet still slides under a tap.
    await more.press("Enter");
    const assign = dialog(page, /^Assign/);
    await assign.getByRole("combobox").waitFor(LONG_WAIT);
    await ctx.shot("05-assign", "assign");
    await assign.getByRole("combobox").fill("Jonas");
    await page.waitForTimeout(500);
    await ctx.shot("06-assign-found", "the colleague looked for");
    // A task on the private page: listed, but he cannot be chosen there.
    const option = page.getByRole("option", { name: /Jonas Weber/, disabled: false }).first();
    if (await option.isVisible()) {
      await option.click();
      await button(assign, "Assign").click();
      await page.waitForTimeout(800);
      await ctx.shot("07-assigned", "assigned: did it work?");
      const colleague = await ctx.person("colleague");
      await colleague.goto(`${ctx.origin}/#inbox`);
      await colleague.locator(".sidebar").first().waitFor({ state: "attached" });
      await colleague.waitForTimeout(2500);
      await ctx.shot("08-colleague-inbox", "the colleague's inbox", colleague);
      await colleague.evaluate(() => (location.hash = "tasks"));
      await colleague.waitForTimeout(2500);
      await ctx.shot("09-colleague-tasks", "the colleague's tasks", colleague);
    } else await page.keyboard.press("Escape").then(() => page.keyboard.press("Escape"));
    await ctx.open("#home");
    await page.waitForTimeout(Math.max(0, due.at - Date.now()) + 75_000);
    await ctx.shot("10-reminder", "a minute after the reminder was due, on the start page");
    await page.evaluate(() => (location.hash = "inbox"));
    await page.waitForTimeout(1500);
    await ctx.shot("11-reminder-inbox", "the reminder in the inbox");
    await page.evaluate(() => (location.hash = "tasks"));
    await row(page, mine).waitFor(LONG_WAIT);
    await row(page, mine).getByRole("checkbox").click();
    await page.waitForTimeout(500);
    await ctx.shot("12-done", "ticked off");
  }),

  way("guest", "A guest: invited to one page and opening it", async (page, ctx) => {
    const pageId = await ctx.fixture({ title: `Harbour festival ${ctx.variant.device}`, html: "<h2>Stalls</h2><p>Fish rolls, face painting, raffle.</p>" });
    await ctx.open(`#page=${pageId}`);
    await share(page, ctx);
    const sheet = dialog(page, "Share page");
    await sheet.waitFor();
    await sheet.getByLabel("The person's e-mail address").fill(`lena-${ctx.variant.id}@example.test`);
    await ctx.shot("01-address", "an address without an account");
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/command") && /page\.share"/.test(r.request().postData() ?? "")),
      sheet.getByRole("button", { name: "Add", exact: true }).click(),
    ]);
    await page.waitForTimeout(800);
    await ctx.shot("02-invited", "invited: what now?");
    const { pending } = (await response.json()) as { pending: { email: string; inviteToken?: string }[] };
    const copy = button(sheet, /^Copy invitation link for lena/).first();
    await copy.click();
    await page.waitForTimeout(400);
    await ctx.shot("03-copied", "the invitation link copied");
    const token = pending.find((p) => p.email.startsWith("lena"))?.inviteToken;
    const guest = await ctx.person();
    await guest.goto(`${ctx.origin}/?invite=${token}`);
    await guest.waitForTimeout(2500);
    await ctx.shot("04-guest-link", "the guest opens the link", guest);
    const create = button(guest, "Create account");
    if (!(await guest.getByLabel("Name").isVisible().catch(() => false))) await create.first().click();
    await guest.getByLabel("Name").fill("Lena Gast");
    const mail = guest.getByLabel("E-mail address");
    if (!(await mail.inputValue())) await mail.fill(`lena-${ctx.variant.id}@example.test`);
    await guest.locator("input[name=password]").fill(PASSWORD);
    await ctx.shot("05-guest-account", "the guest's account", guest);
    await create.last().click();
    await guest.locator(".sidebar, [role=dialog]").first().waitFor({ state: "attached", timeout: 60_000 });
    await guest.waitForTimeout(4000);
    await ctx.shot("06-guest-arrived", "signed up: is the page there?", guest);
    const intro = dialog(guest, "Welcome to Flowplan");
    // Not any more since the invitation leads straight to the page.
    if (await intro.isVisible()) {
      await button(intro, /Skip introduction/).click();
      await guest.waitForTimeout(1000);
      await ctx.shot("07-guest-skipped", "the introduction skipped", guest);
      const sure = guest.getByRole("alertdialog");
      if (await sure.isVisible()) await sure.getByRole("button").last().click();
      await guest.waitForTimeout(1500);
      await ctx.shot("08-guest-home", "where the guest lands", guest);
    }
    await guest.goto(`${ctx.origin}/#page=${pageId}`);
    await guest.getByText("Fish rolls").first().waitFor(LONG_WAIT);
    await ctx.shot("09-guest-page", "the shared page", guest);
    await ctx.open(`#page=${pageId}`);
    await share(page, ctx, false).catch(() => {});
    await page.waitForTimeout(1000);
    await ctx.shot("10-owner", "the owner looks again: has the guest come?");
  }),

  way("offline", "Writing without a connection and coming back", async (page, ctx) => {
    const pageId = await ctx.fixture({ title: `Field notes ${ctx.variant.device}`, html: "<p>Station 7, low tide.</p>" });
    await ctx.open(`#page=${pageId}`);
    await page.locator(".ProseMirror").first().waitFor(LONG_WAIT);
    await page.waitForTimeout(6000);
    await ctx.shot("01-online", "online");
    await page.context().setOffline(true);
    await page.locator(".ProseMirror p").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Water 11 degrees, wind from the west.");
    await page.waitForTimeout(1500);
    await ctx.shot("02-written", "offline, right after writing");
    await page.waitForTimeout(12_000);
    await ctx.shot("03-offline", "offline, a while later");
    const icon = page.locator(".offline-status-button").first();
    if (await icon.isVisible()) {
      await icon.click();
      await page.waitForTimeout(400);
      await ctx.shot("04-explained", "the icon tapped");
      await page.keyboard.press("Escape");
    }
    await page.evaluate((id) => (location.hash = `page=${id}`), ctx.ids.documentId);
    await page.waitForTimeout(4000);
    await ctx.shot("05-other-page", "another page, not opened before");
    await page.evaluate((id) => (location.hash = `page=${id}`), pageId);
    await page.waitForTimeout(2500);
    await ctx.shot("06-back-on-page", "back on the page: is the sentence still there?");
    await page.context().setOffline(false);
    await page.waitForTimeout(1500);
    await ctx.shot("07-online-again", "just online again");
    await page.waitForTimeout(8000);
    await ctx.shot("08-synced", "ten seconds later: has it arrived?");
    const { html } = await (await ctx.api.get(`/api/pages/${pageId}`)).json();
    if (!/11 degrees/.test(html)) throw new Error("The sentence written offline is not on the server");
  }),
];
