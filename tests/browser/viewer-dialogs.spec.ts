import { test, expect, type Locator, type Page } from "@playwright/test";
import { samplePdf } from "../helpers/pdf";
import { linkedPdf } from "../helpers/pdf-links";
import { stlCube } from "../helpers/model-fixtures";
import { dxfPlan } from "../helpers/drawing-fixtures";
import { walksBar } from "./toolbar-keys";

// What the file viewers share (#721, #723, #725, #727, #728, #731):
// focus moves into a viewer and back to its opener, a viewer still loading
// or unable to load shows its frame on screen with a way out, Escape
// closes the HTML preview after a click into it, ⌘/Ctrl+S in the PDF
// viewer saves nothing unchanged, and the PDF's pages follow the width of
// their area and keep page 1's proportions before they are drawn.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Bericht</title></head><body><h1>Bericht</h1><p>${"Text ".repeat(200)}</p></body></html>`;

async function setup(page: Page, files: { name: string; buffer: Buffer; mime?: string }[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Viewer ${Date.now()}`, kind: "document" },
  });
  const p = await response.json();
  const urls: Record<string, string> = {};
  for (const file of files) {
    const uploaded = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId: p.id, file: { name: file.name, mimeType: file.mime || "application/octet-stream", buffer: file.buffer } },
    });
    expect(uploaded.ok()).toBe(true);
    urls[file.name] = ((await uploaded.json()) as { url: string }).url;
  }
  await page.goto(`/#page=${p.id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  return urls;
}

// Opens a viewer the way the app does (its event), from a focused button.
async function openFrom(page: Page, event: string, src: string, title: string, extra: Record<string, unknown> = {}) {
  await page.evaluate(
    ({ event, src, title, extra }) => {
      let opener = document.getElementById("viewer-opener");
      if (!opener) {
        opener = document.createElement("button");
        opener.id = "viewer-opener";
        opener.textContent = "Öffnen";
        document.body.append(opener);
      }
      opener.focus();
      window.dispatchEvent(new CustomEvent(event, { detail: { src, title, ...extra } }));
    },
    { event, src, title, extra },
  );
}
const focusInside = (page: Page, name: string) => page.getByRole("dialog", { name }).evaluate((dialog) => dialog.contains(document.activeElement));
const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

test("the PDF, 3D and 2D viewers take the focus and give it back to their opener", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "keyboard focus");
  test.setTimeout(90_000);
  const urls = await setup(page, [
    { name: "Plan.pdf", buffer: samplePdf(["Eins", "Zwei"]), mime: "application/pdf" },
    { name: "Würfel.stl", buffer: stlCube(20) },
    { name: "Grundriss.dxf", buffer: Buffer.from(dxfPlan()) },
  ]);
  for (const [event, title] of [
    ["flowplan:pdf", "Plan.pdf"],
    ["flowplan:model", "Würfel.stl"],
    ["flowplan:model", "Grundriss.dxf"],
  ]) {
    await openFrom(page, event, urls[title], title);
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog.locator("header")).toBeVisible({ timeout: 20_000 });
    await expect(dialog).not.toHaveClass(/viewer-state/, { timeout: 20_000 });
    await expect.poll(() => focusInside(page, title), { message: `focus in the ${title} viewer` }).toBe(true);
    // Tab goes round in it, not into the page behind.
    for (const key of ["Tab", "Shift+Tab"])
      for (let i = 0; i < 25; i++) {
        await page.keyboard.press(key);
        expect(await focusInside(page, title), `${key} ${i + 1} in the ${title} viewer`).toBe(true);
      }
    // The tools of a model and a drawing: one stop on the way, arrow keys inside.
    const tools = dialog.getByRole("toolbar", { name: /^(3D-Ansicht|Zeichnungsansicht)$/ });
    if (event === "flowplan:model") {
      await expect(tools.getByRole("button", { name: "Einpassen" })).toBeEnabled({ timeout: 30_000 });
      await walksBar(tools);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => focusedId(page), { message: `focus back after ${title}` }).toBe("viewer-opener");
  }
});

