import { test, expect, type Browser, type BrowserContextOptions, type Locator } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// A person of their own with an empty channel in a workspace with these blocks.
async function channel(browser: Browser, turnOn: string[], device: BrowserContextOptions) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-keyboard:${uid}`, "Tara Taste", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  const context = await browser.newContext({
    locale: "de-DE",
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    ...device,
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${origin}/#home`);
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const answer = await page.request.post("/api/command", { headers: { origin }, data });
    expect(answer.ok(), await answer.text()).toBe(true);
    return await answer.json();
  };
  await command({ action: "workspace.modules", workspaceId: boot.workspace.id, turnOn });
  const space = (boot.spaces as { id: string; deleted_at?: string | null; private?: number }[]).find((s) => !s.deleted_at && !s.private)!;
  const channelId = (await command({ action: "chat.channel.create", spaceId: space.id, name: "tasten" })).id as string;
  return { context, page, errors, command, channelId };
}

// The messages of a conversation by keyboard (components/chat/message-keys.ts,
// components/reactions.tsx): one Tab stop, the arrows from message to message,
// Enter into the tools, the smiley's emojis and back; a message that arrives
// takes nothing away.
test("chat: messages, their tools and a reaction by keyboard", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Keys on the desktop layout.");
  test.setTimeout(180_000);
  const { context, page, errors, command, channelId } = await channel(browser, ["chat"], { viewport: { width: 1280, height: 860 } });
  try {
    const send = (text: string) => command({ action: "chat.send", channelId, messageId: randomUUID(), text });
    for (const text of ["Eins", "Zwei", "Drei"]) await send(text);
    await page.goto(`${origin}/#chat/${channelId}`);
    await page.reload();

    const messages = page.locator("[data-chat-message]");
    const said = (text: string) => messages.filter({ hasText: text });
    await expect(messages).toHaveCount(3, { timeout: 60_000 });
    // One stop, the newest message.
    const stops = page.locator('[data-chat-message][tabindex="0"]');
    await expect(stops).toHaveCount(1);
    await expect(stops).toContainText("Drei");
    await stops.focus();
    await page.keyboard.press("ArrowUp");
    await expect(said("Zwei")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(said("Eins")).toBeFocused();
    await page.keyboard.press("End");
    await expect(said("Drei")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    // A new message moves neither the focus nor the stop.
    await send("Vier");
    await expect(messages).toHaveCount(4, { timeout: 30_000 });
    await expect(said("Zwei")).toBeFocused();
    await expect(stops).toHaveCount(1);

    // Into the tools and back.
    const smiley = said("Zwei").getByRole("button", { name: "Reagieren", exact: true });
    await page.keyboard.press("Enter");
    await expect(smiley).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(said("Zwei").getByRole("button", { name: "Im Thread antworten" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(said("Zwei")).toBeFocused();

    // The emojis: Escape and choosing both go back to the smiley.
    await page.keyboard.press("Enter");
    await smiley.press("Enter");
    const picker = said("Zwei").getByRole("group", { name: "Emoji wählen" });
    await expect(picker).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await expect(smiley).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await expect(picker.getByRole("button", { name: "Mit 👍 reagieren" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(said("Zwei").getByRole("button", { name: /👍 1/ })).toBeVisible();
    await expect(picker).toHaveCount(0);
    await expect(smiley).toBeFocused();
    // A press elsewhere closes it for good.
    await page.keyboard.press("Enter");
    await expect(picker).toBeVisible();
    await said("Vier").click();
    await said("Zwei").hover();
    await expect(smiley).toBeVisible();
    await expect(picker).toHaveCount(0);

    // Editing: the arrows are the field's; saved, the focus is on the message.
    await said("Zwei").getByRole("button", { name: "Weitere Aktionen" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Bearbeiten" }).press("Enter");
    const field = page.getByRole("textbox", { name: "Nachricht bearbeiten" });
    await expect(field).toBeFocused();
    await field.press("ArrowUp");
    await expect(field).toBeFocused();
    await field.fill("Zwei und mehr");
    await field.press("Enter");
    await expect(said("Zwei und mehr")).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

// "Tastatur ausblenden" floats at the right above the on-screen keyboard: the
// message field below keeps its room free also while one types a call's topic
// at the top of the chat, which itself has no gap (#2060).
test("chat: the button that hides the keyboard covers no send button while a call's topic is typed", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "mobile", "The keyboard of a touch phone.");
  test.setTimeout(120_000);
  const { context, page, errors, channelId } = await channel(browser, ["chat", "calls"], { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await page.goto(`${origin}/#chat/${channelId}`);
    await page.reload();
    await page.locator(".chat-call-start").tap({ timeout: 60_000 });
    const card = page.getByRole("dialog", { name: "Anruf im Kanal starten" });
    await card.getByRole("textbox").tap();
    // The app makes its web view shorter by the keyboard.
    await page.setViewportSize({ width: 390, height: 844 - 336 });
    const hide = page.getByRole("button", { name: "Tastatur ausblenden" });
    await expect(hide).toBeVisible();
    const edge = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.x + box.width;
    };
    await expect.poll(async () => (await edge(page.locator(".chat-composer:not(.compact) .chat-composer-send"))) <= (await hide.boundingBox())!.x).toBe(true);
    const field = card.locator(".chat-composer");
    expect((await edge(field)) - (await edge(field.locator(".chat-composer-send")))).toBeLessThan(20);
    // Its "@" stands beside the buttons, not in a row of its own.
    const middle = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.y + box.height / 2;
    };
    expect(Math.abs((await middle(card.getByRole("button", { name: "Person erwähnen" }))) - (await middle(field.locator(".chat-composer-send"))))).toBeLessThan(4);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
