import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { expectButtonsFree } from "./dialog-buttons";

// Whole folders (#1660): chosen on the computer or dropped, summed up before
// the start, made with their subfolders, going on after an interruption –
// and downloaded as one ZIP, from the app and from a published folder.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const spaceId = boot.spaces[0].id as string;
  const folder = async (title: string, parentId?: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, parentId: parentId ?? null, kind: "folder", title })).id as string;
  const upload = async (pageId: string, name: string, content = name) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name, mimeType: "text/plain", buffer: Buffer.from(content) } } });
    expect(response.ok(), await response.text()).toBe(true);
  };
  const listing = async (pageId: string) => (await (await page.request.get(`/api/pages/${pageId}/folder`)).json()) as { files: { name: string }[]; pages: { id: string; title: string }[] };
  await command({ action: "profile.onboarded" });
  return { command, folder, upload, listing, spaceId };
}
// The way the app hands a picked folder over, for devices without a picker.
const pick = (page: Page, folderId: string, spaceId: string, files: Record<string, string>) =>
  page.evaluate(
    ({ folderId, spaceId, files }) => {
      const picked = Object.entries(files).map(([path, content]) => {
        const file = new File([content], path.split("/").pop()!, { type: "text/plain" });
        Object.defineProperty(file, "webkitRelativePath", { value: path });
        return file;
      });
      window.dispatchEvent(new CustomEvent("flowplan:folder-upload", { detail: { folderId, spaceId, files: [], tree: { picked } } }));
    },
    { folderId, spaceId, files },
  );
const summary = (page: Page, name: string) => page.getByRole("dialog", { name: `„${name}“ hochladen` });
const list = (page: Page) => page.getByRole("list", { name: "Unterordner, Seiten und Dateien" });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// The names in a ZIP's directory, read without a library.
function zipNames(bytes: Buffer) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const names: string[] = [];
  for (let at = bytes.readUInt32LE(end + 16); names.length < bytes.readUInt16LE(end + 10); ) {
    const [name, extra, note] = [28, 30, 32].map((o) => bytes.readUInt16LE(at + o));
    names.push(bytes.subarray(at + 46, at + 46 + name).toString("utf8"));
    at += 46 + name + extra + note;
  }
  return names;
}

test("a folder from the computer goes up with its subfolders; again, only what is new", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "Phones have no folder picker");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, folder, listing } = await setup(page);
  const root = await folder(`Baum ${testInfo.project.name}${Date.now()}`);
  const local = testInfo.outputPath("Baustelle");
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(local, path)), { recursive: true });
    writeFileSync(join(local, path), content);
  };
  write("Plan.txt", "eins");
  write("Woche 1/Bericht.txt", "zwei");
  write("Woche 1/Fotos/Bild.txt", "drei");
  await page.goto(`/#page=${root}`);
  await expect(page.getByRole("button", { name: "Ordner hochladen …" })).toBeVisible();
  await page.getByTestId("folder-tree-upload-input").setInputFiles(local);
  const dialog = summary(page, "Baustelle");
  await expect(dialog).toContainText("3 Dateien");
  await expect(dialog).toContainText("3 neue Ordner");
  await dialog.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect(page.getByText("3 Dateien hochgeladen")).toBeVisible({ timeout: 20_000 });
  await expect(list(page).getByRole("link", { name: "Baustelle" })).toBeVisible();
  const top = (await listing(root)).pages[0];
  expect((await listing(top.id)).files.map((f) => f.name)).toEqual(["Plan.txt"]);

  // Again: one new file, one with another content, the rest is there.
  write("Plan.txt", "eins, geändert");
  write("Woche 2/Neu.txt", "vier");
  await page.getByTestId("folder-tree-upload-input").setInputFiles(local);
  await expect(dialog).toContainText("2 Dateien sind schon da");
  await expect(dialog).toContainText("1 neuer Ordner");
  await expect(dialog).toContainText("Eine Datei gibt es hier schon, mit anderem Inhalt");
  await dialog.getByRole("radio", { name: "Überspringen" }).check();
  await expect(dialog).toContainText("1 Datei");
  await dialog.getByRole("radio", { name: "Beide behalten" }).check();
  await dialog.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect.poll(async () => (await listing(top.id)).files.map((f) => f.name).sort(), { timeout: 20_000 }).toEqual(["Plan (2).txt", "Plan.txt"]);
  expect((await listing(top.id)).pages.map((p) => p.title).sort()).toEqual(["Woche 1", "Woche 2"]);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: root });
});

