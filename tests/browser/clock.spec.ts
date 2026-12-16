import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// Legacy clients may still send clock preferences. All visible journal
// times stay in HH:mm, even after reloading or a device clock change.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
async function open(page: Page, hash: string) {
  await page.goto(`/#${hash}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
}
const H24 = /^\d{2}:\d{2}$/;

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.clock", clock: "auto" } });
});

// A journal day with one task ticked off in a document that day.
async function dayWithCompleted(page: Page, stamp: string) {
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const journal = createdResult(await command(page, { action: "page.create", ...where, title: `Journal ${stamp}`, kind: "journal" })).id;
  const { dayId } = await command(page, { action: "journal.roll", workspaceId: boot.workspace.id, pageId: journal, date: localDay() });
  const doc = createdResult(await command(page, { action: "page.create", ...where, title: `Uhr ${stamp}`, kind: "document" })).id;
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
    .poll(async () => z.looseObject({ items: z.array(z.looseObject({ title: z.string() })) }).parse(await (await page.request.get(`/api/journals/${dayId}/completed?zone=${zone}&mine=0`)).json()).items.map((i) => i.title), { timeout: 15_000 })
    .toContain(`Erledigt ${stamp}`);
  return z.string().parse(dayId);
}
const completedTime = (page: Page, stamp: string) => page.locator(".journal-completed li", { hasText: `Erledigt ${stamp}` }).locator("time");

test("the journal uses 24 hours without offering an ineffective 12-hour choice", async ({ page }, info) => {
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

  await open(page, "settings/appearance");
  await expect(page.locator(".clock-example")).toHaveText("YYYY-MM-DD HH:mm", { timeout: 30_000 });
  await expect(page.locator('input[name="clock"]')).toHaveCount(0);
  await command(page, { action: "profile.clock", clock: "12" });
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).clock).toBe("12");

  await open(page, `page=${dayId}`);
  await expect(completedTime(page, stamp)).toHaveText(H24, { timeout: 30_000 });
  await page.reload();
  await expect(completedTime(page, stamp)).toHaveText(H24, { timeout: 30_000 });

  // 24 hours again.
  await command(page, { action: "profile.clock", clock: "24" });
  await page.reload();
  await expect(completedTime(page, stamp)).toHaveText(H24, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("device clock changes leave journal times in 24-hour format", async ({ page }, info) => {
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
      const detail = event instanceof CustomEvent ? event.detail : null;
      hours24 = detail === true || detail === false ? detail : null;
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
  await expect(completedTime(page, stamp)).toHaveText(H24, { timeout: 30_000 });
  // Back in the foreground with the phone switched to 24 hours.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("flowplan:clock", { detail: true })));
  await expect(completedTime(page, stamp)).toHaveText(H24);
  // Legacy profiles also display 24 hours.
  await command(page, { action: "profile.clock", clock: "12" });
  await page.reload();
  await expect(completedTime(page, stamp)).toHaveText(H24, { timeout: 30_000 });
  expect(errors).toEqual([]);
});
