import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #1390: the overview at the top of Speicher & Sicherung, the kept backups
// with "Prüfen", and the confirmation of "Wiederherstellen" (which stays
// locked until the instance's name or WIEDERHERSTELLEN is typed; nothing
// is staged here).
test("admins see the backup overview, verify a kept backup and get a typed confirmation for a restore", async ({ browser }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(testInfo.project.name !== "desktop", "Backups are instance-wide.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `backup-list-admin:${uid}`, "Backup List Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    JSON.stringify(["flowplan-admins"]),
    Date.now() + 300000,
  );
  db.close();
  const context = await browser.newContext();
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const admin = await context.newPage();
  try {
    await admin.goto(`${origin}/#settings/instance/storage`);
    const overview = admin.getByRole("region", { name: "Überblick" });
    await expect(overview).toContainText("Ziel");
    await expect(overview).toContainText("Nicht enthalten");
    await expect(overview).toContainText("secrets.key");
    // A backup to list: "Jetzt sichern" in the settings below.
    await admin.getByRole("button", { name: "Jetzt sichern" }).click();
    const list = admin.getByRole("region", { name: "Vorhandene Sicherungen" });
    const verify = list.getByRole("button", { name: /^flowplan-.* prüfen$/ }).first();
    await expect(verify).toBeVisible({ timeout: 30_000 });
    await verify.click();
    await expect(list.getByRole("status").filter({ hasText: "Sicherung in Ordnung" })).toBeVisible({ timeout: 30_000 });
    // The restore asks for the typed confirmation first.
    await list.getByRole("button", { name: /^flowplan-.* wiederherstellen$/ }).first().click();
    const dialog = admin.getByRole("dialog", { name: "Sicherung wiederherstellen?" });
    await expect(dialog).toContainText("geht verloren");
    await expect(dialog).toContainText("nächsten Neustart");
    const confirm = dialog.getByRole("button", { name: "Wiederherstellen" });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("textbox").fill("falsch");
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(dialog).toBeHidden();
  } finally {
    await context.close();
  }
});
