import { test, expect, type Page } from "@playwright/test";
import { openExportMenu } from "./database-controls";
import type { JsonValue } from "../../modules/shared/json-value";
import { menuLevel, searchPageMenu } from "./page-top-bar";

// "PDF herunterladen" (#1205): the print dialog in its download mode, then a
// real PDF file from the server (app/api/export/pdf-file) – for a page from
// the page actions and for the records of a view from the database's
// export menu.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.print", options: null } });
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return { boot, command };
}
async function closeWelcome(page: Page) {
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
}
async function pdfOf(download: import("@playwright/test").Download) {
  const bytes = await (await import("node:fs/promises")).readFile((await download.path())!);
  return { bytes, text: bytes.toString("latin1") };
}

test("Download PDF of a page: the options dialog, then a PDF file", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const title = `Bericht ${Date.now()}`;
  const pageId = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id;
  await page.goto(`/#page=${pageId}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible();
  await closeWelcome(page);
  await page.getByLabel("Dokumentinhalt", { exact: true }).click();
  await page.keyboard.type("Ein Absatz für das PDF.");

  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await searchPageMenu(page, "PDF");
  await menuLevel(page);
  // Next to the browser's print, which stays.
  await expect(page.getByRole("menuitem", { name: "Drucken / PDF" })).toBeVisible();
  await page.getByRole("menuitem", { name: "PDF herunterladen" }).click();
  const dialog = page.getByRole("dialog", { name: "PDF herunterladen" });
  await expect(dialog).toBeVisible();
  // The file has no icons; the other options are there.
  await expect(dialog.getByRole("checkbox", { name: "Icon" })).toHaveCount(0);
  for (const name of ["Titelbild", "Tags", "Eigenschaften", "Seitenzahlen"]) await expect(dialog.getByRole("checkbox", { name })).toBeChecked();
  await page.screenshot({ path: `test-results/pdf-file-dialog-${info.project.name}.png` });
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "PDF herunterladen" }).click()]);
  expect(download.suggestedFilename()).toBe(`${title}.pdf`);
  const pdf = await pdfOf(download);
  expect(pdf.text.startsWith("%PDF-")).toBe(true);
  expect(pdf.text).toMatch(/\/Type\s*\/Pages\b[^>]*?\/Count\s+1\b/);
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("Download PDF of a view's records from the database's export menu", async ({ page }) => {
  const { boot, command } = await signIn(page);
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Kunden ${Date.now()}`, kind: "database" })).id;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  const titleField = schema.fields[0].id;
  for (const name of ["Alpha GmbH", "Beta AG", "Gamma KG"]) await command({ action: "row.create", pageId: db, cells: { [titleField]: name } });
  await page.goto(`/#page=${db}`);
  await closeWelcome(page);
  await expect(page.getByText("Gamma KG").first()).toBeVisible();
  await openExportMenu(page);
  await page.getByRole("menuitem", { name: "PDF (aktuelle Ansicht)" }).click();
  const dialog = page.getByRole("dialog", { name: "PDF herunterladen" });
  await expect(dialog.getByRole("checkbox", { name: "Inhaltsverzeichnis" })).toBeChecked();
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "PDF herunterladen" }).click()]);
  const pdf = await pdfOf(download);
  expect(pdf.text.startsWith("%PDF-")).toBe(true);
  // Title page, contents and a page per record.
  expect(pdf.text).toMatch(/\/Type\s*\/Pages\b[^>]*?\/Count\s+5\b/);
});