test("a viewer still loading shows its frame; one that cannot load says so on screen, with Close and Try again", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "one size is enough");
  test.setTimeout(90_000);
  const urls = await setup(page, [
    { name: "Liste.csv", buffer: Buffer.from("Stadt,Einwohner\nKöln,1084831\n"), mime: "text/csv" },
    { name: "seite.html", buffer: Buffer.from(HTML), mime: "text/html" },
  ]);
  // Slow: the viewer's chunk takes its time – the frame with the name, a
  // spinner and a close button is there at once.
  const chunks = /\/_next\/static\/chunks\/.*\.js(\?|$)/;
  await page.route(chunks, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await openFrom(page, "flowplan:sheet", urls["Liste.csv"], "Liste.csv");
  const sheet = page.getByRole("dialog", { name: "Liste.csv" });
  await expect(sheet.getByRole("status")).toHaveText("Wird geladen …");
  await expect(sheet.getByRole("status")).toBeInViewport();
  await expect(sheet.getByRole("button", { name: "Schließen" })).toBeInViewport();
  await expect.poll(() => focusInside(page, "Liste.csv")).toBe(true);
  // Then the viewer itself.
  await expect(sheet.locator(".sheet-head th")).toHaveText(["1", "Stadt", "Einwohner"], { timeout: 20_000 });
  await expect.poll(() => focusInside(page, "Liste.csv")).toBe(true);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => focusedId(page)).toBe("viewer-opener");
  await page.unroute(chunks);

  // Offline, a viewer not loaded before cannot load: the card stands in
  // the viewer's frame over the page (not below the app's shell).
  await context.setOffline(true);
  await context.route(chunks, (route) => route.abort("internetdisconnected"));
  await openFrom(page, "flowplan:html", urls["seite.html"], "seite.html");
  const html = page.getByRole("dialog", { name: "seite.html" });
  const card = html.getByRole("alert");
  await expect(card).toContainText("Nicht offline verfügbar – versuche es wieder, wenn du online bist.", { timeout: 15_000 });
  await expect(card).toBeInViewport();
  await expect(card.getByRole("button", { name: "Erneut versuchen" })).toBeInViewport();
  // A way out: Escape (or the close button), focus back to the opener.
  await page.keyboard.press("Escape");
  await expect(html).toHaveCount(0);
  await expect.poll(() => focusedId(page)).toBe("viewer-opener");
  await openFrom(page, "flowplan:html", urls["seite.html"], "seite.html");
  await expect(card).toBeVisible();
  await html.getByRole("button", { name: "Schließen" }).click();
  await expect(html).toHaveCount(0);
  // Back online with the card open: the viewer loads by itself.
  await openFrom(page, "flowplan:html", urls["seite.html"], "seite.html");
  await expect(card).toBeVisible();
  await context.unrouteAll();
  await context.setOffline(false);
  await expect(html.locator(".html-viewer-frame")).toBeVisible({ timeout: 20_000 });
  await expect(card).toHaveCount(0);
});

test("Escape closes the HTML preview after a click into the page", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse click into the frame");
  test.setTimeout(60_000);
  const urls = await setup(page, [{ name: "seite.html", buffer: Buffer.from(HTML), mime: "text/html" }]);
  await openFrom(page, "flowplan:html", urls["seite.html"], "seite.html");
  const html = page.getByRole("dialog", { name: "seite.html" });
  const frame = html.locator(".html-viewer-frame");
  await expect(frame).toBeVisible({ timeout: 20_000 });
  await expect(page.frameLocator(".html-viewer-frame").locator("h1")).toHaveText("Bericht");
  await frame.click();
  // The inert page takes no keys: the focus comes back to the dialog.
  await expect.poll(() => focusInside(page, "seite.html")).toBe(true);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
  await page.keyboard.press("Escape");
  await expect(html).toHaveCount(0);
  await expect.poll(() => focusedId(page)).toBe("viewer-opener");
});

