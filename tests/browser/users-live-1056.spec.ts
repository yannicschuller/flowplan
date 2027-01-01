import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Administration → Benutzer (#1056): the filters "Live", "Heute aktiv" and
// "Aktiv (30 Tage)" instead of "Gerade da", DAU / WAU / MAU in the header,
// and a green dot only for whoever is live – someone with Flowplan open
// but idle shows the time without a coloured dot.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const database = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
// A signed-in administrator, and two people: one live, one open but idle
// for nine minutes. Returns when each was last active.
async function seed(page: Page, stamp: string) {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  const now = Date.now();
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, `Admin Live ${stamp}`, `${uid.slice(0, 8)}@example.test`, now);
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), uid, JSON.stringify(["flowplan-admins"]), now + 600000);
    const person = (name: string, openAt: number, activeAt: number) => {
      const id = randomUUID();
      db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at,last_open_at,last_active_at) VALUES(?,?,?,?,1,?,?,?)").run(id, `local:${id}`, name, `${id.slice(0, 8)}@example.test`, now, openAt, activeAt);
    };
    person(`Lina Live ${stamp}`, now, now - 5_000);
    person(`Ida Idle ${stamp}`, now, now - 9 * 60_000);
  } finally {
    db.close();
  }
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return { lina: now - 5_000, ida: now - 9 * 60_000 };
}

test("users: Live, Heute aktiv and Aktiv (30 Tage), DAU / WAU / MAU, a green dot only when live", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(120_000);
  const context = await browser.newContext({ locale: "de-DE" });
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    const stamp = Date.now().toString(36);
    const activeAt = await seed(page, stamp);
    await page.goto(`${origin}/#settings/instance/users`);
    const filters = page.locator(".admin-user-filters");
    await expect(filters).toBeVisible({ timeout: 30_000 });
    for (const name of [/^Live\s*\d+$/, /^Heute aktiv\s*\d+$/, /^Aktiv \(30 Tage\)\s*\d+$/, /^Inaktiv\s*\d+$/, /^Deaktiviert\s*\d+$/, /^Admins\s*\d+$/, /^E-Mail unbestätigt\s*\d+$/])
      await expect(filters.getByRole("button", { name })).toBeVisible();
    await expect(filters).not.toContainText("Gerade da");
    // A mouse hardly scrolls a row sideways: every filter is in sight (#2060).
    expect(await filters.evaluate((row) => row.scrollWidth - row.clientWidth)).toBeLessThanOrEqual(1);
    const status = page.locator(".admin-status-badges");
    await expect(status).toContainText(/DAU \d+ · WAU \d+ · MAU \d+/);
    await expect(status.getByText(/DAU/)).toHaveAttribute("title", /24 Std\. \/ 7 \/ 30 Tagen/);
    await expect(status).toContainText(/\d+ live/);
    await expect(status).not.toContainText("gerade da");

    const search = page.getByRole("searchbox", { name: "Benutzer suchen" });
    await search.fill(stamp);
    const row = (name: string) => page.locator(".admin-users tbody tr").filter({ hasText: name });
    // Live: the green dot. Idle: only the time, no coloured dot.
    await expect(row(`Lina Live ${stamp}`).locator(".presence")).toHaveClass(/presence-active/);
    await expect(row(`Lina Live ${stamp}`).locator(".presence")).toContainText("Jetzt aktiv");
    const idle = row(`Ida Idle ${stamp}`).locator(".presence");
    await expect(idle).toContainText(/vor (9|10) Min/);
    await expect(idle).not.toHaveClass(/presence-active/);
    const dot = await idle.locator("i").evaluate((i) => getComputedStyle(i).backgroundColor);
    expect(dot).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);

    // Live keeps only Lina; Heute aktiv both – "today" is since midnight in
    // the browser's time zone, so in the first minutes after midnight Ida
    // (and for five seconds Lina) were last active yesterday.
    await filters.getByRole("button", { name: /^Live/ }).click();
    await expect(row(`Lina Live ${stamp}`)).toBeVisible();
    await expect(row(`Ida Idle ${stamp}`)).toHaveCount(0);
    const midnight = await page.evaluate(() => new Date().setHours(0, 0, 0, 0));
    await filters.getByRole("button", { name: /^Heute aktiv/ }).click();
    await expect(filters.getByRole("button", { name: /^Heute aktiv/ })).toHaveAttribute("aria-pressed", "true");
    for (const [name, at] of [[`Lina Live ${stamp}`, activeAt.lina], [`Ida Idle ${stamp}`, activeAt.ida]] as const)
      if (at >= midnight) await expect(row(name)).toBeVisible();
      else await expect(row(name)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
