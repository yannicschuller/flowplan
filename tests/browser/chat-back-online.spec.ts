import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The chat opened for the first time without a connection: its lazily loaded
// parts (components/load-view.tsx) say so in their place and come by
// themselves once the connection is back. One of them took the whole app
// down before ("Etwas ist schiefgelaufen"), and only a reload helped.
test("the chat first opened offline shows by itself once back online", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `back:${uid}`, "Bodo Bahnfahrer", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  const context = await browser.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/#home`);
    await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    expect((await page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.modules", workspaceId: boot.workspace.id, turnOn: ["chat"] } })).ok()).toBe(true);
    await page.reload();
    await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    await expect(page.locator(".home-screen").first()).toBeVisible();
    await context.setOffline(true);
    // In the first half second Next's router may write the opened address
    // once more: the place counts once it stays.
    await expect(async () => {
      await page.evaluate(() => void (location.hash = "chat"));
      await page.waitForTimeout(500);
      expect(new URL(page.url()).hash).toBe("#chat");
    }).toPass({ timeout: 15_000 });
    await expect(page.locator(".view-unavailable, .load-failed").first()).toBeVisible({ timeout: 20_000 });
    await context.setOffline(false);
    await expect(page.locator("#main-content").getByRole("heading", { level: 1, name: "Chat" })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".app-error, .view-unavailable")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
