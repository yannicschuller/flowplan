import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { animationsDone } from "./frame-signals";

// #532: one settings screen with one sidebar. The start page (#settings)
// shows "Konto & Sicherheit", "Dein Setup", the person's storage and AI as
// rings and "Arbeitsbereich auf einen Blick" (#832); admins also see a
// compact card of the instance's state that leads to "Instanz auf einen
// Blick" (#settings/instance, the sidebar's "Übersicht" under "Instanz")
// with live tiles that lead into the instance's sections
// (#settings/instance/<id>). The administration's old addresses
// (#admin/…) lead there without a history step of their own; for everyone
// else the instance's sections do not exist. On phones the start page
// stacks, the list of every section follows it and a section opens full
// screen with "← Einstellungen".
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page, admin: boolean) {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `settings-start:${uid}`, admin ? "Ada Admin" : "Max Member", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(admin ? ["flowplan-admins"] : []), Date.now() + 600_000);
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
}
// A fresh load of an address (a hash change alone would not reload).
async function open(page: Page, hash: string) {
  await page.goto("about:blank");
  await page.goto(`${origin}/${hash}`);
}
const nav = (page: Page) => page.getByRole("navigation", { name: "Bereiche der Einstellungen" });
// Where settings start: on wide screens the dialog's "Übersicht" item, on
// phones #settings (the search, the list and the level; the cards behind "Übersicht").
const startHash = (info: { project: { name: string } }) => (info.project.name === "mobile" ? "#settings" : "#settings/overview");

test.beforeEach(() => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
});

test("a member: the start page's tiles, no instance anywhere", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await signIn(page, false);
  await open(page, startHash(info));
  if (phone) await expect(page.getByRole("heading", { name: "Einstellungen", level: 1 })).toBeVisible({ timeout: 30_000 });
  else await expect(page.locator(".sv-start")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("radiogroup", { name: "Einstellungsstufe" })).toBeVisible();
  // Phones: the cards are the list's first entry, "Übersicht".
  if (phone) {
    await expect(page.locator(".sv-start-usage")).toBeHidden();
    await nav(page).getByRole("link", { name: "Übersicht" }).tap();
    await expect(page.getByRole("heading", { name: "Übersicht", level: 1 })).toBeVisible();
  }
  // Storage as a ring with its words; the setup card leads into its sections.
  const usage = page.locator(".sv-start-usage");
  await expect(usage.getByRole("img", { name: /^Speicher: / })).toBeVisible();
  await expect(usage.getByRole("link", { name: /^Speicher/ })).toHaveAttribute("href", "#settings/usage/storage");
  const setup = page.locator(".sv-start-setup");
  await expect(setup.getByRole("link", { name: /^Design/ })).toHaveAttribute("href", "#settings/appearance");
  await expect(setup.getByRole("link", { name: /^Benachrichtigungen/ })).toHaveAttribute("href", "#settings/notifications");
  await expect(setup.getByRole("link", { name: /^Dieses Gerät/ })).toHaveAttribute("href", "#settings/devices");
  // Konto & Sicherheit (#832): the address and the kind of account, the
  // sign-in methods; the security check only from "Normal" on.
  const account = page.locator(".sv-start-account");
  await expect(account.getByRole("heading", { name: "Konto & Sicherheit" })).toBeVisible();
  await expect(account.getByRole("link", { name: /@example\.test/ })).toHaveAttribute("href", "#settings/account");
  await expect(account.getByRole("link", { name: /^Anmeldung & Geräte/ })).toHaveAttribute("href", "#settings/account/sessions");
  const check = account.getByRole("link", { name: /^Sicherheitscheck/ });
  const level = async (name: string) => {
    if (phone) await open(page, "#settings");
    await page.getByRole("radiogroup", { name: "Einstellungsstufe" }).locator("label", { hasText: name }).click();
    await expect(page.getByRole("radiogroup", { name: "Einstellungsstufe" }).getByRole("radio", { name })).toBeChecked();
    // Saved before the address loads afresh.
    await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).settingsLevel.level).toBe(name === "Normal" ? "normal" : "beginner");
    if (phone) await open(page, "#settings/overview");
    await expect(account).toBeVisible({ timeout: 30_000 });
  };
  await level("Einsteiger");
  await expect(check).toHaveCount(0);
  await level("Normal");
  await expect(check).toHaveAttribute("href", "#settings/security");
  // Arbeitsbereich auf einen Blick (#832): one tile per section.
  const workspace = page.getByRole("region", { name: "Arbeitsbereich auf einen Blick" });
  for (const [id, href] of Object.entries({ workspace: "#settings/workspace", members: "#settings/members", spaces: "#settings/spaces", data: "#settings/data" }))
    await expect(workspace.locator(`.sv-start-tile[data-tile="${id}"]`)).toHaveAttribute("href", href);
  await expect(workspace.locator('[data-tile="workspace"]')).toContainText(/Deine Rolle in „.+“/);
  await expect(workspace.locator('[data-tile="members"]')).toContainText(/\d+/);
  // No instance: neither on the start page nor in the sidebar.
  await expect(page.getByRole("heading", { name: "Instanz auf einen Blick" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Zur Instanz-Übersicht/ })).toHaveCount(0);
  await expect(nav(page).locator("a[data-area='admin']")).toHaveCount(0);
  await expect(nav(page).getByRole("heading", { name: /Instanz/ })).toHaveCount(0);
  // The search does not find the instance's sections either.
  if (phone) await open(page, "#settings");
  // The page's search (the dialog's list has its own, "Einstellungen suchen").
  await page.getByPlaceholder(/^Einstellung suchen/).fill("Überwachung");
  await expect(page.locator(".settings-results .settings-tile[href^='#settings/instance']")).toHaveCount(0);
  // An instance address (new or old) shows the start page.
  for (const hash of ["#settings/instance/users", "#admin/users", "#settings/instance"]) {
    await open(page, hash);
    await expect(page.locator(".sv-start")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Benutzer", level: 1 })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(startHash(info));
  }
});

