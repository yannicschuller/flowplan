import { test, expect } from "@playwright/test";
import { samplePdf } from "../helpers/pdf";

// A PDF in a document shows its first page; a click opens the viewer with
// all pages, zoom and download.
test("PDF preview in a document and the viewer", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(await response.text());
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `PDF ${info.project.name} ${Date.now()}`, kind: "document" });
  const uploaded = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: {
      pageId: p.id,
      file: { name: "Angebot.pdf", mimeType: "application/pdf", buffer: samplePdf(["Seite eins", "Seite zwei"]) },
    },
  });
  const { url } = await uploaded.json();
  const data = await (await page.request.get(`/api/pages/${p.id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "document.sync",
    workspaceId: boot.workspace.id,
    pageId: p.id,
    generation: data.generation,
    update: Buffer.from(
      htmlState(`<p>Unser Angebot:</p><div data-pdf="${url}" data-title="Angebot.pdf" class="pdf-block"><a href="${url}">Angebot.pdf</a></div>`),
    ).toString("base64"),
  });
  await page.goto(`/#page=${p.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const card = editor.getByRole("button", { name: "PDF „Angebot.pdf“ öffnen" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  // The first page is drawn as the preview.
  await expect.poll(() => card.locator("canvas").evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(100);
  await card.click();
  const viewer = page.getByRole("dialog", { name: "Angebot.pdf" });
  await expect(viewer).toBeVisible();
  if (info.project.name === "desktop") await expect(viewer).toContainText("Seite 1 von 2");
  await expect(viewer.locator("canvas.pdf-page")).toHaveCount(2);
  await expect.poll(() => viewer.locator("canvas.pdf-page").first().evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(300);
  await expect(viewer.getByRole("link", { name: "Herunterladen" })).toHaveAttribute("href", url);
  if (info.project.name === "desktop") {
    await viewer.getByRole("button", { name: "Vergrößern" }).click();
    await expect(viewer).toContainText("125 %");
  } else {
    // Phones: annotating, the download, "…" and closing, each for a finger,
    // leave the file's name room; the rest is a sheet over the viewer.
    const tools = viewer.locator(".pdf-viewer-actions").locator("button, a");
    await expect(tools).toHaveCount(4);
    for (const box of await tools.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect((await viewer.getByText("Angebot.pdf", { exact: true }).boundingBox())!.width).toBeGreaterThan(120);
    const more = viewer.getByRole("button", { name: "Weitere Aktionen" });
    await more.click();
    const menu = page.getByRole("dialog", { name: "Weitere Aktionen" });
    for (const name of ["Umbenennen", "Versionen", "Verkleinern"]) await expect(menu.getByRole("menuitem", { name })).toBeVisible();
    // By its class: under the open sheet the viewer has no role to be found by.
    const wide = async () => (await page.locator(".pdf-viewer .pdf-page-wrap").first().boundingBox())!.width;
    const before = await wide();
    await menu.getByRole("menuitem", { name: "Vergrößern" }).click();
    await expect(menu.getByRole("menuitem", { name: "Vergrößern" })).toContainText("125 %");
    await expect.poll(async () => Math.round(((await wide()) / before) * 100)).toBe(125);
    // Back closes the sheet, not the viewer.
    await page.goBack();
    await expect(menu).toHaveCount(0);
    await expect(more).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("while a large PDF arrives the viewer says how much is there", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `PDF langsam ${Date.now()}`, kind: "document" },
  });
  const { id } = await created.json();
  const uploaded = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: id, file: { name: "Pläne.pdf", mimeType: "application/pdf", buffer: samplePdf(["Grundriss", "Schnitt"]) } },
  });
  const { url } = await uploaded.json();
  // The first half of the file arrives, the other when the test says so.
  await page.addInitScript((file) => {
    const fetched = window.fetch;
    const held = window as unknown as { rest?: () => void };
    window.fetch = async (input, init) => {
      const response = await fetched(input, init);
      if (!String(input instanceof Request ? input.url : input).includes(file)) return response;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const half = Math.ceil(bytes.length / 2);
      const body = new ReadableStream({
        start(stream) {
          stream.enqueue(bytes.slice(0, half));
          held.rest = () => (stream.enqueue(bytes.slice(half)), stream.close());
        },
      });
      return new Response(body, { headers: { "content-length": String(bytes.length) } });
    };
  }, url);
  await page.goto(`/#page=${id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.evaluate((src) => window.dispatchEvent(new CustomEvent("flowplan:pdf", { detail: { src, title: "Pläne.pdf" } })), url);
  const viewer = page.getByRole("dialog", { name: "Pläne.pdf" });
  const bar = viewer.getByRole("progressbar", { name: "PDF wird geladen …" });
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute("aria-valuenow", /^(49|50|51)$/);
  await expect(viewer.getByText(/^\d.* von \d/)).toBeVisible();
  await page.evaluate(() => (window as unknown as { rest: () => void }).rest());
  await expect(viewer.locator("canvas.pdf-page")).toHaveCount(2, { timeout: 20_000 });
  await expect(bar).toHaveCount(0);
});
