import { test, expect } from "@playwright/test";

// A 1×1 PNG.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

// #760: the publish dialog revokes the blob URL of a removed picture only –
// the pictures still shown keep working URLs (a remount of the thumbnail
// fetches it again).
test("preview pictures keep their blob URLs while they are shown", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same dialog on mobile.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const revoked: string[] = [];
    Object.assign(window, { revoked });
    const original = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      original(url);
    };
  });
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Ablauf Bilder ${Date.now()}`, kind: "workflow" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const pageId = (await response.json()).id;
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: "Im Marketplace veröffentlichen …" }).click();
  const dialog = page.getByRole("dialog");
  const input = dialog.locator(".marketplace-add-picture input[type=file]");
  const thumbs = dialog.locator(".marketplace-thumbs img");
  await input.setInputFiles({ name: "eins.png", mimeType: "image/png", buffer: png });
  await expect(thumbs).toHaveCount(1);
  await input.setInputFiles({ name: "zwei.png", mimeType: "image/png", buffer: png });
  await input.setInputFiles({ name: "drei.png", mimeType: "image/png", buffer: png });
  await expect(thumbs).toHaveCount(3);
  const removed = await thumbs.nth(1).getAttribute("src");
  await dialog.getByRole("button", { name: "Vorschaubild 2 entfernen" }).click();
  await expect(thumbs).toHaveCount(2);

  const kept = await thumbs.evaluateAll((imgs: HTMLImageElement[]) => imgs.map((i) => i.src));
  const revoked = await page.evaluate(() => {
    const w: Window & { revoked?: string[] } = window;
    if (w.revoked === undefined) throw new Error("Missing revoked");
    return w.revoked;
  });
  expect(revoked).toContain(removed);
  for (const src of kept) expect(revoked).not.toContain(src);
  // A fresh image (as after a remount) still loads every kept picture.
  const widths = await page.evaluate(
    (srcs) =>
      Promise.all(
        srcs.map(
          (src) =>
            new Promise<number>((resolve) => {
              const img = new Image();
              img.onload = () => resolve(img.naturalWidth);
              img.onerror = () => resolve(0);
              img.src = src;
            }),
        ),
      ),
    kept,
  );
  expect(widths).toEqual([1, 1]);
  expect(errors).toEqual([]);
});