test("PDF viewer: ⌘/Ctrl+S without changes saves nothing; pages follow their area's width and keep their proportions", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "keyboard and widths");
  test.setTimeout(90_000);
  const pages = Array.from({ length: 8 }, (_, i) => `Seite ${i + 1}`);
  const urls = await setup(page, [{ name: "Lang.pdf", buffer: samplePdf(pages), mime: "application/pdf" }]);
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/ink(\?|$)/.test(request.url())) saves.push(request.url());
  });
  await openFrom(page, "flowplan:pdf", urls["Lang.pdf"], "Lang.pdf");
  const viewer = page.getByRole("dialog", { name: "Lang.pdf" });
  await expect(viewer).toContainText("Seite 1 von 8", { timeout: 20_000 });
  const first = viewer.locator("canvas.pdf-page").first();
  await expect.poll(() => first.evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(300);

  // ⌘/Ctrl+S: nothing saved, no notice – and no browser "Save page".
  await page.evaluate(() => {
    (window as unknown as { saveKey: boolean | null }).saveKey = null;
    window.addEventListener("keydown", (event) => {
      if (event.key.toLowerCase() === "s" && (event.ctrlKey || event.metaKey)) (window as unknown as { saveKey: boolean }).saveKey = event.defaultPrevented;
    });
  });
  await page.keyboard.press("Control+s");
  await expect.poll(() => page.evaluate(() => (window as unknown as { saveKey: boolean | null }).saveKey)).toBe(true);
  // Annotating, but nothing written yet: nothing either.
  await viewer.getByRole("button", { name: "Anmerken" }).click();
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(800);
  expect(saves).toEqual([]);
  await expect(viewer.locator(".pdf-viewer-notice")).toHaveCount(0);
  await viewer.getByRole("button", { name: "Fertig" }).click();

  // A page far below, not drawn yet, already has the proportions of a
  // page (612 × 792), not a canvas's 2:1.
  const last = viewer.locator("canvas.pdf-page").last();
  expect(await last.evaluate((c: HTMLCanvasElement) => c.width)).toBeLessThanOrEqual(300);
  const ratio = await last.evaluate((c) => {
    const box = c.getBoundingClientRect();
    return box.height / box.width;
  });
  expect(ratio).toBeCloseTo(792 / 612, 1);

  // The pages fit their area's width (at most 900 px) – also when only
  // the area changes, not the window (#728).
  const area = viewer.locator(".pdf-viewer-pages-area");
  const pageWidth = () => first.evaluate((c) => Math.round(c.getBoundingClientRect().width));
  const fit = () => area.evaluate((el) => Math.min(900, el.clientWidth - 32));
  await expect.poll(pageWidth).toBe(await fit());
  await area.evaluate((el) => {
    el.style.width = "560px";
    el.style.alignSelf = "flex-start";
    // Beside the contents list (#813) the area is a flex item that grows.
    el.style.flex = "none";
  });
  const narrow = await fit();
  expect(narrow).toBeLessThan(560);
  await expect.poll(pageWidth).toBe(narrow);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);

  // Opened at a page: the viewer shows that page.
  await openFrom(page, "flowplan:pdf", urls["Lang.pdf"], "Lang.pdf", { page: 6 });
  await expect(viewer).toContainText("Seite 6 von 8", { timeout: 20_000 });

  // Only pages near the visible area hold their pixels; the place of the
  // others stays, and back at them they are drawn again.
  const drawn = (canvas: Locator) => canvas.evaluate((c: HTMLCanvasElement) => c.width);
  await area.evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(() => drawn(first), { timeout: 15_000 }).toBeGreaterThan(300);
  const before = await first.boundingBox();
  const height = await area.evaluate((el) => el.scrollHeight);
  await area.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect.poll(() => drawn(last), { timeout: 15_000 }).toBeGreaterThan(300);
  await expect.poll(() => drawn(first)).toBe(0);
  expect(await area.evaluate((el) => el.scrollHeight)).toBe(height);
  await area.evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(() => drawn(first), { timeout: 15_000 }).toBeGreaterThan(300);
  expect(await first.boundingBox()).toEqual(before);
});

