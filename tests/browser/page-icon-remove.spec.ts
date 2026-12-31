import { test, expect, type Page } from "@playwright/test";
import { arrived, press } from "./phone-bar";
import { menuLevel } from "./page-top-bar";

// "Symbol entfernen" in the page icon dialog (#787, components/page-icon-picker.tsx):
// a page with an icon of its own gets the button (as a record's icon dialog);
// it puts the page back to its kind's icon – in the header, the sidebar and
// after a reload. Every kind of page opens the same dialog.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Screenshots for the review, when asked for (ICON_SHOTS=<directory>).
const shots = process.env.ICON_SHOTS;

async function create(page: Page, kind: string, icon?: string) {
  const title = `Symbol weg ${kind} ${Date.now()}`;
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const id = (await created.json()).id as string;
  if (icon) {
    const updated = await page.request.post("/api/command", { headers: { origin }, data: { action: "page.update", pageId: id, patch: { icon } } });
    expect(updated.ok(), await updated.text()).toBe(true);
  }
  return { id, title };
}
// The page's row in the sidebar (the demo account has other pages with 🚀).
const sidebarRow = (page: Page, title: string) =>
  page.locator(".page-nav-title").filter({ has: page.locator(".page-nav-label", { hasText: title }) });
const iconOf = async (page: Page, id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).page.icon as string;

test("a document's emoji is chosen, removed with “Symbol entfernen” and stays gone after a reload", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { id, title } = await create(page, "document");
  await page.goto(`/#page=${id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible();
  const header = page.locator(".split-primary .document-header");
  const dialog = page.getByRole("dialog", { name: "Seitensymbol" });
  const remove = dialog.getByRole("button", { name: "Symbol entfernen" });

  // Without an icon of its own there is nothing to remove.
  await header.getByTitle("Seitensymbol ändern").click();
  await expect(dialog.getByRole("status")).toContainText("Emojis gefunden", { timeout: 15000 });
  await expect(remove).toHaveCount(0);
  await dialog.getByRole("searchbox", { name: "Emoji suchen" }).fill("Rakete");
  await arrived(dialog);
  await press(dialog.locator(".emoji-grid button", { hasText: "🚀" }).first());
  await expect(dialog).toBeHidden();
  await expect.poll(() => iconOf(page, id)).toBe("🚀");
  await expect(header.locator(".page-emoji")).toHaveText("🚀");
  if (info.project.name !== "mobile") await expect(sidebarRow(page, title).locator(".page-emoji")).toHaveText("🚀");

  await header.getByTitle("Seitensymbol ändern").click();
  await expect(remove).toBeVisible();
  // Next to the tabs, as in a record's icon dialog.
  // Measured together: on phones the sheet may still be sliding up.
  const place = await remove.evaluate((button) => {
    const tab = [...button.parentElement!.querySelectorAll("[role=tab]")].at(-1)!.getBoundingClientRect();
    const own = button.getBoundingClientRect();
    const middle = tab.top + tab.height / 2;
    return { sameLine: own.top < middle && own.bottom > middle, after: own.left >= tab.right };
  });
  expect(place).toEqual({ sameLine: true, after: true });
  if (shots) {
    await expect(dialog.getByRole("status")).toContainText("Emojis gefunden", { timeout: 15000 });
    await page.screenshot({ path: `${shots}/787-${info.project.name}.png` });
  }
  await arrived(dialog);
  await press(remove);
  await expect(dialog).toBeHidden();
  await expect.poll(() => iconOf(page, id)).toBe("");
  await expect(header.locator(".page-emoji")).toHaveCount(0);
  await expect(header.locator(".large-page-icon svg")).toBeVisible();
  await expect(sidebarRow(page, title).locator(".page-emoji")).toHaveCount(0);

  await page.reload();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible();
  await expect(header.locator(".large-page-icon svg")).toBeVisible();
  await expect(header.locator(".page-emoji")).toHaveCount(0);
  await expect(sidebarRow(page, title).locator(".page-emoji")).toHaveCount(0);
  await header.getByTitle("Seitensymbol ändern").click();
  await expect(remove).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const kind of ["database", "whiteboard", "notebook"]) {
  test(`a ${kind}'s icon is removed from the page menu's icon dialog`, async ({ page }, info) => {
    const { id, title } = await create(page, kind, "🚀");
    await page.goto(`/#page=${id}`);
    await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
    await menuLevel(page, "Darstellung");
    if (info.project.name !== "mobile") {
      // "Darstellung" is a submenu on desktops.
      await page.getByRole("menuitem", { name: "Darstellung", exact: true }).focus();
      await page.keyboard.press("ArrowRight");
    }
    await page.getByRole("menuitem", { name: "Icon ändern" }).click();
    const dialog = page.getByRole("dialog", { name: "Seitensymbol" });
    await arrived(dialog);
    await press(dialog.getByRole("button", { name: "Symbol entfernen" }));
    await expect(dialog).toBeHidden();
    await expect.poll(() => iconOf(page, id)).toBe("");
    await page.reload();
    await page.getByRole("button", { name: "Seitenaktionen" }).first().waitFor();
    if (info.project.name !== "mobile") await expect(sidebarRow(page, title).locator("svg").first()).toBeVisible();
    await expect(sidebarRow(page, title).locator(".page-emoji")).toHaveCount(0);
  });
}
