import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { movesWithArrows } from "./bar-keys";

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
  await movesWithArrows(bar, "Verschieben …", "In Ordner kopieren …");
  // The bar and the menu of a selected file name the actions alike, and at
  // the window's lower edge the menu stands above its button.
  const more = page.getByRole("button", { name: "Aktionen für c.txt" });
  const size = page.viewportSize()!;
  const at = (await more.boundingBox())!;
  await page.setViewportSize({ width: size.width, height: Math.ceil(at.y + at.height) + 24 });
  await more.click();
  const menu = page.getByRole("menu", { name: "3 Dateien" });
  for (const name of ["Als ZIP herunterladen", "In Ordner kopieren …"]) {
    await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
    await expect(bar.getByRole("button", { name, exact: true })).toBeAttached();
  }
  const box = (await menu.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual((await more.boundingBox())!.y + 1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.setViewportSize(size);
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);

  // By the menu.
  await page.getByRole("button", { name: "Aktionen für Anfang.txt" }).click();
  await page.getByRole("menuitem", { name: "Verschieben …" }).click();
  const dialog = page.getByRole("dialog", { name: "In einen Ordner verschieben" });
  // A long list scrolls; its rows keep the height of their two lines.
  await expect(dialog.getByRole("option").first()).toBeVisible();
  expect(await dialog.getByRole("option").evaluateAll((rows) => rows.filter((row) => row.scrollHeight > row.clientHeight + 1).length)).toBe(0);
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

test("a file of a folder becomes a record in a database, from the same menu as in Medien (#2099)", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = testInfo.project.name === "mobile";
  const { boot, command, folder, upload, names } = await setup(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const root = await folder(`Belege ${tag}`);
  const file = await upload(root, `Quittung ${tag}.txt`);
  await upload(root, `Zweite ${tag}.txt`);
  const database = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Ausgaben ${tag}` })).id as string;
  const read = async () => (await page.request.get(`/api/pages/${database}`)).json();
  await command({
    action: "database.update",
    pageId: database,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "scan", name: "Scan", type: "files" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await page.goto(`/#page=${root}`);
  await expect(list(page).getByRole("listitem")).toHaveCount(2);

  await page.getByRole("button", { name: `Aktionen für Quittung ${tag}.txt` }).click();
  await menuLevel(page);
  const more = page.getByRole("menu", { name: "Mehr", exact: true });
  await expect(more.getByRole("menuitem")).toHaveText([...(mobile ? ["Zurück"] : []), "Neue Version hochladen …", "Versionen …", "In Ordner kopieren …", "Als Eintrag in Datenbank …", "In Seite einfügen …"]);
  await more.getByRole("menuitem", { name: "Als Eintrag in Datenbank …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Als Eintrag in Datenbank" });
  await expect(dialog).toContainText(`Quittung ${tag}.txt`);
  await dialog.getByLabel("Datenbank suchen").fill(`Ausgaben ${tag}`);
  await dialog.getByRole("option", { name: new RegExp(`Ausgaben ${tag}`) }).first().click();
  await expect(dialog).toContainText("Die Datei kommt in die Eigenschaft „Scan“.");
  await dialog.getByRole("button", { name: "Eintrag erstellen", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // The same file, still in the folder; the message leads to the database.
  const toast = page.locator(".toast", { hasText: `„Quittung ${tag}.txt“ ist jetzt ein Eintrag in „Ausgaben ${tag}“.` });
  await expect(toast).toBeVisible();
  expect((await names(root)).sort()).toEqual([`Quittung ${tag}.txt`, `Zweite ${tag}.txt`]);
  const made = ((await read()).rows as { cells: Record<string, unknown> }[]).filter((row) => row.cells.title === `Quittung ${tag}`);
  expect(made.map((row) => row.cells.scan)).toEqual([[file.url]]);
  await toast.getByRole("button", { name: "Öffnen", exact: true }).click();
  await expect.poll(() => page.url()).toContain(`#page=${database}`);
  await expect(page.locator(".database").first()).toContainText(`Quittung ${tag}`);

  // Several files at once: one record per file is not offered, as in Medien.
  if (!mobile) {
    await page.goto(`/#page=${root}`);
    await list(page).getByRole("link", { name: `Quittung ${tag}.txt` }).focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Shift+Space");
    await page.getByRole("button", { name: `Aktionen für Zweite ${tag}.txt` }).click();
    const many = page.getByRole("menu", { name: "2 Dateien" });
    await expect(many.getByRole("menuitem", { name: "In Ordner kopieren …", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Als Eintrag in Datenbank …" })).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  expect(errors).toEqual([]);
  for (const id of [database, root]) await command({ action: "page.delete", pageId: id });
});

test("on a phone the folder's tools are of one height, and a dialog's title cuts the file name alone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { command, folder, upload } = await setup(page);
  const root = await folder(`Langer Name ${Date.now()}`);
  const name = "Patientenverfuegung-und-Vorsorgevollmacht-2031.txt";
  await upload(root, name);
  await page.goto(`/#page=${root}`);
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
  const height = async (selector: string) => (await page.locator(selector).first().boundingBox())!.height;
  expect(Math.abs((await height(".folder-look")) - (await height(".folder-filters .fp-select")))).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: `Aktionen für ${name}` }).click();
  await page.getByRole("menuitem", { name: "Verschieben …" }).click();
  const heading = page.getByRole("dialog", { name: "In einen Ordner verschieben" }).locator(".modal-heading");
  const cut = (selector: string) => heading.locator(selector).evaluate((el) => el.scrollWidth > el.clientWidth);
  await expect(heading.locator(".modal-subtitle")).toHaveText(name);
  expect(await cut(".modal-title")).toBe(false);
  expect(await cut(".modal-subtitle")).toBe(true);
  await command({ action: "page.delete", pageId: root });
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
  };
  const width = page.getByRole("menuitemcheckbox", { name: /Volle Breite/ });
  const below = page.getByRole("menuitemcheckbox", { name: /Auch in Unterordnern/ });
  await page.goto(`/#page=${top}`);
  await expect(content).toBeVisible({ timeout: 30_000 });
  await expect(content).not.toHaveClass(/full-width/);
  await openAppearance();
  await expect(below).not.toBeChecked();
  await below.click();
  await expect(content).toHaveClass(/full-width/);
  await expect(below).toBeChecked();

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
