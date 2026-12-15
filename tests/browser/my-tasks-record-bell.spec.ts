import { test, expect, type Locator, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { chooseSource } from "./my-tasks-filters";

// #1108: a record's bell in My tasks behaves like a document task's (#973):
// with a mouse it shows on the row's hover, to the keyboard (focus within
// the row) and while a reminder is set; on phones it shows only while one
// is set (the row's menu sets it), as big to hit as a task's.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });

async function setUp(page: Page) {
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const today = await localToday(page);
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Glocken ${stamp}` })).id as string;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: schema.views,
  });
  const quiet = `Ohne Erinnerung ${stamp}`,
    ringing = `Mit Erinnerung ${stamp}`;
  await command({ action: "row.create", pageId: db, cells: { title: quiet, status: "Offen", who: boot.user.id, due: today } });
  const ringingId = (await command({ action: "row.create", pageId: db, cells: { title: ringing, status: "Offen", who: boot.user.id, due: today } })).id as string;
  await command({
    action: "pageReminder.set",
    pageId: db,
    rowId: ringingId,
    at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    timeZone: "Europe/Berlin",
    note: ringing,
  });
  await page.goto("/#tasks");
  await chooseSource(page, "Datenbanken");
  const record = (title: string) => page.locator(".my-tasks-group li.my-record", { hasText: title });
  await expect(record(quiet)).toBeVisible({ timeout: 30_000 });
  await expect(record(ringing).locator(".my-task-bell")).toHaveClass(/\bon\b/, { timeout: 15_000 });
  return { quiet: record(quiet), ringing: record(ringing) };
}
// In the row's own bell column, as a task's (#1110).
const bell = (row: Locator) => row.locator(":scope > .my-task-bell");

test("#1108: a record's bell shows on hover, to the keyboard and while set", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse and a keyboard: the desktop; the phone has its own test below");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { quiet, ringing } = await setUp(page);

  // Away from the rows: the quiet bell is hidden, the set one shows.
  await page.mouse.move(2, 2);
  await expect(bell(quiet)).toHaveCSS("opacity", "0");
  await expect(bell(ringing)).toHaveCSS("opacity", "1");
  // The row's hover shows it.
  await quiet.locator(".my-record-title").hover();
  await expect(bell(quiet)).toHaveCSS("opacity", "1");
  await page.mouse.move(2, 2);
  await expect(bell(quiet)).toHaveCSS("opacity", "0");
  // The keyboard: focus within the row shows it, and the bell is reachable.
  await quiet.locator(".my-record-main").focus();
  await expect(bell(quiet)).toHaveCSS("opacity", "1");
  await bell(quiet).focus();
  await expect(bell(quiet)).toHaveCSS("opacity", "1");
  // Its menu open: stays shown.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Eigene …" })).toBeVisible();
  await page.mouse.move(2, 2);
  await expect(bell(quiet)).toHaveCSS("opacity", "1");
  await page.keyboard.press("Escape");
  await page.locator("body").click({ position: { x: 2, y: 2 } });
  await expect(bell(quiet)).toHaveCSS("opacity", "0");
  // #1118: the record's date chip opens "Verschieben nach …" with "Datum
  // entfernen", which removes its date.
  await quiet.getByRole("button", { name: /^Fälligkeit von / }).click();
  await page.getByRole("menu", { name: "Verschieben nach" }).getByRole("menuitem", { name: "Datum entfernen" }).click();
  await expect(quiet.locator(".task-due")).toHaveCount(0, { timeout: 15_000 });
  expect(errors).toEqual([]);
});

test("#1108: on a phone a record's bell shows only while set, 40 px to hit", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "touch: the phone");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { quiet, ringing } = await setUp(page);

  await expect(bell(quiet)).toHaveCSS("visibility", "hidden");
  await expect(bell(ringing)).toHaveCSS("visibility", "visible");
  const box = (await bell(ringing).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(40);
  expect(box.height).toBeGreaterThanOrEqual(40);
  // Right after the date: no empty "×" column before it any more (#1118).
  const due = (await ringing.locator(".my-record-meta .task-due").boundingBox())!;
  expect(box.x - (due.x + due.width)).toBeLessThanOrEqual(12);
  // Set or changed in the row's menu, as for a task in a document.
  // (a long press, modules/tasks/ui/my-task-menu.tsx).
  const cdp = await page.context().newCDPSession(page);
  const db = quiet.locator(".my-record-db");
  await db.scrollIntoViewIfNeeded();
  const at = (await db.boundingBox())!;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(at.x + 10), y: Math.round(at.y + at.height / 2) }] });
  const menu = page.locator(".my-task-menu");
  await expect(menu).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(menu.getByRole("menuitem", { name: /^Erinnerung/ })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
