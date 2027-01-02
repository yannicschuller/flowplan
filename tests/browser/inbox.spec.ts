import { test, expect, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const database = () => new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR || join(process.cwd(), "data"), "flowplan.sqlite"));

async function demo(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await page.request.post("/api/command", { headers: { origin }, data: { action: "notification.read" } });
  return boot as { user: { id: string } };
}
// A notification's own tools: on hover with a mouse, in its ⋯ menu by touch.
async function tool(page: Page, item: Locator, name: string | RegExp, mobile: boolean) {
  if (mobile) {
    await item.getByRole("button", { name: /^Aktionen: / }).click();
    await page.getByRole("menu").getByRole("menuitem", { name }).click();
  } else {
    await item.hover();
    await item.getByRole("button", { name }).click();
  }
}

test("the inbox filters unread items and marks or removes single ones", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = testInfo.project.name === "mobile";
  const boot = await demo(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const db = database();
  for (const body of [`Erste ${tag}`, `Zweite ${tag}`])
    db.prepare("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)").run(randomUUID(), boot.user.id, body);
  db.close();
  await page.goto("/#inbox");
  const inbox = page.locator(".inbox");
  const item = (text: string) => inbox.locator(".notification-item").filter({ hasText: text });
  await expect(item(`Erste ${tag}`)).toHaveClass(/unread/);
  // Opening the inbox no longer marks everything as read.
  await page.reload();
  await expect(item(`Zweite ${tag}`)).toHaveClass(/unread/);
  await tool(page, item(`Erste ${tag}`), "Als gelesen markieren", mobile);
  await expect(item(`Erste ${tag}`)).not.toHaveClass(/unread/);
  await inbox.getByRole("radio", { name: /Ungelesen/ }).click();
  await expect(item(`Erste ${tag}`)).toHaveCount(0);
  await expect(item(`Zweite ${tag}`)).toBeVisible();
  await tool(page, item(`Zweite ${tag}`), mobile ? "Entfernen" : `Benachrichtigung entfernen: Zweite ${tag}`, mobile);
  await expect(item(`Zweite ${tag}`)).toHaveCount(0);
  // Back with the arrow key (#2024).
  await inbox.getByRole("radio", { name: /Ungelesen/ }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(inbox.getByRole("radio", { name: "Alle" })).toBeChecked();
  await tool(page, item(`Erste ${tag}`), "Als ungelesen markieren", mobile);
  await expect(item(`Erste ${tag}`)).toHaveClass(/unread/);
  await inbox.getByRole("button", { name: "Alle als gelesen markieren" }).click();
  await expect(item(`Erste ${tag}`)).not.toHaveClass(/unread/);
  expect(errors).toEqual([]);
});

test("the inbox shows who and what, collapses similar ones, acts on them together and loads older ones", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const boot = await demo(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const db = database();
  db.prepare("DELETE FROM notifications WHERE user_id=?").run(boot.user.id);
  const insert = db.prepare(
    "INSERT INTO notifications(id,user_id,body,kind,link,created_at,actor_id,subtype,severity,params,excerpt) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  );
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().replace("T", " ").slice(0, 19);
  // 120 older ones: the bootstrap brings 100, the rest come with "Ältere laden".
  for (let i = 0; i < 120; i++) insert.run(randomUUID(), boot.user.id, `Alt ${i} ${tag}`, null, null, at(20 * 24 * 60 + i), null, null, null, null, null);
  const incident = (minutes: number, detail: string) =>
    insert.run(randomUUID(), boot.user.id, "Sicherheitsvorfall: Abtasten von Adressen und IDs.", "incident", `#settings/instance/threats/incident/${randomUUID()}`, at(minutes), null, "incident", "warn", JSON.stringify({ rule: "probing", detail }), null);
  // The inbox collapses similar ones within a day (Heute, Gestern, …): in
  // the first minutes after midnight the recent ones all go to yesterday,
  // so the two incidents are not split across the day's end.
  const sinceMidnight = (Date.now() - new Date().setHours(0, 0, 0, 0)) / 60_000;
  const shift = sinceMidnight < 15 ? Math.ceil(sinceMidnight) + 1 : 0;
  incident(shift + 5, `60 × 404 ${tag}`);
  incident(shift + 9, `41 × 403 ${tag}`);
  insert.run(randomUUID(), boot.user.id, "Jonas kommentiert „Plan“", "comment", null, at(shift + 3), null, "comment", null, JSON.stringify({ actor: `Jonas ${tag}`, page: "Plan" }), "Bitte bis Freitag prüfen");
  db.close();
  await page.goto("/#inbox");
  const inbox = page.locator(".inbox");
  // A comment: the person, what they did, where, and the first words.
  const comment = inbox.locator(".notification-item").filter({ hasText: `Jonas ${tag}` });
  await expect(comment).toContainText("hat kommentiert");
  await expect(comment).toContainText("Plan");
  await expect(comment).toContainText("Bitte bis Freitag prüfen");
  // The action that fits: beside it with a mouse, in its ⋯ menu on a phone.
  if (testInfo.project.name === "desktop") await expect(comment.getByRole("button", { name: /^Antworten: / })).toBeVisible();
  else {
    await comment.getByRole("button", { name: /^Aktionen: / }).click();
    await expect(page.getByRole("menuitem", { name: "Antworten" })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  // Two incidents of one rule: one row, with the severity; it opens.
  const similar = inbox.locator("button.notification-row", { hasText: /2 Sicherheitsvorfälle: Abtasten von Adressen und IDs/ });
  await expect(similar).toHaveAttribute("aria-expanded", "false");
  await expect(similar).toContainText("Warnung");
  await similar.click();
  await expect(similar).toHaveAttribute("aria-expanded", "true");
  await expect(inbox.getByRole("button", { name: /^Zum Vorfall: / })).toHaveCount(2);
  // With a mouse nothing moves under the pointer: the date and the tools
  // take turns in one place, the button and the arrow stay (#1765).
  if (testInfo.project.name === "desktop") {
    const steady = [comment.getByRole("button", { name: /^Antworten: / }), inbox.getByRole("button", { name: /^Zum Vorfall: / }).first(), inbox.locator(".inbox-cluster .inbox-caret")];
    // The row opened above still has the focus, which shows its tools.
    await similar.blur();
    for (const control of steady) {
      const row = control.locator("xpath=ancestor::li[1]");
      const time = row.locator("> .notification-row time"),
        tools = row.locator("> .inbox-tools");
      await page.mouse.move(1, 1);
      await expect(time).toBeVisible();
      await expect(tools).toBeHidden();
      const before = await control.boundingBox();
      await control.hover();
      await expect(tools).toBeVisible();
      await expect(time).toBeHidden();
      expect(await control.boundingBox()).toEqual(before);
    }
  }
  // Both read with one command.
  const commands: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/command")) commands.push(String(r.postDataJSON()?.action));
  });
  const cluster = inbox.locator(".inbox-cluster");
  // It stays open when another one of the kind arrives, and when its newest goes.
  const third = database();
  third
    .prepare("INSERT INTO notifications(id,user_id,body,kind,link,created_at,subtype,severity,params) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(randomUUID(), boot.user.id, "Sicherheitsvorfall: Abtasten von Adressen und IDs.", "incident", `#settings/instance/threats/incident/${randomUUID()}`, at(shift + 4), "incident", "warn", JSON.stringify({ rule: "probing", detail: `9 × 404 ${tag}` }));
  third.close();
  // Any command brings the notifications again.
  await tool(page, comment, "Als gelesen markieren", testInfo.project.name === "mobile");
  await expect(cluster).toContainText("3 Sicherheitsvorfälle");
  await expect(inbox.getByRole("button", { name: /^Zum Vorfall: / })).toHaveCount(3);
  const newest = inbox.locator(".notification-item:not(.inbox-cluster)").filter({ hasText: `9 × 404 ${tag}` });
  await tool(page, newest, testInfo.project.name === "mobile" ? "Entfernen" : /^Benachrichtigung entfernen: /, testInfo.project.name === "mobile");
  await expect(cluster).toContainText("2 Sicherheitsvorfälle");
  await expect(inbox.getByRole("button", { name: /^Zum Vorfall: / })).toHaveCount(2);
  commands.length = 0;
  if (testInfo.project.name === "mobile") {
    // By touch the same ⋯ menu as a single one, no buttons beside it (#1594).
    await expect(cluster.locator(".inbox-tools")).toBeHidden();
    await cluster.getByRole("button", { name: /^Aktionen: 2 Sicherheitsvorfälle/ }).click();
    await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Einklappen", "Alle davon als gelesen markieren", "Alle davon entfernen"]);
    await page.getByRole("menuitem", { name: "Alle davon als gelesen markieren" }).click();
  } else {
    await cluster.hover();
    await cluster.getByRole("button", { name: "Alle davon als gelesen markieren" }).click();
  }
  await expect(cluster).not.toHaveClass(/unread/);
  expect(commands).toEqual(["notification.bulk"]);
  // Removing the whole group asks, they do not come back.
  if (testInfo.project.name === "mobile") {
    await cluster.getByRole("button", { name: /^Aktionen: 2 Sicherheitsvorfälle/ }).click();
    await page.getByRole("menuitem", { name: "Alle davon entfernen" }).click();
  } else {
    await cluster.hover();
    await cluster.getByRole("button", { name: "Alle davon entfernen" }).click();
  }
  const ask = page.getByRole("alertdialog", { name: /^2 Benachrichtigungen entfernen\?/ });
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  await expect(cluster).toBeVisible();
  expect(commands).toEqual(["notification.bulk"]);
  // Older ones page by page.
  await expect(inbox.getByText(`Alt 99 ${tag}`)).toHaveCount(0);
  await inbox.getByRole("button", { name: "Ältere laden" }).click();
  await expect(inbox.getByText(`Alt 119 ${tag}`)).toBeVisible();
  await expect(inbox.getByRole("button", { name: "Ältere laden" })).toHaveCount(0);
  // The badge counts every unread one, also beyond the first page. (The 120
  // older ones, and what the shared account got meanwhile, such as a sign-in.)
  if (testInfo.project.name === "desktop") {
    const now = database();
    const unread = () => (now.prepare("SELECT count(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL").get(boot.user.id) as { n: number }).n;
    expect(unread()).toBeGreaterThanOrEqual(120);
    await expect.poll(async () => (await page.locator(".main-nav .inbox-unread").textContent()) === String(unread())).toBe(true);
    now.close();
  }
  expect(errors).toEqual([]);
});

// The ⋯ menu by touch is the app's shared dropdown (#697): reachable and
// usable with a keyboard, on its own layer above the rows below it.
test("a notification's ⋯ menu works with the keyboard and lies above the rows", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "The ⋯ menu is the touch layout; a mouse gets the row's own buttons.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const boot = await demo(page);
  const tag = `menu${Date.now()}`;
  const db = database();
  for (const body of [`Oben ${tag}`, `Mitte ${tag}`, `Unten ${tag}`])
    db.prepare("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)").run(randomUUID(), boot.user.id, body);
  db.close();
  await page.goto("/#inbox");
  const item = page.locator(".inbox .notification-item").filter({ hasText: `Unten ${tag}` });
  const trigger = item.getByRole("button", { name: /^Aktionen: / });
  await expect(trigger).toHaveAttribute("aria-haspopup", "menu");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  const items = menu.getByRole("menuitem");
  await expect(items).toHaveText(["Öffnen", "Als gelesen markieren", "Entfernen"]);
  // (While open, the rest of the page is hidden from assistive tech.)
  await expect(item.locator(".inbox-more")).toHaveAttribute("aria-expanded", "true");
  // The focus moves into the menu; arrow keys, Home and End move it (one
  // item in the tab order at a time).
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  // The shared dropdown, above every row (not under the next one).
  // On a phone the menu lies in the sheet, which is that dropdown.
  const surface = page.locator(".dropdown").filter({ has: items.first() });
  const top = await surface.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom - 6);
    return { inside: !!hit && el.contains(hit), z: getComputedStyle(el).zIndex };
  });
  expect(top).toEqual({ inside: true, z: "60" });
  // Escape closes it and gives the focus back to ⋯.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  // Tab closes it as well.
  await page.keyboard.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  // Enter on an item runs it.
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(item).not.toHaveClass(/unread/);
  expect(errors).toEqual([]);
});

