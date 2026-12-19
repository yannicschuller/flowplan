import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #744: each group of the settings sidebar folds by its heading (a button
// inside the <h3>, aria-expanded). The personal groups start open, the
// instance's folded; the device remembers the choice (localStorage). The
// group of the open section can't be folded (its button is disabled), one
// button folds or unfolds every group, and search results never fold. On
// phones the same list under the start page, with finger-sized buttons.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const KEY = "flowplan-settings-nav-groups";

async function signIn(page: Page) {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `settings-folds:${uid}`, "Ada Admin", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
}
async function open(page: Page, hash: string) {
  await page.goto("about:blank");
  await page.goto(`${origin}/${hash}`);
}
const nav = (page: Page) => page.getByRole("navigation", { name: "Bereiche der Einstellungen" });
// A group's toggle by its key ("settings-help", "admin-data" …): the
// workspace group's name carries the workspace's name.
const toggle = (page: Page, key: string) => nav(page).locator(`h3#settings-nav-${key} > button`);
const list = (page: Page, key: string) => nav(page).locator(`#settings-nav-list-${key}`);
const PERSONAL = ["settings-personal", "settings-connections", "settings-workspace", "settings-help"];
const INSTANCE = ["admin-people", "admin-data", "admin-services", "admin-security", "admin-operations"];

test.beforeEach(() => {
  const info = test.info();
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  // Wide screens show Settings as a dialog whose list is flat, with nothing to fold (nav-dialog.tsx).
  test.skip(info.project.name === "desktop", "Only the phone's list folds.");
});

