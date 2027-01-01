import { test, expect, type Page } from "@playwright/test";
import { samplePdf } from "../helpers/pdf";
import { diagramPng } from "../helpers/png";

// Versions of a file (#1659): "Neue Version hochladen …" in a file's menu
// replaces the content under the same address, an open document shows it at
// once; "Versionen …" lists, previews and restores; a file whose name the
// folder already has asks first, for each one or for all; a PDF with
// annotations says where they stay; a visitor only gets the current content.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Told apart by their width.
const small = diagramPng(60, 40);
const wide = diagramPng(90, 40);
const DOC = { format: "flowplan-ink", version: 1, unit: "pt", pages: { "1": [{ id: "m", type: "highlighter", color: "#ffd54a", width: 14, points: [70, 68, 0.5, 260, 68, 0.5] }] } };

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (kind: string, title: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind, title })).id as string;
  const upload = async (fields: Record<string, string>, name: string, mimeType: string, buffer: Buffer) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { ...fields, file: { name, mimeType, buffer } } });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string; url: string };
  };
  const versions = async (id: string) =>
    (await (await page.request.get(`/api/files/${id}/versions`)).json()) as { version: number; versions: { id: string | null; version: number; annotated: boolean; url: string }[] };
  await command({ action: "profile.onboarded" });
  return { boot, command, create, upload, versions };
}
const content = async (page: Page, url: string) => (await page.request.get(url)).text();

test("a new version from the folder's menu, the list, and restoring", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create, upload, versions } = await setup(page);
  const folder = await create("folder", `Versionen ${testInfo.project.name}${Date.now()}`);
  const file = await upload({ pageId: folder }, "Notiz.txt", "text/plain", Buffer.from("eins"));
  await page.goto(`/#page=${folder}`);
  await page.getByRole("button", { name: "Aktionen für Notiz.txt" }).click();
  await page.getByRole("menuitem", { name: /^Mehr( …)?$/ }).click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: "Neue Version hochladen …" }).click()]);
  await chooser.setFiles({ name: "anders benannt.txt", mimeType: "text/plain", buffer: Buffer.from("zwei") });
  await expect(page.getByText("Neue Version von „Notiz.txt“ gespeichert.")).toBeVisible();
  expect(await content(page, file.url)).toBe("zwei");

  await page.getByRole("button", { name: "Aktionen für Notiz.txt" }).click();
  await page.getByRole("menuitem", { name: /^Mehr( …)?$/ }).click();
  await page.getByRole("menuitem", { name: "Versionen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Versionen" });
  const rows = dialog.getByRole("list", { name: "Versionen, neueste zuerst" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Version 2");
  await expect(rows.first()).toContainText("Aktuell");
  await page.screenshot({ path: `test-results/file-versions/list-${testInfo.project.name}.png` });
  // Nothing is wider than the window.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await dialog.getByRole("button", { name: "Version 1 wiederherstellen" }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("Version 3");
  expect(await content(page, file.url)).toBe("eins");
  expect((await versions(file.id)).versions.map((v) => v.version)).toEqual([3, 2, 1]);

  await dialog.getByRole("button", { name: "Version 2 löschen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(rows).toHaveCount(2);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: folder });
});

test("an open document shows the new picture without a reload", async ({ page }, testInfo) => {
  const { boot, command, create, upload } = await setup(page);
  // The picture belongs to a folder, the document shows it.
  const folder = await create("folder", `Bilder ${testInfo.project.name}${Date.now()}`);
  const file = await upload({ pageId: folder }, "Plan.png", "image/png", small);
  const { id: document } = await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Der Plan", content: `<p>Der Plan:</p><img src="${file.url}" alt="Plan">`, format: "html" });
  await page.goto(`/#page=${document}`);
  const picture = page.locator(`.ProseMirror img[src*="${file.id}"]`).first();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(60);
  // Someone else (here: the API) uploads a new version.
  await upload({ purpose: "version", fileId: file.id }, "Plan.png", "image/png", wide);
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 20_000 }).toBe(90);
  for (const id of [document, folder]) await command({ action: "page.delete", pageId: id });
});

