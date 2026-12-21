import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Settings that open fast (perf/settings-quick): an instance section asks
// /api/admin once (the screen asks as soon as the address names it, the
// section shares that request), the start page shows the instance's summary
// it had and asks again only after 30 seconds (or after a change), a section's code loads while
// the pointer rests on its link, and the account page's cards below the fold
// (emergency access, inactivity message) arrive with their own code.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `settings-load:${uid}`, "Ada Admin", `${uid}@example.test`, Date.now());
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
// Requests of the page to one API address (without its query).
function count(page: Page, path: string) {
  const seen: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname === path && r.method() === "GET") seen.push(url.search);
  });
  return seen;
}

// The app keeps a live connection open (no "network idle"): the requests
// a step causes start within this time.
const settle = (page: Page) => page.waitForTimeout(1500);

test.beforeEach(() => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
});

test("an instance section asks /api/admin once; the start page keeps its summary", async ({ page }) => {
  await signIn(page);
  const admin = count(page, "/api/admin");
  const summary = count(page, "/api/admin/summary");
  await page.goto(`${origin}/#settings/instance/general`);
  await expect(page.locator('.settings-detail[data-detail="general"] .setting-group').first()).toBeVisible({ timeout: 30_000 });
  await settle(page);
  expect(admin.length, "one request for the screen and the section together").toBe(1);
  expect(summary.length, "the sidebar's lines: once").toBe(1);
  // Home and back again within 30 seconds: the kept summary, no new request.
  await page.evaluate(() => (location.hash = "#settings/instance"));
  await expect(page.locator(".sv-glance-grid:not(.placeholder)")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => (location.hash = "#settings/instance/audit"));
  await expect(page.locator('.settings-detail[data-detail="audit"]')).toBeVisible();
  await page.evaluate(() => (location.hash = "#settings/instance"));
  await expect(page.locator(".sv-glance-grid:not(.placeholder)")).toBeVisible();
  await settle(page);
  expect(summary.length, "the summary is younger than 30 s").toBe(1);
});

test("a section's code loads while the pointer rests on its link", async ({ page }) => {
  await signIn(page);
  await page.goto(`${origin}/#settings`);
  await expect(page.getByRole("heading", { name: "Einstellungen", level: 1 })).toBeVisible({ timeout: 30_000 });
  await settle(page);
  const scripts: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "script") scripts.push(r.url());
  });
  const link = page.getByRole("navigation", { name: "Bereiche der Einstellungen" }).locator('a[href="#settings/appearance"]');
  await link.hover();
  // The section's chunk was asked for before any click.
  await expect.poll(() => scripts.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await link.click();
  await expect(page.locator('.settings-detail[data-detail="appearance"]')).toBeVisible();
});

test("the account page shows its cards below the fold, which load with their own code", async ({ page }) => {
  await signIn(page);
  await page.goto(`${origin}/#settings/account/emergency`);
  await expect(page.locator('.settings-detail[data-detail="account"] .setting-group').first()).toBeVisible({ timeout: 30_000 });
  // The anchor of a card that loads later is still reached.
  await expect(page.locator("#emergency")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("#deadman")).toBeAttached();
});
