import { test, expect } from "@playwright/test";

test("the page preview closes when its link opens the page", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Hover");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = (title: string, kind: string) =>
    command({
      action: "page.create",
      workspaceId: boot.workspace.id,
      spaceId: boot.spaces[0].id,
      title,
      kind,
    });
  const board = await create(`Vorschau-Board ${Date.now()}`, "whiteboard");
  const doc = await create(`Vorschau-Dokument ${Date.now()}`, "document");
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({
    action: "document.sync",
    pageId: doc.id,
    generation,
    update: Buffer.from(
      htmlState(`<p>Board:</p><div data-whiteboard="${board.id}"></div>`),
    ).toString("base64"),
  });
  await page.goto(`/#page=${doc.id}`);
  const open = page.locator(".document-editor a", { hasText: "Öffnen" }).first();
  // A quick click, before the delayed preview appears: the preview must not
  // pop up on the next page afterwards.
  await open.hover();
  await open.click();
  await expect(page.locator(".whiteboard-page, .wb").first()).toBeVisible();
  await expect(page.locator(".link-preview")).toHaveCount(0);
  await page.waitForTimeout(1200);
  await expect(page.locator(".link-preview")).toHaveCount(0);
  // Hovering long enough still shows the preview on the next link.
  await page.goto(`/#page=${doc.id}`);
  await open.hover();
  await expect(page.locator(".link-preview")).toBeVisible();
  // Escape closes it, and it stays closed while the link has the pointer (#2023).
  await page.keyboard.press("Escape");
  await expect(page.locator(".link-preview")).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(page.locator(".link-preview")).toHaveCount(0);
  await command({ action: "page.delete", pageId: doc.id });
  await command({ action: "page.delete", pageId: board.id });
});

// An icon that goes away under a resting pointer moves the path there: the
// card of the page one is on lay over its title.
test("the open page's own name in the path shows no preview", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Hover");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string, parentId?: string) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document", ...(parentId ? { parentId } : {}) },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const above = await create(`Pfad oben ${Date.now()}`);
  const below = await create(`Pfad unten ${Date.now()}`, above.id);
  await page.goto(`/#page=${below.id}`);
  const path = page.locator(".breadcrumb-path");
  await path.locator('a[aria-current="page"]').hover();
  await page.waitForTimeout(1200);
  await expect(page.locator(".link-preview")).toHaveCount(0);
  // The page above it still shows its card.
  // Playwright scrolls the path to the name first, and scrolling closes a
  // card: pointed at once more it stands still.
  await path.locator(`a[href*="${above.id}"]`).hover();
  await page.waitForTimeout(300);
  await page.locator(".page-content, main").first().hover({ position: { x: 5, y: 300 } });
  await path.locator(`a[href*="${above.id}"]`).hover();
  await expect(page.locator(".link-preview")).toBeVisible();
});
