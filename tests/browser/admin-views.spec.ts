import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The administration loads /api/admin in parts (perf/admin-split): a
// section asks for what it shows – the base for most, the accounts
// ("people") only where accounts are listed, the changes ("audit") only in
// the activity log – and after a change it loads only those parts again.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `admin-views:${uid}`, "Ada Admin", `${uid}@example.test`, Date.now());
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
// The views asked of /api/admin, in order ("" for the whole answer).
function adminViews(page: Page) {
  const seen: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname === "/api/admin" && r.method() === "GET") seen.push(url.searchParams.get("view") ?? "");
  });
  return seen;
}
const parts = (seen: string[]) => new Set(seen.flatMap((v) => v.split(",")));

// The app keeps a live connection open (no "network idle"): the requests
// a step causes start within this time.
const settle = (page: Page) => page.waitForTimeout(1500);

test.beforeEach(() => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
});

test("a section without accounts loads only the base; Users loads the people too", async ({ page }) => {
  await signIn(page);
  const seen = adminViews(page);
  await page.goto(`${origin}/#settings/instance/mail`);
  await expect(page.locator('.settings-detail[data-detail="mail"] .setting-group').first()).toBeVisible({ timeout: 30_000 });
  await settle(page);
  expect(seen.length).toBeGreaterThan(0);
  expect([...parts(seen)]).toEqual(["base"]);
  seen.length = 0;
  await page.evaluate(() => (location.hash = "#settings/instance/users"));
  // The list shows this administrator.
  await expect(page.locator('.settings-detail[data-detail="users"]').getByText("Ada Admin").first()).toBeVisible({ timeout: 30_000 });
  expect(parts(seen).has("people")).toBe(true);
  expect(parts(seen).has("audit")).toBe(false);
  seen.length = 0;
  const audit = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/admin" && r.url().includes("audit"));
  await page.evaluate(() => (location.hash = "#settings/instance/audit"));
  await expect(page.locator('.settings-detail[data-detail="audit"]')).toBeVisible();
  await audit;
  expect(parts(seen).has("audit")).toBe(true);
  expect(parts(seen).has("people")).toBe(false);
});

test("the refresh button of a section loads its parts again, not the people's", async ({ page }) => {
  await signIn(page);
  const seen = adminViews(page);
  await page.goto(`${origin}/#settings/instance/general`);
  await expect(page.locator('.settings-detail[data-detail="general"] .setting-group').first()).toBeVisible({ timeout: 30_000 });
  await settle(page);
  seen.length = 0;
  const reloaded = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/admin");
  await page.getByRole("button", { name: "Aktualisieren" }).first().click();
  await reloaded;
  expect([...parts(seen)]).toEqual(["base"]);
});
