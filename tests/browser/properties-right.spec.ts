import { z } from "zod";
import { test, expect, type Locator, type Page } from "@playwright/test";

// Issue #1070: the record layout's "Position der Eigenschaften" – "Rechts
// neben dem Text" puts a record's properties into a sticky column right of
// its document on wide screens: on the record's page and in the dialog,
// with a button that folds the column (kept on this device), and on the
// shared record. Narrow windows, phones, the side panel and printing keep
// them above the text, as "Über dem Text" (the default) does everywhere.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  return { boot, command };
}
// `first` left of `second`, side by side.
async function leftOf(first: Locator, second: Locator) {
  const [a, b] = [await first.boundingBox(), await second.boundingBox()];
  return !!a && !!b && a.x + a.width <= b.x + 1 && a.y < b.y + b.height && b.y < a.y + a.height;
}
// `first` above `second`.
async function above(first: Locator, second: Locator) {
  const [a, b] = [await first.boundingBox(), await second.boundingBox()];
  return !!a && !!b && a.y + a.height <= b.y + 1;
}

test("properties right of the text: page, fold, dialog, narrow window, side panel, print, shared record", async ({ page, browser }, info) => {
  test.skip(info.project.name.includes("mobile") || info.project.name.includes("phone"), "wide screens only; phones keep the properties above");
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Szenen ${tag}`, kind: "database", databaseKind: "empty" });
  const read = async () => await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "pov", name: "Perspektive", type: "text" },
      { id: "goal", name: "Ziel", type: "text" },
      { id: "place", name: "Ort", type: "text" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const record = await command({ action: "row.create", pageId: db.id, cells: { title: `Szene ${tag}`, pov: "Mara", goal: "Den Brief finden", place: "Bahnhof" } });
  const { htmlState } = await import("../../modules/document-model/document-server");
  const current = await (await page.request.get(`/api/pages/${db.id}/rows/${record.id}`)).json();
  const html = Array.from({ length: 60 }, (_, i) => `<p>Absatz ${i + 1} der Szene.</p>`).join("");
  await command({ action: "row.document.sync", pageId: db.id, rowId: record.id, generation: current.generation, update: Buffer.from(htmlState(html)).toString("base64") });

  // The default: above the text.
  await page.goto(`/#page=${db.id}&row=${record.id}`);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(entry.locator(".row-document")).toContainText("Absatz 60");
  expect(await above(entry.locator(".row-properties"), entry.locator(".row-document"))).toBe(true);
  await expect(entry.locator(".record-side-toggle")).toHaveCount(0);

  // Changed in the record's layout.
  await entry.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Darstellung und Layout" }).click();
  const layout = page.getByRole("group", { name: "Layout der Einträge" });
  const place = layout.getByLabel("Position der Eigenschaften");
  await expect(place).toHaveValue("top");
  await expect(place.locator("option")).toHaveText(["Über dem Text", "Rechts neben dem Text"]);
  await place.selectOption("side");
  await expect.poll(async () => (await read()).database.recordLayout.properties).toBe("side");
  await expect(layout.getByText("Auf breiten Bildschirmen als Spalte")).toBeVisible();
  await page.getByRole("dialog", { name: "Layout der Einträge" }).getByRole("button", { name: "Schließen", exact: true }).click();

  // The record's page: a column right of the text that stays in view.
  await page.goto(`/#page=${db.id}&row=${record.id}&full=1`);
  const recordPage = page.locator(".record-page");
  const properties = recordPage.locator(".row-properties");
  const text = recordPage.locator(".row-main");
  await expect(recordPage.locator(".row-document")).toContainText("Absatz 60");
  await expect(recordPage.locator(".row-columns")).toHaveClass(/properties-side/);
  expect(await leftOf(text, properties)).toBe(true);
  const width = (await properties.boundingBox())!.width;
  expect(width).toBeGreaterThanOrEqual(280);
  expect(width).toBeLessThanOrEqual(320);
  // The text keeps about its width as a page.
  expect((await text.boundingBox())!.width).toBeGreaterThan(780);
  const top = (await properties.boundingBox())!.y;
  await recordPage.locator(".row-document").getByText("Absatz 50 der Szene.", { exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(async () => Math.abs((await properties.boundingBox())!.y - top) < 200).toBe(true);
  await expect(properties).toBeInViewport();

  // Folded to a strip and kept on this device.
  const fold = properties.getByRole("button", { name: "Eigenschaften-Spalte einklappen" });
  await fold.click();
  await expect(recordPage.locator(".row-columns")).toHaveClass(/side-folded/);
  const unfold = properties.getByRole("button", { name: "Eigenschaften einblenden" });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");
  expect((await properties.boundingBox())!.width).toBeLessThan(80);
  await expect(properties.locator(".record-properties")).toBeHidden();
  await page.reload();
  await expect(recordPage.locator(".row-columns")).toHaveClass(/side-folded/);
  expect(await page.evaluate(() => localStorage.getItem("flowplan-record-side-folded"))).toContain(db.id);
  await properties.getByRole("button", { name: "Eigenschaften einblenden" }).click();
  await expect(recordPage.locator(".row-columns")).not.toHaveClass(/side-folded/);
  await expect(properties.locator(".record-properties")).toBeVisible();

  // The same property list as above the text.
  await expect(properties.locator(".row-property", { hasText: "Perspektive" })).toContainText("Mara");

  // A narrow window: above the text, without the fold button.
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(recordPage.locator(".row-detail")).toHaveAttribute("data-narrow", "");
  expect(await above(properties, recordPage.locator(".row-document"))).toBe(true);
  await expect(properties.locator(".record-side-toggle")).toBeHidden();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect(recordPage.locator(".row-detail")).not.toHaveAttribute("data-narrow", "");

  // Printing: above the text.
  await page.emulateMedia({ media: "print" });
  expect(await above(properties, recordPage.locator(".row-document"))).toBe(true);
  await page.emulateMedia({ media: "screen" });

  // The dialog: beside the text as well.
  await page.goto(`/#page=${db.id}&row=${record.id}`);
  await expect(entry.locator(".row-document")).toContainText("Absatz 60");
  expect(await leftOf(entry.locator(".row-main"), entry.locator(".row-properties"))).toBe(true);

  // The side panel: above the text.
  const now = (await read()).database.recordLayout;
  await command({ action: "database.recordLayout", pageId: db.id, layout: { ...now, open: "side" } });
  // Loaded afresh with the record in the address: the layout changed on
  // the server.
  await page.goto(`/#page=${db.id}&row=${record.id}`);
  await page.reload();
  const panel = page.locator(".record-dock, .modal-side").first();
  await expect(panel.locator(".row-document")).toContainText("Absatz 60");
  await expect(panel.locator(".row-columns")).not.toHaveClass(/properties-side/);
  expect(await above(panel.locator(".row-properties"), panel.locator(".row-document"))).toBe(true);

  // The shared record follows the layout on wide screens.
  await command({ action: "record.share.create", pageId: db.id, rowId: record.id, name: "Lektorat", role: "viewer" });
  const shares = await command({ action: "record.shares", pageId: db.id, rowId: record.id });
  const token = z.string().parse(shares.links[0].token);
  const visitor = await browser.newContext({ locale: "de-DE", viewport: { width: 1400, height: 900 } });
  const guest = await visitor.newPage();
  await guest.goto(`/share/${token}`);
  const document = guest.locator(".document-editor", { hasText: "Absatz 60" });
  await expect(document).toBeVisible();
  const aside = guest.locator(".public-record-aside");
  await expect(aside).toContainText("Bahnhof");
  expect(await leftOf(guest.locator(".public-record-main"), aside)).toBe(true);
  await guest.setViewportSize({ width: 800, height: 900 });
  expect(await above(aside, document)).toBe(true);
  // Back to "Über dem Text".
  await command({ action: "database.recordLayout", pageId: db.id, layout: { ...(await read()).database.recordLayout, properties: "top", open: "center" } });
  await guest.reload();
  await expect(guest.locator(".public-record-columns")).toHaveCount(0);
  await visitor.close();
  expect(errors).toEqual([]);
});
