import { test, expect } from "@playwright/test";
import { movesWithArrows } from "./bar-keys";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
  "base64",
);

test("the media overview shows, filters and opens workspace files", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `${testInfo.project.name}${Date.now()}`;
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Medienablage ${tag}`,
  });
  for (const [name, mimeType, buffer] of [
    [`foto-${tag}.png`, "image/png", png],
    [`bericht-${tag}.pdf`, "application/pdf", Buffer.from("%PDF-1.4\n%%EOF")],
  ] as const) {
    const upload = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId: p.id, file: { name, mimeType, buffer } },
    });
    expect(upload.ok(), await upload.text()).toBe(true);
  }
  await page.goto("/#media");
  const library = page.locator(".media-library");
  await expect(library.getByRole("heading", { name: "Medien" })).toBeVisible();
  await library.getByLabel("Dateien suchen").fill(tag);
  const grid = library.getByRole("list", { name: "Dateien" });
  await expect(grid.locator(".media-item")).toHaveCount(2);
  await expect(grid.locator(".media-thumb img")).toHaveCount(1);
  // In the list at once, loaded a moment later.
  await expect
    .poll(() =>
      grid
        .locator(".media-thumb img")
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    )
    .toBe(1);
  await library.getByRole("radio", { name: "PDF" }).click();
  await expect(grid.locator(".media-item")).toHaveCount(1);
  await expect(grid).toContainText(`bericht-${tag}.pdf`);
  await page.screenshot({
    path: `test-results/media-library-verification/${testInfo.project.name}.png`,
  });
  await grid.getByRole("button", { name: `Medienablage ${tag}` }).click();
  await expect(page).toHaveURL(new RegExp(`page=${p.id}`));
  await expect(page.locator(".tiptap")).toBeVisible();
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});

test("files are deleted into the trash, unused ones marked, and restored (#164)", async ({
  page,
}, testInfo) => {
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
  const tag = `${testInfo.project.name}${Date.now()}`;
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Aufräumen ${tag}`,
  });
  const urls: string[] = [];
  for (const name of [`cover-${tag}.png`, `weg-${tag}.png`, `alt-${tag}.png`]) {
    const upload = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId: p.id, file: { name, mimeType: "image/png", buffer: png } },
    });
    expect(upload.ok(), await upload.text()).toBe(true);
    urls.push((await upload.json()).url);
  }
  // Only the first image is used (as the page's cover).
  await command({ action: "page.update", pageId: p.id, patch: { cover: urls[0] } });
  await command({ action: "profile.onboarded" });
  await page.goto("/#media");
  const library = page.locator(".media-library");
  await library.getByLabel("Dateien suchen").fill(tag);
  const grid = library.getByRole("list", { name: "Dateien" });
  await expect(grid.locator(".media-item")).toHaveCount(3);
  await expect(grid.locator(".media-item .media-unused")).toHaveCount(2);
  await grid.getByRole("checkbox", { name: `weg-${tag}.png auswählen` }).check();
  const selection = library.getByRole("toolbar", { name: "Dateiauswahl" });
  await expect(selection).toContainText("1 ausgewählt");
  await movesWithArrows(selection, "Alle auswählen", "In den Papierkorb");
  await page.screenshot({ path: `test-results/media-library-verification/delete-${testInfo.project.name}.png` });
  // Picked files go at once and are offered back.
  await selection.getByRole("button", { name: "In den Papierkorb" }).click();
  const moved = page.locator(".toast", { hasText: `„weg-${tag}.png“ in den Papierkorb verschoben.` });
  await expect(grid).not.toContainText(`weg-${tag}.png`);
  expect((await page.request.get(urls[1])).status()).toBe(404);
  await moved.getByRole("button", { name: "Rückgängig" }).click();
  await expect(grid).toContainText(`weg-${tag}.png`);
  expect((await page.request.get(urls[1])).status()).toBe(200);
  await grid.getByRole("checkbox", { name: `weg-${tag}.png auswählen` }).check();
  await selection.getByRole("button", { name: "In den Papierkorb" }).click();
  await expect(moved).toBeVisible();
  await expect(grid).not.toContainText(`weg-${tag}.png`);
  await library.getByRole("radio", { name: /Nicht verwendet/ }).click();
  await expect(grid.locator(".media-item")).toHaveCount(1);
  await library.getByRole("button", { name: "Alle unbenutzten in den Papierkorb …" }).click();
  const dialog = page.getByRole("dialog", { name: "Alle unbenutzten in den Papierkorb" });
  await expect(dialog).toContainText("Versionsverlauf");
  await page.screenshot({ path: `test-results/media-library-verification/unused-${testInfo.project.name}.png` });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await page.goto("/#trash");
  const row = page.locator(".trash-view .file-trash .trash-row", { hasText: `weg-${tag}.png` });
  await expect(row).toBeVisible();
  await page.screenshot({ path: `test-results/media-library-verification/trash-${testInfo.project.name}.png` });
  await row.getByRole("button", { name: "Wiederherstellen" }).click();
  await expect(row).toHaveCount(0);
  expect((await page.request.get(urls[1])).status()).toBe(200);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});

