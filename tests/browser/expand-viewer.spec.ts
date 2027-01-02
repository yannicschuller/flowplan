import { test, expect, type Locator, type Page } from "@playwright/test";

// #1046: images and Mermaid diagrams of a document open in one viewer that
// fills the window – zoom (buttons, keys, Ctrl + wheel), fit and actual
// size, previous and next through all of them in document order, Escape
// closes and the focus goes back. In view mode a double click on an image
// opens it; on a share link the images get their own Expand button. The
// document stays as it was.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function documentWithPictures(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Expand ${Date.now()}`, kind: "document" });
  const pageId = created.id as string;
  await page.goto("about:blank");
  // A wide picture (shown smaller than its size) and a small one at its natural size.
  const picture = async (width: number, height: number, fill: string) => {
    const b64 = await page.evaluate(
      ([width, height, fill]) => {
        const c = document.createElement("canvas");
        c.width = Number(width);
        c.height = Number(height);
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = String(fill);
        ctx.fillRect(0, 0, c.width, c.height);
        return c.toDataURL("image/png").split(",")[1];
      },
      [width, height, fill] as const,
    );
    return Buffer.from(b64, "base64");
  };
  const upload = async (name: string, buffer: Buffer) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name, mimeType: "image/png", buffer } } });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).url as string;
  };
  const wide = await upload("breit.png", await picture(2400, 900, "#4dabf7"));
  const small = await upload("klein.png", await picture(120, 80, "#e03131"));
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${pageId}`)).json()).generation;
  const html =
    `<h2>Ablauf</h2><p>Vorher.</p><img src="${wide}" alt="breit.png">` +
    `<div data-mermaid="graph LR; A--&gt;B; B--&gt;C; C--&gt;D" class="mermaid-block"></div>` +
    `<p>Klein:</p><img src="${small}" alt="klein.png"><p>Ende.</p>`;
  await command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return { pageId, command, html };
}

test("images and diagrams open in the viewer, with zoom, previous and next", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { pageId, command } = await documentWithPictures(page);
  await page.goto(`/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const wide = editor.locator('img[alt="breit.png"]');
  await expect(wide).toBeVisible({ timeout: 30_000 });
  const diagram = editor.locator(".mermaid-block");
  await expect(diagram).toHaveAttribute("data-diagram-state", "ready", { timeout: 30_000 });
  // A group with its tools, no button around buttons.
  await expect(editor.getByRole("group", { name: "Mermaid-Diagramm", exact: true }).getByRole("button")).toHaveText(["Bearbeiten", "⤢", "SVG", "PNG"]);
  await expect(diagram).toHaveAttribute("role", "group");
  const before = (await (await page.request.get(`/api/pages/${pageId}`)).json()).generation;

  // The image's Expand button in its tools (top right corner).
  const toolbar = page.getByRole("toolbar", { name: "Bild", exact: true });
  if (info.project.name === "mobile") await wide.tap();
  else await wide.hover();
  await toolbar.getByRole("button", { name: "Bild vergrößern" }).click();
  const viewer = page.getByRole("dialog", { name: "breit.png" });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Schließen" })).toBeFocused();
  // Two items: the wide image and the diagram (the small image gains nothing).
  await expect(viewer.locator(".expand-viewer-count")).toHaveText("1 / 2");
  // The viewport with a small margin.
  const panel = (await viewer.locator(".expand-viewer-panel").boundingBox())!;
  const size = page.viewportSize()!;
  expect(panel.width).toBeGreaterThan(size.width - 40);
  expect(panel.height).toBeGreaterThan(size.height - 40);
  if (info.project.name === "mobile") {
    // "Close" beside the title at the top right, the tools below.
    const place = async (target: Locator) => (await target.boundingBox())!;
    // (In full size once the viewer has opened: it grows a little.)
    await expect.poll(async () => (await place(viewer.getByRole("button", { name: "Schließen" }))).height).toBeGreaterThanOrEqual(44);
    const close = await place(viewer.getByRole("button", { name: "Schließen" }));
    expect(close.x + close.width).toBeGreaterThan(panel.x + panel.width - 12);
    const title = await place(viewer.locator(".expand-viewer-title"));
    expect(Math.abs(title.y + title.height / 2 - close.y - close.height / 2)).toBeLessThan(2);
    for (const name of ["Weiter", "Vergrößern", "Herunterladen"])
      expect((await place(viewer.getByRole("button", { name, exact: true }))).y).toBeGreaterThanOrEqual(close.y + close.height);
  }
  // From the original file at full resolution, fitted.
  const img = viewer.locator("img.expand-viewer-content");
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(2400);
  const zoom = viewer.locator("output");
  await expect(zoom).toHaveText(/%/);
  const fitted = await zoom.textContent();
  expect(Number.parseInt(fitted || "0")).toBeLessThan(100);
  // Zoom in (button, keys), actual size, back to fit.
  const width = () => img.evaluate((el: HTMLElement) => el.getBoundingClientRect().width);
  const fittedWidth = await width();
  await viewer.getByRole("button", { name: "Vergrößern" }).click();
  await expect.poll(width).toBeGreaterThan(fittedWidth);
  await page.keyboard.press("1");
  await expect(zoom).toHaveText("100 %");
  await expect.poll(width).toBeCloseTo(2400, 0);
  // Zoomed in, the arrow keys pan instead of switching.
  await page.keyboard.press("ArrowRight");
  await expect(viewer.locator(".expand-viewer-count")).toHaveText("1 / 2");
  await page.keyboard.press("0");
  await expect(zoom).toHaveText(fitted!);
  // Ctrl + wheel zooms at the pointer.
  const stage = (await viewer.locator(".expand-viewer-stage").boundingBox())!;
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(width).toBeGreaterThan(fittedWidth);
  await page.keyboard.press("0");
  // Next: the diagram, drawn as a vector picture, with its own actions. The
  // dialog is named after the item it shows, so from here on it is found by
  // its class.
  await page.keyboard.press("ArrowRight");
  const shown = page.locator(".expand-viewer");
  await expect(shown.locator(".expand-viewer-count")).toHaveText("2 / 2");
  await expect(page.getByRole("dialog", { name: "Ablauf" })).toBeVisible();
  await expect(shown.locator("img.expand-viewer-content")).toHaveAttribute("src", /^data:image\/svg\+xml/);
  for (const name of ["Als SVG herunterladen", "Als PNG herunterladen", "Quelltext kopieren"])
    await expect(page.locator(".expand-viewer").getByRole("button", { name })).toBeVisible();
  await page.screenshot({ path: `test-results/expand-viewer-${info.project.name}.png` });
  // The focus stays inside.
  for (let i = 0; i < 15; i++) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".expand-viewer"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator(".expand-viewer")).toHaveCount(0);

  // The diagram's own button opens it at the diagram.
  await diagram.hover();
  await diagram.getByRole("button", { name: "Diagramm vergrößern" }).click();
  await expect(page.locator(".expand-viewer-count")).toHaveText("2 / 2");
  await page.locator(".expand-viewer").getByRole("button", { name: "Zurück" }).click();
  await expect(page.locator(".expand-viewer-count")).toHaveText("1 / 2");
  // A click beside the picture closes it.
  await page.locator(".expand-viewer").click({ position: { x: 4, y: 4 } });
  await expect(page.locator(".expand-viewer")).toHaveCount(0);

  // View mode: a double click on the image opens it.
  await command({ action: "page.update", pageId, patch: { locked: true } });
  await page.reload();
  await expect(wide).toBeVisible({ timeout: 30_000 });
  await wide.dblclick();
  await expect(page.getByRole("dialog", { name: "breit.png" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".expand-viewer")).toHaveCount(0);

  // Nothing of this changed the document.
  expect((await (await page.request.get(`/api/pages/${pageId}`)).json()).generation).toBe(before);
  expect(errors).toEqual([]);
});

