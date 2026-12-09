import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// "Meeting planen" as steps (components/scheduling/meeting-wizard.tsx):
//   - the quick path: a title and Enter plan the meeting at the next half
//     hour, with its agenda page – on phones the dialog fills the screen;
//   - a poll on the quick path: three proposals on working days;
//   - the whole way: time and series, the guest link, agenda and reminder,
//     the summary – the meeting has exactly that;
//   - Escape asks before discarding what was set.
// An account of its own owns the demo's workspace (meetings, calls and
// guest links on, switched back afterwards).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

async function organiser(page: Page, browser: Browser) {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("This spec writes an account into the server's database: it needs a throwaway data directory under /tmp.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Mara Plan", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "owner");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    isMobile: test.info().project.name === "mobile",
    hasTouch: test.info().project.name === "mobile",
    locale: "de-DE",
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const org = await context.newPage();
  restore = await switchOn(page.request, boot.workspace.id, ["scheduling", "calls", "guestlinks"], org.request);
  return { org, context };
}
async function openWizard(org: Page) {
  await org.goto("/#meetings");
  await org.locator(".meetings-screen").getByRole("button", { name: "Meeting planen", exact: true }).first().click({ timeout: 30_000 });
  const dialog = org.getByRole("dialog", { name: "Meeting planen" });
  await expect(dialog).toBeVisible();
  return dialog;
}
const currentStep = (dialog: Locator) => dialog.getByRole("navigation", { name: "Schritte" }).locator('li[aria-current="step"]');
async function meetingOf(org: Page) {
  await expect(org).toHaveURL(/#meeting\/[0-9a-f-]{36}/, { timeout: 15_000 });
  const id = /#meeting\/([0-9a-f-]{36})/.exec(org.url())![1];
  return await (await org.request.get(`/api/scheduling/meeting?id=${id}`)).json();
}

test("the quick path: a title and Enter plan the meeting at the next half hour", async ({ page, browser }, info) => {
  const phone = info.project.name === "mobile";
  const { org, context } = await organiser(page, browser);
  try {
    const dialog = await openWizard(org);
    await expect(dialog.getByLabel("Titel", { exact: true })).toBeFocused();
    if (phone) {
      const viewport = org.viewportSize()!;
      await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(viewport.width);
      await expect(dialog.locator(".mw-summary")).toBeHidden();
    } else await expect(dialog.getByRole("complementary", { name: "Vorschau des Meetings" })).toContainText("Neues Meeting");
    const title = `Schnell ${info.project.name} ${Date.now()}`;
    await dialog.getByLabel("Titel", { exact: true }).fill(title);
    if (!phone) await expect(dialog.getByRole("complementary", { name: "Vorschau des Meetings" })).toContainText(title);
    await dialog.getByLabel("Titel", { exact: true }).press("Enter");
    await expect(dialog).toBeHidden();
    await expect(org.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 15_000 });
    const m = await meetingOf(org);
    expect(m.status).toBe("scheduled");
    expect(m.duration).toBe(30);
    expect(m.remindMin).toBe(10);
    expect(m.rule).toBeNull();
    expect(m.pageId, "the agenda and minutes page").toBeTruthy();
    expect(m.start.slice(14)).toMatch(/^(00|30)$/);
  } finally {
    await context.close();
  }
});

test("a poll on the quick path proposes three working days", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "desktop");
  const { org, context } = await organiser(page, browser);
  try {
    const dialog = await openWizard(org);
    await dialog.getByLabel("Titel", { exact: true }).fill("Wann passt es?");
    await dialog.locator('label[data-kind="poll"]').click();
    await expect(dialog.getByRole("radio", { name: /Terminabstimmung/ })).toBeChecked();
    await dialog.getByRole("button", { name: "Abstimmung starten" }).click();
    await expect(dialog).toBeHidden();
    const m = await meetingOf(org);
    expect(m.status).toBe("poll");
    expect(m.poll).toHaveLength(3);
    for (const slot of m.poll) expect([0, 6]).not.toContain(new Date(`${slot.start.slice(0, 10)}T12:00Z`).getUTCDay());
  } finally {
    await context.close();
  }
});

