import { test, expect } from "@playwright/test";
import { samplePdf } from "../helpers/pdf";

// Previews of PDFs (components/pdf-document.tsx PdfThumbnail): each needs the
// whole file, so only those near the screen load, three at a time, and a
// document nobody shows any more is closed again (lib/shared-documents.ts).
// One that was closed opens in the viewer all the same.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const COUNT = 24;

test("a page with many PDFs loads the previews near the screen, three at a time", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Verträge ${Date.now()}`, kind: "document" });
  let html = "";
  for (let i = 1; i <= COUNT; i++) {
    const name = `Vertrag ${i}.pdf`;
    const uploaded = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId: id, file: { name, mimeType: "application/pdf", buffer: samplePdf([`Vertrag Nummer ${i}`]) } },
    });
    expect(uploaded.ok()).toBe(true);
    const { url } = await uploaded.json();
    html += `<div data-pdf="${url}" data-title="${name}" data-display="compact" class="pdf-block"><a href="${url}">${name}</a></div>`;
  }
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${id}`)).json()).generation;
  await command({ action: "document.sync", workspaceId: boot.workspace.id, pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });

  let running = 0,
    most = 0;
  const asked: string[] = [];
  await page.route(/\/api\/files\/[0-9a-f-]{36}$/, async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    most = Math.max(most, ++running);
    await new Promise((done) => setTimeout(done, 150));
    running--;
    await route.continue();
  });
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const previews = editor.locator("canvas.pdf-thumb");
  await expect(previews).toHaveCount(COUNT, { timeout: 20_000 });
  // The page's own proportions stand once it is drawn.
  const drawn = (n: number) => expect(previews.nth(n)).toHaveAttribute("style", /aspect-ratio/, { timeout: 20_000 });
  await drawn(0);
  await expect.poll(() => running).toBe(0);
  expect(asked.length).toBeLessThan(COUNT);
  expect(most).toBeLessThanOrEqual(3);

  // Further down they load when one gets there; the first stays as drawn.
  await previews.nth(COUNT - 1).scrollIntoViewIfNeeded();
  await drawn(COUNT - 1);
  await previews.nth(0).scrollIntoViewIfNeeded();
  await drawn(0);
  expect(new Set(asked).size).toBe(asked.length);
  expect(most).toBeLessThanOrEqual(3);

  // Most documents are closed by now: the viewer loads its own again.
  await editor.getByRole("button", { name: "PDF „Vertrag 1.pdf“ öffnen", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Vertrag 1.pdf" });
  await expect(viewer.locator("canvas.pdf-page")).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(() => viewer.locator("canvas.pdf-page").evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(300);
  expect(errors).toEqual([]);
});