test("on a share link the images have an Expand button too", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const { pageId, command } = await documentWithPictures(page);
  const link = await command({ action: "share.create", pageId, name: "Expand link", role: "viewer" });
  const context = await browser.newContext({ viewport: page.viewportSize()!, isMobile: info.project.name === "mobile", hasTouch: info.project.name === "mobile" });
  const guest = await context.newPage();
  try {
    await guest.goto(`${origin}/share/${link.token}`);
    const wide = guest.locator('img[alt="breit.png"]');
    await expect(wide).toBeVisible({ timeout: 30_000 });
    const button = guest.locator(".expand-frame").filter({ has: wide }).getByRole("button", { name: "Bild vergrößern" });
    // Not on the small image shown at its natural size.
    await expect(guest.locator(".expand-frame").filter({ has: guest.locator('img[alt="klein.png"]') }).getByRole("button")).toBeHidden();
    if (info.project.name !== "mobile") await wide.hover();
    await expect(button).toBeVisible();
    await button.click();
    const viewer = guest.getByRole("dialog", { name: "breit.png" });
    await expect(viewer).toBeVisible();
    await expect(viewer.locator("img.expand-viewer-content")).toHaveAttribute("src", new RegExp(`/api/share/${link.token}/files/`));
    await guest.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    // The focus is back on the button it opened from.
    await expect(button).toBeFocused();
  } finally {
    await context.close();
  }
});
