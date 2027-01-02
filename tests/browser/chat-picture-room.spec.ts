import { test, expect } from "@playwright/test";
import { diagramPng } from "../helpers/png";
import { switchOn } from "./workspace-modules";

// A picture in a message keeps its room while it loads: the message below it
// does not move when it arrives.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// The chat is off in the demo's workspace, and off again for the next spec.
let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

test("a picture in a message arrives without moving what stands below it", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  const channel = (await command({ action: "chat.channel.create", spaceId: boot.spaces[0].id, name: `bilder-${info.project.name}-${Date.now()}` })) as { id?: string; channel?: { id: string } };
  const channelId = channel.channel?.id ?? channel.id!;
  const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { purpose: "chat", channelId, file: { name: "plan.png", mimeType: "image/png", buffer: diagramPng(900, 600) } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { id: fileId } = await upload.json();
  await command({ action: "chat.send", channelId, text: "Der Plan", attachments: [fileId] });
  await command({ action: "chat.send", channelId, text: "Darunter" });

  let letGo = () => {};
  const held = new Promise<void>((done) => (letGo = done));
  // Its small version is what the message shows.
  await page.route(`**/api/files/${fileId}?small=*`, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/#chat/${channelId}`);
  const picture = page.locator(".chat-file-image img");
  await expect(picture).toBeVisible();
  await expect(page.getByText("Darunter")).toBeVisible();
  const before = (await picture.boundingBox())!;
  expect(before.height / before.width).toBeCloseTo(2 / 3, 1);
  expect(await picture.evaluate((img: HTMLImageElement) => img.complete)).toBe(false);
  letGo();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(720);
  const after = (await picture.boundingBox())!;
  expect(Math.abs(after.height - before.height)).toBeLessThan(1);
  expect(Math.abs(after.width - before.width)).toBeLessThan(1);
});
