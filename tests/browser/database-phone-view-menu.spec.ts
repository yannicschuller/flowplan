import { z } from "zod";
import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import { openViewMenu, showsPhoneTools, viewTabs } from "./database-controls";
import { createdResult } from "../helpers/created-result";

// The menu of a view on a phone: a table view shows view chips (#1013),
// and their menu is the desktop tab's (rename, duplicate, settings, default
// view, move, delete) as a bottom sheet – a tap on the current view's chip
// (it shows a ⋯) or a long press on any chip opens it. Other views keep
// their tabs; a long press on a tab opens the same sheet. Who may only read
// gets no menu.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function fixture(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = createdResult(await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Ansichten ${Date.now()}`, kind: "database" }));
  const viewNames = async () => z.array(z.looseObject({ name: z.string() })).parse((await (await page.request.get(`/api/pages/${id}`)).json()).database.views).map((v) => v.name);
  return { boot, command, id: id, viewNames };
}

async function longPress(cdp: CDPSession, page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await page.waitForTimeout(800);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
}

// The area a finger hits, measured from the middle outwards as far as the
// element (or what is inside it) is still found there.
async function hitArea(target: Locator) {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2;
    const hits = (x: number, y: number) => {
      const found = document.elementFromPoint(x, y);
      return !!found && (found === el || el.contains(found));
    };
    const reach = (dx: number, dy: number) => {
      let n = 0;
      while (n < 60 && hits(cx + dx * (n + 1), cy + dy * (n + 1))) n++;
      return n;
    };
    return { width: reach(-1, 0) + reach(1, 0) + 1, height: reach(0, -1) + reach(0, 1) + 1 };
  });
}

