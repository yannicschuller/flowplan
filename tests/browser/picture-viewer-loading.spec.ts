import { test, expect, type Page } from "@playwright/test";

// A photo in the viewer on a slow connection (components/
// expand-viewer-picture.ts): the frame stands at once in its final size and
// place with the server's small version in it, the photo takes its place
// without moving anything, the next one is fetched ahead, and one that does
// not come offers "Erneut versuchen". Lists load small versions only.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// A photo's own address, without the small versions.
const WHOLE = /\/api\/files\/[0-9a-f-]{36}$/;

async function photos(page: Page, count: number) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Fotos ${Date.now()}`, kind: "database" });
  const initial = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "media", name: "Fotos", type: "files" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], wrapCells: true, recordOpen: "side" }],
  });
  await page.goto("about:blank");
  const urls: string[] = [];
  for (let i = 0; i < count; i++) {
    const data = await page.evaluate((i) => {
      const canvas = document.createElement("canvas");
      canvas.width = 2400;
      canvas.height = 1600;
      const c = canvas.getContext("2d")!;
      // Noise, so that the photo weighs something.
      const pixels = c.createImageData(2400, 1600);
      for (let k = 0, n = i + 1; k < pixels.data.length; k += 4) {
        n = (n * 1103515245 + 12345) & 0x7fffffff;
        pixels.data.set([n & 255, (n >> 8) & 255, (n >> 16) & 255, 255], k);
      }
      c.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
    }, i);
    const response = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId: p.id, file: { name: `foto-${i + 1}.jpg`, mimeType: "image/jpeg", buffer: Buffer.from(data, "base64") } },
    });
    expect(response.ok(), await response.text()).toBe(true);
    urls.push((await response.json()).url);
  }
  await command({ action: "row.create", pageId: p.id, cells: { title: "Reise", media: urls } });
  return { pageId: p.id as string, urls, command };
}

test("a photo opens in its place with its small version, and the next one is there already", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "the table's cards on phones have no thumbnails");
  const { pageId, urls, command } = await photos(page, 3);
  const whole: string[] = [];
  page.on("request", (request) => void (WHOLE.test(request.url()) && whole.push(new URL(request.url()).pathname)));
  // Every photo waits until the test lets it through.
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  await page.route(WHOLE, async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(`/#page=${pageId}`);
  const thumbs = page.locator("a.file-thumb img");
  await expect(thumbs).toHaveCount(3, { timeout: 30_000 });
  await expect.poll(() => thumbs.first().evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(480);
  expect(whole, "the list loads small versions only").toEqual([]);

  await thumbs.first().click();
  const viewer = page.locator(".expand-viewer");
  const frame = viewer.locator(".expand-viewer-frame");
  await expect(frame).toHaveAttribute("data-placed", "");
  await expect(frame.locator("span.expand-viewer-content")).toHaveCount(1);
  const before = (await frame.boundingBox())!;
  await expect(viewer.getByRole("status", { name: "Wird geladen …" })).toBeVisible();
  open();
  await expect(frame.locator("span.expand-viewer-content")).toHaveCount(0);
  await expect(viewer.getByRole("status", { name: "Wird geladen …" })).toHaveCount(0);
  const after = (await frame.boundingBox())!;
  for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(after[side] - before[side]), side).toBeLessThan(1);
  expect(await viewer.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2400);
  // The next one without being asked for, the one after it not yet.
  await expect.poll(() => whole).toContain(urls[1]);
  expect(whole).not.toContain(urls[2]);
  await page.keyboard.press("ArrowRight");
  await expect(viewer.locator(".expand-viewer-count")).toHaveText("2 / 3");
  await expect(frame).toHaveAttribute("data-placed", "");
  await expect.poll(() => whole).toContain(urls[2]);
  await command({ action: "page.delete", pageId });
});

test("a photo that does not come offers to try again", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "the table's cards on phones have no thumbnails");
  const { pageId, command } = await photos(page, 1);
  await page.goto(`/#page=${pageId}`);
  const thumb = page.locator("a.file-thumb img");
  await expect(thumb).toBeVisible({ timeout: 30_000 });
  await page.route(WHOLE, (route) => route.abort());
  await thumb.click();
  const viewer = page.locator(".expand-viewer");
  await expect(viewer.getByRole("alert")).toBeVisible();
  await page.unroute(WHOLE);
  await viewer.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(viewer.getByRole("alert")).toHaveCount(0);
  await expect.poll(() => viewer.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2400);
  await expect(viewer, "the press on the button did not close the viewer").toBeVisible();
  await command({ action: "page.delete", pageId });
});
