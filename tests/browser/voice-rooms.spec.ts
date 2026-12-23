import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { switchOn } from "./workspace-modules";
import { createdResult } from "../helpers/created-result";

// A voice room (schema 187, modules/chat/chat-rules.ts): a channel whose call is
// always open. One click on the phone beside it in the sidebar joins –
// no announcement, no ringing; who is in it shows under the channel; after
// hanging up the room stays joinable. Chromium's fake microphone and
// camera; these launch options replace the config's, so they keep its
// choice of browser.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone", "camera"],
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

test("a voice room is joined with one click in the sidebar and lists who is in it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id, ["calls", "chat"]);
  const name = `lounge-${randomUUID().slice(0, 6)}`;
  const r = await page.request.post("/api/command", { data: { action: "chat.channel.create", spaceId: boot.spaces[0].id, name, voice: true }, headers: { origin } });
  expect(r.ok(), await r.text()).toBe(true);
  const channelId = createdResult(await r.json()).id;

  await page.goto(`${origin}/#home`);
  const nav = page.locator("[data-chat-nav]");
  // The sidebar's Chat tab (#1082); a click before the page has started is lost.
  await expect(async () => {
    if (!(await nav.isVisible())) await page.getByRole("tab", { name: /^Chat/ }).click();
    await expect(nav).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 60_000 });
  const room = nav.locator(`[data-voice-room="${channelId}"]`);
  await expect(room).toBeVisible({ timeout: 30_000 });
  await expect(room.locator(".chat-voice-people")).toHaveCount(0);

  // One click: in the call, without opening the channel first.
  await room.getByRole("button", { name: new RegExp(`^Sprachraum .*${name}.* beitreten$`) }).click();
  await expect(page.locator(".side-panel-call .call-tile")).toHaveCount(1, { timeout: 15_000 });
  // Listed under the channel – live, from the call's signal.
  await expect(room.locator(".chat-voice-people li")).toHaveCount(1, { timeout: 30_000 });
  await expect(room.locator(".chat-voice-people")).toContainText(boot.user.name);

  // The channel: its chat stays, no "started a call" message.
  await room.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.locator(".chat-voice-bar")).toContainText("Sprachraum · 1 drin", { timeout: 15_000 });
  await expect(page.locator("[data-chat-message]").filter({ hasText: "hat einen Anruf gestartet" })).toHaveCount(0);

  // Hanging up: the list empties, the room stays joinable.
  await page.locator(".side-panel-call").getByRole("button", { name: "Auflegen" }).click();
  await expect(room.locator(".chat-voice-people")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".chat-voice-bar")).toContainText("gerade niemand drin", { timeout: 15_000 });
  await expect(page.locator(".chat-voice-bar").getByRole("button", { name: "Beitreten" })).toBeVisible();
  expect(errors).toEqual([]);
});