test("a phone's view chips have the view's menu: rename, duplicate, delete the duplicate", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The view chips are a phone's.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { id, viewNames } = await fixture(page);
  const start = await viewNames();
  const table = start[0];
  expect(table).toBe("Alle Aufgaben");
  await page.goto(`/#page=${id}`);
  expect(await showsPhoneTools(page)).toBe(true);
  const chip = (name: string) => viewTabs(page).getByRole("button", { name, exact: true });

  // The current view's chip says that it has a menu; every chip is a
  // finger's 44 px.
  await expect(chip(table)).toHaveAttribute("aria-current", "true");
  await expect(chip(table)).toHaveAttribute("aria-haspopup", "dialog");
  await expect(chip(table).locator(".phone-view-chip-more")).toHaveCount(1);
  await expect(chip("Board").locator(".phone-view-chip-more")).toHaveCount(0);
  for (const name of [table, "Board"]) {
    const area = await hitArea(chip(name));
    expect(area.height, name).toBeGreaterThanOrEqual(44);
    expect(area.width, name).toBeGreaterThanOrEqual(44);
  }

  // A long press on another chip: its menu, without switching to it.
  const cdp = await page.context().newCDPSession(page);
  await longPress(cdp, page, chip("Board"));
  const boardMenu = page.getByRole("dialog", { name: "Board", exact: true });
  await expect(boardMenu).toBeVisible();
  await expect(boardMenu.getByRole("menuitem", { name: "Duplizieren" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(boardMenu).toHaveCount(0);
  // (The page behind an open sheet is hidden from the accessibility tree.)
  await expect(chip(table)).toHaveAttribute("aria-current", "true");

  // The tap on the current chip: the desktop menu's entries as rows of 44 px and more.
  const menu = await openViewMenu(page, table);
  const items = menu.getByRole("menuitem");
  expect(await items.allTextContents()).toEqual([
    "Umbenennen",
    "Einstellungen …",
    "Link zur Ansicht kopieren",
    "Ansicht zur Seitenleiste hinzufügen",
    "Als Standardansicht festlegen",
    "Nach links",
    "Nach rechts",
    "Duplizieren",
    "Ansicht löschen",
  ]);
  await expect(menu.getByRole("menuitem", { name: "Nach links" })).toHaveAttribute("aria-disabled", "true");
  // Measured once the sheet has slid in, each row scrolled into the sheet.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
  for (const item of await items.all()) {
    await item.scrollIntoViewIfNeeded();
    const area = await hitArea(item);
    expect(area.height).toBeGreaterThanOrEqual(44);
  }

  // Rename: a small sheet with the name.
  await menu.getByRole("menuitem", { name: "Umbenennen" }).click();
  const rename = page.getByRole("dialog", { name: "Ansicht umbenennen" });
  await expect(rename.getByRole("textbox", { name: "Name der Ansicht" })).toHaveValue(table);
  await rename.getByRole("textbox", { name: "Name der Ansicht" }).fill("Offene Aufgaben");
  // The sheet can still be sliding in from below the viewport when the name is filled.
  await rename.evaluate((el) => Promise.allSettled(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  for (const button of await rename.getByRole("button", { name: /^(Abbrechen|Speichern)$/ }).all()) {
    const area = await hitArea(button);
    expect(area.height).toBeGreaterThanOrEqual(44);
    expect(area.width).toBeGreaterThanOrEqual(44);
  }
  await rename.getByRole("button", { name: "Speichern" }).click();
  await expect(rename).toHaveCount(0);
  await expect(chip("Offene Aufgaben")).toHaveAttribute("aria-current", "true");
  await expect.poll(viewNames).toEqual(["Offene Aufgaben", ...start.slice(1)]);

  // Duplicate: the copy beside it, and open.
  await (await openViewMenu(page, "Offene Aufgaben")).getByRole("menuitem", { name: "Duplizieren" }).click();
  const copy = "Offene Aufgaben (Kopie)";
  await expect(chip(copy)).toHaveAttribute("aria-current", "true");
  await expect.poll(viewNames).toEqual(["Offene Aufgaben", copy, ...start.slice(1)]);

  // Delete the duplicate: the app's question first.
  await (await openViewMenu(page, copy)).getByRole("menuitem", { name: "Ansicht löschen" }).click();
  const ask = page.getByRole("alertdialog", { name: `Ansicht „${copy}“ löschen? Die Einträge bleiben erhalten.` });
  await ask.getByRole("button", { name: "Löschen" }).click();
  await expect.poll(viewNames).toEqual(["Offene Aufgaben", ...start.slice(1)]);
  await expect(chip(copy)).toHaveCount(0);
  await expect(chip("Offene Aufgaben")).toHaveAttribute("aria-current", "true");

  // Other views keep their tabs on phones: a long press on a tab opens the same sheet.
  await chip("Board").click();
  const tab = page.locator(".database-tabs").getByRole("button", { name: "Board", exact: true });
  await expect(tab).toHaveAttribute("aria-current", "true");
  await longPress(cdp, page, tab);
  await expect(boardMenu).toBeVisible();
  await expect(boardMenu.getByRole("menuitem", { name: "Umbenennen" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(boardMenu).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("who may only read gets no view menu on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The view chips are a phone's.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, id, viewNames } = await fixture(page);
  const [table] = await viewNames();
  await command({ action: "grant.set", resourceId: id, userId: boot.user.id, role: "viewer" });
  await page.goto(`/#page=${id}`);
  expect(await showsPhoneTools(page)).toBe(true);
  const chip = viewTabs(page).getByRole("button", { name: table, exact: true });
  await expect(chip).toHaveAttribute("aria-current", "true");
  await expect(chip).not.toHaveAttribute("aria-haspopup", /.+/);
  await expect(page.locator(".phone-view-chip-more")).toHaveCount(0);
  await expect(viewTabs(page).getByRole("button", { name: "Ansicht hinzufügen" })).toHaveCount(0);
  // Neither a tap on the current chip nor a long press opens anything.
  await chip.click();
  const cdp = await page.context().newCDPSession(page);
  await longPress(cdp, page, chip);
  await page.waitForTimeout(300);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: /^(Umbenennen|Duplizieren|Ansicht löschen)$/ })).toHaveCount(0);
  await expect(chip).toHaveAttribute("aria-current", "true");
  expect(errors).toEqual([]);
});