test("files a folder already has: asked once, for each one or for all", async ({ page }, testInfo) => {
  const { command, create, upload, versions } = await setup(page);
  const folder = await create("folder", `Gleiche Namen ${testInfo.project.name}${Date.now()}`);
  const text = (name: string, value: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(value) });
  const a = await upload({ pageId: folder }, "a.txt", "text/plain", Buffer.from("a1"));
  const b = await upload({ pageId: folder }, "b.txt", "text/plain", Buffer.from("b1"));
  const names = async () => ((await (await page.request.get(`/api/pages/${folder}/folder`)).json()).files as { name: string }[]).map((f) => f.name).sort();
  await page.goto(`/#page=${folder}`);
  await expect(page.getByRole("link", { name: "a.txt" })).toBeVisible();

  await page.getByTestId("folder-upload-input").setInputFiles([text("a.txt", "a2"), text("b.txt", "b2"), text("neu.txt", "n")]);
  const dialog = page.getByRole("dialog", { name: "2 Dateien gibt es hier schon" });
  await dialog.getByRole("radiogroup", { name: "Für b.txt" }).getByRole("radio", { name: "Beide behalten" }).check();
  await page.screenshot({ path: `test-results/file-versions/names-${testInfo.project.name}.png` });
  await dialog.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect.poll(names, { timeout: 20_000 }).toEqual(["a.txt", "b (2).txt", "b.txt", "neu.txt"]);
  await expect.poll(() => content(page, a.url)).toBe("a2");
  expect(await content(page, b.url)).toBe("b1");

  // "Für alle"; without an answer nothing is uploaded.
  await page.getByTestId("folder-upload-input").setInputFiles([text("a.txt", "a3"), text("b.txt", "b3")]);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await content(page, a.url)).toBe("a2");
  await page.getByTestId("folder-upload-input").setInputFiles([text("a.txt", "a3"), text("b.txt", "b3")]);
  const all = dialog.getByRole("radiogroup", { name: "Für alle Dateien" });
  await all.getByRole("radio", { name: "Beide behalten" }).check();
  await all.getByRole("radio", { name: "Neue Version" }).check();
  await dialog.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect.poll(() => content(page, b.url), { timeout: 20_000 }).toBe("b3");
  expect(await content(page, a.url)).toBe("a3");
  expect((await versions(a.id)).version).toBe(3);
  expect(await names()).toEqual(["a.txt", "b (2).txt", "b.txt", "neu.txt"]);
  await command({ action: "page.delete", pageId: folder });
});

// #2063: Cancel and the main button stood in the title row.
test("the question for many names keeps its buttons at the bottom right while it scrolls", async ({ page }, testInfo) => {
  const { command, create, upload } = await setup(page);
  const folder = await create("folder", `Viele Namen ${testInfo.project.name}${Date.now()}`);
  const names = Array.from({ length: 24 }, (_, i) => `Beleg ${i + 1}.txt`);
  for (const name of names) await upload({ pageId: folder }, name, "text/plain", Buffer.from("alt"));
  await page.goto(`/#page=${folder}`);
  await expect(page.getByRole("link", { name: names[0], exact: true })).toBeVisible();
  await page.getByTestId("folder-upload-input").setInputFiles(names.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("neu") })));
  const dialog = page.getByRole("dialog", { name: "24 Dateien gibt es hier schon" });
  const cancel = dialog.getByRole("button", { name: "Abbrechen" });
  const send = dialog.getByRole("button", { name: "Hochladen", exact: true });
  // Until it stands still: on phones the sheet rises from the bottom edge.
  const atTheFoot = () =>
    expect(async () => {
      const [box, left, right] = await Promise.all([dialog, cancel, send].map(async (l) => (await l.boundingBox())!));
      expect(Math.abs(left.y - right.y)).toBeLessThan(2);
      expect(left.x + left.width).toBeLessThan(right.x);
      for (const [end, inner] of [[box.x + box.width, right.x + right.width], [box.y + box.height, right.y + right.height]]) {
        expect(end - inner).toBeGreaterThan(0);
        expect(end - inner).toBeLessThan(40);
      }
    }).toPass({ timeout: 10_000 });
  await atTheFoot();
  expect(await dialog.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
  // The last file is reached above them.
  await dialog.getByRole("radiogroup", { name: `Für ${names[23]}` }).getByRole("radio", { name: "Überspringen" }).check();
  expect(await dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await atTheFoot();
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  await command({ action: "page.delete", pageId: folder });
});

test("annotations stay with their version; a visitor sees the current one only", async ({ page, browser }, testInfo) => {
  const { command, create, upload, versions } = await setup(page);
  const folder = await create("folder", `Anmerkungen ${testInfo.project.name}${Date.now()}`);
  const pdf = await upload({ pageId: folder }, "Angebot.pdf", "application/pdf", samplePdf(["Eins"]));
  expect((await page.request.post(`/api/files/${pdf.id}/ink`, { headers: { origin }, data: { base: 0, doc: DOC } })).ok()).toBe(true);
  await page.goto(`/#page=${folder}`);
  await page.getByRole("button", { name: "Aktionen für Angebot.pdf" }).click();
  await page.getByRole("menuitem", { name: /^Mehr( …)?$/ }).click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: "Neue Version hochladen …" }).click()]);
  await chooser.setFiles({ name: "Angebot.pdf", mimeType: "application/pdf", buffer: samplePdf(["Zwei"]) });
  const dialog = page.getByRole("dialog", { name: "Neue Version hochladen" });
  await expect(dialog).toContainText("Die Anmerkungen bleiben bei der bisherigen Version.");
  await dialog.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const after = await versions(pdf.id);
  expect(after.versions.map((v) => v.annotated)).toEqual([false, true]);

  await command({ action: "page.publish", pageId: folder, enabled: true });
  const token = (await (await page.request.get(`/api/pages/${folder}`)).json()).page.public_token as string;
  const visitor = await browser.newContext({ baseURL: origin });
  const own = `/api/share/${token}/files/${pdf.id}`;
  expect((await visitor.request.get(own)).status()).toBe(200);
  // Never an earlier one, whatever is asked for.
  const old = await visitor.request.get(`${own}?fileVersion=${after.versions[1].id}`);
  if (old.ok()) expect((await old.body()).includes(Buffer.from("Eins"))).toBe(false);
  for (const url of [`/api/files/${pdf.id}/versions`, after.versions[1].url]) expect((await visitor.request.get(url)).ok()).toBe(false);
  await visitor.close();
  await command({ action: "page.delete", pageId: folder });
});
