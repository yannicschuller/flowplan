import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// A link into a conversation of another workspace: the app goes to that
// workspace, so what is written there arrives by itself.
test("chat: a link into another workspace follows new messages there", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-link:${uid}`, "Lina Link", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  await page.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: object) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const first = (await command({ action: "workspace.create", name: "Zuhause" })).id as string;
  const other = (await command({ action: "workspace.create", name: "Anderswo" })).id as string;
  await command({ action: "workspace.modules", workspaceId: other, turnOn: ["chat"] });
  const list = await (await page.request.get(`/api/chat/channels?workspace=${other}`)).json();
  const channelId = list.channels.find((c: { general: boolean }) => c.general).id as string;
  const send = (text: string) => command({ action: "chat.send", channelId, messageId: randomUUID(), text });
  await send("Schon da");

  await page.goto(`/#workspace=${first}`);
  const workspace = page.locator(".workspace-switch").first();
  await expect(workspace).toContainText("Zuhause", { timeout: 60_000 });
  // Before the app has hydrated, the router puts a changed address back.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
  await page.evaluate((id) => void (location.hash = `chat/${id}`), channelId);
  await expect(page.getByText("Schon da", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(workspace).toContainText("Anderswo", { timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`#chat/${channelId}`));
  await send("Kommt dazu");
  await expect(page.getByText("Kommt dazu", { exact: true })).toBeVisible({ timeout: 20_000 });

  // Leaving by hand is not undone.
  await page.evaluate((id) => void (location.hash = `workspace=${id}`), first);
  await expect(workspace).toContainText("Zuhause", { timeout: 20_000 });
  await page.waitForTimeout(1500);
  await expect(workspace).toContainText("Zuhause");
});
