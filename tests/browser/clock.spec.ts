import { test, expect, type Page } from "@playwright/test";

// "Uhrzeit" (#986, lib/clock.ts): Settings → Darstellung & Sprache offers
// Automatisch / 24 Stunden / 12 Stunden for every time of day – the report
// was "An diesem Tag erledigt" in the journal showing AM/PM on a phone set
// to 24 hours. Automatic follows the device's clock the iPhone, iPad and
// Android app hands the page (window.FlowplanApp.hours24, the event
// "flowplan:clock" when it changes). A test server may sign every test in
// as the same person, so the test puts the default back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
async function command(page: Page, data: Record<string, unknown>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
async function open(page: Page, hash: string) {
  await page.goto(`/#${hash}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
}
const H24 = /^\d{2}:\d{2}$/;
const H12 = /^\d{1,2}:\d{2}\s?(AM|PM)$/i;

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.clock", clock: "auto" } });
});

// A journal day with one task ticked off in a document that day.
async function dayWithCompleted(page: Page, stamp: string) {
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const journal = (await command(page, { action: "page.create", ...where, title: `Journal ${stamp}`, kind: "journal" })).id as string;
  const { dayId } = await command(page, { action: "journal.roll", workspaceId: boot.workspace.id, pageId: journal, date: localDay() });
  const doc = (await command(page, { action: "page.create", ...where, title: `Uhr ${stamp}`, kind: "document" })).id as string;
  await open(page, `page=${doc}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type(`[] Erledigt ${stamp}`);
  const item = editor.locator("li[data-checked]");
  await expect(item).toHaveCount(1);
  await item.locator("> label input").click();
  await expect(item).toHaveAttribute("data-checked", "true");
  const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  await expect
    .poll(async () => ((await (await page.request.get(`/api/journals/${dayId}/completed?zone=${zone}&mine=0`)).json()) as { items: { title: string }[] }).items.map((i) => i.title), { timeout: 15_000 })
    .toContain(`Erledigt ${stamp}`);
  return dayId as string;
}
const completedTime = (page: Page, stamp: string) => page.locator(".journal-completed li", { hasText: `Erledigt ${stamp}` }).locator("time");

test("the setting changes the times in the journal's completed list, and is saved for the person", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await command(page, { action: "profile.clock", clock: "auto" });
  const stamp = `${info.project.name} ${Date.now()}`;
  const dayId = await dayWithCompleted(page, stamp);

  // Automatic in a browser: the language's clock – German, 24 hours.
  await open(page, `page=${dayId}`);
  await expect(completedTime(page, stamp)).toHaveText(H24, { timeout: 30_000 });

  // 12 hours in the settings: the example follows at once, the choice is saved.
  await open(page, "settings/appearance");
  const group = page.getByRole("radiogroup", { name: "Uhrzeit" });
  await expect(group).toBeVisible({ timeout: 30_000 });
  const example = page.locator(".clock-example");
  await expect(example).toHaveText("21:05");
  await group.locator("label", { hasText: "12 Stunden" }).click();
  await expect(group.getByRole("radio", { name: "12 Stunden" })).toBeChecked();
  await expect(example).toHaveText(H12);
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).clock).toBe("12");

  // The journal day now reads 12 hours – after a reload too.
  await open(page, `page=${dayId}`);
  await expect(completedTime(page, stamp)).toHaveText(H12, { timeout: 30_000 });
  await page.reload();
  await expect(completedTime(page, stamp)).toHaveText(H12, { timeout: 30_000 });

  // 24 hours again.
  await command(page, { action: "profile.clock", clock: "24" });
  await page.reload();
  await expect(completedTime(page, stamp)).toHaveText(H24, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("automatic follows the clock the app reports, also when it changes", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await command(page, { action: "profile.clock", clock: "auto" });
  const stamp = `${info.project.name} app ${Date.now()}`;
  const dayId = await dayWithCompleted(page, stamp);
  // The app's bridge (flowplan-app src/bridge-script.ts): hours24 and the
  // event "flowplan:clock" – here a phone set to 12 hours.
  await page.addInitScript(() => {
    let hours24: boolean | null = false;
    addEventListener("flowplan:clock", (event) => {
      const detail = (event as CustomEvent).detail;
      hours24 = typeof detail === "boolean" ? detail : null;
    }, true);
    Object.defineProperty(window, "FlowplanApp", {
      value: Object.freeze({ platform: "android", version: "1.3.0", get hours24() { return hours24; } }),
      configurable: true,
    });
  });
  // The bridge is there only in a new document: going from the document to
  // the day changes only the hash and keeps the page that has no app.
  await page.goto("about:blank");
  await open(page, `page=${dayId}`);
  await expect(completedTime(page, stamp)).toHaveText(H12, { timeout: 30_000 });
  // Back in the foreground with the phone switched to 24 hours.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("flowplan:clock", { detail: true })));
  await expect(completedTime(page, stamp)).toHaveText(H24);
  // An explicit choice wins over the device.
  await command(page, { action: "profile.clock", clock: "12" });
  await page.reload();
  await expect(completedTime(page, stamp)).toHaveText(H12, { timeout: 30_000 });
  expect(errors).toEqual([]);
});
