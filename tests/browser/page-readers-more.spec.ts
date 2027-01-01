import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

// #756: "Gesehen von" lists the 20 latest readers and says how many more
// there are – the trigger counts all of them.
test("the readers list says how many it leaves out", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Leser ${info.project.name} ${Date.now()}`, kind: "document" },
  });
  const pageId = (await created.json()).id as string;
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const readers = Array.from({ length: 25 }, () => randomUUID());
  readers.forEach((uid, i) => {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `reader:${uid}`, `Leserin ${i + 1}`, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'viewer')").run(boot.workspace.id, uid);
    db.prepare("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)").run(uid, pageId, Date.now() - i * 60_000);
  });
  try {
    await page.goto(`/#page=${pageId}`);
    const trigger = page.locator(".readers-button");
    await expect(trigger).toHaveAttribute("aria-label", "Gesehen von 25", { timeout: 30_000 });
    await trigger.click();
    // A list to read, no menu; on phones its sheet says the title once.
    const menu = page.getByRole("dialog", { name: "Gesehen von 25", exact: true });
    await expect(menu.getByRole("listitem")).toHaveCount(20);
    await expect(menu.getByText("Gesehen von", { exact: true })).toBeVisible({ visible: info.project.name !== "mobile" });
    await expect(menu.getByTestId("readers-more")).toHaveText("5 weitere");
    // The newest first: the five oldest are the ones left out.
    await expect(menu).toContainText("Leserin 1");
    await expect(menu).not.toContainText("Leserin 21");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    // 20 or fewer: no such line.
    for (const uid of readers.slice(20)) db.prepare("DELETE FROM page_visits WHERE user_id=?").run(uid);
    await page.reload();
    await expect(trigger).toHaveAttribute("aria-label", "Gesehen von 20", { timeout: 30_000 });
    await trigger.click();
    await expect(page.getByRole("dialog", { name: "Gesehen von 20", exact: true }).getByRole("listitem")).toHaveCount(20);
    await expect(page.getByTestId("readers-more")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    for (const uid of readers) {
      db.prepare("DELETE FROM page_visits WHERE user_id=?").run(uid);
      db.prepare("DELETE FROM members WHERE user_id=?").run(uid);
      db.prepare("DELETE FROM users WHERE id=?").run(uid);
    }
    db.close();
  }
});
