import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { animationsDone } from "./frame-signals";

// A page in the middle (#859, modules/app-shell/ui/center-page.tsx): right-click on a
// page of a sub-space's overview → "In der Mitte öffnen" → a large window
// over the overview whose text is edited and saved; "Ganz öffnen" goes to
// the page; Escape closes and the focus goes back; on phones it fills the
// screen. The person's "Seiten öffnen" (Settings → Appearance) makes a
// click in a database view open the record centred, the record's
// right-click menu offers the three ways.
// CENTER_PAGE_SCREENSHOTS=<dir> saves pictures (light and dark).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.CENTER_PAGE_SCREENSHOTS || "";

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
async function shoot(page: Page, name: string, project: string) {
  if (!shots) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((s) => (document.documentElement.dataset.theme = s), scheme);
    await animationsDone(page);
    await page.screenshot({ path: `${shots}/${name}-${project}-${scheme}.png` });
  }
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
}
const html = async (page: Page, id: string) => z.looseObject({ html: z.string() }).parse(await (await page.request.get(`/api/pages/${id}`)).json()).html;

test("right-click → in the middle: edit, close, saved; open full; Escape returns the focus", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const parent = createdResult(await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Firma ${tag}` })).id;
  const sub = createdResult(await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Nachschlagen ${tag}`, parentId: parent })).id;
  const note = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: sub, title: `Notiz ${tag}` })).id;
  await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: sub, title: `Urlaub ${tag}` });

  await page.goto(`/#space/${sub}`);
  await expect(page.getByRole("heading", { name: `Nachschlagen ${tag}`, level: 1 })).toBeVisible({ timeout: 60_000 });
  const entry = page.locator(`[data-open-page="${note}"]`).first();
  await expect(entry).toBeVisible();

  // Right-click: the three ways (beside only where the split view fits).
  await entry.click({ button: "right" });
  const menu = page.getByRole("menu", { name: `Notiz ${tag}` });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText(mobile ? ["In der Mitte öffnen", "Ganz öffnen"] : ["In der Mitte öffnen", "Daneben öffnen", "Ganz öffnen"]);
  await shoot(page, "center-menu", info.project.name);
  await menu.getByRole("menuitem", { name: "In der Mitte öffnen" }).click();

  const dialog = page.getByRole("dialog", { name: `Notiz ${tag}` });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`\\?center=${note}#space/${sub}$`));
  await expect(dialog.getByRole("button", { name: "Ganz öffnen" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Daneben öffnen" })).toHaveCount(mobile ? 0 : 1);
  const viewport = page.viewportSize()!;
  // Once it has faded and grown in.
  await expect.poll(async () => Math.round((await dialog.boundingBox())!.width), { timeout: 10_000 }).toBe(mobile ? viewport.width : 980);
  const box = (await dialog.boundingBox())!;
  if (mobile) {
    // Phones: the whole screen.
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(viewport.height - 2);
  } else {
    expect(box.width).toBeGreaterThan(880);
    expect(box.width).toBeLessThanOrEqual(1000);
    expect(box.height).toBeGreaterThan(viewport.height * 0.8);
  }

  // Edit: saved as in the split view.
  const editor = dialog.locator(".ProseMirror");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.click();
  await page.keyboard.type(`Schnell notiert ${tag}`);
  await shoot(page, "center-page", info.project.name);
  await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // The overview stays underneath, the address without the page.
  await expect(page.getByRole("heading", { name: `Nachschlagen ${tag}`, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/#space/${sub}$`));
  await expect.poll(() => html(page, note), { timeout: 20_000 }).toContain(`Schnell notiert ${tag}`);

  // "Ganz öffnen": the page itself.
  await entry.click({ button: "right" });
  await page.getByRole("menuitem", { name: "In der Mitte öffnen" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Ganz öffnen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#page=${note}$`));
  await expect(page.locator("main .ProseMirror").first()).toContainText(`Schnell notiert ${tag}`, { timeout: 30_000 });
  expect(page.url()).not.toContain("center=");

  // The person's choice: a plain click (or Enter) in the overview opens it
  // in the middle; Escape closes it and the focus is back on the entry.
  await command({ action: "profile.pageOpen", pageOpen: "center" });
  await page.goto(`/#space/${sub}`);
  await page.reload();
  await expect(entry).toBeVisible({ timeout: 60_000 });
  await entry.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  // The overview stays underneath (hidden from screen readers meanwhile).
  await expect(page.locator("h1", { hasText: `Nachschlagen ${tag}` })).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(entry).toBeFocused();
  // A reload keeps the page in the middle.
  await entry.click();
  await expect(dialog).toBeVisible();
  await page.reload();
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await command({ action: "profile.pageOpen", pageOpen: "full" });
  expect(errors).toEqual([]);
});

test("“In der Mitte” as the default: a click in a database view opens the record centred; its menu has the three ways", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The table's rows and the side panel are tried on a wide window.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Projekte ${tag}`, kind: "database" })).id;
  // The view opens records as a page of their own.
  const current = await (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: current.database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], recordOpen: "full" }],
  });
  const row = createdResult(await command({ action: "row.create", pageId: db, cells: { title: `Angebot ${tag}` } })).id;

  await command({ action: "profile.pageOpen", pageOpen: "full" });
  // The settings row.
  await page.goto("/#settings/appearance/page-open");
  // Exact: "Seiten öffnen zum" (#938, edit or read) is a row of its own.
  const group = page.getByRole("radiogroup", { name: "Seiten öffnen", exact: true });
  await expect(group).toBeVisible({ timeout: 60_000 });
  await expect(group.getByRole("radio", { name: "Ganz" })).toBeChecked();
  await group.getByText("In der Mitte").click();
  await expect(group.getByRole("radio", { name: "In der Mitte" })).toBeChecked();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).pageOpen).toBe("center");
  await group.scrollIntoViewIfNeeded();
  await shoot(page, "center-setting", info.project.name);

  await page.goto(`/#page=${db}`);
  const record = page.locator(`[data-row-id="${row}"]`).first();
  await expect(record).toBeVisible({ timeout: 60_000 });
  await record.locator(".row-title-link, .row-open").first().click();
  const dialog = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(dialog).toBeVisible();
  await expect(page.locator(".record-page")).toHaveCount(0);
  // "Daneben öffnen" in its head: the record beside the view.
  await dialog.getByRole("button", { name: "Ansichtsmodus wechseln" }).click();
  await page.getByRole("menuitemradio", { name: "Seitenvorschau" }).click();
  await expect(page.locator(".modal-side, .side-panel").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".modal-side, .side-panel")).toHaveCount(0);

  // Right-click on the record: the three ways.
  await record.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Eintrag" });
  // As in Notion, the three ways stand under "Öffnen in", the menu's
  // second entry after the favourite.
  await menu.getByRole("menuitem", { name: "Öffnen in" }).click();
  const ways = page.getByRole("menu", { name: "Öffnen in" });
  await expect(ways.getByRole("menuitem").first()).toHaveText("In der Mitte öffnen");
  await expect(ways.getByRole("menuitem", { name: "Daneben öffnen" })).toBeVisible();
  await expect(ways.getByRole("menuitem", { name: "Ganz öffnen" })).toBeVisible();
  await shoot(page, "center-record-menu", info.project.name);
  await ways.getByRole("menuitem", { name: "Ganz öffnen" }).click();
  await expect(page).toHaveURL(new RegExp(`#page=${db}&row=${row}&full=1$`));
  await expect(page.locator(".record-page")).toBeVisible();
  await command({ action: "profile.pageOpen", pageOpen: "full" });
  expect(errors).toEqual([]);
});
