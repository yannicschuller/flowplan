import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

test("admins download an instance backup and stage or cancel a restore", async ({
  browser,
}, testInfo) => {
  test.skip(
    !process.env.FLOWPLAN_DATA_DIR,
    "Needs the test server data directory.",
  );
  test.skip(testInfo.project.name !== "desktop", "Restores are instance-wide.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(
    join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"),
  );
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(
    uid,
    `backup-admin:${uid}`,
    "Backup Admin",
    `${uid}@example.test`,
    Date.now(),
  );
  db.prepare(
    "INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)",
  ).run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    JSON.stringify(["flowplan-admins"]),
    Date.now() + 300000,
  );
  db.close();
  const context = await browser.newContext({ acceptDownloads: true });
  await context.addCookies([
    {
      name: "flowplan_session",
      value: token,
      url: origin,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const admin = await context.newPage();
  try {
    await admin.goto(`${origin}/#settings/instance/storage`);
    // Download in "Gesamte Instanz" (tab "Sicherung"), restore in the danger
    // zone of the tab "Umzug & Wiederherstellen".
    const whole = admin.getByRole("region", { name: "Gesamte Instanz" });
    const section = admin.getByRole("region", { name: "Aus Sicherung wiederherstellen" });
    const downloading = admin.waitForEvent("download");
    await whole.getByRole("link", { name: "Herunterladen" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^flowplan-instanz-.*\.zip$/);
    const file = (await download.path())!;
    // The restore is in the tab "Umzug & Wiederherstellen".
    await admin.getByRole("tab", { name: "Umzug & Wiederherstellen" }).click();
    // The typed word comes before the upload: "Abbrechen" sends nothing.
    const uploads: string[] = [];
    admin.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/admin/instance-backup")) uploads.push(r.url());
    });
    await section.getByLabel("Instanzsicherung hochladen").setInputFiles(file);
    const ask = admin.getByRole("dialog", { name: "Sicherung wiederherstellen?" });
    await expect(ask).toContainText("ersetzt auch die Dateien");
    await expect(ask.getByRole("button", { name: "Wiederherstellen" })).toBeDisabled();
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(ask).toHaveCount(0);
    expect(uploads).toEqual([]);
    await section.getByLabel("Instanzsicherung hochladen").setInputFiles(file);
    // The instance's name when it has one.
    const [, name, word] = /: (.+)$|^Zur Bestätigung (\S+) eingeben$/.exec((await ask.locator("label").innerText()).trim())!;
    await ask.getByRole("textbox").fill(name ?? word);
    await ask.getByRole("button", { name: "Wiederherstellen" }).click();
    await expect(section).toContainText("Bereit zur Übernahme beim Neustart");
    await expect(ask).toHaveCount(0);
    await expect(section.getByRole("status")).toContainText("Sicherung vom");
    await section
      .getByRole("button", { name: "Wiederherstellung abbrechen" })
      .click();
    await expect(section.getByText("Sicherung auswählen")).toBeVisible();
    // The upload on its way can be cancelled: nothing is staged.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await admin.route("**/api/admin/instance-backup?*", async (route) => {
      await held;
      await route.abort().catch(() => {});
    });
    await section.getByLabel("Instanzsicherung hochladen").setInputFiles(file);
    await ask.getByRole("textbox").fill(name ?? word);
    await ask.getByRole("button", { name: "Wiederherstellen" }).click();
    await expect(section.getByRole("progressbar")).toBeVisible();
    await section.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(section.getByRole("progressbar")).toHaveCount(0);
    await expect(section.getByText("Sicherung auswählen")).toBeVisible();
    release();
  } finally {
    await context.close();
  }
});
