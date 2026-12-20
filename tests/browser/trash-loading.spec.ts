import { test, expect, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";

// #764: "Dein Papierkorb ist leer." waits for the deleted records and files.
// It used to show on first paint for a trash holding only records or only
// files, and vanish once they had loaded.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Requests the service worker answers bypass page.route.
test.use({ serviceWorkers: "block" });

// A person with a workspace of their own, made directly in the test
// server's database: the shared demo account's trash holds the pages,
// spaces, records and files other specs deleted, so its notice never shows.
async function ownWorkspace(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `trash-loading:${uid}`, "Trash Loading", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    "[]",
    Date.now() + 300000,
  );
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const response = await page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.create", name: "Papierkorb" } });
  expect(response.ok(), await response.text()).toBe(true);
  const workspace = createdResult(await response.json()).id;
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspace}`)).json();
  // Nothing deleted in it: only the records and files below decide.
  expect(boot.pages.filter((p: { deleted_at?: string | null }) => p.deleted_at)).toEqual([]);
  expect(boot.trashedSpaces ?? []).toEqual([]);
}

async function open(page: Page, rows: unknown[]) {
  // Records and files answer late (the files: the server's own, none here).
  await page.route("**/api/trash/rows*", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ json: rows });
  });
  await page.route("**/api/trash/files*", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  if (page.url().endsWith("#trash")) await page.reload();
  else await page.goto("/#trash");
  await expect(page.getByRole("heading", { name: "Papierkorb", level: 1 })).toBeVisible({ timeout: 30_000 });
}

test("the empty trash notice does not flash before records and files load", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Notes whether the notice ever appeared.
  await page.addInitScript(() => {
    const w: Window & { emptySeen?: boolean } = window;
    new MutationObserver(() => {
      if (document.querySelector(".ui-empty-state")?.textContent?.includes("Dein Papierkorb ist leer.")) w.emptySeen = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await ownWorkspace(page);

  // Only a deleted record.
  const record = { id: "trash-1", title: "Gelöschter Eintrag", pageId: "nowhere", pageTitle: "Aufgaben", deletedAt: new Date().toISOString() };
  await open(page, [record]);
  await expect(page.getByRole("region", { name: "Gelöschte Einträge" })).toContainText("Gelöschter Eintrag", { timeout: 10_000 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => {
    const w: Window & { emptySeen?: boolean } = window;
    return w.emptySeen ?? false;
  })).toBe(false);
  await expect(page.getByText("Dein Papierkorb ist leer.")).toHaveCount(0);

  // Nothing at all: the notice comes, once both have answered.
  await page.unrouteAll({ behavior: "wait" });
  await open(page, []);
  await expect(page.getByText("Dein Papierkorb ist leer.")).toBeVisible({ timeout: 10_000 });
  expect(errors).toEqual([]);
});