// #1164: "Turn off notifications for due tasks" is a link, the tools beside it
// are buttons – all three icons sit on one line, centred in the same box.
test("the switch-off link lines up with the row's tools", async ({ page }, testInfo) => {
  // By touch the row has no tools and its ⋯ menu holds the switch.
  test.skip(testInfo.project.name !== "desktop", "the tools show on hover with a mouse");
  const boot = await demo(page);
  const tag = `${testInfo.project.name}${Date.now()}`;
  const db = database();
  db.prepare("INSERT INTO notifications(id,user_id,body,kind,subtype,params) VALUES(?,?,?,?,?,?)").run(
    randomUUID(),
    boot.user.id,
    `Heute fällig: Plan ${tag}`,
    "task_due",
    "task_due",
    JSON.stringify({ task: `Plan ${tag}` }),
  );
  db.close();
  await page.goto("/#inbox");
  const item = page.locator(".inbox .notification-item").filter({ hasText: `Plan ${tag}` });
  await item.hover();
  const icons = [
    item.locator("[data-notification-switch-off]"),
    item.getByRole("button", { name: "Als gelesen markieren" }),
    item.getByRole("button", { name: /^Benachrichtigung entfernen: / }),
  ];
  const boxes = [];
  for (const icon of icons) {
    await expect(icon).toBeVisible();
    const box = await icon.evaluate((el) => {
      const outer = el.getBoundingClientRect();
      const svg = el.querySelector("svg")!.getBoundingClientRect();
      return { height: outer.height, buttonMiddle: outer.top + outer.height / 2, iconMiddle: svg.top + svg.height / 2 };
    });
    boxes.push(box);
  }
  for (const box of boxes) {
    expect(box.height).toBe(boxes[0].height);
    expect(Math.abs(box.buttonMiddle - boxes[0].buttonMiddle)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.iconMiddle - boxes[0].iconMiddle)).toBeLessThanOrEqual(1);
    // The icon in the middle of its own box, too.
    expect(Math.abs(box.iconMiddle - box.buttonMiddle)).toBeLessThanOrEqual(1);
  }
});
