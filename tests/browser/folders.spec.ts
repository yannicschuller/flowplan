import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

// Folders in the page tree (#1658): "New page" → "Ordner", files go up
// through the button, are shown as a list and as tiles, renamed, selected
// with the keyboard, moved by the menu (with what it changes) and by
// dragging; a published folder shows them read-only without an account.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const folder = async (title: string, parentId?: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: parentId ?? null, kind: "folder", title })).id as string;
  const upload = async (pageId: string, name: string, mimeType = "text/plain", buffer: Buffer = Buffer.from(name)) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name, mimeType, buffer } } });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string; url: string };
  };
  const names = async (pageId: string) => ((await (await page.request.get(`/api/pages/${pageId}/folder`)).json()).files as { name: string }[]).map((f) => f.name);
  await command({ action: "profile.onboarded" });
  return { boot, command, folder, upload, names };
}
const list = (page: Page) => page.getByRole("list", { name: "Unterordner, Seiten und Dateien" });

test("a folder is created, filled and shown as a list and as tiles", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, names } = await setup(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  await page.goto("/#new");
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await dialog.getByRole("radio", { name: "Ordner" }).click();
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(`Ablage ${tag}`);
  await dialog.getByRole("button", { name: "Seite erstellen" }).click();
  await expect(page.getByText("Der Ordner ist leer")).toBeVisible();
  const id = /page=([\w-]+)/.exec(page.url())![1];

  await page.getByTestId("folder-upload-input").setInputFiles([
    { name: "Grundriss.png", mimeType: "image/png", buffer: png },
    { name: "Notiz.txt", mimeType: "text/plain", buffer: Buffer.from("Hallo") },
  ]);
  await expect(list(page).getByRole("listitem")).toHaveCount(2, { timeout: 20_000 });
  expect((await names(id)).sort()).toEqual(["Grundriss.png", "Notiz.txt"]);
  await expect(page.getByText("2 Dateien ·")).toBeVisible();
  await page.screenshot({ path: `test-results/folders/list-${testInfo.project.name}.png` });

  await page.getByRole("button", { name: "Kacheln" }).click();
  await expect(list(page)).toHaveClass(/as-tiles/);
  // Kept on the device, also after a reload.
  await page.reload();
  await expect(list(page)).toHaveClass(/as-tiles/);
  await page.getByRole("button", { name: "Liste", exact: true }).click();

  await page.getByLabel("Im Ordner suchen").fill("notiz");
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("Im Ordner suchen").fill("gibt es nicht");
  await expect(page.getByText("Nichts gefunden")).toBeVisible();
  await page.getByRole("button", { name: "Filter zurücksetzen" }).click();

  // The image opens in the viewer, not in a new tab.
  await list(page).getByRole("link", { name: "Grundriss.png" }).click();
  await expect(page.getByRole("dialog").locator("img").first()).toBeVisible();
  await page.keyboard.press("Escape");
  // Nothing is wider than the window.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: id });
});

test("files are renamed, selected with the keyboard and moved; their address stays", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "Keys and dragging need a computer");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, folder, upload, names } = await setup(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const root = await folder(`Quelle ${tag}`);
  const sub = await folder(`Unterordner ${tag}`, root);
  const other = await folder(`Ziel ${tag}`);
  const [a] = [await upload(root, "a.txt"), await upload(root, "b.txt"), await upload(root, "c.txt")];
  await page.goto(`/#page=${root}`);
  await expect(list(page).getByRole("listitem")).toHaveCount(4);

  // F2 renames, the extension stays.
  await list(page).getByRole("link", { name: "a.txt" }).focus();
  await page.keyboard.press("F2");
  const field = list(page).locator(".file-name-field input");
  await field.fill("Anfang");
  await field.press("Enter");
  await expect(list(page).getByRole("link", { name: "Anfang.txt" })).toBeVisible();

  // Space, then Shift+Space two rows below: three files.
  await list(page).getByRole("link", { name: "Anfang.txt" }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+Space");
  const bar = page.getByRole("toolbar", { name: "Dateiauswahl" });
  await expect(bar).toContainText("3 ausgewählt");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);

  // By the menu.
  await page.getByRole("button", { name: "Aktionen für Anfang.txt" }).click();
  await page.getByRole("menuitem", { name: "Verschieben …" }).click();
  const dialog = page.getByRole("dialog", { name: "In einen Ordner verschieben" });
  await dialog.getByLabel("Ordner suchen").fill(`Ziel ${tag}`);
  await dialog.getByRole("option", { name: new RegExp(`Ziel ${tag}`) }).first().click();
  await expect(dialog).toContainText("Links zu den Dateien bleiben gleich.");
  await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(list(page).getByRole("link", { name: "Anfang.txt" })).toHaveCount(0);
  expect(await names(other)).toEqual(["Anfang.txt"]);
  expect((await page.request.get(a.url)).status()).toBe(200);

  // By dragging onto the subfolder; "Rückgängig" brings it back.
  await list(page).getByRole("link", { name: "b.txt" }).dragTo(list(page).getByRole("link", { name: `Unterordner ${tag}` }));
  await expect(list(page).getByRole("link", { name: "b.txt" })).toHaveCount(0);
  await expect.poll(() => names(sub)).toEqual(["b.txt"]);
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(list(page).getByRole("link", { name: "b.txt" })).toBeVisible();
  expect(await names(sub)).toEqual([]);

  // Someone else (here: the API) uploads: the open folder shows it.
  await upload(root, "neu.txt");
  await expect(list(page).getByRole("link", { name: "neu.txt" })).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
  for (const id of [root, other]) await command({ action: "page.delete", pageId: id });
});

