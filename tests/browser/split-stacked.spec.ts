import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";

// The split view stacked top and bottom (#910, lib/split-layout.ts; a node
// of the split tree since #993): a tab dragged to the bottom edge opens
// below, the tab menu switches between stacked and side by side, the
// divider resizes with ↑/↓, and a reload keeps the direction and the share.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SPLIT_SHOTS;

async function setup(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `split-stacked:${uid}`, "Stella Stack", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Gestapelt" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id as string;
  return { a: await create("Oben A"), b: await create("Unten B") };
}

const tree = (page: Page, id: string) => page.locator(`.page-nav[data-page-id="${id}"] .page-nav-title`).first();
const bar = (page: Page, frame: number) => page.locator(`.frame-tabs[data-tab-frame="${frame}"]`);
const tabsOf = (page: Page, frame: number) => bar(page, frame).getByRole("tab");
const titles = (page: Page, frame: number) => tabsOf(page, frame).locator(".frame-tab-title");
const mainTitle = (page: Page) => page.locator(".split-primary textarea.page-title");

test("split view stacked: bottom edge, tab menu, divider keys, reload", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The split view needs a wide window.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { a, b } = await setup(page);
  const row = page.locator(".split-row");
  const zone = page.locator(".frame-drop-zone");
  // Stacked: the second frame below the first, each the full width.
  const stacked = async () => {
    const top = (await page.locator(".split-primary").boundingBox())!;
    const bottom = (await page.locator(".split-pane").boundingBox())!;
    return bottom.y >= top.y + top.height - 1 && Math.abs(bottom.width - top.width) < 2;
  };
  const divider = page.getByRole("separator", { name: /geteilten Ansicht/ });

  await page.goto(`/#page=${a}`);
  await expect(mainTitle(page)).toHaveValue("Oben A", { timeout: 30_000 });
  await tree(page, b).click({ modifiers: ["ControlOrMeta"] });
  await expect(titles(page, 0)).toHaveText(["Oben A", "Unten B"]);

  // Dragging a tab to the frame's right edge offers a frame beside it, to
  // its bottom edge one below.
  await page.waitForFunction(() => !document.documentElement.dataset.viewTransition);
  const tab = (await tabsOf(page, 0).nth(1).boundingBox())!;
  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
  await page.mouse.down();
  await page.mouse.move(tab.x + tab.width / 2 + 20, tab.y + tab.height / 2, { steps: 3 });
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2, { steps: 8 });
  await expect(zone).toHaveAttribute("data-side", "right");
  await page.mouse.move(box.x + box.width / 3, box.y + box.height - 30, { steps: 12 });
  await expect(zone).toHaveAttribute("data-side", "bottom");
  await page.mouse.up();
  await expect(zone).toHaveCount(0);
  await expect(titles(page, 1)).toHaveText(["Unten B"]);
  await expect(titles(page, 0)).toHaveText(["Oben A"]);
  await expect(page.locator(".split-pane .ProseMirror")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(`split=${b}`));
  await expect(bar(page, 1).getByRole("tablist")).toHaveAttribute("aria-label", "Tabs unten");
  // One above the other, each the full width of the row.
  expect(await stacked()).toBe(true);
  const top = (await page.locator(".split-primary").boundingBox())!;
  const bottom = (await page.locator(".split-pane").boundingBox())!;
  expect(Math.abs(top.height - bottom.height)).toBeLessThan(box.height * 0.1);
  if (shots) await page.screenshot({ path: join(shots, "split-stacked.png") });

  // The divider: ↑/↓ resize, ←/→ do nothing while stacked.
  await expect(divider).toHaveAttribute("aria-orientation", "horizontal");
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await divider.focus();
  await page.keyboard.press("ArrowDown");
  await expect(divider).toHaveAttribute("aria-valuenow", "52");
  await page.keyboard.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "52");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(divider).toHaveAttribute("aria-valuenow", "62");
  await page.keyboard.press("ArrowUp");
  await expect(divider).toHaveAttribute("aria-valuenow", "60");
  await expect(divider).toHaveAttribute("aria-valuetext", "60 % oben, 40 % unten");
  await expect(async () => {
    const upper = (await page.locator(".split-primary").boundingBox())!;
    expect(upper.height / box.height).toBeGreaterThan(0.55);
  }).toPass();

  // A reload keeps the direction and its share.
  await page.reload();
  await expect(mainTitle(page)).toHaveValue("Oben A", { timeout: 30_000 });
  await expect(page.locator(".split-pane")).toBeVisible();
  expect(await stacked()).toBe(true);
  await expect(divider).toHaveAttribute("aria-valuenow", "60");

  // The tab menu: side by side, the share kept.
  await tabsOf(page, 1).nth(0).click({ button: "right" });
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Nebeneinander anzeigen" }).click();
  await expect(divider).toHaveAttribute("aria-orientation", "vertical");
  await expect(divider).toHaveAttribute("aria-valuenow", "60");
  await expect(bar(page, 1).getByRole("tablist")).toHaveAttribute("aria-label", "Tabs rechts");
  const left = (await page.locator(".split-primary").boundingBox())!;
  const right = (await page.locator(".split-pane").boundingBox())!;
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
  await page.reload();
  await expect(mainTitle(page)).toHaveValue("Oben A", { timeout: 30_000 });
  await expect(page.locator(".split-pane")).toBeVisible();
  expect(await stacked()).toBe(false);

  // From the keyboard: the tab's menu (Shift+F10) stacks them again.
  await tabsOf(page, 1).nth(0).focus();
  await page.keyboard.press("Shift+F10");
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Untereinander anzeigen" }).focus();
  await page.keyboard.press("Enter");
  await expect(divider).toHaveAttribute("aria-orientation", "horizontal");
  await expect.poll(stacked).toBe(true);
  await expect(divider).toHaveAttribute("aria-valuenow", "60");
  expect(errors).toEqual([]);
});