test("an admin: instance at a glance, its tiles lead into the sections, #admin redirects", async ({ page }, info) => {
  await signIn(page, true);
  // The cards: the dialog's "Übersicht" on wide screens, the list's first entry on phones.
  const start = "#settings/overview";
  await open(page, start);
  // The start page: only a compact card of the instance (#832).
  const card = page.getByRole("region", { name: "Instanz", exact: true });
  await expect(card.getByRole("status")).toHaveText(/Alles in Ordnung|Störung|Hinweis/, { timeout: 30_000 });
  await expect(card).toContainText(/v\d+\.\d+\.\d+ · läuft seit/);
  await expect(page.locator(".sv-glance-panel")).toHaveCount(0);
  const instance = page.getByRole("region", { name: "Instanz auf einen Blick" });
  await expect(instance).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Arbeitsbereich auf einen Blick" })).toBeVisible();
  // The card and the sidebar's "Übersicht" under "Instanz" lead there.
  const overview = nav(page).locator("a[data-section='overview'][data-area='admin']");
  if (info.project.name === "mobile") {
    await open(page, "#settings");
    await expect(overview).toBeVisible({ timeout: 30_000 });
    await expect(overview).toHaveAttribute("href", "#settings/instance");
    await expect(nav(page).getByRole("heading", { name: /^Instanz/ })).toBeVisible();
    await open(page, start);
  } else {
    await expect(overview).toBeVisible();
    await expect(overview).toHaveAttribute("href", "#settings/instance");
  }
  await card.getByRole("link", { name: "Zur Instanz-Übersicht" }).click();
  await expect(page).toHaveURL(/#settings\/instance$/);
  await expect(page.getByRole("heading", { name: "Instanz auf einen Blick", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(instance).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".sv-start-you")).toHaveCount(0);
  if (info.project.name === "desktop") {
    await expect(overview).toHaveAttribute("aria-current", "page");
  }
  // The state and the live panels on top (live-panels.tsx).
  await expect(instance.getByRole("region", { name: "Zustand der Instanz" })).toBeVisible();
  const tiles = instance.locator(".sv-start-tile");
  await expect(tiles).toHaveCount(6, { timeout: 30_000 });
  const hrefs = {
    accounts: "#settings/instance/users",
    storage: "#settings/instance/storage",
    monitoring: "#settings/instance/monitoring",
    signins: "#settings/instance/threats/addresses",
    features: "#settings/instance/general/modules-off",
    version: "#settings/instance/general/version",
  };
  for (const [id, href] of Object.entries(hrefs)) await expect(instance.locator(`.sv-start-tile[data-tile="${id}"]`)).toHaveAttribute("href", href);
  // Live numbers with their words: the stacked bar names both parts.
  await expect(instance.locator('[data-tile="storage"]').getByRole("img", { name: /^Datenbank .+, Dateien .+/ })).toBeVisible();
  await expect(instance.locator('[data-tile="features"]')).toContainText(/\d+ von \d+ an/);
  await expect(instance.locator('[data-tile="version"]')).toContainText(/v\d+\.\d+\.\d+/);
  // The sidebar: "Instanz" with its groups, only here.
  if (info.project.name === "desktop") await expect(nav(page).getByRole("heading", { name: /^Instanz/ })).toBeVisible();
  // (The dialog's list is flat: no subgroups of the instance. Phones: the
  // list is hidden behind the page, so by its headings' tags.)
  if (info.project.name === "mobile") for (const group of ["Personen", "Daten", "Dienste", "Sicherheit", "Betrieb"]) await expect(page.locator(".sv-side h3", { hasText: new RegExp(`^${group}$`) })).toBeAttached();
  // A tile opens its section; the sidebar marks it (desktop).
  await instance.locator('[data-tile="monitoring"]').click();
  await expect(page.getByRole("heading", { name: "Überwachung", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#settings\/instance\/monitoring$/);
  if (info.project.name === "desktop") await expect(nav(page).locator("a[aria-current='page']")).toHaveAttribute("data-section", "monitoring");

  // The same id in both areas stays apart (KI).
  await open(page, "#settings/instance/ai");
  await expect(page.getByRole("heading", { name: "KI", level: 1 })).toBeVisible({ timeout: 30_000 });
  // (The dialog has no breadcrumb; its list marks the section.)
  if (info.project.name === "mobile") await expect(page.locator(".settings-breadcrumb")).toContainText("Instanz › Dienste");

  // Old addresses: replaced in place, no step of their own.
  // On desktop a fresh #home load restores the last active tab.
  // (The Start tab chosen again opens it.)
  const home = page.locator(".sidebar").getByRole("tab", { name: /^Start/ });
  if (info.project.name === "desktop") {
    // The settings dialog hides the app behind it: closed first.
    await page.getByRole("dialog", { name: "Einstellungen & Mitglieder" }).getByRole("button", { name: "Schließen" }).click();
    if ((await home.getAttribute("aria-selected")) !== "true") await home.click();
    await home.click();
  }
  else await open(page, "#home");
  await expect(page.locator(".home-grid, .home-screen").first()).toBeVisible({ timeout: 30_000 });
  // (A hash changed while the page still hydrates is undone by Next.js.)
  await page.waitForTimeout(2_000);
  const steps = await page.evaluate(() => history.length);
  await page.evaluate(() => (location.hash = "admin/users"));
  await expect(page.getByRole("heading", { name: "Benutzer", level: 1 })).toBeVisible({ timeout: 30_000 });
  // One step (the link itself), replaced – none for the redirect.
  expect(await page.evaluate(() => history.length)).toBe(steps + 1);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#settings/instance/users");
  // Back leads to the place before (phones: no tabs keeping their own
  // places in the way).
  if (info.project.name === "mobile") {
    await page.goBack();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#home");
  }
  await open(page, "#admin");
  await expect(instance).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#settings/instance");
  await open(page, "#admin/operations");
  await expect(page.getByRole("heading", { name: "Überwachung", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#settings/instance/monitoring");

  // The command palette's entry for the instance.
  if (info.project.name === "desktop") {
    await page.getByRole("dialog", { name: "Einstellungen & Mitglieder" }).getByRole("button", { name: "Schließen" }).click();
    await home.click();
    await expect(page.locator(".home-grid, .home-screen").first()).toBeVisible({ timeout: 30_000 });
    const input = page.getByLabel("Suchen oder Befehl");
    await expect(async () => {
      if (!(await input.isVisible())) await page.keyboard.press("ControlOrMeta+k");
      await expect(input).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await input.fill("> Einstellungen: Instanz");
    await expect(page.locator(".command-actions")).toContainText("Einstellungen: Instanz");
    await input.press("Enter");
    await expect(instance).toBeVisible({ timeout: 30_000 });
    // No Administration entry in the sidebar any more.
    await expect(page.locator(".sidebar").getByRole("button", { name: "Administration" })).toHaveCount(0);
  }
});

test("phones: the search and the list first, the cards behind “Übersicht”, one named arrow back", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone layout.");
  await signIn(page, true);
  await open(page, "#home");
  await expect(page.locator(".home-grid, .home-screen").first()).toBeVisible({ timeout: 30_000 });
  const back = page.locator(".topbar .history-button[data-direction=back]");
  // A main tab has no way back.
  await expect(back).toHaveCount(0);
  await page.waitForTimeout(2_000);
  await page.evaluate(() => (location.hash = "settings"));
  const list = nav(page);
  const search = page.getByRole("searchbox", { name: "Einstellung suchen" });
  await expect(search).toBeVisible({ timeout: 30_000 });
  await expect(back).toHaveText("Startseite");
  // The search, "Übersicht", the groups, the level; no card in between.
  const y = async (l: ReturnType<Page["locator"]>) => (await l.boundingBox())!.y;
  const overview = list.getByRole("link", { name: "Übersicht" }).first();
  const levels = page.getByRole("radiogroup", { name: "Einstellungsstufe" });
  expect(await y(search)).toBeLessThan(await y(overview));
  expect(await y(overview)).toBeLessThan(await y(list.getByRole("heading", { name: "Persönlich" })));
  expect(await y(list.getByRole("heading", { name: "Hilfe & Info" }))).toBeLessThan(await y(levels));
  await expect(page.locator(".sv-start-block:visible")).toHaveCount(0);
  // Each section once.
  const hrefs = await page.locator("main a[href^='#settings/']:visible").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  expect(new Set(hrefs).size).toBe(hrefs.length);
  // Results take the place of the list.
  await search.fill("Benachrichtigungen");
  await expect(page.locator(".settings-results .settings-tile").first()).toBeVisible();
  await expect(list).toBeHidden();
  await search.fill("");
  await expect(list).toBeVisible();

  // The cards: one under another, two tiles a row, nothing wider than the screen.
  const narrow = async () => expect(await page.evaluate(() => [document.documentElement, document.querySelector(".main")!].every((e) => e.scrollWidth <= e.clientWidth))).toBe(true);
  await overview.tap();
  await expect(page).toHaveURL(/#settings\/overview$/);
  const account = page.locator(".sv-start-account");
  const rings = page.locator(".sv-start-usage");
  const workspace = page.getByRole("region", { name: "Arbeitsbereich auf einen Blick" });
  const card = page.getByRole("region", { name: "Instanz", exact: true });
  await expect(card.getByRole("link", { name: "Zur Instanz-Übersicht" })).toBeVisible({ timeout: 30_000 });
  await expect(list).toBeHidden();
  expect(await y(account)).toBeLessThan(await y(rings));
  expect(await y(rings)).toBeLessThan(await y(workspace));
  expect(await y(workspace)).toBeLessThan(await y(card));
  const [a, b] = [await workspace.locator(".sv-start-tile").nth(0).boundingBox(), await workspace.locator(".sv-start-tile").nth(1).boundingBox()];
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
  await narrow();
  await page.setViewportSize({ width: 320, height: 640 });
  await narrow();
  // A section from there leads back there, then to the list, then home.
  await account.getByRole("link").first().tap();
  await expect(page.locator(".settings-detail[data-detail=account]")).toBeVisible({ timeout: 30_000 });
  await expect(back).toHaveText("Übersicht");
  await expect(page.locator(".settings-detail-bar")).toBeHidden();
  await narrow();
  await back.tap();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#settings/overview");
  await expect(back).toHaveText("Einstellungen");
  await back.tap();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#settings");
  await expect(search).toBeVisible();
  await narrow();
  await expect(back).toHaveText("Startseite");
  await page.setViewportSize({ width: 390, height: 844 });

  // The instance's overview: its tiles two a row as well.
  await open(page, "#settings/instance");
  const instance = page.getByRole("region", { name: "Instanz auf einen Blick" });
  await expect(instance.locator(".sv-start-tile").first()).toBeVisible({ timeout: 30_000 });
  const [c, d] = [await instance.locator(".sv-start-tile").nth(0).boundingBox(), await instance.locator(".sv-start-tile").nth(1).boundingBox()];
  expect(Math.abs(c!.y - d!.y)).toBeLessThan(2);
  await narrow();
  await back.tap();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#settings");
  // The list: grouped, with one line of facts; a section full screen.
  const appearance = list.locator("a[data-section='appearance']");
  await expect(appearance.locator("small")).toBeVisible();
  await expect(appearance.locator("small")).not.toHaveText("");
  await appearance.tap();
  await expect(page.getByRole("heading", { name: "Darstellung & Sprache", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(list).toBeHidden();
  await expect(back).toHaveText("Einstellungen");
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await back.tap();
  await expect(search).toBeVisible();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#settings");
});

// The live panels on top of "Instanz auf einen Blick" (modules/settings/ui/
// admin/live-panels.tsx): all at once in a grid, only those whose data or
// feature is there, each linked to its section; phones show four and "Alle
// Diagramme" (remembered on the device).
function database() {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const setMetrics = (enabled: boolean) => d.prepare("INSERT INTO instance_settings(key,value) VALUES('metrics',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify({ enabled }));
  const ai = z.looseObject({ config: z.string() }).optional().parse(d.prepare("SELECT config FROM ai_instance WHERE id=1").get());
  const setAi = (on: boolean) => {
    d.prepare("DELETE FROM ai_instance WHERE id=1").run();
    if (on) d.prepare("INSERT INTO ai_instance(id,config) VALUES(1,?)").run(JSON.stringify({ enabled: true, provider: { kind: "ollama", baseUrl: "http://127.0.0.1:9", model: "test-model", embeddingModel: "" } }));
  };
  const restore = () => {
    setMetrics(true);
    d.prepare("DELETE FROM ai_instance WHERE id=1").run();
    if (ai) d.prepare("INSERT INTO ai_instance(id,config) VALUES(1,?)").run(ai.config);
    d.close();
  };
  return { d, setMetrics, setAi, restore };
}
const LINKS = {
  people: "#settings/instance/monitoring/people",
  requests: "#settings/instance/monitoring/traffic",
  ai: "#settings/instance/ai/ai-statistics",
  storage: "#settings/instance/storage",
  errors: "#settings/instance/monitoring/errors",
  server: "#settings/instance/monitoring/server",
  accounts: "#settings/instance/users",
  signins: "#settings/instance/monitoring/signins",
  backups: "#settings/instance/storage/backup",
  background: "#settings/instance/monitoring/queues",
};
const hasLink = (id: string | null): id is keyof typeof LINKS => id !== null && Object.hasOwn(LINKS, id);
// Into the middle of the screen: at the bottom edge the phone's tab bar would cover it.
const centre = async (l: ReturnType<Page["locator"]>) => await l.evaluate((e) => e.scrollIntoView({ block: "center" }));
const ids = (page: Page) => page.locator(".sv-glance-panel").evaluateAll((els) => els.map((e) => e.getAttribute("data-panel")));

// #656: the sidebar's groups stand apart – a line above each group and a
// heading in the text colour, not the faint muted one; the instance's first
// group has only the "Instanz" line. Phones show each group as a card
// without the line. Each heading folds its group (#744,
// settings-nav-folds.spec.ts).
test("the sidebar's groups: a divider above each, a heading in the text colour", async ({ page }, info) => {
  test.skip(info.project.name === "desktop", "The dialog's list is flat and has no dividers (nav-dialog.tsx).");
  const phone = info.project.name === "mobile";
  await signIn(page, true);
  await open(page, phone ? "#settings" : "#settings/account");
  const list = nav(page);
  await expect(list.getByRole("heading", { name: "Persönlich", exact: true })).toBeAttached({ timeout: 30_000 });
  // By the headings' ids: the workspace group carries the workspace's name.
  const style = (group: string) =>
    list.locator(`h3#settings-nav-${group}`).evaluate((h) => {
      const group = h.closest(".sv-side-group")!;
      const css = getComputedStyle(group);
      const probe = document.createElement("span");
      probe.style.color = "var(--text)";
      group.append(probe);
      const text = getComputedStyle(probe).color;
      probe.remove();
      return { border: css.borderTopStyle === "solid" ? parseFloat(css.borderTopWidth) : 0, color: getComputedStyle(h).color, text, weight: Number(getComputedStyle(h).fontWeight) };
    });
  for (const group of ["settings-personal", "settings-workspace", "settings-help", "admin-data"]) {
    const s = await style(group);
    expect(s.color, group).toBe(s.text);
    expect(s.weight, group).toBeGreaterThanOrEqual(600);
    expect(s.border, group).toBe(phone ? 0 : 1);
  }
  // The instance's first group: its own line, not a second one.
  expect((await style("admin-people")).border).toBe(0);
  await expect(list.getByRole("heading", { name: /^Instanz/ })).toHaveCSS("border-top-style", "solid");
  // Every heading is the button that folds its group (#744).
  await expect(list.locator(".sv-side-group h3 button[aria-expanded]")).toHaveCount(await list.locator(".sv-side-group h3").count());
});

test("an admin: live panels on top of the tiles, only what is on, each linked", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const db = database();
  try {
    db.setMetrics(true);
    db.setAi(false);
    await signIn(page, true);
    await open(page, "#settings/instance");
    const instance = page.getByRole("region", { name: "Instanz auf einen Blick" });
    const panels = instance.locator(".sv-glance-panel");
    await expect(panels.first()).toBeVisible({ timeout: 30_000 });
    // Statistics on, AI not set up: the most important first.
    await expect.poll(() => ids(page)).toEqual(["people", "requests", "storage", "errors", "server", "accounts", "signins", "backups", "background"]);
    for (const id of await ids(page)) await expect(instance.locator(`[data-panel="${id}"] h3 a`)).toHaveAttribute("href", hasLink(id) ? LINKS[id] : "");
    // Each a group named by its title, with a number and a chart that has words.
    // (The chart's own legend is a group with the same name: the panel by its id.)
    // First, across the whole grid: active people and the server's load in one chart.
    const people = instance.locator('[data-panel="people"]');
    await expect(people).toHaveRole("group");
    await expect(people).toHaveAccessibleName(/^Aktive Personen und Serverlast/);
    await expect(people.locator(".vz-legend")).toContainText(/Aktive Personen\s*\d+.*CPU.*%.*RAM.*%/s);
    await expect(people.getByRole("img").first()).toHaveAccessibleName(/Aktive Personen und Serverlast.*CPU und Arbeitsspeicher in % des Limits \(rechts\)/);
    await expect(people.locator("h3 a")).toHaveAttribute("href", LINKS.people);
    {
      const grid = (await instance.locator(".sv-glance-grid").boundingBox())!;
      const wide = (await people.boundingBox())!;
      const state = (await instance.locator(".sv-glance-state").boundingBox())!;
      expect(Math.abs(wide.width - grid.width)).toBeLessThan(2);
      expect(wide.y).toBeGreaterThan(state.y + state.height - 1);
    }
    // Nothing twice: no separate CPU/RAM chart, the server panel shows the disk.
    // (On phones it is past the first four, hidden: its title by text.)
    await expect(instance.locator('[data-panel="server"] h3')).toHaveText("Server: Speicherplatz");
    await expect(instance.locator('[data-panel="server"] .vz-legend')).toHaveCount(0);
    await expect(instance.locator('[data-panel="requests"]').getByRole("img").first()).toHaveAccessibleName(/Anfragen pro Minute/);
    // Above the tiles, on phones too.
    const tiles = instance.locator(".sv-start-tiles");
    await expect(tiles).toBeVisible({ timeout: 30_000 });
    expect((await panels.first().boundingBox())!.y).toBeLessThan((await tiles.boundingBox())!.y);
    // No carousel any more, and nothing shown twice: no second live strip under the tiles.
    await expect(page.getByRole("button", { name: "Nächstes Diagramm" })).toHaveCount(0);
    await expect(instance.locator(".kpi-grid")).toHaveCount(0);
    if (mobile) {
      // Four at first, the rest on request – remembered on this device.
      await expect(panels.nth(3)).toBeVisible();
      await expect(panels.nth(4)).toBeHidden();
      const more = instance.getByRole("button", { name: "Alle 9 Diagramme" });
      expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await centre(more);
      await more.tap();
      await expect(panels.nth(8)).toBeVisible();
      await expect(instance.getByRole("button", { name: "Weniger Diagramme" })).toHaveAttribute("aria-expanded", "true");
      await open(page, "#settings/instance");
      await expect(panels.nth(8)).toBeVisible({ timeout: 30_000 });
      const fewer = instance.getByRole("button", { name: "Weniger Diagramme" });
      await centre(fewer);
      await fewer.tap();
      await expect(panels.nth(4)).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } else {
      // Desktop: all at once, three a row.
      await expect(panels.nth(8)).toBeVisible();
      await expect(instance.getByRole("group", { name: "Neue Konten" }).getByRole("img")).toHaveAccessibleName(/Neue Konten je Tag/);
      await expect(instance.getByRole("button", { name: /Alle \d+ Diagramme/ })).toBeHidden();
      // Under the wide one: three a row.
      const [top, a, b, c] = await Promise.all([0, 1, 2, 3].map(async (i) => (await panels.nth(i).boundingBox())!.y));
      expect(Math.abs(a - b) + Math.abs(b - c)).toBeLessThan(2);
      expect(a).toBeGreaterThan(top);
    }
    // A panel's title opens its section.
    const accounts = instance.locator('[data-panel="accounts"] h3 a');
    if (mobile) {
      await centre(instance.getByRole("button", { name: "Alle 9 Diagramme" }));
      await instance.getByRole("button", { name: "Alle 9 Diagramme" }).tap();
      await centre(accounts);
    }
    await accounts.click();
    await expect(page.getByRole("heading", { name: "Benutzer", level: 1 })).toBeVisible({ timeout: 30_000 });

    // AI set up: its panel follows the requests.
    db.setAi(true);
    await open(page, "#settings/instance");
    await expect.poll(() => ids(page), { timeout: 30_000 }).toEqual(["people", "requests", "ai", "storage", "errors", "server", "accounts", "signins", "backups", "background"]);
    await expect(instance.getByRole("group", { name: "KI-Nutzung" })).toContainText("Tokens in 14 Tagen");

    // Statistics off: the panels made from them go, people say why.
    db.setMetrics(false);
    await open(page, "#settings/instance");
    await expect.poll(() => ids(page), { timeout: 30_000 }).toEqual(["people", "storage", "server", "accounts", "signins", "backups", "background"]);
    await expect(people).toContainText("Aktive Personen nur mit eingeschalteter Statistik");
    // CPU and RAM only, without the people's series.
    await expect(people.locator(".vz-legend li")).toHaveText([/^CPU/, /^RAM/]);
    await expect(people.getByRole("img").first()).toHaveAccessibleName(/Serverlast CPU und Arbeitsspeicher in % des Limits, je 5/);
    await expect(instance.getByRole("group", { name: "Anmeldungen", exact: true })).toContainText("fehlgeschlagen in 24 Std.");
  } finally {
    db.restore();
  }
});

// Screenshots for review (SETTINGS_SHOTS=<folder>): the admin's start page
// light and dark, the phone, and every panel – with some history written
// into the test database first (sign-ins, accounts, AI use, backup runs).
test("screenshots of the live panels", async ({ browser }, info) => {
  const dir = process.env.SETTINGS_SHOTS;
  test.skip(!dir || info.project.name !== "desktop", "SETTINGS_SHOTS=<folder>, once.");
  mkdirSync(dir!, { recursive: true });
  const db = database();
  const now = Date.now(),
    HOUR = 3_600_000,
    DAY = 86_400_000;
  const day = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  try {
    for (let h = 0; h < 24; h++) {
      for (let i = 0; i < ((h * 7) % 5) + 1; i++) db.d.prepare("INSERT INTO ops_events(kind,at) VALUES('login_success',?)").run(now - h * HOUR - i * 1000);
      if (h % 4 === 1) db.d.prepare("INSERT INTO ops_events(kind,at) VALUES('login_failure',?)").run(now - h * HOUR - 500);
    }
    for (let i = 1; i <= 12; i++)
      if (i % 3 !== 0) db.d.prepare("INSERT INTO users(id,subject,name,email,created_at) VALUES(?,?,?,?,?)").run(randomUUID(), `shots:${randomUUID()}`, "Shot", `${randomUUID()}@example.test`, new Date(now - i * 2 * DAY).toISOString().replace("T", " ").slice(0, 19));
    for (let i = 0; i < 14; i++)
      db.d
        .prepare("INSERT OR IGNORE INTO metrics_ai_usage(day,model,source,workspace_id,user_id,feature,requests,tokens_in,tokens_out) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(day(now - i * DAY), "shots", "instance", "", `shots-${i % 3}`, ["write", "summarize", "ask"][i % 3], 3 + (i % 4), 1200 + ((i * 937) % 2400), 300 + ((i * 211) % 700));
    const runs = Array.from({ length: 10 }, (_, i) => ({ at: now - (10 - i) * DAY, target: "local", name: `flowplan-${i}.sqlite`, bytes: 4_000_000 + i * 120_000, error: i === 6 ? "x" : null }));
    db.d.prepare("INSERT INTO instance_state(key,value) VALUES('scheduledBackupRuns',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(runs));
    db.setAi(true);
    // The server caches the facts a minute per statistics switch: off and on renews them.
    db.setMetrics(false);
    for (const [name, options] of [
      // Tall windows: the start page's main column scrolls on its own, an element shot would cut it.
      ["desktop-light", { viewport: { width: 1440, height: 2600 }, colorScheme: "light" }],
      ["desktop-dark", { viewport: { width: 1440, height: 2600 }, colorScheme: "dark" }],
      ["phone-light", { viewport: { width: 390, height: 3400 }, isMobile: true, hasTouch: true, colorScheme: "light" }],
      ["phone-dark", { viewport: { width: 390, height: 3400 }, isMobile: true, hasTouch: true, colorScheme: "dark" }],
    ] as const) {
      const context = await browser.newContext({ ...options, deviceScaleFactor: 2, locale: "de-DE" });
      const page = await context.newPage();
      await signIn(page, true);
      await open(page, "#settings/instance");
      await expect(page.locator(".sv-glance-panel").first()).toBeVisible({ timeout: 30_000 });
      if (name === "desktop-light") {
        db.setMetrics(true);
        await open(page, "#settings/instance");
        await expect(page.locator('.sv-glance-panel[data-panel="errors"]')).toBeVisible({ timeout: 30_000 });
      }
      await expect(page.locator('.sv-glance-panel[data-panel="ai"]')).toBeVisible({ timeout: 30_000 });
      await animationsDone(page);
      await page.locator(".sv-start-instance").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(dir!, `start-${name}.png`) });
      if (name === "phone-light") {
        await page.getByRole("button", { name: /^Alle \d+ Diagramme$/ }).tap();
        await expect(page.locator('.sv-glance-panel[data-panel="background"]')).toBeVisible();
        await page.screenshot({ path: join(dir!, `start-${name}-all.png`) });
        await page.getByRole("button", { name: "Weniger Diagramme" }).tap();
      }
      if (name === "desktop-light" || name === "desktop-dark")
        for (const id of await ids(page)) await page.locator(`.sv-glance-panel[data-panel="${id}"]`).screenshot({ path: join(dir!, `panel-${id}-${name.replace("desktop-", "")}.png`) });
      await context.close();
    }
  } finally {
    db.d.prepare("DELETE FROM ops_events WHERE at>=? AND kind IN ('login_success','login_failure')").run(now - 25 * HOUR);
    db.d.prepare("DELETE FROM users WHERE subject LIKE 'shots:%'").run();
    db.d.prepare("DELETE FROM metrics_ai_usage WHERE model='shots'").run();
    db.d.prepare("DELETE FROM instance_state WHERE key='scheduledBackupRuns'").run();
    db.restore();
  }
});
