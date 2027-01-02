import { test, expect } from "@playwright/test";
import { diagramPng } from "../helpers/png";

// Pictures of a published page: lazy in the server's own HTML, and the text
// below one does not move when it arrives – also without JavaScript.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

for (const scripts of [true, false])
  test(`a published picture keeps its room while it loads${scripts ? "" : ", without JavaScript"}`, async ({ page, browser }, info) => {
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const command = async (data: Record<string, unknown>) => {
      const response = await page.request.post("/api/command", { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const { id: pageId } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Werkstatt ${info.project.name} ${Date.now()}`, kind: "document" });
    const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name: "skizze.png", mimeType: "image/png", buffer: diagramPng() } } });
    const { url } = await upload.json();
    const { htmlState } = await import("../../lib/document-server");
    const { generation } = await (await page.request.get(`/api/pages/${pageId}`)).json();
    const html = `<p>Die Skizze:</p><img src="${url}" alt="Skizze"><p>Am Montag geht es los.</p>${"<p>Text</p>".repeat(200)}<img src="${url}" alt="Weit unten">`;
    await command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
    await command({ action: "page.publish", pageId, enabled: true });
    const token = (await (await page.request.get(`/api/pages/${pageId}`)).json()).page.public_token as string;

    const context = await browser.newContext({ javaScriptEnabled: scripts, viewport: page.viewportSize()!, storageState: { cookies: [], origins: [] } });
    try {
      const visitor = await context.newPage();
      let letGo = () => {};
      const held = new Promise<void>((done) => (letGo = done));
      await visitor.route("**/api/share/*/files/*", async (route) => {
        await held;
        await route.continue();
      });
      await visitor.goto(`${origin}/share/${token}`, { waitUntil: "commit" });
      const below = visitor.getByText("Am Montag geht es los.");
      await expect(below).toBeVisible();
      const picture = visitor.getByAltText("Skizze");
      await expect(picture).toHaveAttribute("loading", "lazy");
      const before = (await below.boundingBox())!.y;
      expect((await picture.boundingBox())!.height).toBeGreaterThan(50);
      letGo();
      await expect.poll(async () => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      expect(Math.abs((await below.boundingBox())!.y - before)).toBeLessThan(1);
    } finally {
      await context.close();
    }
  });
