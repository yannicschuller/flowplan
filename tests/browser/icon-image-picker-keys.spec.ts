import { test, expect } from "@playwright/test";

// #771: the page's images in the icon dialog are a listbox the keyboard can
// move through – one option in the tab order, the arrows in the grid (Up and
// Down by a row), Home and End, Enter chooses, Escape closes.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");

test("the icon picker's images: grid keys and choosing with Enter", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Keyboard");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Bildraster ${Date.now()}` });
  // More images than fit in one row.
  const urls: string[] = [];
  for (let i = 0; i < 14; i++) {
    const upload = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId: p.id, purpose: "cover", file: { name: `bild-${String(i).padStart(2, "0")}.png`, mimeType: "image/png", buffer: png } },
    });
    expect(upload.ok(), await upload.text()).toBe(true);
    urls.push((await upload.json()).url);
  }
  await page.goto(`/#page=${p.id}`);
  await expect(page.locator(".tiptap")).toBeVisible();
  const open = async () => {
    await page.getByRole("button", { name: "Seitensymbol ändern", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Seitensymbol", exact: true });
    await dialog.getByRole("tab", { name: "Bild", exact: true }).click();
    return dialog;
  };
  let dialog = await open();
  const grid = dialog.getByRole("listbox", { name: "Bilder dieser Seite" });
  const options = grid.getByRole("option");
  await expect(options).toHaveCount(14);
  // One option in the tab order: the first while none is chosen.
  await expect(grid.locator('[role="option"][tabindex="0"]')).toHaveCount(1);
  await expect(options.first()).toHaveAttribute("tabindex", "0");
  const columns = await options.evaluateAll((list) => list.filter((o) => (o as HTMLElement).offsetTop === (list[0] as HTMLElement).offsetTop).length);
  expect(columns).toBeGreaterThan(1);
  expect(columns).toBeLessThan(14);
  await options.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(options.nth(1)).toBeFocused();
  // Tab leaves the grid, also from an image that is not the Tab stop.
  await page.keyboard.press("Tab");
  await expect(grid.locator(":focus")).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(options.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1 + columns)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(options.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(options.first()).toBeFocused();
  // The edges hold.
  await page.keyboard.press("ArrowLeft");
  await expect(options.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(options.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(options.last()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(options.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(options.first()).toBeFocused();
  // Enter chooses the focused image.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const chosen = await options.nth(2).getAttribute("aria-label");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  const read = async () => (await (await page.request.get(`/api/pages/${p.id}`)).json()).page.icon;
  await expect.poll(read).toMatch(/^\/api\/files\//);
  const icon = await read();
  expect(urls).toContain(icon);

  // Again: the chosen image is the one in the tab order; Space chooses too,
  // Escape closes the dialog.
  dialog = await open();
  const selected = grid.getByRole("option", { selected: true });
  await expect(selected).toHaveAttribute("aria-label", chosen!);
  await expect(selected).toHaveAttribute("tabindex", "0");
  await selected.focus();
  await page.keyboard.press("ArrowRight");
  await expect(grid.getByRole("option").nth(3)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await read()).toBe(icon);
  dialog = await open();
  await grid.getByRole("option", { selected: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press(" ");
  await expect(dialog).toHaveCount(0);
  await expect.poll(read).not.toBe(icon);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