test("without a connection the upload waits and goes on; cancel keeps what arrived", async ({ page }, testInfo) => {
  const { command, folder, listing, spaceId } = await setup(page);
  const root = await folder(`Pause ${testInfo.project.name}${Date.now()}`);
  await page.goto(`/#page=${root}`);
  await expect(page.getByText("Der Ordner ist leer")).toBeVisible();
  let sent = 0;
  await page.route("**/api/upload", (route) => (++sent > 2 ? route.abort("internetdisconnected") : route.continue()));
  await pick(page, root, spaceId, { ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Kiste/${i}.txt`, `Datei ${i}`])), "Kiste/.DS_Store": "x" });
  const dialog = summary(page, "Kiste");
  await expect(dialog).toContainText("6 Dateien");
  await expect(dialog).toContainText("Systemdateien wie .DS_Store oder Thumbs.db: 1");
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: `test-results/folder-trees/summary-${testInfo.project.name}.png` });
  await dialog.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect(page.getByText("Der Upload wartet")).toBeVisible({ timeout: 20_000 });
  expect(await fits(page)).toBe(true);
  await page.unroute("**/api/upload");
  // By itself after a moment, or at once.
  await page.getByRole("button", { name: "Weiter", exact: true }).click({ timeout: 5_000 }).catch(() => {});
  await expect(page.getByText("6 Dateien hochgeladen")).toBeVisible({ timeout: 30_000 });
  const box = (await listing(root)).pages[0].id;
  expect((await listing(box)).files.map((f) => f.name)).toEqual(["0.txt", "1.txt", "2.txt", "3.txt", "4.txt", "5.txt"]);

  // Held on its way and cancelled: nothing more goes up.
  await page.route("**/api/upload", () => undefined);
  await pick(page, root, spaceId, { "Andere/a.txt": "a", "Andere/b.txt": "b" });
  await summary(page, "Andere").getByRole("button", { name: "Hochladen", exact: true }).click();
  const panel = page.getByRole("region", { name: /Ordner nach/ }).last();
  await panel.getByRole("button", { name: "Abbrechen" }).click();
  await expect(panel).toContainText("Abgebrochen");
  await page.unroute("**/api/upload");
  await command({ action: "page.delete", pageId: root });
});

test("a folder's long name wraps and leaves “Hochladen” in the dialog (#1249)", async ({ page }, testInfo) => {
  const { command, folder, spaceId } = await setup(page);
  const root = await folder(`Lang ${testInfo.project.name}${Date.now()}`);
  await page.goto(`/#page=${root}`);
  await expect(page.getByText("Der Ordner ist leer")).toBeVisible();
  const name = "Baustellendokumentation_Sommerfeldstrasse_2026_endgueltig_neu";
  await pick(page, root, spaceId, { [`${name}/Plan.txt`]: "eins" });
  await expect(summary(page, name)).toContainText("1 Datei");
  await expectButtonsFree(summary(page, name));
  await command({ action: "page.delete", pageId: root });
});

test("a folder and a selection come as a ZIP; phones offer no folder picker", async ({ page }, testInfo) => {
  const { command, folder, upload } = await setup(page);
  const title = `Paket ${testInfo.project.name}${Date.now()}`;
  const root = await folder(title);
  const sub = await folder("Unten", root);
  await upload(root, "a.txt");
  await upload(root, "b.txt");
  await upload(root, "c.txt");
  await upload(sub, "tief.txt");
  await page.goto(`/#page=${root}`);
  await expect(list(page).getByRole("listitem")).toHaveCount(4);
  if (testInfo.project.name === "mobile") await expect(page.getByRole("button", { name: "Ordner hochladen …" })).toHaveCount(0);
  // On a computer every button stands in one line; the rarer ones are behind "…" (#2063).
  else await expect.poll(async () => (await page.locator(".folder-actions").boundingBox())!.height).toBeLessThan(44);
  expect(await fits(page)).toBe(true);
  const saved = async (click: () => Promise<void>) => {
    const [download] = await Promise.all([page.waitForEvent("download"), click()]);
    return { name: download.suggestedFilename(), entries: zipNames(readFileSync(await download.path())) };
  };
  await page.getByRole("button", { name: "Weitere Aktionen", exact: true }).click();
  const whole = await saved(() => page.getByRole("menuitem", { name: "Ordner als ZIP herunterladen" }).click());
  expect(whole.name).toBe(`${title}.zip`);
  expect(whole.entries).toEqual(["a.txt", "b.txt", "c.txt", "Unten/", "Unten/tief.txt"]);
  await page.getByRole("checkbox", { name: "a.txt auswählen" }).check({ force: true });
  await page.getByRole("checkbox", { name: "c.txt auswählen" }).check({ force: true });
  const some = await saved(() => page.getByRole("toolbar", { name: "Dateiauswahl" }).getByRole("button", { name: "Als ZIP herunterladen" }).click());
  expect(some.entries).toEqual(["a.txt", "c.txt"]);
  await command({ action: "page.delete", pageId: root });
});

test("a published folder offers its ZIP to visitors", async ({ page, browser }, testInfo) => {
  const { command, folder, upload } = await setup(page);
  const root = await folder(`Offen ${testInfo.project.name}${Date.now()}`);
  await upload(root, "Text.txt");
  await command({ action: "page.publish", pageId: root, enabled: true });
  const token = (await (await page.request.get(`/api/pages/${root}`)).json()).page.public_token as string;
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE" });
  const visitor = await context.newPage();
  await visitor.goto(`/share/${token}`);
  const [download] = await Promise.all([visitor.waitForEvent("download"), visitor.getByRole("link", { name: "Als ZIP herunterladen" }).click()]);
  expect(zipNames(readFileSync(await download.path()))).toEqual(["Text.txt"]);
  await context.close();
  await command({ action: "page.delete", pageId: root });
});
