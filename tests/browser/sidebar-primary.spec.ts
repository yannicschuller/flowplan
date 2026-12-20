import { expect, test } from "@playwright/test";

test("desktop sidebar actions sit above Search and primary rows keep equal widths and gaps", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The drawer has its own touch layout.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = (title: string, parentId?: string) =>
    command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title, parentId });
  const parent = await create("Sidebar parent");
  await create("Sidebar child", parent.id);
  await command({ action: "favorite", pageId: parent.id, value: true });
  await page.goto("/#home");
  // Search at the top; the places are the Start tab's shortcut rows.
  const nav = page.locator("aside.sidebar .main-nav.sidebar-search-nav");
  const rows = page.locator("aside.sidebar .main-nav.sidebar-shortcuts");
  const toolbar = page.locator("aside.sidebar .sidebar-toolbar");
  const search = nav.getByRole("button", { name: /^Suchen/ });
  // No Startseite row: the Start tab names it.
  await expect(rows.getByRole("button", { name: "Startseite", exact: true })).toHaveCount(0);
  // The inbox is a button of the top row, not a row below the tabs.
  const inbox = toolbar.locator(".sidebar-inbox");
  const tasks = rows.locator('[data-shortcut="tasks"]');
  await expect(rows.locator('[data-shortcut="inbox"]')).toHaveCount(0);
  await expect(inbox).toBeVisible();
  const frame = (await nav.boundingBox())!;
  const field = (await search.boundingBox())!;
  expect(field.x - frame.x).toBe(4);
  expect(frame.width - field.width).toBe(8);
  const bar = (await toolbar.boundingBox())!;
  expect(bar.y + bar.height).toBeLessThan(field.y);
  let end = bar.x;
  for (const control of [toolbar.locator(".sidebar-hide"), toolbar.locator(".sidebar-inbox"), toolbar.locator(".sidebar-new-page")]) {
    await control.click({ trial: true });
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(end);
    expect(Math.abs(box.y + box.height / 2 - (bar.y + bar.height / 2))).toBeLessThanOrEqual(1);
    end = box.x + box.width;
  }
  expect(end).toBeLessThanOrEqual(bar.x + bar.width);
  const checkRows = async () => {
    let previousBottom: number | undefined;
    // Every row in its order (Library only where it is on).
    const all = await rows.locator("[data-shortcut]").all();
    expect(all.length).toBeGreaterThanOrEqual(2);
    await expect(rows.locator("[data-shortcut]").first()).toHaveAttribute("data-shortcut", "tasks");
    for (const row of all) {
      await expect(row).toBeVisible();
      const box = (await row.boundingBox())!;
      expect(box).toMatchObject({ x: field.x, width: field.width });
      const icon = (await row.locator(":scope > svg").boundingBox())!;
      const label = (await row.locator(".main-nav-label").boundingBox())!;
      expect(icon).toMatchObject({ width: 20, height: 20 });
      expect(label.x - icon.x - icon.width).toBe(12);
      if (previousBottom !== undefined) expect(box.y - previousBottom).toBe(2);
      previousBottom = box.y + box.height;
    }
  };
  await checkRows();
  const favorites = page.locator(".favorites-section .space-toggle");
  const name = favorites.locator(".space-name");
  const caret = favorites.locator(".space-caret");
  const heading = (await name.boundingBox())!;
  await expect(name).toHaveCSS("font-size", "12px");
  await expect(caret).toHaveCSS("opacity", "0");
  await favorites.hover();
  await expect(caret).toHaveCSS("opacity", "0.7");
  expect((await caret.boundingBox())!.x - heading.x - heading.width).toBe(4);
  expect(await name.boundingBox()).toEqual(heading);
  await tasks.hover();
  await tasks.focus();
  await page.keyboard.press("Tab");
  await favorites.focus();
  await expect(caret).toHaveCSS("opacity", "0.7");
  expect(await name.boundingBox()).toEqual(heading);
  const tree = page.locator(`.sidebar .page-nav[data-page-id="${parent.id}"]`);
  await tree.hover();
  const icon = tree.locator(".page-nav-title > :first-child");
  const fold = tree.locator("button.tree-toggle");
  const label = (await tree.locator(".page-nav-label").boundingBox())!;
  const add = (await tree.locator(".nav-add").boundingBox())!;
  const image = (await icon.boundingBox())!;
  const toggle = (await fold.boundingBox())!;
  expect(toggle.x + toggle.width / 2).toBe(image.x + image.width / 2);
  expect(label.x - image.x - image.width).toBe(12);
  expect(add.x).toBeGreaterThanOrEqual(label.x + label.width);
  await expect(icon).toHaveCSS("opacity", "0");
  await expect(fold).toHaveCSS("opacity", "1");
  await inbox.hover();
  await checkRows();
  await inbox.click();
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await tasks.hover();
  await checkRows();
  // A plain click creates an untitled page; Shift opens the window.
  await toolbar.locator(".sidebar-new-page").click({ modifiers: ["Shift"] });
  await expect(page.getByRole("dialog", { name: "Neue Seite" })).toBeVisible();
});