test("groups fold by their heading, all at once, and stay so after a reload", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await signIn(page);
  await open(page, "#settings");
  await expect(toggle(page, "settings-personal")).toBeVisible({ timeout: 30_000 });

  // Defaults: personal open, the instance folded.
  for (const key of PERSONAL) {
    await expect(toggle(page, key), key).toHaveAttribute("aria-expanded", "true");
    await expect(list(page, key), key).toBeVisible();
  }
  for (const key of INSTANCE) {
    await expect(toggle(page, key), key).toHaveAttribute("aria-expanded", "false");
    await expect(list(page, key), key).toBeHidden();
  }
  await expect(toggle(page, "settings-help")).toHaveAttribute("aria-controls", "settings-nav-list-settings-help");

  // One group folds and unfolds; the heading stays a heading.
  await expect(nav(page).getByRole("heading", { name: "Hilfe & Info", exact: true })).toBeVisible();
  await toggle(page, "settings-help").click();
  await expect(toggle(page, "settings-help")).toHaveAttribute("aria-expanded", "false");
  await expect(list(page, "settings-help")).toBeHidden();
  await toggle(page, "settings-help").click();
  await expect(list(page, "settings-help")).toBeVisible();
  // By keyboard: Enter and Space, with a visible focus ring.
  await toggle(page, "admin-data").focus();
  await page.keyboard.press("Enter");
  await expect(toggle(page, "admin-data")).toHaveAttribute("aria-expanded", "true");
  await expect(list(page, "admin-data").locator("a").first()).toBeVisible();
  if (!phone) {
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(toggle(page, "admin-data")).toBeFocused();
    await expect(toggle(page, "admin-data")).toHaveCSS("outline-style", "solid");
  }
  await page.keyboard.press(" ");
  await expect(toggle(page, "admin-data")).toHaveAttribute("aria-expanded", "false");

  // #826: an icon on the right of the "Übersicht" line (no row of its
  // own), its name in aria-label and title; phones hide the link (the
  // start page is above the list) and keep the button.
  const home = nav(page).locator(".sv-side-home li");
  const fold = home.getByRole("button", { name: "Alle aufklappen" });
  await expect(fold).toHaveAttribute("title", "Alle aufklappen");
  await expect(fold).toHaveText("");
  if (phone) await expect(home.getByRole("link")).toBeHidden();
  else {
    const link = (await home.getByRole("link", { name: "Übersicht" }).boundingBox())!;
    const button = (await fold.boundingBox())!;
    expect(button.x).toBeGreaterThan(link.x + link.width - 1);
    expect(Math.abs(button.y + button.height / 2 - (link.y + link.height / 2))).toBeLessThan(2);
  }

  // Expand all, then collapse all: one button that says what it does.
  const all = nav(page).getByRole("button", { name: "Alle aufklappen" });
  await all.click();
  for (const key of [...PERSONAL, ...INSTANCE]) await expect(toggle(page, key), key).toHaveAttribute("aria-expanded", "true");
  await nav(page).getByRole("button", { name: "Alle zuklappen" }).click();
  for (const key of [...PERSONAL, ...INSTANCE]) {
    await expect(toggle(page, key), key).toHaveAttribute("aria-expanded", "false");
    await expect(list(page, key), key).toBeHidden();
  }
  await expect(nav(page).getByRole("button", { name: "Alle aufklappen" })).toBeVisible();

  // Personal open again, "Verbindungen" folded, one instance group open.
  await nav(page).getByRole("button", { name: "Alle aufklappen" }).click();
  await toggle(page, "settings-connections").click();
  for (const key of INSTANCE.filter((k) => k !== "admin-services")) await toggle(page, key).click();
  expect(JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY))!)).toEqual({ "settings-connections": false, "admin-services": true });

  // A reload keeps the choice.
  await page.reload();
  await expect(toggle(page, "settings-connections")).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  await expect(list(page, "settings-connections")).toBeHidden();
  await expect(toggle(page, "admin-services")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "admin-data")).toHaveAttribute("aria-expanded", "false");
  await expect(toggle(page, "settings-personal")).toHaveAttribute("aria-expanded", "true");

  // No style attributes in the sidebar (strict CSP); the phone list's
  // sparklines set their height through React (modules/ui/ui/sparkline.tsx).
  await expect(nav(page).locator("[style]:not(.sparkline)")).toHaveCount(0);

  if (phone) {
    // Finger-sized: the headings' buttons and "Alle aufklappen".
    for (const key of ["settings-personal", "admin-data"]) expect((await toggle(page, key).boundingBox())!.height, key).toBeGreaterThanOrEqual(40);
    expect((await nav(page).locator(".sv-side-fold-all:visible").boundingBox())!.height).toBeGreaterThanOrEqual(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // The instance's start page has the list's search: the button sits on
    // its line, right of the field, instead of on a line of its own; and
    // with every group folded the list keeps the full width (it shrank to
    // its headings before).
    await open(page, "#settings/instance");
    const top = nav(page).locator(".sv-side-top");
    await expect(top.getByRole("searchbox", { name: "Einstellung suchen" })).toBeVisible({ timeout: 30_000 });
    await expect(nav(page).locator(".sv-side-home")).toBeHidden();
    const search = (await top.locator(".sv-side-search").boundingBox())!;
    const beside = top.locator(".sv-side-fold-all");
    const button = (await beside.boundingBox())!;
    expect(button.x).toBeGreaterThan(search.x + search.width - 1);
    expect(Math.abs(button.y + button.height / 2 - (search.y + search.height / 2))).toBeLessThan(2);
    expect(button.height).toBeGreaterThanOrEqual(40);
    if ((await beside.getAttribute("aria-label")) === "Alle aufklappen") await beside.click();
    await expect(beside).toHaveAttribute("aria-label", "Alle zuklappen");
    const width = (await nav(page).boundingBox())!.width;
    await beside.click();
    for (const key of PERSONAL) await expect(toggle(page, key), key).toHaveAttribute("aria-expanded", "false");
    expect(Math.abs((await nav(page).boundingBox())!.width - width)).toBeLessThan(2);
    await open(page, "#settings");
    await expect(toggle(page, "settings-personal")).toBeVisible({ timeout: 30_000 });
  }

  // Screenshots for a look (A744_SHOTS=<dir>): a group folded, light and dark.
  const shots = process.env.A744_SHOTS;
  if (shots) {
    // Phones: the screen at the list's top; wide screens: the sidebar.
    const shoot = (path: string) => (phone ? page.screenshot({ path, animations: "disabled" }) : nav(page).screenshot({ path, animations: "disabled" }));
    await nav(page).evaluate((e) => e.scrollIntoView({ block: "start" }));
    await shoot(`${shots}/a744-${info.project.name}-light.png`);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await shoot(`${shots}/a744-${info.project.name}-dark.png`);
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await page.emulateMedia({ colorScheme: "light" });
  }
});

