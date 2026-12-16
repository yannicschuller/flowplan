import { z } from "zod";
import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

// #745: picking "Entfernen" for a member and cancelling the question puts
// the role select back on the member's role – the styled Select used to keep
// showing "Entfernen" until the next change or a reload.
test("cancelling a member's removal shows their role again", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const name = `Rolle ${info.project.name} ${Date.now()}`;
  const uid = randomUUID();
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `role:${uid}`, name, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')").run(boot.workspace.id, uid);
  const commands: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/command") && r.method() === "POST" && (r.postData() || "").includes("member.role")) commands.push(r.postData() || "");
  });
  try {
    await page.goto("/#settings/members");
    const role = page.getByLabel(`Rolle für ${name}`);
    await expect(role).toHaveValue("editor", { timeout: 30_000 });
    const shown = page.locator(".fp-select", { has: role }).locator(".fp-select-value");
    await expect(shown).toHaveText("Bearbeiten");
    await role.selectOption("remove");
    const ask = page.getByRole("alertdialog", { name: new RegExp(`${name} aus dem Arbeitsbereich entfernen\\?`) });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(ask).toHaveCount(0);
    // At once, not only after the Select's grace period for its owner.
    await expect(shown).toHaveText("Bearbeiten", { timeout: 1000 });
    await expect(role).toHaveValue("editor");
    await page.waitForTimeout(3000);
    await expect(shown).toHaveText("Bearbeiten");
    // Nothing was sent: the reset is not taken for a choice.
    expect(commands).toEqual([]);
    expect(db.prepare("SELECT role FROM members WHERE workspace_id=? AND user_id=?").get(boot.workspace.id, uid)).toEqual({ role: "editor" });
    // A real change still goes through.
    await role.selectOption("viewer");
    await expect.poll(() => z.looseObject({ role: z.string() }).parse(db.prepare("SELECT role FROM members WHERE workspace_id=? AND user_id=?").get(boot.workspace.id, uid)).role).toBe("viewer");
    await expect(shown).toHaveText("Ansehen");
    expect(errors).toEqual([]);
  } finally {
    db.prepare("DELETE FROM members WHERE user_id=?").run(uid);
    db.prepare("DELETE FROM users WHERE id=?").run(uid);
    db.close();
  }
});