test("the whole way: a weekly series with a guest link, agenda and reminder", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "desktop");
  const { org, context } = await organiser(page, browser);
  try {
    const dialog = await openWizard(org);
    const title = `Serie ${Date.now()}`;
    await dialog.getByLabel("Titel", { exact: true }).fill(title);
    await dialog.getByRole("button", { name: "Weiter einrichten" }).click();
    // Wann: the heading takes the focus; a day a week ahead, 10:00 – 11:15, weekly, 3 times.
    await expect(dialog.locator("#step-dialog-title")).toBeFocused();
    await expect(currentStep(dialog)).toContainText("Wann");
    const day = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    await dialog.getByLabel("Datum", { exact: true }).fill(day);
    await dialog.getByLabel("Beginn", { exact: true }).fill("10:00");
    await dialog.getByLabel("Ende", { exact: true }).fill("11:15");
    await dialog.getByLabel("Wiederholen", { exact: true }).selectOption("weekly");
    await dialog.getByLabel("Oder Anzahl").fill("3");
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Wer: the guest link.
    await expect(currentStep(dialog)).toContainText("Wer");
    await dialog.getByRole("switch", { name: "Gastlink" }).click();
    await expect(dialog.getByRole("switch", { name: "Gastlink" })).toHaveAttribute("aria-checked", "true");
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Extras: agenda and reminder.
    await expect(currentStep(dialog)).toContainText("Extras");
    await dialog.getByLabel("Agenda (ein Punkt pro Zeile)").fill("Rückblick\nAusblick");
    await dialog.getByLabel("Erinnerung").selectOption("30");
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Übersicht: everything at a glance, no aside.
    await expect(currentStep(dialog)).toContainText("Übersicht");
    const summary = dialog.locator(".mw-summary.full");
    await expect(summary).toContainText(title);
    await expect(summary).toContainText("Wöchentlich, 3-mal");
    await expect(summary.locator('[data-row="guest"]')).toContainText("Ja");
    await expect(summary.locator('[data-row="remind"]')).toContainText("30 Minuten vorher");
    await expect(summary).toContainText("Ausblick");
    await expect(dialog.getByRole("complementary", { name: "Vorschau des Meetings" })).toHaveCount(0);
    // Back through the step bar keeps what was set.
    await dialog.getByRole("navigation", { name: "Schritte" }).getByRole("button", { name: /Wann/ }).click();
    await expect(dialog.getByLabel("Ende", { exact: true })).toHaveValue("11:15");
    await dialog.getByRole("navigation", { name: "Schritte" }).getByRole("button", { name: /Übersicht/ }).click();
    await dialog.getByRole("button", { name: "Jetzt planen" }).click();
    await expect(dialog).toBeHidden();
    const m = await meetingOf(org);
    expect(m.title).toBe(title);
    expect(m.start).toBe(`${day}T10:00`);
    expect(m.duration).toBe(75);
    expect(m.rule).toMatchObject({ freq: "weekly", interval: 1, count: 3 });
    expect(m.agenda).toBe("Rückblick\nAusblick");
    expect(m.remindMin).toBe(30);
    expect(m.guest?.url, "the guest link").toBeTruthy();
  } finally {
    await context.close();
  }
});

test("Escape asks before discarding the meeting", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "desktop");
  const { org, context } = await organiser(page, browser);
  try {
    const dialog = await openWizard(org);
    await org.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const again = await openWizard(org);
    await again.getByLabel("Titel", { exact: true }).fill("Halb geplant");
    await org.keyboard.press("Escape");
    await expect(org.getByRole("alertdialog").or(org.getByRole("dialog").filter({ hasText: "verwerfen" })).last()).toContainText("verwerfen");
    await org.getByRole("button", { name: "Verwerfen" }).click();
    await expect(again).toBeHidden();
  } finally {
    await context.close();
  }
});
