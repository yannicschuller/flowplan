import { test, expect, type Locator, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { onPhone, recordMore, recordSheet } from "./phone-record";

// One record, one menu (#2032, components/record-menu.tsx): the same entries
// in the same order wherever it opens; what moves it to the trash comes last,
// in the bar of the selected records too. On phones the database's own ⋯
// stays at the right edge while the tools beside it scroll.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  // Phones show the cards, not the table the other specs see (playwright.config.ts).
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.removeItem("flowplan-phone-table");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Akten ${Date.now()}`, kind: "database" })).id as string;
  const row = (await command({ action: "row.create", pageId: db, cells: { title: "Angebot" } })).id as string;
  await command({ action: "row.create", pageId: db, cells: { title: "Rechnung" } });
  return { db, row };
}
const texts = async (entries: Locator) => {
  await expect(entries.first()).toBeVisible();
  return (await entries.allInnerTexts()).map((text) => text.trim());
};
// What both places offer, in the order of `list`.
const shared = (list: string[], other: string[]) => list.filter((name) => other.includes(name));
const trash = "In den Papierkorb";

test("the same record has the same entries in the same order in the view and opened", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = onPhone(page);
  const { db, row } = await setup(page);
  await page.goto(`/#page=${db}`);
  if (phone) await page.locator(".phone-card-more").first().click();
  else await page.locator(`tr[data-row-id="${row}"]`).click({ button: "right" });
  const first = await texts(page.getByRole("menu").first().locator("[role^=menuitem]"));
  await menuLevel(page);
  const rare = await texts(page.getByRole("menu").last().locator("[role^=menuitem]"));

  // Loaded anew: no menu is left open.
  await page.goto("about:blank");
  await page.goto(`/#page=${db}&row=${row}&full=1`);
  const record = phone ? page.locator(".record-dialog-phone") : page.locator(".record-page");
  await expect(record).toBeVisible({ timeout: 60_000 });
  let openFirst: string[];
  let openRare: string[];
  if (phone) {
    const sheet = await recordSheet(page, record);
    openFirst = await texts(sheet.locator(".phone-row-label"));
    await recordMore(page);
    await expect(sheet.getByRole("button", { name: "Zurück", exact: true })).toBeVisible();
    openRare = await texts(sheet.locator(".phone-row-label"));
    // Escape leaves the level, not the sheet.
    await page.keyboard.press("Escape");
    await expect(sheet.getByRole("button", { name: "Mehr …", exact: true })).toBeFocused();
  } else {
    await record.getByRole("button", { name: "Weitere Aktionen" }).click();
    openFirst = await texts(page.getByRole("menu").first().locator("[role^=menuitem]"));
    await recordMore(page);
    openRare = await texts(page.getByRole("menu").last().locator("[role^=menuitem]"));
  }
  const both = shared(first, openFirst);
  expect(both).toEqual(shared(openFirst, first));
  expect(both).toEqual(["Duplizieren", "Erinnern …", "Verschieben nach …", "Kopieren nach …", phone ? "Mehr …" : "Mehr", trash]);
  expect(first.at(-1)).toBe(trash);
  expect(openFirst.at(-1)).toBe(trash);
  const bothRare = shared(rare, openRare).filter((name) => name !== "Zurück");
  expect(bothRare).toEqual(shared(openRare, rare).filter((name) => name !== "Zurück"));
  expect(bothRare).toEqual(expect.arrayContaining(["QR-Code", "In Seite umwandeln …"]));
  // The open record's own settings are there, too.
  expect(openRare).toEqual(expect.arrayContaining(["Rechte des Eintrags", "Layout anpassen"]));
  expect(errors).toEqual([]);
});

test("the open record is duplicated and moved to the trash from its menu", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The phone's sheet: database-phone.spec.ts.");
  const { db, row } = await setup(page);
  const rows = async () => ((await (await page.request.get(`/api/pages/${db}`)).json()).rows as { id: string }[]).map((r) => r.id);
  await page.goto(`/#page=${db}&row=${row}`);
  const record = page.getByRole("dialog", { name: /^Eintrag „/ });
  await record.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Duplizieren", exact: true }).click();
  await expect.poll(async () => (await rows()).length).toBe(3);
  await expect(record).toBeVisible();
  await record.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: trash, exact: true }).click();
  await expect(record).toHaveCount(0);
  await expect.poll(rows).not.toContain(row);
});

test("selected records: clearing the selection comes first, the trash last", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Cards have a bar of their own.");
  const { db, row } = await setup(page);
  await page.goto(`/#page=${db}`);
  await page.locator(`tr[data-row-id="${row}"]`).getByRole("checkbox").first().check();
  const buttons = await texts(page.getByRole("toolbar", { name: "Ausgewählte Einträge" }).getByRole("button"));
  expect(buttons[0]).toBe("Auswahl aufheben");
  expect(buttons.at(-1)).toBe(trash);
});

test("the database's ⋯ stays at the right edge while the tools scroll", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { db } = await setup(page);
  await page.goto(`/#page=${db}`);
  const bar = page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" });
  const more = bar.getByRole("button", { name: "Weitere Werkzeuge", exact: true });
  await expect(more).toBeInViewport({ ratio: 1 });
  await expect(bar.locator(".phone-tool-row").getByRole("button", { name: "Weitere Werkzeuge", exact: true })).toHaveCount(0);
  const before = await more.boundingBox();
  await bar.locator(".phone-tool-row").evaluate((el) => (el.scrollLeft = el.scrollWidth));
  expect(await more.boundingBox()).toEqual(before);
  await more.tap();
  await expect(page.getByRole("menuitem", { name: "Regeln …", exact: true })).toBeVisible();
});
