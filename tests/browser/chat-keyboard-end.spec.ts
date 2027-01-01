import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { fakeIosKeyboard, keyboard } from "./ios-keyboard";

// iPhone and iPad: the newest messages stay in view while the on-screen
// keyboard comes and goes, in a conversation and in a thread.
test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function chat(page: Page) {
  await fakeIosKeyboard(page);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const workspaceId = (await command({ action: "workspace.create", name: "Chat und Tastatur" })).id as string;
  await command({ action: "workspace.modules", workspaceId, turnOn: ["chat"] });
  const list = await (await page.request.get(`/api/chat/channels?workspace=${workspaceId}`)).json();
  const channelId = list.channels.find((c: { general: boolean }) => c.general).id as string;
  const send = async (text: string, threadId?: string) => {
    const messageId = randomUUID();
    await command({ action: "chat.send", channelId, messageId, text, ...(threadId ? { threadId } : {}) });
    return messageId;
  };
  // In its own workspace: only there the live signals of this chat arrive.
  const open = async () => {
    await page.goto(`/#workspace=${workspaceId}`);
    await expect(page.locator(".workspace-switch").first()).toContainText("Chat und Tastatur", { timeout: 60_000 });
    await page.goto(`/#chat/${channelId}`);
  };
  return { send, open };
}
// Inside the part above the keyboard.
const visible = (page: Page, selector: string) =>
  page.locator(selector).last().evaluate((el) => {
    const box = el.getBoundingClientRect(),
      vv = window.visualViewport!;
    return box.height > 0 && box.top >= vv.offsetTop - 1 && box.bottom <= vv.offsetTop + vv.height + 1;
  });
const fromEnd = (page: Page, selector: string) => page.locator(selector).evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));

for (const size of [{ width: 390, height: 844 }, { width: 834, height: 1194 }])
  test(`a conversation keeps its newest messages with the keyboard (${size.width} px)`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    const { open, send } = await chat(page);
    // Long enough to scroll on an iPad as well.
    for (let i = 1; i <= 40; i++) await send(i < 40 ? `Nachricht ${i}\nmit einer zweiten\nund einer dritten Zeile` : "Nachricht 40");
    await open();
    const list = ".chat-main .chat-messages";
    await expect(page.getByText("Nachricht 40", { exact: true })).toBeInViewport({ timeout: 60_000 });
    const field = page.locator(".chat-composer textarea").first();
    const height = () => page.locator(list).evaluate((el) => el.clientHeight);
    const full = await height();
    for (let round = 0; round < 2; round++) {
      await field.tap();
      // First the bottom bar goes, then iOS moves the page.
      await keyboard(page, 336, 0);
      await page.waitForTimeout(round ? 0 : 60);
      await keyboard(page, 336, 336);
      await expect.poll(() => fromEnd(page, list)).toBeLessThan(3);
      await page.waitForTimeout(1_300);
      expect(await fromEnd(page, list)).toBeLessThan(3);
      expect(await visible(page, `${list} [data-chat-message]`)).toBe(true);
      await field.evaluate((el: HTMLElement) => el.blur());
      await keyboard(page, 0);
      await expect.poll(() => fromEnd(page, list)).toBeLessThan(3);
    }
    // Reading further up stays there. The list has its height back first:
    // what it grows by afterwards would count as the way to the end.
    await expect.poll(height).toBe(full);
    await page.locator(list).evaluate((el) => el.scrollTo(0, el.scrollTop - 400));
    await page.waitForTimeout(200);
    const before = await fromEnd(page, list);
    expect(before).toBeGreaterThan(300);
    await send("Kommt dazu");
    await expect(page.getByText("Kommt dazu", { exact: true })).toHaveCount(1, { timeout: 20_000 });
    expect(await fromEnd(page, list)).toBeGreaterThan(300);
  });

test("a thread opens at its newest reply; head, field and Send stay in view with the keyboard", async ({ page }) => {
  test.setTimeout(120_000);
  const { open, send } = await chat(page);
  const parent = await send("Worum es geht");
  for (let i = 1; i <= 25; i++) await send(`Antwort ${i}`, parent);
  await open();
  await page.locator(".chat-thread-link").click({ timeout: 60_000 });
  const list = ".chat-thread-messages";
  await expect(page.locator(list).getByText("Antwort 25", { exact: true })).toBeInViewport();
  const field = page.locator(".chat-thread .chat-composer textarea");
  await field.tap();
  await keyboard(page, 336, 0);
  await keyboard(page, 336, 336);
  await expect.poll(() => visible(page, ".chat-thread .chat-header button")).toBe(true);
  await expect.poll(() => fromEnd(page, list)).toBeLessThan(3);
  await field.fill("Von mir");
  await page.locator(".chat-thread").getByRole("button", { name: "Senden", exact: true }).tap();
  await expect(page.locator(list).getByText("Von mir", { exact: true })).toBeInViewport();
  await expect.poll(() => visible(page, `${list} [data-chat-message]`)).toBe(true);
  // Held sideways: the thread is above the keyboard as a whole.
  await field.tap();
  await page.setViewportSize({ width: 844, height: 390 });
  await keyboard(page, 209, 0);
  await field.fill("Quer");
  for (const part of [".chat-thread textarea", ".chat-thread .chat-composer-send button"]) await expect.poll(() => visible(page, part), { message: part }).toBe(true);
  await page.locator(".chat-thread").getByRole("button", { name: "Senden", exact: true }).tap();
  await expect(page.locator(list).getByText("Quer", { exact: true })).toHaveCount(1);
});