// #796: a file's menu – right click, by touch a long press: open, its page,
// "Als Datenbank" for a spreadsheet (as in its viewer), the trash.
test("a file's menu opens it, its page, makes a database of a spreadsheet (#796)", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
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
  await command({ action: "profile.onboarded" });
  const tag = `${testInfo.project.name}${Date.now()}`;
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tabellenablage ${tag}` });
  // With a folder there is somewhere to copy to, whatever ran before.
  const folder = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Kopierziel ${tag}` });
  const upload = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: p.id, file: { name: `zahlen-${tag}.csv`, mimeType: "text/csv", buffer: Buffer.from("Stadt;Einwohner\nBerlin;3800000\nBonn;330000\n") } },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  await page.goto("/#media");
  const library = page.locator(".media-library");
  await library.getByLabel("Dateien suchen").fill(tag);
  const item = library.locator(".media-item", { hasText: `zahlen-${tag}.csv` });
  await expect(item).toHaveCount(1);
  const mobile = testInfo.project.name === "mobile";
  const openMenu = async () => {
    if (mobile) {
      const box = (await item.locator(".media-thumb").boundingBox())!;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
      await page.waitForTimeout(700);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
    } else await item.locator(".media-thumb").click({ button: "right" });
    const menu = page.getByRole("menu", { name: `zahlen-${tag}.csv` });
    await expect(menu).toBeVisible();
    return menu;
  };
  let menu = await openMenu();
  // As in the file's folder (components/file-menu.tsx): the rarer entries on
  // a second level, beside the menu or in the phone's sheet with a way back.
  await expect(menu.getByRole("menuitem")).toHaveText(["Öffnen", "Herunterladen", "Link kopieren", "Umbenennen", mobile ? "Mehr …" : "Mehr", "In den Papierkorb"]);
  const more = page.getByRole("menu", { name: "Mehr", exact: true });
  await menu.getByRole("menuitem", { name: /^Mehr/ }).click();
  await expect(more.getByRole("menuitem")).toHaveText([...(mobile ? ["Zurück"] : []), "Neue Version hochladen …", "Versionen …", "In Ordner kopieren …", "Als Datenbank", "Als Eintrag in Datenbank …", "In Seite einfügen …", `Seite „Tabellenablage ${tag}“ öffnen`]);
  // The press did not also open the file.
  await expect(page.locator(".sheet-viewer")).toHaveCount(0);
  await page.screenshot({ path: `test-results/media-library-verification/menu-${testInfo.project.name}.png` });
  if (mobile) await more.getByRole("menuitem", { name: "Zurück" }).click();
  // "Öffnen": the spreadsheet viewer, as a click on the file.
  await menu.getByRole("menuitem", { name: "Öffnen", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: `zahlen-${tag}.csv` });
  await expect(viewer).toBeVisible();
  await expect(viewer).toContainText("Berlin");
  await viewer.getByRole("button", { name: "Schließen" }).click();
  await expect(viewer).toBeHidden();
  // "Als Datenbank": next to the file's page, then opened.
  menu = await openMenu();
  await menu.getByRole("menuitem", { name: /^Mehr/ }).click();
  await more.getByRole("menuitem", { name: "Als Datenbank", exact: true }).click();
  await expect(page.getByText(`Datenbank „zahlen-${tag}“ erstellt.`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".database").first()).toContainText("Bonn", { timeout: 15_000 });
  const id = /page=([0-9a-f-]{36})/.exec(page.url())![1];
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await command({ action: "page.delete", pageId: id });
  await command({ action: "page.delete", pageId: folder.id });
  await command({ action: "page.delete", pageId: p.id });
});
