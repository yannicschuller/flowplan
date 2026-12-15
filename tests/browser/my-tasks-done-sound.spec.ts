import { test, expect, type Page } from "@playwright/test";
import { withTaskFilters } from "./my-tasks-filters";
import { bootstrapId } from "../helpers/bootstrap-result";

// "Ton beim Abhaken von Aufgaben" (#960, modules/notifications/task-done-sound.ts): ticking
// a task off in My tasks plays a short chime (on by default) and marks the
// box for the CSS animation; unticking is silent, and with the setting off
// nothing plays. The Web Audio API is replaced by a counter (a sound is one
// output connected to the speakers), as in notification-sound.spec.ts. A
// test server may sign every test in as the same person, so the test puts
// the default back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command<Input extends { action: string }>(page: Page, data: Input) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

const STUB = () => {
  const counts = { plays: 0, tones: 0 };
  Object.assign(window, { __sound: counts });
  class Param {
    setValueAtTime() {}
    linearRampToValueAtTime() {}
    exponentialRampToValueAtTime() {}
  }
  class Node {
    constructor(private ctx: FakeContext) {}
    connect<Target>(target: Target) {
      if (target === this.ctx.destination) counts.plays++;
      return target;
    }
    disconnect() {}
  }
  class FakeContext {
    state = "suspended";
    currentTime = 0;
    destination = {};
    resume() {
      this.state = "running";
      return Promise.resolve();
    }
    createGain() {
      return Object.assign(new Node(this), { gain: new Param() });
    }
    createOscillator() {
      counts.tones++;
      return Object.assign(new Node(this), { type: "sine", frequency: new Param(), start() {}, stop() {} });
    }
  }
  Object.assign(window, { AudioContext: FakeContext, webkitAudioContext: FakeContext });
};
const plays = (page: Page) => page.evaluate(() => {
  const w: Window & { __sound?: { plays: number } } = window;
  if (w.__sound === undefined) throw new Error("Missing __sound");
  return w.__sound.plays;
});

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.taskDoneSound", taskDoneSound: true } });
});

test("ticking a task off in My tasks chimes once and pops the box; unticking and the setting off stay silent", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(STUB);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  expect(boot.taskDoneSound).toBe(true);
  const workspaceId = bootstrapId(boot.workspace);
  await command(page, { action: "task.target", workspaceId, databaseId: null });
  const today = new Date().toISOString().slice(0, 10);
  const first = `Klang ${info.project.name} ${Date.now()}`,
    second = `Still ${info.project.name} ${Date.now()}`;
  await command(page, { action: "task.add", workspaceId, text: first, due: today, today, locale: "de" });
  await command(page, { action: "task.add", workspaceId, text: second, due: today, today, locale: "de" });

  await page.goto("/#tasks");
  // Show done tasks too, so a ticked task stays in the list to untick.
  await withTaskFilters(page, (filters) => filters.getByLabel("Erledigte zeigen").check());
  const row = page.locator(".my-tasks-group li", { hasText: first });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const box = row.getByRole("checkbox");
  await box.click();
  await expect(box).toBeChecked();
  await expect.poll(() => plays(page)).toBe(1);
  // Unticking makes no sound.
  await expect(box).toBeEnabled();
  await box.click();
  await expect(box).not.toBeChecked();
  await page.waitForTimeout(500);
  expect(await plays(page)).toBe(1);

  // Off (saved for the person): ticking off stays silent.
  await command(page, { action: "profile.taskDoneSound", taskDoneSound: false });
  await page.reload();
  const other = page.locator(".my-tasks-group li", { hasText: second });
  await expect(other).toBeVisible({ timeout: 30_000 });
  await other.getByRole("checkbox").click();
  await expect(other.getByRole("checkbox")).toBeChecked();
  await page.waitForTimeout(500);
  expect(await plays(page)).toBe(0);
  expect(errors).toEqual([]);
});