test("the open section's group can't be folded; search results never fold", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Wide screens show the sidebar next to an open section.");
  await signIn(page);
  // Folded before: "Persönlich" and "Betrieb" (the default).
  await page.addInitScript((k) => {
    try {
      if (!sessionStorage.getItem("a744-seeded")) {
        localStorage.setItem(k, JSON.stringify({ "settings-personal": false }));
        sessionStorage.setItem("a744-seeded", "1");
      }
    } catch {}
  }, KEY);
  await open(page, "#settings");
  await expect(toggle(page, "settings-personal")).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });

  // A section of "Persönlich": its group open, its toggle disabled.
  await open(page, "#settings/appearance");
  await expect(page.getByRole("heading", { name: "Darstellung & Sprache", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(toggle(page, "settings-personal")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "settings-personal")).toBeDisabled();
  await expect(nav(page).locator("a[aria-current='page']")).toHaveAttribute("data-section", "appearance");
  // #825: the rounded card clips, the list scrolls inside it (a classic
  // scrollbar stays off the corners).
  await expect(nav(page)).toHaveCSS("overflow-y", "hidden");
  await expect(nav(page).locator(".sv-side-scroll")).toHaveCSS("overflow-y", "auto");
  // "Alle zuklappen" folds the others, the open section stays in sight.
  await nav(page).getByRole("button", { name: "Alle aufklappen" }).click();
  await nav(page).getByRole("button", { name: "Alle zuklappen" }).click();
  await expect(nav(page).locator("a[aria-current='page']")).toBeVisible();
  for (const key of [...PERSONAL, ...INSTANCE].filter((k) => k !== "settings-personal")) await expect(list(page, key), key).toBeHidden();

  // A section of the instance (folded): its group opens while it is open.
  await open(page, "#settings/instance/monitoring");
  await expect(page.getByRole("heading", { name: "Überwachung", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(toggle(page, "admin-operations")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "admin-operations")).toBeDisabled();
  await expect(nav(page).locator("a[aria-current='page']")).toBeVisible();
  // "Persönlich" keeps the choice made ("Alle zuklappen") once its section is left.
  await expect(toggle(page, "settings-personal")).toHaveAttribute("aria-expanded", "false");
  await expect(toggle(page, "settings-personal")).toBeEnabled();

  // The search finds sections in folded groups; results don't fold.
  await nav(page).getByRole("searchbox", { name: "Einstellung suchen" }).fill("Benutzer");
  await expect(nav(page).locator(".sv-side-list a").first()).toBeVisible();
  await expect(nav(page).locator("h3 button")).toHaveCount(0);
  await expect(nav(page).locator(".sv-side-fold-all")).toHaveCount(0);
  await expect(nav(page).locator("[style]:not(.sparkline)")).toHaveCount(0);
  await nav(page).getByRole("searchbox", { name: "Einstellung suchen" }).fill("");
  await expect(toggle(page, "admin-people")).toHaveAttribute("aria-expanded", "false");

  // Storage unreadable and full: the defaults, folding still works.
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript((k) => {
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    Storage.prototype.getItem = function (key: string) {
      if (key === k) throw new Error("a744 blocked");
      return get.call(this, key);
    };
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === k) throw new Error("a744 full");
      return set.call(this, key, value);
    };
  }, KEY);
  await open(page, "#settings");
  await expect(toggle(page, "settings-personal")).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
  await expect(toggle(page, "admin-data")).toHaveAttribute("aria-expanded", "false");
  await toggle(page, "settings-help").click();
  await expect(toggle(page, "settings-help")).toHaveAttribute("aria-expanded", "false");
  expect(errors.filter((m) => m.includes("a744"))).toEqual([]);
});
