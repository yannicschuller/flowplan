import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// Reusing files of the media library and merging duplicates (#947):
// "Aus der Mediathek" in the editor's "/" menu inserts an existing image
// without a copy; "Duplikate" in the media library groups identical files
// and "Zusammenführen" keeps one, points the page's cover at it and moves
// the other to the trash.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
  "base64",
);

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const upload = async (pageId: string, name: string) => {
    const response = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: { pageId, file: { name, mimeType: "image/png", buffer: png } },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return z.looseObject({ id: z.string(), url: z.string() }).parse(await response.json());
  };
  const newPage = async (title: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title }));
  await command({ action: "profile.onboarded" });
  return { boot, command, upload, newPage };
}

test("an image from the media library goes into a document without a copy", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "The / menu is typed on a keyboard");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, upload, newPage } = await setup(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const source = await newPage(`Bildquelle ${tag}`);
  const file = await upload(source.id, `quelle-${tag}.png`);
  const target = await newPage(`Bildziel ${tag}`);
  await page.goto(`/#page=${target.id}`);
  const text = page.locator(".ProseMirror").first();
  await text.click();
  await page.keyboard.type("/mediathek");
  const item = page.getByRole("listbox").getByRole("option", { name: /Aus der Mediathek/ });
  await expect(item).toBeVisible();
  await item.click();
  const dialog = page.getByRole("dialog", { name: "Aus der Mediathek" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("In der Mediathek suchen").fill(tag);
  const pick = dialog.getByRole("button", { name: `quelle-${tag}.png einfügen (aus „Bildquelle ${tag}“)` });
  await expect(pick).toBeVisible();
  await page.screenshot({ path: `test-results/media-reuse/picker-${testInfo.project.name}.png` });
  await pick.click();
  await expect(dialog).toHaveCount(0);
  await expect(text.locator(`img[src^="${file.url}"]`).first()).toBeVisible({ timeout: 20_000 });
  // Still one file in the library, used on the new page as well.
  const media = await (await page.request.get(`/api/media?workspace=${boot.workspace.id}&q=${tag}`)).json();
  expect(media.total).toBe(1);
  expect((await page.request.get(file.url)).status()).toBe(200);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: target.id });
  await command({ action: "page.delete", pageId: source.id });
});

test("identical files are grouped and merged, the other one into the trash", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, upload, newPage } = await setup(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const p = await newPage(`Doppelt ${tag}`);
  // The same bytes under two names: stored twice, an exact duplicate.
  const first = await upload(p.id, `erstes-${tag}.png`);
  const second = await upload(p.id, `zweites-${tag}.png`);
  expect(second.id).not.toBe(first.id);
  await command({ action: "page.update", pageId: p.id, patch: { cover: second.url } });
  await page.goto("/#media");
  const library = page.locator(".media-library");
  await library.getByLabel("Dateien suchen").fill(tag);
  await library.getByRole("radio", { name: /Duplikate/ }).click();
  const group = library.locator(".media-duplicate-group");
  await expect(group).toHaveCount(1);
  await expect(group).toContainText(`erstes-${tag}.png`);
  await expect(group).toContainText(`zweites-${tag}.png`);
  await page.screenshot({ path: `test-results/media-reuse/duplicates-${testInfo.project.name}.png` });
  await group.getByRole("button", { name: "Zusammenführen" }).click();
  const dialog = page.getByRole("dialog", { name: "Dateien zusammenführen" });
  await expect(dialog).toContainText(`erstes-${tag}.png`);
  await dialog.getByRole("button", { name: "Zusammenführen" }).click();
  await expect(library.getByRole("status")).toContainText("1 Datei in den Papierkorb verschoben.");
  await expect(library.getByRole("heading", { name: "Keine Duplikate" })).toBeVisible();
  // The cover now shows the kept file; the other is in the trash.
  const data = await (await page.request.get(`/api/pages/${p.id}`)).json();
  expect(data.page.cover).toBe(first.url);
  expect((await page.request.get(second.url)).status()).toBe(404);
  const trash = await (await page.request.get(`/api/trash/files?workspace=${boot.workspace.id}`)).json();
  expect(trash.some((f: { id: string }) => f.id === second.id)).toBe(true);
  // Undo: restored from the trash, unchanged.
  await command({ action: "file.restore", fileId: second.id });
  expect((await page.request.get(second.url)).status()).toBe(200);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
