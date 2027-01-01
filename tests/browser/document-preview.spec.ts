import { test, expect, type Page, type Route } from "@playwright/test";

// A document's stored text while the editor's code loads
// (components/document-preview.tsx): the text is on screen at once, inert,
// and the editor takes its place without the text moving. The editor's code
// is held back here to look at the state before.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SCREENSHOT_DIR;

async function setup(page: Page, html: string, title: string, toolbar: "show" | "hide" = "show") {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  // Hidden, as for every new account: no room for it above the text.
  if (toolbar === "hide") await command({ action: "profile.formattingToolbar", formattingToolbar: toolbar });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title });
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return doc as { id: string };
}

// The start page with the app's code (the start page polls, so no
// "networkidle" on phones).
// With the data saver on, the start page does not load the editor's code
// ahead while idle: the document opens without it, as on a cold start.
async function startPage(page: Page) {
  await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true, effectiveType: "4g" }, configurable: true }));
  await page.goto("/#home");
  // A new load of the app (from a page of it, goto only changes the hash).
  await page.reload();
  await page.waitForLoadState("load");
  await page.waitForTimeout(2500);
}
// Where the parts of the page are (for the message when something moved).
const places = (page: Page) =>
  page.evaluate(() => {
    const top = (selector: string) => Math.round(document.querySelector(selector)?.getBoundingClientRect().top ?? -1);
    const text = (needle: string) => {
      const el = [...document.querySelectorAll(".document-editor p, .document-editor h2")].find((e) => e.textContent?.trim() === needle);
      return Math.round(el?.getBoundingClientRect().top ?? -1);
    };
    const box = (selector: string) => {
      const r = document.querySelector(selector)?.getBoundingClientRect();
      return r ? `${Math.round(r.top)}-${Math.round(r.bottom)}` : "";
    };
    return { h2: box(".document-editor h2"), task: box(".document-editor ul[data-type=taskList]"), li: box(".document-editor ul[data-type=taskList] > li"), p1: box(".document-editor > p"), wrapper: top(".editor-wrapper"), toolbar: top(".editor-wrapper .sk-toolbar, .editor-wrapper .editor-toolbar"), surface: top(".block-editor-surface"), editor: top(".document-editor"), heading: text("Vorschau"), first: text("Absatz 1"), third: text("Absatz 3") };
  });

test("the stored text shows while the editor loads, and stays in place when it arrives", async ({ page }, info) => {
  const html =
    "<h2>Vorschau</h2><p>Erster Absatz mit <strong>fettem</strong> Text.</p>" +
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Erledigt</p></li><li data-type="taskItem" data-checked="false"><p>Offen</p></li></ul>' +
    Array.from({ length: 12 }, (_, i) => `<p>Absatz ${i + 1}</p>`).join("");
  const doc = await setup(page, html, `Vorschau ${info.project.name}`);
  // Opened once with the editor: it notes where its text starts (the
  // preview keeps that room). Then the app anew, from the start page.
  await page.goto(`/#page=${doc.id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Absatz 3");
  await page.waitForTimeout(500);
  await startPage(page);
  // From here new code waits (the editor's chunks).
  const held: Route[] = [];
  let open = false;
  await page.route("**/_next/static/chunks/**", (route) => (open ? route.continue() : void held.push(route)));
  await page.evaluate((id) => (location.hash = `#page=${id}`), doc.id);
  const preview = page.locator("[data-document-preview]");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("Erster Absatz mit fettem Text.");
  await expect(preview.locator("input[type=checkbox]")).toHaveCount(2);
  await expect(preview.locator("input[type=checkbox]").first()).toBeChecked();
  // Inert: nothing to type into or focus, and no editor yet.
  await expect(page.locator('[contenteditable="true"]')).toHaveCount(0);
  expect(await preview.evaluate((el) => (el as HTMLElement).inert)).toBe(true);
  expect(held.length).toBeGreaterThan(0);
  if (shots) await page.screenshot({ path: `${shots}/document-preview-${info.project.name}.png` });
  const before = await preview.getByText("Absatz 3", { exact: true }).boundingBox();
  const placesBefore = await places(page);
  open = true;
  for (const route of held.splice(0)) await route.continue();
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Absatz 3");
  await expect(preview).toHaveCount(0);
  await expect(page.locator("[data-document-preview-text]")).toHaveCount(0);
  await page.waitForTimeout(500);
  const after = await editor.getByText("Absatz 3", { exact: true }).boundingBox();
  const moved = `before ${JSON.stringify(placesBefore)}, after ${JSON.stringify(await places(page))}`;
  expect(before && after).toBeTruthy();
  // The text stays where it was (the toolbar's room and the gutter were kept).
  if (info.project.name === "desktop") {
    expect(Math.abs(after!.y - before!.y), moved).toBeLessThanOrEqual(6);
    expect(Math.abs(after!.x - before!.x), `moved from ${before!.x} to ${after!.x}`).toBeLessThanOrEqual(6);
  }
});

// The other specs' account keeps its toolbar.
test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.formattingToolbar", formattingToolbar: "show" } });
});
for (const toolbar of ["show", "hide"] as const) test(`the first document on a device: the text starts where the editor's will (no measurement yet, toolbar: ${toolbar})`, async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The default is for wide windows while editing.");
  const html = "<h2>Erstes Mal</h2>" + Array.from({ length: 8 }, (_, i) => `<p>Zeile ${i + 1}</p>`).join("");
  const doc = await setup(page, html, "Erstes Mal", toolbar);
  await startPage(page);
  const held: Route[] = [];
  let open = false;
  await page.route("**/_next/static/chunks/**", (route) => (open ? route.continue() : void held.push(route)));
  await page.evaluate((id) => (location.hash = `#page=${id}`), doc.id);
  const preview = page.locator("[data-document-preview]");
  await expect(preview).toContainText("Zeile 3");
  await expect(preview.locator(".sk-toolbar")).toHaveCount(toolbar === "show" ? 1 : 0);
  const before = await preview.getByText("Zeile 3", { exact: true }).boundingBox();
  const placesBefore = await places(page);
  open = true;
  for (const route of held.splice(0)) await route.continue();
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Zeile 3");
  await page.waitForTimeout(500);
  const after = await editor.getByText("Zeile 3", { exact: true }).boundingBox();
  const moved = `before ${JSON.stringify(placesBefore)}, after ${JSON.stringify(await places(page))}`;
  expect(Math.abs(after!.y - before!.y), moved).toBeLessThanOrEqual(6);
});

test("a new, empty document keeps the editor's shape while it loads", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const doc = await setup(page, "<p></p>", "Leer");
  await startPage(page);
  const held: Route[] = [];
  let open = false;
  await page.route("**/_next/static/chunks/**", (route) => (open ? route.continue() : void held.push(route)));
  await page.evaluate((id) => (location.hash = `#page=${id}`), doc.id);
  await expect(page.locator('.page-body-skeleton[data-skeleton="document"]')).toBeVisible();
  await expect(page.locator("[data-document-preview]")).toHaveCount(0);
  open = true;
  for (const route of held.splice(0)) await route.continue();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible();
});
