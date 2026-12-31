import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// "… möchte das ruhende Konto wieder nutzen" (lib/dormant-accounts.ts) links
// to one account, #settings/instance/users/user/<id>. The service worker
// takes the open tab there, where only the hash changes: with the users
// showing already, the panel of that account opens all the same, a second
// time as well.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function seed(page: Page, stamp: string) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const token = randomBytes(32).toString("hex");
  const person = (name: string, dormant: boolean) => {
    const id = randomUUID(),
      email = `${id.slice(0, 8)}@example.test`;
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at,disabled,disabled_reason) VALUES(?,?,?,?,1,?,?,?)").run(id, `link:${id}`, `${name} ${stamp}`, email, Date.now(), dormant ? 1 : 0, dormant ? "inactive" : null);
    return { id, name: `${name} ${stamp}`, email };
  };
  try {
    const admin = person("Admin Link", false);
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), admin.id, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
    await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    return { ida: person("Ida Ruhend", true), bo: person("Bo Ruhend", true) };
  } finally {
    db.close();
  }
}

test("a link to an account opens its panel while the users show already", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "The same section on phones.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { ida, bo } = await seed(page, Date.now().toString(36));
  const panel = (name: string) => page.getByRole("dialog", { name, exact: true });
  const search = page.locator('.admin-users input[type="search"]');
  const follow = (id: string) => page.evaluate((user) => (location.hash = `settings/instance/users/user/${user}`), id);

  await page.goto(`${origin}/#settings/instance/users/user/${ida.id}`);
  await expect(panel(ida.name)).toBeVisible({ timeout: 30_000 });
  await expect(search).toHaveValue(ida.email);

  // The next notification, with the first account's panel still open.
  await follow(bo.id);
  await expect(panel(bo.name)).toBeVisible();
  await expect(panel(ida.name)).toHaveCount(0);
  await expect(search).toHaveValue(bo.email);

  // Closed, and the same link once more.
  await page.keyboard.press("Escape");
  await expect(panel(bo.name)).toHaveCount(0);
  await follow(bo.id);
  await expect(panel(bo.name)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(bo.name)).toHaveCount(0);
  await expect(page.locator(".user-row").filter({ hasText: bo.name })).toBeVisible();

  // On to another place and back: the list, not the panel once more.
  await page.evaluate(() => (location.hash = "tasks"));
  await expect(page.locator(".admin-users")).toHaveCount(0);
  await page.goBack();
  await expect(search).toBeVisible();
  await expect(page).toHaveURL(/#settings\/instance\/users$/);
  await page.waitForTimeout(500);
  await expect(panel(bo.name)).toHaveCount(0);
  expect(errors).toEqual([]);
});
