import { test, expect } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Pages without an account, for screen readers and voice control (#2024):
// the times of a poll and the password fields have names of their own.
test("an invitation's poll: every vote says its time, a new answer clears the old message", async ({ page }) => {
  const poll = [
    { id: "a", startsAt: Date.UTC(2027, 2, 1, 9), vote: null as string | null },
    { id: "b", startsAt: Date.UTC(2027, 2, 2, 13), vote: null as string | null },
  ];
  await page.route("**/api/meet/invite?*", (route) => route.fulfill({ json: { title: "Planung", agenda: "", organizer: "Ida", startsAt: poll[0].startsAt, timeZone: "Europe/Berlin", duration: 30, status: "poll", response: null, poll, join: null } }));
  let works = false;
  await page.route("**/api/meet/vote", (route) => {
    if (!works) return route.fulfill({ status: 500, json: { error: "Das ging nicht." } });
    const { votes } = route.request().postDataJSON() as { votes: Record<string, string> };
    return route.fulfill({ json: { poll: poll.map((slot) => ({ ...slot, vote: votes[slot.id] ?? slot.vote })) } });
  });
  await page.goto("/meet/r/controls");
  const row = page.getByRole("row").nth(1);
  const time = await row.getByRole("rowheader").innerText();
  const vote = page.getByRole("combobox", { name: `Deine Stimme: ${time}`, exact: true });
  await expect(page.getByRole("combobox")).toHaveCount(2);
  await vote.selectOption("yes");
  await expect(page.getByRole("alert").filter({ hasText: "Das ging nicht." })).toBeVisible();
  works = true;
  await vote.selectOption("maybe");
  await expect(page.getByRole("status")).toHaveText("Deine Stimme ist gespeichert.");
  await expect(page.getByRole("alert").filter({ hasText: "Das ging nicht." })).toHaveCount(0);
});

// The token of a reset link that still works: the form shows only behind one.
function resetToken() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  const uid = randomUUID(),
    email = `${uid}@example.test`,
    token = randomBytes(24).toString("hex");
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Rita Reset", email, Date.now());
    db.prepare("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,'',0,1,0,?)").run(uid, email, Date.now());
    db.prepare("INSERT INTO auth_tokens(id,user_id,kind,expires) VALUES(?,?,'reset',?)").run(createHash("sha256").update(token).digest("hex"), uid, Date.now() + 600_000);
  } finally {
    db.close();
  }
  return token;
}

test("a password field is called by its label, the hint describes it", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  await page.goto(`/reset?token=${resetToken()}`);
  const field = page.locator("input[name=password]");
  await expect(field).toHaveAccessibleName("Neues Passwort");
  await expect(field).toHaveAccessibleDescription("Mindestens 10 Zeichen.");
  await expect(page.locator("input[name=repeat]")).toHaveAccessibleName("Passwort wiederholen");
  await expect(page.getByRole("button", { name: "Zeichen anzeigen" })).toHaveCount(2);
});
