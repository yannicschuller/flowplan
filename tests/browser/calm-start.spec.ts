import { test, expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { openShare } from "./page-top-bar";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { CALM_START_HIDDEN } from "../../lib/feature-modules";

// The calm start of a new account. The test server's default shows every
// feature (tests/browser/global-setup.ts), so these accounts get the calm
// list themselves; that new accounts get it by default, and existing ones
// keep what they see, is tests/calm-start.test.ts.
//
//   1. The introduction has four steps; the purpose adds its blocks on
//      "Weiter", changing it takes exactly those away again, nothing else
//      is ever hidden. "Neue Seite" follows and leads to the others.
//   2. Skipped: the calm start stays. The quick search finds a hidden
//      feature by name and switches it on; on a phone no app sheet and no
//      offline card in the first session.
//   3. An administrator: five steps, who may create an account, no assistant.
//   4. A page opened from the search comes into view in the sidebar tree.
//   5. Sharing with an unknown address without e-mail: says so and copies
//      the invitation's link.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;
const isMobile = (info: TestInfo) => info.project.name === "mobile";

function account(name: string, options: { fresh?: boolean; groups?: string[] } = {}) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID();
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified,modules) VALUES(?,?,?,?,?,1,?)").run(
    uid,
    `calm:${uid}`,
    name,
    `${uid}@example.test`,
    options.fresh ? null : Date.now(),
    JSON.stringify(CALM_START_HIDDEN),
  );
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(options.groups ?? []), Date.now() + 900_000);
  db.close();
  return token;
}
async function signedIn(browser: Browser, token: string, info: TestInfo) {
  const context = await browser.newContext({
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    // A device that was never asked anything.
    storageState: { cookies: [], origins: [] },
    ...(isMobile(info) ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } }),
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { context, page, errors };
}
const bootOf = async (page: Page) => (await page.request.get(`${origin}/api/bootstrap`)).json();
const hiddenOf = async (page: Page) => [...((await bootOf(page)).modules.hidden as string[])].sort();
const command = async (page: Page, data: Record<string, unknown>) => {
  const response = await page.request.post(`${origin}/api/command`, { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
};
const calm = [...CALM_START_HIDDEN].sort();
const without = (...ids: string[]) => calm.filter((m) => !ids.includes(m));

test("four steps; the purpose adds its blocks and changing it takes them back", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const { context, page, errors } = await signedIn(browser, account("Lea Neu", { fresh: true }), info);
  try {
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
    await expect(intro.getByRole("heading", { name: "Hallo Lea!" })).toBeVisible({ timeout: LOAD });
    await expect(intro.getByRole("list", { name: "Schritte" }).getByRole("listitem")).toHaveCount(4);
    const on = () => intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await on();
    await expect(intro.getByRole("heading", { name: "Woher kommst du?" })).toBeFocused();
    await on();
    const heading = intro.getByRole("heading", { name: "Wofür nutzt du Flowplan vor allem?" });
    await expect(heading).toBeFocused();
    const study = intro.getByRole("radio", { name: "Studium & Schreiben" });
    await expect(study).toHaveAccessibleDescription(/Dazu: Notizbücher & Handschrift, PDF-Anmerkungen, Lernkarten\./);
    await study.check();
    expect(await hiddenOf(page), "nothing is saved before going on").toEqual(calm);
    await on();
    await expect(intro.getByRole("heading", { name: "Alles bereit!" })).toBeVisible();
    await expect.poll(() => hiddenOf(page)).toEqual(without("notebooks", "pdf", "flashcards"));
    await intro.getByRole("button", { name: "Zurück" }).click();
    await intro.getByRole("radio", { name: "Team & Wissen" }).check();
    await on();
    await expect.poll(() => hiddenOf(page)).toEqual(without("meetings", "forms"));
    await intro.getByRole("button", { name: "Los geht's" }).click();
    await expect(intro).toBeHidden();
    // "Neue Seite": the everyday kinds, and the way to the others.
    if (isMobile(info)) await page.locator(".mobile-tab-bar").getByRole("button", { name: "Neue Seite" }).tap();
    else await page.getByRole("button", { name: /Neue Seite/ }).first().click();
    const dialog = page.getByRole("dialog", { name: "Neue Seite", exact: true });
    await expect(dialog.getByRole("radio", { name: "Whiteboard" })).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Notizbuch" })).toHaveCount(0);
    await dialog.getByRole("link", { name: "Weitere Funktionen …" }).click();
    await expect(page.locator("#modules").getByRole("switch", { name: "Workflows", exact: true })).not.toBeChecked({ timeout: LOAD });
    // Hiding one's own block again: no question, nothing red.
    await page.locator("#modules").getByRole("switch", { name: "Whiteboards", exact: true }).click();
    await expect.poll(() => hiddenOf(page)).toContain("whiteboards");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("skipped: the calm start stays, the search switches a hidden feature on, nothing asks in the first session", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const { context, page, errors } = await signedIn(browser, account("Max Eilig", { fresh: true }), info);
  try {
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
    await expect(intro.getByRole("heading", { name: "Hallo Max!" })).toBeVisible({ timeout: LOAD });
    await intro.getByRole("button", { name: "Einführung überspringen" }).click();
    await expect(intro).toBeHidden();
    expect(await hiddenOf(page)).toEqual(calm);
    // The app sheet comes 1.5 s, the offline card 3 s after loading.
    await page.waitForTimeout(3500);
    await expect(page.getByRole("dialog", { name: "Flowplan gibt es auch als App" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Auf diesem Gerät auch offline arbeiten?" })).toHaveCount(0);
    if (!isMobile(info)) {
      // Not beside "Erste Schritte", which has an entry for it.
      await expect(page.getByRole("region", { name: "Erste Schritte" })).toBeVisible();
      await expect(page.getByRole("complementary", { name: "App installieren" })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Sammlungen" })).toHaveCount(0);
    }
    // On phones as well.
    await page.keyboard.press("ControlOrMeta+k");
    const search = page.getByRole("dialog", { name: "Schnellsuche", exact: true });
    await search.getByLabel("Suchen oder Befehl").fill("karteikarten");
    await search.getByText("„Lernkarten“ einschalten").click();
    await expect(page.getByText("„Lernkarten“ ist eingeschaltet.")).toBeVisible();
    await expect.poll(() => hiddenOf(page)).toEqual(without("flashcards"));
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("a new administrator: who may create an account, nothing twice, no assistant in the way", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const { context, page, errors } = await signedIn(browser, account("Ada Admin", { fresh: true, groups: ["flowplan-admins"] }), info);
  try {
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
    await expect(intro.getByRole("heading", { name: "Hallo Ada!" })).toBeVisible({ timeout: LOAD });
    await expect(intro.getByRole("list", { name: "Schritte" }).getByRole("listitem")).toHaveCount(5);
    const on = () => intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await on();
    await expect(intro.getByRole("heading", { name: "Instanz einrichten" })).toBeFocused();
    const who = intro.getByRole("radiogroup", { name: "Wer darf ein Konto erstellen?" });
    await expect(who.getByRole("radio")).toHaveCount(2);
    // Only what is red, without links that would end the introduction.
    for (const light of await intro.locator(".onboarding-setup li").all()) await expect(light).toHaveAttribute("data-light", "red");
    await expect(intro.locator(".onboarding-setup a")).toHaveCount(0);
    for (const next of ["Woher kommst du?", "Wofür nutzt du Flowplan vor allem?", "Alles bereit!"]) {
      await on();
      await expect(intro.getByRole("heading", { name: next })).toBeFocused();
    }
    await intro.getByRole("button", { name: "Los geht's" }).click();
    await expect(intro).toBeHidden();
    // Later, from the search: the whole overview on one screen.
    if (!isMobile(info)) {
      await page.keyboard.press("ControlOrMeta+k");
      const search = page.getByRole("dialog", { name: "Schnellsuche", exact: true });
      await search.getByLabel("Suchen oder Befehl").fill(">Instanz einrichten");
      await search.getByLabel("Suchen oder Befehl").press("Enter");
      const setup = page.getByRole("dialog", { name: "Instanz einrichten" });
      // The dialog itself, not the X.
      await expect(setup).toBeFocused();
      await expect(setup.locator(".onboarding-setup li")).toHaveCount(5);
      await expect(setup.getByRole("link", { name: /^E-Mail-Versand: / })).toHaveAttribute("href", "#settings/instance/mail");
      await expect(setup.getByRole("button", { name: "Assistent öffnen" })).toBeVisible();
      await setup.getByRole("button", { name: "Fertig" }).click();
      await expect(setup).toBeHidden();
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("the page opened comes into view in the sidebar; one already visible does not move the list", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(isMobile(info), "The phone's drawer is closed while a page opens.");
  test.setTimeout(120_000);
  const { context, page, errors } = await signedIn(browser, account("Tara Baum"), info);
  try {
    // The first page load gives a new account its workspace.
    await page.request.get(`${origin}/`);
    const boot = await bootOf(page);
    const ids: string[] = [];
    for (let i = 0; i < 40; i++)
      ids.push((await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Zeile ${String(i).padStart(2, "0")}` })).id);
    await page.goto(`${origin}/#page=${ids[0]}`);
    const row = (i: number) => page.locator(`.page-nav[data-page-id="${ids[i]}"]`);
    await expect(row(39)).toBeAttached({ timeout: LOAD });
    await expect(row(39)).not.toBeInViewport();
    // The server already draws the list: an address changed before the page has
    // started is lost.
    await page.waitForFunction(() => ((window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? 0) > 0, undefined, { timeout: LOAD });
    const open = async (i: number) => {
      await page.evaluate((id) => (location.hash = `page=${id}`), ids[i]);
      await expect(row(i)).toHaveClass(/selected/);
    };
    await open(39);
    await expect(row(39)).toBeInViewport({ ratio: 1 });
    const list = page.locator(".sidebar-scroll");
    const top = await list.evaluate((el) => el.scrollTop);
    expect(top).toBeGreaterThan(0);
    await open(38);
    await page.waitForTimeout(300);
    expect(await list.evaluate((el) => el.scrollTop)).toBe(top);
    // Somebody scrolling the list keeps their place.
    await list.hover();
    await page.mouse.wheel(0, -4000);
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
    await page.mouse.wheel(0, -10);
    await open(37);
    await page.waitForTimeout(300);
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("sharing with an unknown address without e-mail says so and offers the link", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const { context, page, errors } = await signedIn(browser, account("Tom Teilt"), info);
  try {
    // The first page load gives a new account its workspace.
    await page.request.get(`${origin}/`);
    const boot = await bootOf(page);
    test.skip(!!boot.instance?.mail, "This server sends e-mail.");
    const created = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Reiseplan" });
    await page.goto(`${origin}/#page=${created.id}`);
    await expect(page.locator(".tiptap")).toBeVisible({ timeout: LOAD });
    await openShare(page);
    const dialog = page.getByRole("dialog", { name: "Seite teilen" });
    await dialog.getByLabel("E-Mail-Adresse der Person").fill("neu@example.test");
    await dialog.getByRole("button", { name: "Hinzufügen" }).click();
    await expect(dialog.locator(".page-people [role=status]")).toContainText("Diese Instanz verschickt keine E-Mails");
    const pending = dialog.locator(".page-people li").filter({ hasText: "neu@example.test" });
    await pending.getByRole("button", { name: "Einladungslink für neu@example.test kopieren" }).click();
    await expect(pending.locator('[data-confirm="done"]').or(page.locator(".copy-by-hand"))).toBeVisible();
    // The link stays there for later.
    const shares = await (await page.request.get(`${origin}/api/pages/${created.id}/shares`)).json();
    expect(shares.pending[0].inviteToken).toMatch(/^[\w-]{20,}$/);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
