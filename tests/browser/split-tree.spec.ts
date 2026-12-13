import { test, expect, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";

// Nested splits (#993, modules/app-shell/split-tree.ts): with two frames side by side, a
// tab dragged to the bottom edge of the right one splits that frame top
// and bottom (the reporter's case); dividers resize with the pointer and
// the keys and reset with a double-click; closing a nested frame gives its
// room back; a reload keeps the layout; a fifth frame is refused.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SPLIT_TREE_SHOTS;

async function setup(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `split-tree:${uid}`, "Theo Tree", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Verschachtelt" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id;
  return { a: await create("Haupt A"), b: await create("Rechts B"), c: await create("Unten C"), d: await create("Vierte D"), e: await create("Fünfte E") };
}

const tree = (page: Page, id: string) => page.locator(`.page-nav[data-page-id="${id}"] .page-nav-title`).first();
const bar = (page: Page, frame: number) => page.locator(`.frame-tabs[data-tab-frame="${frame}"]`);
const tabsOf = (page: Page, frame: number) => bar(page, frame).getByRole("tab");
const titles = (page: Page, frame: number) => tabsOf(page, frame).locator(".frame-tab-title");
const frameBox = (page: Page, frame: number) => page.locator(`.split-row [data-split-frame="${frame}"]`);
const mainTitle = (page: Page) => page.locator(".split-primary textarea.page-title");
const zone = (page: Page) => page.locator(".frame-drop-zone");
const box = async (l: Locator) => (await l.boundingBox())!;

// Presses on a tab, moves to a point (where the drop shows) and lets go
// once `check` passed.
async function dragTab(page: Page, tab: Locator, to: { x: number; y: number }, check?: () => Promise<void>) {
  await page.waitForFunction(() => !document.documentElement.dataset.viewTransition);
  const from = await box(tab);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await check?.();
  await page.mouse.up();
}

test("nested splits: the right frame top and bottom, dividers, close, reload, at most four", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Splits need a wide window.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { a, b, c, d, e } = await setup(page);

  await page.goto(`/#page=${a}`);
  await expect(mainTitle(page)).toHaveValue("Haupt A", { timeout: 30_000 });
  for (const id of [b, c, d, e]) await tree(page, id).click({ modifiers: ["ControlOrMeta"] });
  await expect(titles(page, 0)).toHaveText(["Haupt A", "Rechts B", "Unten C", "Vierte D", "Fünfte E"]);
  await tabsOf(page, 0).nth(0).click();
  await expect(mainTitle(page)).toHaveValue("Haupt A");

  // B to the right edge of the only frame: two side by side.
  let room = await box(frameBox(page, 0));
  await dragTab(page, tabsOf(page, 0).nth(1), { x: room.x + room.width - 20, y: room.y + room.height / 2 }, async () => {
    await expect(zone(page)).toHaveAttribute("data-side", "right");
  });
  await expect(zone(page)).toHaveCount(0);
  await expect(titles(page, 1)).toHaveText(["Rechts B"]);
  // C into the right frame's tab bar.
  const bTab = await box(tabsOf(page, 1).nth(0));
  await dragTab(page, tabsOf(page, 0).nth(1), { x: bTab.x + bTab.width - 6, y: bTab.y + bTab.height / 2 });
  await expect(titles(page, 1)).toHaveText(["Rechts B", "Unten C"]);
  await expect(titles(page, 0)).toHaveText(["Haupt A", "Vierte D", "Fünfte E"]);

  // The reporter's case: C to the bottom edge of the right frame.
  const right = await box(frameBox(page, 1));
  await dragTab(page, tabsOf(page, 1).nth(1), { x: right.x + right.width / 2, y: right.y + right.height - 30 }, async () => {
    await expect(zone(page)).toHaveAttribute("data-side", "bottom");
    // The preview covers the lower half of the right frame only.
    const preview = await box(zone(page));
    expect(Math.abs(preview.x - right.x)).toBeLessThan(6);
    expect(preview.y).toBeGreaterThan(right.y + right.height / 2 - 6);
  });
  await expect(titles(page, 2)).toHaveText(["Unten C"]);
  await expect(titles(page, 1)).toHaveText(["Rechts B"]);
  await expect(bar(page, 2).getByRole("tablist")).toHaveAttribute("aria-label", "Tabs der Ansicht 3 von 3");
  await expect(page.locator('.split-pane .ProseMirror')).toHaveCount(2, { timeout: 30_000 });
  // The main frame keeps its full height; B above C, both right of it.
  const geometry = async () => {
    const [m, top, bottom] = [await box(frameBox(page, 0)), await box(frameBox(page, 1)), await box(frameBox(page, 2))];
    expect(top.x).toBeGreaterThanOrEqual(m.x + m.width - 1);
    expect(Math.abs(top.x - bottom.x)).toBeLessThan(2);
    expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
    expect(Math.abs(m.height - (top.height + bottom.height))).toBeLessThan(12);
    return { m, top, bottom };
  };
  await geometry();
  await expect(page).toHaveURL(new RegExp(`#page=${a}`));
  await expect(mainTitle(page)).toHaveValue("Haupt A");

  // Dividers: the one between B and C with ↓, the one beside the main
  // frame with the pointer; a double-click makes them equal again.
  const horizontal = page.getByRole("separator", { name: "Höhe der geteilten Ansicht" });
  const vertical = page.getByRole("separator", { name: "Breite der geteilten Ansicht" });
  await expect(horizontal).toHaveAttribute("aria-valuenow", "50");
  await horizontal.focus();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(horizontal).toHaveAttribute("aria-valuenow", "60");
  await page.keyboard.press("ArrowRight");
  await expect(horizontal).toHaveAttribute("aria-valuenow", "60");
  await expect(async () => {
    const { top, bottom } = await geometry();
    expect(top.height).toBeGreaterThan(bottom.height * 1.3);
  }).toPass();
  room = await box(page.locator(".split-row"));
  const line = await box(vertical);
  await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2);
  await page.mouse.down();
  await page.mouse.move(room.x + room.width * 0.35, line.y + line.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(vertical).toHaveAttribute("aria-valuenow", "35");
  // Never smaller than its minimum.
  await vertical.focus();
  await page.keyboard.press("Home");
  await expect(vertical).toHaveAttribute("aria-valuenow", "25");
  await vertical.dblclick();
  await expect(vertical).toHaveAttribute("aria-valuenow", "50");
  await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2);
  await page.mouse.down();
  await page.mouse.move(room.x + room.width * 0.4, line.y + line.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(vertical).toHaveAttribute("aria-valuenow", "40");

  // A reload keeps the frames, their tabs and sizes.
  await page.reload();
  await expect(mainTitle(page)).toHaveValue("Haupt A", { timeout: 30_000 });
  await expect(titles(page, 1)).toHaveText(["Rechts B"]);
  await expect(titles(page, 2)).toHaveText(["Unten C"]);
  await expect(horizontal).toHaveAttribute("aria-valuenow", "60");
  await expect(vertical).toHaveAttribute("aria-valuenow", "40");
  await geometry();

  // D below the main frame: four frames.
  const main = await box(frameBox(page, 0));
  await dragTab(page, tabsOf(page, 0).nth(1), { x: main.x + main.width / 2, y: main.y + main.height - 30 }, async () => {
    await expect(zone(page)).toHaveAttribute("data-side", "bottom");
    await expect(zone(page)).not.toHaveClass(/refused/);
  });
  await expect(titles(page, 3)).toHaveText(["Vierte D"]);
  await expect(page.locator(".split-row [data-split-frame]")).toHaveCount(4);
  if (shots) {
    await page.mouse.move(5, 5);
    await page.screenshot({ path: join(shots, "split-tree-light.png") });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator("html").evaluate((html) => html.setAttribute("data-theme", "dark"));
    await page.screenshot({ path: join(shots, "split-tree-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
    await page.locator("html").evaluate((html) => html.setAttribute("data-theme", "light"));
  }

  // A fifth: refused with a hint, nothing changes.
  const upper = await box(frameBox(page, 0));
  await dragTab(page, tabsOf(page, 0).nth(1), { x: upper.x + 20, y: upper.y + upper.height / 2 }, async () => {
    await expect(zone(page)).toHaveAttribute("data-side", "left");
    await expect(zone(page)).toHaveClass(/refused/);
    await expect(zone(page)).toContainText("Höchstens 4 Ansichten");
  });
  await expect(page.getByText("Höchstens 4 Ansichten – schließe zuerst eine.").first()).toBeVisible();
  await expect(page.locator(".split-row [data-split-frame]")).toHaveCount(4);
  await expect(titles(page, 0)).toHaveText(["Haupt A", "Fünfte E"]);

  // Closing the nested frame C: B takes the whole right column again.
  await tabsOf(page, 2).nth(0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Diese Ansicht schließen" }).click();
  await expect(page.locator(".split-row [data-split-frame]")).toHaveCount(3);
  await expect(async () => {
    const r = await box(page.locator(".split-row"));
    const b1 = await box(frameBox(page, 1));
    expect(b1.height).toBeGreaterThan(r.height - 4);
  }).toPass();
  await expect(titles(page, 2)).toHaveText(["Vierte D"]);
  await expect(page).toHaveURL(new RegExp(`#page=${a}`));
  expect(errors).toEqual([]);
});