// A record in the centre (on phones: any record) is a modal dialog; a viewer
// opened from it lies in it as its top layer, not dead beside it.
test("a viewer over an open record takes clicks, scrolls, and closes without the record", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Unterlagen ${info.project.name} ${Date.now()}`, kind: "database" });
  const initial = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "media", name: "Anhänge", type: "files" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], recordOpen: "center" }],
  });
  const upload = async (name: string, mimeType: string, buffer: Buffer) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: db.id, file: { name, mimeType, buffer } } });
    expect(response.ok(), await response.text()).toBe(true);
    return ((await response.json()) as { url: string }).url;
  };
  const media = [
    await upload("Planer.pdf", "application/pdf", Buffer.from(await linkedPdf())),
    await upload("Liste.csv", "text/csv", Buffer.from("Stadt,Einwohner\nKöln,1084831\n")),
  ];
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Angebot", media } });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const record = page.locator(".modal.record-dialog");
  const link = (name: string) => record.getByRole("link", { name, exact: true });
  await expect(link("Planer.pdf")).toBeVisible({ timeout: 30_000 });
  const address = page.url();
  // The viewer's own step in the history (components/use-viewer-entry.ts).
  const onStep = () => page.evaluate(() => !!(history.state as Record<string, unknown> | null)?.flowplanRelated);

  // Opened by the keyboard: the focus is in the viewer, over the whole window.
  await link("Planer.pdf").focus();
  await page.keyboard.press("Enter");
  const pdf = page.getByRole("dialog", { name: "Planer.pdf", exact: true });
  const first = pdf.locator('.pdf-page-wrap[data-page="1"]');
  await expect(first.locator(".pdf-link")).toHaveCount(4, { timeout: 30_000 });
  await expect.poll(() => focusInside(page, "Planer.pdf")).toBe(true);
  const box = (await pdf.boundingBox())!;
  expect(box.width).toBeGreaterThan(page.viewportSize()!.width * 0.85);
  const pages = pdf.locator(".pdf-viewer-pages-area");
  if (info.project.name === "desktop") {
    await pages.hover();
    await page.mouse.wheel(0, 400);
    await expect.poll(() => pages.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
    await pages.evaluate((el) => el.scrollTo({ top: 0 }));
  }
  // The question before a link takes clicks too; Escape closes one at a time.
  const question = page.getByRole("alertdialog", { name: "Link öffnen: example.com?" });
  await first.getByRole("button", { name: "Link öffnen: example.com" }).click();
  await question.getByRole("button", { name: "Abbrechen" }).click();
  await expect(question).toHaveCount(0);
  await first.getByRole("button", { name: "Link öffnen: example.com" }).click();
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(pdf).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pdf).toHaveCount(0);
  await expect(record).toBeVisible();
  await expect(link("Planer.pdf")).toBeFocused();
  await expect.poll(onStep).toBe(false);

  // Closed by its button and by Back: the record stays each time.
  const sheet = page.getByRole("dialog", { name: "Liste.csv", exact: true });
  for (const way of ["button", "back"]) {
    await link("Liste.csv").click();
    await expect(sheet.locator(".sheet-head")).toBeVisible({ timeout: 30_000 });
    await expect.poll(onStep).toBe(true);
    if (way === "button") await sheet.getByRole("button", { name: "Schließen", exact: true }).click();
    else await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect.poll(onStep).toBe(false);
    await expect(record).toBeVisible();
    await expect.poll(() => page.url()).toBe(address);
  }
  expect(errors).toEqual([]);
});
