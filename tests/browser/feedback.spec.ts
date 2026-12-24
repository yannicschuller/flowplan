import { z } from "zod";
import { test, expect, type Browser, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { openSidebarTool } from "./sidebar-tools";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";

// "Feedback" (#846): the "?" at the bottom of the sidebar opens the help
// menu with "Fehler melden", "Idee vorschlagen" and "Im Discord fragen"
// (GitHub's forms prefilled with diagnostic fields only, modules/app-shell/ui/
// help-menu.tsx); phones have them in the "Mehr" sheet, the quick search as
// commands. "Feedback geht an" (Administration → Wartung & Hinweise) sends
// them to a form of the instance – prefilled where it has matching
// properties, with a message for people who may not fill it in – or
// switches them off.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const DISCORD = "https://discord.gg/bCEdB6MPrR";
const NOT_SHARED = "Das Feedback-Formular dieser Instanz ist für dich nicht freigegeben. Wende dich an die Administration.";

type Session = { context: BrowserContext; page: Page; id: string; name: string; email: string };
// A session made directly in the test server's database (not a demo
// account: those never get a form's address).
async function session(browser: Browser, info: TestInfo, groups: string[] = []): Promise<Session> {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex"),
    name = `Feedback ${groups.length ? "Admin" : "Person"} ${uid.slice(0, 6)}`,
    email = `${uid}@example.test`;
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `feedback:${uid}`, name, email, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 600_000);
  db.close();
  const context = await browser.newContext(info.project.name === "mobile" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  return { context, page: await context.newPage(), id: uid, name, email };
}
const addMember = (workspaceId: string, userId: string) => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, userId, "viewer");
  db.close();
};
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}
async function openHelp(page: Page) {
  // A fresh load, so the menu shows what the server says now.
  await page.goto(`${origin}/#home`);
  await page.reload();
  const menu = page.getByRole("menu", { name: "Hilfe" });
  // (Until the page is interactive a click may go unheard.)
  await expect(async () => {
    if (!(await menu.isVisible())) await openSidebarTool(page, "Hilfe & Feedback");
    await expect(menu).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return menu;
}

test("the help menu offers Feedback: three links with diagnostic fields only", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "The row of symbols is the wide layout's.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const me = await session(browser, info);
  try {
    const menu = await openHelp(me.page);
    await expect(menu.getByRole("menuitem")).toHaveText(["Tastenkürzel", "Dokumentation", "Fehler melden", "Idee vorschlagen", "Im Discord fragen", "Über Flowplan"]);
    const feedback = menu.getByRole("group", { name: "Feedback" });
    await expect(feedback.getByRole("menuitem")).toHaveText(["Fehler melden", "Idee vorschlagen", "Im Discord fragen"]);
    const bug = feedback.getByRole("menuitem", { name: "Fehler melden" });
    const idea = feedback.getByRole("menuitem", { name: "Idee vorschlagen" });
    const discord = feedback.getByRole("menuitem", { name: "Im Discord fragen" });
    for (const link of [bug, idea, discord]) {
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener");
    }
    await expect(discord).toHaveAttribute("href", DISCORD);
    const bugUrl = new URL((await bug.getAttribute("href"))!);
    expect(bugUrl.origin + bugUrl.pathname).toBe("https://github.com/anhdd-kuro/knote/issues/new");
    expect([...bugUrl.searchParams.keys()]).toEqual(["template", "diagnostics"]);
    expect(bugUrl.searchParams.get("template")).toBe("bug_report.yml");
    expect(bugUrl.searchParams.get("diagnostics")).toMatch(/^K-Note \S+.* · Frontend: Chrome \d+, (Linux|Windows|macOS) · Page: home page$/);
    const ideaUrl = new URL((await idea.getAttribute("href"))!);
    expect(ideaUrl.searchParams.get("template")).toBe("feature_request.yml");
    expect(ideaUrl.searchParams.get("context")).toMatch(/^K-Note \S+/);
    // Nothing personal, nothing of the instance.
    for (const href of [bugUrl.href, ideaUrl.href]) {
      const text = decodeURIComponent(href);
      for (const bad of [me.name, me.email, me.id, new URL(origin).host, "127.0.0.1"]) expect(text).not.toContain(bad);
    }
    // The shortcuts are the menu's first entry.
    await menu.getByRole("menuitem", { name: "Tastenkürzel" }).click();
    await expect(me.page.getByRole("dialog", { name: "Tastenkürzel" })).toBeVisible();
    await me.page.keyboard.press("Escape");
    // The quick search has them as commands.
    await me.page.locator("aside.sidebar .sidebar-search-nav").getByRole("button", { name: /^Suchen/ }).click();
    await me.page.keyboard.type("Idee vorschlagen");
    await expect(me.page.getByRole("option", { name: /Idee vorschlagen/ })).toBeVisible();
  } finally {
    await me.context.close();
  }
});

test("phones have Feedback in the Mehr sheet", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const me = await session(browser, info);
  try {
    await me.page.goto(`${origin}/#home`);
    await me.page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
    await me.page.locator("aside.sidebar").getByRole("button", { name: "Mehr", exact: true }).tap();
    const sheet = me.page.getByRole("dialog", { name: "Mehr" });
    const part = sheet.getByRole("region", { name: "Feedback" });
    await expect(part.getByRole("link")).toHaveText(["Fehler melden", "Idee vorschlagen", "Im Discord fragen"]);
    await expect(part.getByRole("link", { name: "Fehler melden" })).toHaveAttribute("href", /^https:\/\/github\.com\/anhdd-kuro\/knote\/issues\/new\?template=bug_report\.yml&diagnostics=/);
    await expect(part.getByRole("link", { name: "Im Discord fragen" })).toHaveAttribute("href", DISCORD);
    // The places above stay as they were.
    await expect(sheet.locator(".sidebar-more-list button")).not.toHaveText([/Fehler melden/]);
  } finally {
    await me.context.close();
  }
});

