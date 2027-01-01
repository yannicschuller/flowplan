import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Going back and forth between two conversations: the first time rows with
// pictures stand where the messages will be, the second time the messages
// are there at once, at the newest one, and what came meanwhile follows.
test("chat: a conversation one was in shows at once when one comes back", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  const command = async (data: object) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  let wid: string;
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-reopen:${uid}`, "Wanda Wechsel", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
    await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    wid = (await command({ action: "workspace.create", name: "Chat hin und her" })).id as string;
  } finally {
    db.close();
  }
  await command({ action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${wid}`)).json();
  const channel = async (name: string, lines: number) => {
    const { id } = await command({ action: "chat.channel.create", spaceId: boot.spaces[0].id, name });
    for (let i = 1; i <= lines; i++) await command({ action: "chat.send", channelId: id, messageId: randomUUID(), text: `${name} ${i}` });
    return id as string;
  };
  const one = await channel("eins", 30),
    two = await channel("zwei", 2);

  // The messages come only when the test says so.
  let gate: PromiseWithResolvers<void> | null = Promise.withResolvers<void>();
  await page.route(/\/api\/chat\/messages\?/, async (route) => {
    await gate?.promise;
    await route.continue().catch(() => {});
  });
  const list = page.locator(".chat-main .chat-messages");
  const open = (id: string) => page.evaluate((target) => void (location.hash = target), `chat/${id}`);
  await page.goto(`/#chat/${one}`);
  await expect(list.locator(".skeleton-list .sk-avatar").first()).toBeVisible({ timeout: 60_000 });
  gate.resolve();
  gate = null;
  await expect(page.getByText("eins 30", { exact: true })).toBeInViewport();
  await expect(list.locator(".skeleton")).toHaveCount(0);
  await open(two);
  await expect(page.getByText("zwei 2", { exact: true })).toBeVisible();

  await command({ action: "chat.send", channelId: one, messageId: randomUUID(), text: "inzwischen" });
  gate = Promise.withResolvers<void>();
  await open(one);
  await expect(page.getByText("eins 30", { exact: true })).toBeInViewport();
  await expect(page.getByText("inzwischen", { exact: true })).toHaveCount(0);
  gate.resolve();
  gate = null;
  await expect(page.getByText("inzwischen", { exact: true })).toBeInViewport();
  await expect(list.locator("[data-chat-message]")).toHaveCount(31);
});
