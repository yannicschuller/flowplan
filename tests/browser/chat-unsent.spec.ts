import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// lib/chat-outbox.ts: what is typed right after Enter stays in the field while
// the message is on its way, messages arrive in their order, and one that did
// not go out is still there after leaving the conversation and after a reload.
test("nothing written in the chat gets lost on a slow or missing connection", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(180_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `unsent:${uid}`, "Uta Unterwegs", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  const context = await browser.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/#home`);
    await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    expect((await page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.modules", workspaceId: boot.workspace.id, turnOn: ["chat"] } })).ok()).toBe(true);
    await page.reload();
    await page.getByRole("tab", { name: /^Chat/ }).click();
    const nav = page.locator("[data-chat-nav]");
    await expect(nav).toBeVisible({ timeout: 60_000 });
    await nav.getByRole("link", { name: /^Allgemein/ }).click();
    const field = page.getByRole("textbox", { name: "Nachricht an #Allgemein" });
    await expect(field).toBeEnabled();

    // Slow: the next message is written before the first one is confirmed.
    let slow = true;
    await page.route("**/api/command", async (route) => {
      if (slow && route.request().postData()?.includes("chat.send")) await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await field.pressSequentially("erste Nachricht");
    await field.press("Enter");
    await expect(field).toHaveValue("");
    await field.pressSequentially("spaeter geschrieben");
    await field.press("Enter");
    await field.pressSequentially("und ein Entwurf");
    const message = (text: string) => page.locator(".chat-message", { hasText: text });
    await expect(message("spaeter geschrieben")).toBeVisible();
    await expect(page.locator(".chat-message.pending")).toHaveCount(0, { timeout: 20_000 });
    await expect(field).toHaveValue("und ein Entwurf");
    const texts = db.prepare("SELECT text FROM chat_messages WHERE author_id=? ORDER BY seq").all(uid) as { text: string }[];
    expect(texts.map((m) => m.text)).toEqual(["erste Nachricht", "spaeter geschrieben"]);

    // Refused by the network: kept through leaving and a reload.
    slow = false;
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.route("**/api/command", (route) => (route.request().postData()?.includes("chat.send") ? route.abort() : route.continue()));
    await field.fill("kommt nicht an");
    await field.press("Enter");
    await expect(message("kommt nicht an")).toContainText("Nicht gesendet.");
    await page.evaluate(() => (location.hash = "home"));
    await expect(field).toHaveCount(0);
    await page.goBack();
    await expect(message("kommt nicht an")).toContainText("Nicht gesendet.");
    await page.reload();
    await expect(message("kommt nicht an")).toContainText("Nicht gesendet.", { timeout: 60_000 });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await message("kommt nicht an").getByRole("button", { name: "Erneut senden" }).click();
    await expect(message("kommt nicht an").getByText("Nicht gesendet.")).toHaveCount(0);
    await expect.poll(() => (db.prepare("SELECT count(*) AS n FROM chat_messages WHERE author_id=? AND text='kommt nicht an'").get(uid) as { n: number }).n).toBe(1);
    await page.reload();
    await expect(message("kommt nicht an")).toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator(".chat-message-failed")).toHaveCount(0);

    // Given up: gone, also after a reload.
    await page.route("**/api/command", (route) => (route.request().postData()?.includes("chat.send") ? route.abort() : route.continue()));
    await field.fill("doch nicht");
    await field.press("Enter");
    await message("doch nicht").getByRole("button", { name: "Verwerfen" }).click();
    await expect(message("doch nicht")).toHaveCount(0);
    await page.reload();
    await expect(field).toBeVisible({ timeout: 60_000 });
    await expect(message("kommt nicht an")).toBeVisible();
    await expect(message("doch nicht")).toHaveCount(0);

    // The connection is back, the message is not sent: "everything sent" is
    // said only once it is.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const offline = page.locator(".offline-status-button"),
      allSent = page.getByText("Wieder online, alles übertragen.");
    await context.setOffline(true);
    await expect(offline).toBeVisible({ timeout: 15_000 });
    await field.fill("ohne Netz");
    await field.press("Enter");
    await expect(message("ohne Netz")).toContainText("Nicht gesendet.");
    await context.setOffline(false);
    await expect(offline).toHaveCount(0, { timeout: 15_000 });
    // It looks every 0.7 seconds and needs two looks.
    await page.waitForTimeout(3_000);
    await expect(allSent).toHaveCount(0);
    await message("ohne Netz").getByRole("button", { name: "Erneut senden" }).click();
    await expect(allSent).toBeVisible({ timeout: 15_000 });
  } finally {
    await context.close();
    db.close();
  }
});
