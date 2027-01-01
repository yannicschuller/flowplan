import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";

// #773: states that were only an aria-label on a span (which screen readers
// skip) reach them now – the unread dot as text in the row's name, a
// security event's severity in words on a role="img" dot.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const database = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR || join(process.cwd(), "data"), "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};

test("the inbox announces unread notifications", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await page.request.post("/api/command", { headers: { origin }, data: { action: "notification.read" } });
  const tag = `${info.project.name}${Date.now()}`;
  const db = database();
  db.prepare("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)").run(randomUUID(), boot.user.id, `Neu ${tag}`);
  db.prepare("INSERT INTO notifications(id,user_id,body,read_at) VALUES(?,?,?,?)").run(randomUUID(), boot.user.id, `Alt ${tag}`, Date.now());
  db.close();
  await page.goto("/#inbox");
  const inbox = page.locator(".inbox");
  const unread = inbox.locator(".notification-item").filter({ hasText: `Neu ${tag}` });
  const read = inbox.locator(".notification-item").filter({ hasText: `Alt ${tag}` });
  await expect(unread).toHaveClass(/unread/);
  // The row's button carries the word; the dot itself is hidden.
  await expect(unread.getByRole("button", { name: new RegExp(`^Ungelesen.*Neu ${tag}`) })).toBeVisible();
  await expect(unread.locator(".inbox-dot")).toHaveAttribute("aria-hidden", "true");
  await expect(read.getByRole("button", { name: new RegExp(`Alt ${tag}`) }).first()).toBeVisible();
  await expect(read.getByRole("button", { name: /^Ungelesen/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("security events name their severity", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The table on the desktop");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const d = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `severity:${uid}`, "Sina Sicher", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  const insert = d.prepare("INSERT INTO security_events(at,kind,severity,actor_id,subject) VALUES(?,?,?,?,?)");
  insert.run(Date.now() - 1000, "login.failure", "warn", null, `s4d-${uid}`);
  insert.run(Date.now() - 2000, "login.success", "info", uid, "");
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
  await page.goto("/#settings/instance/threats/events");
  const row = page.locator("tr", { hasText: `s4d-${uid}` }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  // Translated words, not the stored code.
  await expect(row.getByRole("img", { name: "Warnung" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Info" }).first()).toBeVisible();
  await expect(page.getByRole("img", { name: "warn", exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// "Ältere laden" used to put the older events in the place of the newest.
test("older security events are added to the newest ones", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The table on the desktop");
  const d = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `older:${uid}`, "Olga Ordnung", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  const insert = d.prepare("INSERT INTO security_events(at,kind,severity,actor_id,subject) VALUES(?,?,?,?,?)");
  for (let i = 220; i > 0; i--) insert.run(Date.now() - i * 1000, "login.success", "info", uid, "");
  insert.run(Date.now(), "login.failure", "warn", null, `newest-${uid}`);
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.goto("/#settings/instance/threats/events");
  const table = page.getByRole("table", { name: "Sicherheitsereignisse", exact: true });
  const newest = table.locator("tr", { hasText: `newest-${uid}` });
  await expect(newest).toHaveCount(1, { timeout: 20_000 });
  const before = await table.locator("tbody tr").count();
  await page.getByRole("button", { name: "Ältere laden", exact: true }).click();
  await expect.poll(() => table.locator("tbody tr").count()).toBeGreaterThan(before);
  await expect(newest).toHaveCount(1);
});
