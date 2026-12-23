import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #1651: what is written on the start page's scratchpad shows up on the
// person's other open devices at once, not with the next timed refresh.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("#1651: the scratchpad follows on another device, both ways", async ({ page, browser }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    tokens = [0, 1].map(() => randomBytes(32).toString("hex"));
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `home1651:${uid}`, `Nora Notiz ${uid.slice(0, 6)}`, `${uid}@example.test`, Date.now());
  for (const token of tokens)
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  const cookie = (value: string) => [{ name: "flowplan_session", value, url: origin, httpOnly: true, sameSite: "Lax" as const }];
  await page.context().addCookies(cookie(tokens[0]));
  // The first visit makes the person's workspace.
  await page.goto("/#home");
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 30_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const saved = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "home.save", workspaceId: boot.workspace.id, scope: "workspace", layout: { ...boot.home.layout, widgets: [{ id: "pad", kind: "notes", size: "m", config: { text: "" } }] } },
  });
  expect(saved.ok(), await saved.text()).toBe(true);

  const other = await browser.newContext({ locale: "de-DE" });
  await other.addCookies(cookie(tokens[1]));
  const second = await other.newPage();
  second.on("pageerror", (e) => errors.push(e.message));
  const live = (p: typeof page) => p.waitForRequest((r) => r.url().includes("/api/live"), { timeout: 30_000 });
  await Promise.all([live(page), page.reload()]);
  await Promise.all([live(second), second.goto(`${origin}/#home`)]);
  const here = page.locator("textarea.home-notes"),
    there = second.locator("textarea.home-notes");
  await expect(here).toBeVisible({ timeout: 30_000 });
  await expect(there).toBeVisible({ timeout: 30_000 });

  // Well below the timed refresh (60 s) and the start page's own one.
  await here.fill("Kopiert am Computer");
  await expect(there).toHaveValue("Kopiert am Computer", { timeout: 15_000 });
  await there.fill("Kopiert am Handy");
  await expect(here).toHaveValue("Kopiert am Handy", { timeout: 15_000 });
  await expect(there).toHaveValue("Kopiert am Handy");
  await other.close();
  expect(errors).toEqual([]);
});
