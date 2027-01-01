import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// What stands at one edge, in one line or at one height in the settings and
// their dialogs: the state at the top of an administration section and the
// card below it, a column of numbers and its heading, a tab row that goes on
// at the right, and the shared checkboxes, weekdays and file buttons.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function signInAdmin(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `settings-lines:${uid}`, "Lina Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

// Where the contents of an element start and end, without its padding.
const contents = (of: Locator) =>
  of.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { left, right } = range.getBoundingClientRect();
    return { left, right };
  });

test("administration: the state, the list below it and its numbers share their edges", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(90_000);
  await signInAdmin(page);
  await page.goto("/#settings/instance/users");
  const title = page.getByRole("heading", { name: /^Benutzer · / });
  await expect(title).toBeVisible({ timeout: LOAD });
  const state = await contents(page.locator(".admin-status-badges"));
  expect(Math.abs(state.left - (await contents(title)).left)).toBeLessThanOrEqual(1);
  if (info.project.name === "mobile") return;
  const heading = await contents(page.getByRole("columnheader", { name: "Arbeitsbereiche" }).getByRole("button"));
  const numbers = await contents(page.locator(".ux-num").first());
  expect(Math.abs(heading.right - numbers.right)).toBeLessThanOrEqual(1);
});

test("a tab row that goes on at the right says so, until its end", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name !== "mobile", "On the desktop the tabs fit.");
  test.setTimeout(90_000);
  await signInAdmin(page);
  for (const [address, name] of [
    ["monitoring", "Bereiche der Überwachung"],
    ["general", "Bereiche der Instanz-Einstellungen"],
  ]) {
    await page.goto(`/#settings/instance/${address}`);
    const tabs = page.getByRole("tablist", { name });
    await expect(tabs).toHaveAttribute("data-more-end", "", { timeout: LOAD });
    await tabs.evaluate((el) => el.scrollTo(el.scrollWidth, 0));
    await expect(tabs).not.toHaveAttribute("data-more-end", "");
  }
});

// The app's own stylesheet on the markup its components write.
test("checkboxes, radio buttons, weekdays and file buttons: at the edge, in one row, as high as their neighbours", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.goto("/");
  await expect(page.locator("body")).toBeVisible();
  const found = await page.evaluate(() => {
    const box = document.createElement("div");
    box.style.width = "316px";
    box.innerHTML = `
      <label class="checkbox-label"><input type="checkbox"><span>SLA</span></label>
      <label class="checkbox-label"><input type="radio"><span>SLA</span></label>
      <div class="sla-days">${["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((day) => `<label class="sla-day"><input type="checkbox"><span>${day}</span></label>`).join("")}</div>
      <div class="ws-buttons"><label class="button compact">Datei …<input type="file" hidden></label><a class="button compact" href="#x">Link</a></div>`;
    document.body.prepend(box);
    const rect = (el: Element) => el.getBoundingClientRect();
    const all = (selector: string) => [...box.querySelectorAll(selector)].map(rect);
    return {
      edges: all(".checkbox-label input").map(({ left }) => left - rect(box).left),
      days: all(".sla-day").map(({ top, width, height }) => ({ top, width, height })),
      buttons: all(".ws-buttons > *").map(({ top, height }) => ({ top, height })),
    };
  });
  expect(found.edges).toEqual([0, 0]);
  expect(found.buttons[0]).toEqual(found.buttons[1]);
  if (info.project.name !== "mobile") return;
  expect(new Set(found.days.map((day) => day.top)).size).toBe(1);
  for (const day of found.days) {
    expect(day.width).toBeGreaterThanOrEqual(44);
    expect(day.height).toBeGreaterThanOrEqual(44);
  }
});
