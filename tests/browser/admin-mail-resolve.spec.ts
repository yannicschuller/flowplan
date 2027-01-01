import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Administration → E-Mail → Aufgegebene E-Mails (#1208, #2099): the button of
// one e-mail says what it does ("Als erledigt markieren"), "Erledigt" is only
// the name of the history it goes to.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const open = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
async function signInAdmin(page: Page) {
  const db = open();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `mail-admin:${uid}`, "Mail Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

test("a given-up e-mail is marked as resolved and moves to the history", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  await signInAdmin(page);
  const ids = [randomUUID(), randomUUID()];
  const db = open();
  try {
    const give = db.prepare("INSERT INTO mail_queue(id,recipient,subject,text,html,attempts,next_at,error,failed_at) VALUES(?,?,?,?,?,?,?,?,?)");
    for (const [i, to] of ["lena.meyer@example.org", "tom@example.org"].entries()) give.run(ids[i], to, "Einladung", "Text", "<p>Text</p>", 8, Date.now(), "connect ECONNREFUSED 10.0.0.25:587", Date.now() - i * 60_000);
    await page.goto("/#settings/instance/mail");
    const list = page.getByRole("table", { name: "Offene aufgegebene E-Mails" });
    await expect(list).toBeVisible({ timeout: 30_000 });
    const row = list.getByRole("row").filter({ hasText: "le•••@example.org" });
    // No button is called by the state.
    await expect(row.getByRole("button", { name: /^Erledigt/ })).toHaveCount(0);
    const mark = row.getByRole("button", { name: "Als erledigt markieren: le•••@example.org", exact: true });
    await expect(mark).toHaveText("Als erledigt markieren");
    await mark.click();
    await expect(row).toHaveCount(0);
    await expect(list.getByRole("row").filter({ hasText: "t•••@example.org" })).toBeVisible();
    await page.locator("#given-up summary", { hasText: /^Erledigt \(\d+\)$/ }).click();
    await expect(page.getByRole("table", { name: "Erledigte aufgegebene E-Mails" }).getByRole("row").filter({ hasText: "le•••@example.org" })).toContainText("Mail Admin");
  } finally {
    for (const id of ids) db.prepare("DELETE FROM mail_queue WHERE id=?").run(id);
    db.close();
  }
});
