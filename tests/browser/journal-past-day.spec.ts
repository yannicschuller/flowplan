import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";

// An entry for an earlier day (#288): in the day picker a past day without
// a page is a button that creates it – without the open tasks of the day
// before – and opens it; days after today stay locked.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// journal.roll takes the browser's calendar day. Keep it stable across midnight.
async function journalDates(page: Page) {
  await page.clock.setFixedTime(new Date());
  return page.evaluate(() => {
    const day = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    return { today: day(0), yesterday: day(-1), tomorrow: day(1), past: day(-3) };
  });
}
// The picker labels dates in ISO form. The page itself keeps its long journal title.
const pickerDate = (date: string) =>
  `${date} (${new Intl.DateTimeFormat("de-DE", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))})`;
const dayTitle = (date: string) =>
  new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );

test("a past day without an entry is created from the day picker, a future one is locked", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // A person of their own, signed in through the session table.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `journal-past:${uid}`, "Jana Früher", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Journal" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const journalId = createdResult(
    await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tagebuch ${Date.now()}`, kind: "journal" })
  ).id;
  // Yesterday with an open task, written straight into the database.
  const { today, yesterday, tomorrow, past } = await journalDates(page);
  db.prepare(
    "INSERT INTO pages(id,workspace_id,space_id,parent_id,title,kind,created_by,position,icon,journal_date) VALUES(?,?,?,?,?,'document',?,?,'day',?)",
  ).run(randomUUID(), boot.workspace.id, boot.spaces[0].id, journalId, dayTitle(yesterday), boot.user.id, -Number(yesterday.replaceAll("-", "")), yesterday);
  const yesterdayId = z.looseObject({ id: z.string() }).parse(db.prepare("SELECT id FROM pages WHERE parent_id=? AND journal_date=?").get(journalId, yesterday)).id;
  db.prepare("INSERT INTO documents(page_id,html) VALUES(?,?)").run(
    yesterdayId,
    '<p>Gestern</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Noch offen</p></li></ul>',
  );
  db.close();
  const { dayId: todayId } = await command({ action: "journal.roll", workspaceId: boot.workspace.id, pageId: journalId, date: today });

  await page.goto(`/#page=${todayId}`);
  await expect(page.locator(".page-title")).toHaveValue(dayTitle(today));
  const nav = page.getByRole("navigation", { name: "Tage im Journal" });
  const picker = page.getByRole("dialog", { name: "Tag im Journal wählen" });

  // Tomorrow: locked, Enter does nothing.
  await nav.getByRole("button", { name: /Tag wählen/ }).click();
  await page.keyboard.press("ArrowRight");
  const locked = picker.locator(`[data-date="${tomorrow}"]`);
  await expect(locked).toBeFocused();
  await expect(locked).toHaveAttribute("aria-disabled", "true");
  await expect(locked).toHaveAccessibleName(`${pickerDate(tomorrow)}, kein Eintrag`);
  await page.keyboard.press("Enter");
  await expect(picker).toBeVisible();
  await expect(page.locator(".page-title")).toHaveValue(dayTitle(today));

  // Three days ago: a button that creates the entry.
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  const cell = picker.locator(`[data-date="${past}"]`);
  await expect(cell).toBeFocused();
  await expect(cell).toHaveAccessibleName(`Eintrag für ${pickerDate(past)} erstellen`);
  await expect(cell).not.toHaveAttribute("aria-disabled", "true");
  await cell.click();
  await expect(page.locator(".page-title")).toHaveValue(dayTitle(past));
  await expect(picker).toHaveCount(0);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible();
  await expect(editor).not.toContainText("Noch offen");

  // Chosen again: the same page opens.
  await page.goto(`/#page=${todayId}`);
  await expect(page.locator(".page-title")).toHaveValue(dayTitle(today));
  await nav.getByRole("button", { name: /Tag wählen/ }).click();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await expect(picker.locator(`[data-date="${past}"]`)).toHaveAccessibleName(pickerDate(past));
  await page.keyboard.press("Enter");
  await expect(page.locator(".page-title")).toHaveValue(dayTitle(past));
  expect(errors).toEqual([]);
});

// The journal's calendar view (#743): the same month grid as the picker
// (modules/shared/journal-nav.ts monthGrid) – a past day without an entry creates it.
test("a past day without an entry is created from the journal's calendar view", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `journal-cal:${uid}`, "Jana Kalender", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Journal" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const journalId = createdResult(
    await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Kalenderbuch ${Date.now()}`, kind: "journal" })
  ).id;
  const { today, tomorrow, past } = await journalDates(page);
  await command({ action: "journal.roll", workspaceId: boot.workspace.id, pageId: journalId, date: today });

  await page.goto(`/#page=${journalId}`);
  await page.getByRole("button", { name: "Kalender", exact: true }).click();
  const calendar = page.getByRole("region", { name: "Kalender" });
  await expect(calendar.locator(".journal-calendar-grid .has-entry")).toHaveCount(1);
  // Tomorrow is visible as a plain day, even if it starts the next month.
  if (tomorrow.slice(0, 7) !== today.slice(0, 7)) await calendar.getByRole("button", { name: "Nächster Monat" }).click();
  await expect(calendar.locator(".journal-calendar-grid > span").getByText(String(Number(tomorrow.slice(8))), { exact: true })).toBeVisible();
  await expect(calendar.getByRole("button", { name: `Eintrag für ${tomorrow} erstellen`, exact: true })).toHaveCount(0);

  // Three days ago, in its month.
  if (past.slice(0, 7) !== tomorrow.slice(0, 7)) await calendar.getByRole("button", { name: "Vorheriger Monat" }).click();
  const cell = calendar.getByRole("button", { name: `Eintrag für ${past} erstellen`, exact: true });
  await expect(cell).toHaveClass(/can-create/);
  await cell.click();
  await expect(page.locator(".page-title")).toHaveValue(dayTitle(past));
  const { journal } = await (await page.request.get(`/api/pages/${journalId}`)).json();
  expect(journal.days).toContainEqual(expect.objectContaining({ journal_date: past, title: dayTitle(past) }));
  expect(errors).toEqual([]);
});
