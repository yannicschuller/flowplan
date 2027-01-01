import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// Reading further up in a conversation: a button leads back to the newest
// message and says how many came meanwhile.
test("chat: back to the newest message after scrolling up", async ({ page, playwright }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-latest:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
    return { uid, token };
  };
  let other: ReturnType<typeof person>;
  let wid: string;
  const command = async (data: object) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    const me = person("Lena Leserin");
    other = person("Mo Melder");
    await page.context().addCookies([{ name: "flowplan_session", value: me.token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    wid = (await command({ action: "workspace.create", name: "Chat mit Verlauf" })).id as string;
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, other.uid, "editor");
  } finally {
    db.close();
  }
  await command({ action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  const channels = await (await page.request.get(`/api/chat/channels?workspace=${wid}`)).json();
  const general = channels.channels.find((c: { general: boolean }) => c.general);
  for (let i = 1; i <= 30; i++) await command({ action: "chat.send", channelId: general.id, messageId: randomUUID(), text: `Zeile ${i}` });

  await page.goto(`/#chat/${general.id}`);
  const list = page.locator(".chat-main .chat-messages");
  const newest = page.getByText("Zeile 30", { exact: true });
  await expect(newest).toBeInViewport({ timeout: 60_000 });
  const back = page.locator(".chat-latest-button");
  await expect(back).toHaveCount(0);
  await list.evaluate((el) => el.scrollTo(0, 0));
  await expect(back).toHaveText("Zur neuesten Nachricht");

  const mo = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { cookie: `flowplan_session=${other.token}`, origin } });
  const sent = await mo.post("/api/command", { data: { action: "chat.send", channelId: general.id, messageId: randomUUID(), text: "Kommt ihr?" } });
  expect(sent.ok(), await sent.text()).toBe(true);
  await mo.dispose();
  await expect(back).toHaveText("1 neue Nachricht", { timeout: 20_000 });
  await back.click();
  await expect(page.getByText("Kommt ihr?", { exact: true })).toBeInViewport();
  await expect(back).toHaveCount(0);
});

// What is written while the conversation is there but the live signals are not
// yet shows once they begin, not only with the next message.
test("chat: a message from before the live signals began is there once they do", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: object) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  try {
    const { id } = await command({ action: "chat.channel.create", spaceId: boot.spaces[0].id, name: `signal-${info.project.name}-${Date.now()}` });
    await command({ action: "chat.send", channelId: id, messageId: randomUUID(), text: "Vorher da" });
    const begin = Promise.withResolvers<void>();
    await page.route("**/api/live?*", async (route) => {
      await begin.promise;
      await route.continue();
    });
    const asked = page.waitForRequest((r) => r.url().includes("/api/live?"));
    await page.goto(`/#chat/${id}`);
    const list = page.locator(".chat-main .chat-messages");
    await expect(list.getByText("Vorher da", { exact: true })).toBeVisible({ timeout: 60_000 });
    await asked;
    await command({ action: "chat.send", channelId: id, messageId: randomUUID(), text: "Dazwischen geschrieben" });
    begin.resolve();
    await expect(list.getByText("Dazwischen geschrieben", { exact: true })).toBeVisible({ timeout: 15_000 });
  } finally {
    await restore();
  }
});