test("a published folder shows its files read-only", async ({ page, browser }, testInfo) => {
  const { command, folder, upload } = await setup(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const root = await folder(`Öffentlich ${tag}`);
  await upload(root, "Plan.png", "image/png", png);
  await upload(root, "Text.txt");
  await command({ action: "page.publish", pageId: root, enabled: true });
  const token = (await (await page.request.get(`/api/pages/${root}`)).json()).page.public_token as string;
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE" });
  const visitor = await context.newPage();
  await visitor.goto(`/share/${token}`);
  const files = visitor.getByRole("list", { name: "Dateien" });
  await expect(files.getByRole("listitem")).toHaveCount(2);
  await expect(visitor.getByRole("button", { name: "Hochladen" })).toHaveCount(0);
  const href = await files.getByRole("link", { name: "Text.txt", exact: true }).getAttribute("href");
  expect(href).toContain(`/api/share/${token}/files/`);
  expect((await visitor.request.get(href!)).status()).toBe(200);
  await visitor.getByRole("link", { name: "Kacheln" }).click();
  await expect(files).toHaveClass(/as-tiles/);
  await visitor.screenshot({ path: `test-results/folders/public-${testInfo.project.name}.png` });
  // Not published any more: neither the page nor its files.
  await command({ action: "page.publish", pageId: root, enabled: false });
  expect((await visitor.request.get(href!)).status()).toBe(404);
  await context.close();
  await command({ action: "page.delete", pageId: root });
});

test("full width for a folder and its subfolders, also a new one (#1899)", async ({ page }, info) => {
  const { command, folder } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const top = await folder(`Breit ${tag}`);
  const sub = await folder(`Unterordner ${tag}`, top);
  const content = page.locator(".split-primary .page-content").first();
  const openAppearance = async () => {
    await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
    await menuLevel(page, "Darstellung");
    const appearance = page.getByRole("menuitem", { name: "Darstellung", exact: true });
    if (await appearance.count()) await appearance.click();
  };
  const width = page.getByRole("menuitemcheckbox", { name: /Volle Breite/ });
  const below = page.getByRole("menuitemcheckbox", { name: /Auch in Unterordnern/ });
  await page.goto(`/#page=${top}`);
  await expect(content).toBeVisible({ timeout: 30_000 });
  await expect(content).not.toHaveClass(/full-width/);
  await openAppearance();
  await expect(below).not.toBeChecked();
  if (info.project.name !== "mobile") {
    // Over to the submenu the way a hand moves (as in compact-header.spec.ts):
    // a jump leaves the submenu's pointer grace area and closes it.
    const box = (await below.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  }
  await below.click();
  await expect(content).toHaveClass(/full-width/);

  const later = await folder(`Neu ${tag}`, sub);
  await page.goto("about:blank");
  await page.goto(`/#page=${later}`);
  await expect(content).toHaveClass(/full-width/, { timeout: 30_000 });
  await openAppearance();
  await expect(width).toBeChecked();
  await expect(width).toContainText("Vom Ordner darüber");
  await expect(width).toHaveAttribute("aria-disabled", "true");
  await expect(below).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  // Off at the top: the subfolder is back to its own width.
  await command({ action: "page.update", pageId: top, patch: { full_width_below: false } });
  await page.goto("about:blank");
  await page.goto(`/#page=${sub}`);
  await expect(content).toBeVisible({ timeout: 30_000 });
  await expect(content).not.toHaveClass(/full-width/);
});
