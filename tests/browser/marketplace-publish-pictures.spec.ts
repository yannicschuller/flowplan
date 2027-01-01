import { test, expect, type Page } from "@playwright/test";

// A 1×1 PNG.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

// The publish dialog of a new workflow.
async function openPublish(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "workflow" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const pageId = (await response.json()).id;
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: "Im Marketplace veröffentlichen …" }).click();
  return { boot, dialog: page.getByRole("dialog") };
}

// #2063: the main button stood alone in a second row.
test("the buttons stand in one line on a computer, below each other on a phone", async ({ page }, info) => {
  const { boot, dialog } = await openPublish(page, "Ablauf Knöpfe");
  // Until the dialog has unfolded.
  const check = (main: string) =>
    expect(async () => {
      const [row, ...buttons] = await Promise.all(
        [dialog.locator(".marketplace-actions"), ...["Herunterladen", "Im Marketplace öffnen", main].map((name) => dialog.getByRole("button", { name, exact: true }))].map(async (l) => (await l.boundingBox())!),
      );
      if (info.project.name === "desktop") {
        for (const b of buttons) expect(Math.abs(b.y - buttons[0].y)).toBeLessThan(2);
        expect(Math.abs(buttons[0].x - row.x)).toBeLessThan(2);
        expect(Math.abs(buttons[2].x + buttons[2].width - row.x - row.width)).toBeLessThan(2);
      } else for (const b of buttons) expect(Math.abs(b.width - row.width)).toBeLessThan(2);
    }).toPass({ timeout: 10_000 });
  await expect(dialog.getByRole("button", { name: "Verbinden …" })).toBeVisible({ timeout: 30_000 });
  await check("Verbinden …");
  // Connected, as the marketplace's window would leave it.
  await page.evaluate(
    ([key, grant]) => localStorage.setItem(key, grant),
    [`flowplan-marketplace-grant:${boot.user.id}`, JSON.stringify({ origin: boot.instance.marketplace.origin, token: `mpg_${"x".repeat(43)}`, expiresAt: Date.now() + 86_400_000, name: "Mara" })],
  );
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await page.getByRole("button", { name: "Im Marketplace veröffentlichen …" }).click();
  await expect(dialog.getByRole("button", { name: "Einreichen", exact: true })).toBeVisible({ timeout: 30_000 });
  await check("Einreichen");
});

// #760: the publish dialog revokes the blob URL of a removed picture only –
// the pictures still shown keep working URLs (a remount of the thumbnail
// fetches it again).
test("preview pictures keep their blob URLs while they are shown", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same dialog on mobile.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const revoked: string[] = [];
    (window as unknown as { revoked: string[] }).revoked = revoked;
    const original = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      original(url);
    };
  });
  const { dialog } = await openPublish(page, "Ablauf Bilder");
  const input = dialog.getByLabel("Bild hinzufügen").and(dialog.locator("input[type=file]"));
  const thumbs = dialog.locator(".marketplace-thumbs img");
  await input.setInputFiles({ name: "eins.png", mimeType: "image/png", buffer: png });
  await expect(thumbs).toHaveCount(1);
  await input.setInputFiles({ name: "zwei.png", mimeType: "image/png", buffer: png });
  await input.setInputFiles({ name: "drei.png", mimeType: "image/png", buffer: png });
  await expect(thumbs).toHaveCount(3);
  const removed = await thumbs.nth(1).getAttribute("src");
  await dialog.getByRole("button", { name: "Vorschaubild 2 entfernen" }).click();
  await expect(thumbs).toHaveCount(2);

  const kept = await thumbs.evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).src));
  const revoked = await page.evaluate(() => (window as unknown as { revoked: string[] }).revoked);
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
