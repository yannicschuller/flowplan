import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// Video clips (lib/clips.ts): recorded with Chromium's fake camera and
// microphone in the chat's composer and with "/Clip" on a page – a
// preview, "Neu aufnehmen", then sent or inserted; the player has 1×–2×.
// Without a local Whisper there is no transcript. These launch options
// replace the config's, so they keep its choice of browser.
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

// Records about two seconds with the camera in the open recorder.
async function record(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Clip aufnehmen" });
  await expect(dialog.getByRole("radio", { name: "Kamera" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "Aufnahme starten" }).click();
  await expect(dialog.locator(".clip-time strong")).toHaveText("0:02", { timeout: 10_000 });
  // The clock is no live region (#2025).
  await expect(dialog.getByRole("timer")).toHaveCount(1);
  await expect(dialog.locator("[aria-live] .clip-time, .clip-time [aria-live], .clip-time[aria-live]")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Aufnahme beenden" }).click();
  await expect(dialog.getByLabel("Vorschau des Clips")).toBeVisible({ timeout: 10_000 });
  return dialog;
}

test("a clip is recorded, re-recorded and sent in the chat, and plays at 1.5×", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on phones.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  await page.goto(`${origin}/#home`);
  await page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
  const nav = page.locator("[data-chat-nav]");
  await expect(nav).toBeVisible({ timeout: 60_000 });
  await nav.getByRole("link", { name: /^Allgemein/ }).first().click();
  await page.getByRole("button", { name: "Clip aufnehmen" }).click();
  let dialog = await record(page);
  // Not happy: once more.
  await dialog.getByRole("button", { name: "Neu aufnehmen" }).click();
  // The recording is gone then: asked first, and Escape keeps it.
  const question = page.getByRole("alertdialog", { name: "Aufnahme verwerfen?" });
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(dialog.getByLabel("Vorschau des Clips")).toBeVisible();
  await dialog.getByRole("button", { name: "Neu aufnehmen" }).click();
  await question.getByRole("button", { name: "Verwerfen" }).click();
  await expect(dialog.getByRole("button", { name: "Aufnahme starten" })).toBeVisible();
  dialog = await record(page);
  await dialog.getByRole("button", { name: "Clip anhängen" }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  const chip = page.locator(".chat-composer-files .chip").filter({ hasText: /^Clip .*\.webm/ });
  await expect(chip).toBeVisible();
  await page.getByRole("button", { name: "Senden", exact: true }).click();

  const message = page.locator("[data-chat-message]").filter({ has: page.locator(".clip-player") }).last();
  await expect(message).toBeVisible({ timeout: 30_000 });
  const video = message.locator("video.clip-video");
  await expect(video).toHaveAttribute("src", /^\/api\/files\/[0-9a-f-]{36}$/);
  await message.getByRole("button", { name: "1,5×" }).click();
  await expect(message.getByRole("button", { name: "1,5×" })).toHaveAttribute("aria-pressed", "true");
  expect(await video.evaluate((v) => (v as HTMLVideoElement).playbackRate)).toBe(1.5);
  // No local Whisper here: no transcript, nothing pending.
  await expect(message.locator(".clip-transcript")).toHaveCount(0);
  const fileId = (await video.getAttribute("src"))!.split("/").pop();
  const clip = await (await page.request.get(`/api/clips/${fileId}`)).json();
  expect(clip).toMatchObject({ fileId, source: "camera", transcript: "none", text: null });
  expect(clip.seconds).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("/Clip on a page inserts a clip block that stays one after reloading", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on phones.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Clip ${Date.now()}`, kind: "document" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const pageId = (await created.json()).id;
  await page.goto(`${origin}/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/clip");
  await expect(page.locator(".slash-menu")).toBeVisible();
  await page.keyboard.press("Enter");
  const dialog = await record(page);
  // The upload fails: the recorder is back with the clip, for another try.
  await page.route("**/api/upload", (route) => route.fulfill({ status: 500, json: { error: "Kein Platz" } }), { times: 1 });
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(page.getByText("Kein Platz")).toBeVisible();
  await expect(dialog.getByLabel("Vorschau des Clips")).toBeVisible();
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  const block = editor.locator(".clip-block");
  await expect(block.locator("video.clip-video")).toBeVisible({ timeout: 30_000 });
  await expect(block.getByRole("button", { name: "2×" })).toBeVisible();
  const src = await block.locator("video").getAttribute("src");
  const fileId = src!.split("/").pop();
  // Registered as a clip of the page.
  await expect.poll(async () => (await page.request.get(`/api/clips/${fileId}`)).status(), { timeout: 15_000 }).toBe(200);
  // Saved as a clip: after reloading still the player.
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true }).locator(".clip-block video.clip-video")).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("a recorder closed while the browser still asks for the camera leaves nothing on", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on phones.");
  test.setTimeout(120_000);
  // The camera is allowed only when the spec says so.
  await page.addInitScript(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    const real = media.getUserMedia.bind(media);
    const held = { grant: null as (() => void) | null, tracks: [] as MediaStreamTrack[] };
    Object.assign(window, { held });
    media.getUserMedia = async (wanted) => {
      await new Promise<void>((resolve) => (held.grant = resolve));
      const stream = await real(wanted);
      held.tracks = stream.getTracks();
      return stream;
    };
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  const { channels } = await (await page.request.get(`/api/chat/channels?workspace=${boot.workspace.id}`)).json();
  await page.goto(`${origin}/#chat/${channels.find((c: { general: boolean }) => c.general).id}`);
  await page.getByRole("button", { name: "Clip aufnehmen" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: "Clip aufnehmen" });
  await dialog.getByRole("button", { name: "Aufnahme starten" }).click();
  type Held = { held: { grant: (() => void) | null; tracks: MediaStreamTrack[] } };
  await expect.poll(() => page.evaluate(() => !!(window as unknown as Held).held.grant)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => (window as unknown as Held).held.grant!());
  await expect.poll(() => page.evaluate(() => (window as unknown as Held).held.tracks.map((track) => track.readyState)), { timeout: 15_000 }).toEqual(["ended", "ended"]);
});