test("a form of the instance: prefilled for members, a message for others, hidden when off", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "The row of symbols is the wide layout's.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const admin = await session(browser, info, ["flowplan-admins"]);
  const member = await session(browser, info);
  const outsider = await session(browser, info);
  try {
    // The administrator's feedback database with its form.
    // (The first visit makes the personal workspace.)
    expect((await admin.page.request.get(`${origin}/`)).ok()).toBe(true);
    const boot = await (await admin.page.request.get("/api/bootstrap")).json();
    const pageId = createdResult(await command(admin.page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Feedback", kind: "database" })).id;
    const read = async () => (await admin.page.request.get(`/api/pages/${pageId}`)).json();
    const d = (await read()).database;
    await command(admin.page, {
      action: "database.update",
      pageId,
      version: d.version,
      fields: [
        { id: "title", name: "Titel", type: "text" },
        { id: "version", name: "Version", type: "text" },
        { id: "browser", name: "Browser", type: "text" },
        { id: "area", name: "Bereich", type: "text" },
      ],
      views: d.views,
    });
    const formView = z.array(z.looseObject({ id: z.string(), type: z.string() })).parse(d.views).find((v) => v.type === "form")!;
    await command(admin.page, { action: "form.update", pageId, enabled: true, internal: true, anonymous: false });
    const token = z.string().parse((await read()).form.token);
    addMember(boot.workspace.id, member.id);

    // Administration → Wartung & Hinweise: the form is offered and chosen.
    await admin.page.goto(`${origin}/#settings/instance/maintenance`);
    const target = admin.page.getByRole("combobox", { name: "Feedback geht an" });
    await expect(target).toHaveValue("github");
    await target.selectOption("form");
    await expect(admin.page.getByRole("combobox", { name: "Formular", exact: true })).toHaveValue(`${pageId}:${formView.id}`);

    // A member: the two entries open the form, no Discord.
    const menu = await openHelp(member.page);
    const feedback = menu.getByRole("group", { name: "Feedback" });
    await expect(feedback.getByRole("menuitem")).toHaveText(["Fehler melden", "Idee vorschlagen"]);
    const bug = feedback.getByRole("menuitem", { name: "Fehler melden" });
    await expect(bug).toHaveAttribute("href", new RegExp(`^/forms/${token}\\?feedback=bug&version=`));
    await expect(bug).not.toHaveAttribute("target", /.+/);
    await expect(feedback.getByRole("menuitem", { name: "Idee vorschlagen" })).toHaveAttribute("href", new RegExp(`^/forms/${token}\\?feedback=idea`));
    await bug.click();
    await expect(member.page).toHaveURL(new RegExp(`/forms/${token}\\?feedback=bug`));
    await expect(member.page.getByRole("textbox", { name: "Version" })).toHaveValue(/^\d+\.\d+/);
    await expect(member.page.getByRole("textbox", { name: "Browser" })).toHaveValue(/^Chrome \d+/);
    await expect(member.page.getByRole("textbox", { name: "Bereich" })).toHaveValue("home page");
    await expect(member.page.getByRole("textbox", { name: "Titel" })).toHaveValue("");

    // Not a member of the form's workspace: a message, not a 404.
    const other = await openHelp(outsider.page);
    await other.getByRole("group", { name: "Feedback" }).getByRole("menuitem", { name: "Fehler melden" }).click();
    await expect(outsider.page.getByText(NOT_SHARED)).toBeVisible();
    await expect(outsider.page).toHaveURL(/#home$/);

    // The form switched off: the entries are gone, the administration says why.
    await command(admin.page, { action: "form.update", pageId, enabled: false });
    await admin.page.reload();
    await expect(admin.page.getByText("Das gewählte Formular ist nicht mehr aktiviert.")).toBeVisible();
    const gone = await openHelp(member.page);
    await expect(gone.getByRole("group", { name: "Feedback" })).toHaveCount(0);
    await command(admin.page, { action: "form.update", pageId, enabled: true });

    // Off: no entries, in the menu and in the quick search.
    await command(admin.page, { action: "admin.settings", settings: { feedback: "off" } });
    const off = await openHelp(member.page);
    await expect(off.getByRole("menuitem")).toHaveText(["Tastenkürzel", "Dokumentation", "Über Flowplan"]);
    await member.page.keyboard.press("Escape");
    await member.page.locator("aside.sidebar .sidebar-search-nav").getByRole("button", { name: /^Suchen/ }).click();
    await member.page.keyboard.type("Fehler melden");
    await expect(member.page.getByRole("option", { name: /Fehler melden/ })).toHaveCount(0);
    // Settings → Über Flowplan keeps the project's links.
    await member.page.keyboard.press("Escape");
    await member.page.goto(`${origin}/#settings/about`);
    await member.page.reload();
    await expect(member.page.getByRole("link", { name: /Fehler melden/ })).toHaveAttribute("href", "https://github.com/anhdd-kuro/knote/issues");
  } finally {
    await Promise.allSettled([command(admin.page, { action: "admin.settings", settings: { feedback: "github" } })]);
    await Promise.all([admin.context.close(), member.context.close(), outsider.context.close()]);
  }
});
