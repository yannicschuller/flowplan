import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Administration → Benutzer: an action for several accounts counts on its
// button, goes on after an account that fails and names it, and loads the
// app again at the end instead of waiting for it after each account.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

async function seed(page: Page, stamp: string) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  const token = randomBytes(32).toString("hex"),
    people: { id: string; name: string }[] = [];
  const now = Date.now();
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    const person = (name: string) => {
      const id = randomUUID();
      db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(id, `local:${id}`, name, `${id.slice(0, 8)}@example.test`, now);
      return id;
    };
    const admin = person(`Admin Viele ${randomUUID().slice(0, 6)}`);
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), admin, JSON.stringify(["flowplan-admins"]), now + 600_000);
    for (const name of ["Ada", "Ben", "Cem", "Dora"]) people.push({ id: person(`${name} ${stamp}`), name: `${name} ${stamp}` });
  } finally {
    db.close();
  }
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return people;
}

test("blocking several accounts: a count, no wait for the app in between, and the one that failed is named", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(120_000);
  const context = await browser.newContext({ locale: "de-DE" });
  try {
    const page = await context.newPage();
    const stamp = Date.now().toString(36);
    const people = await seed(page, stamp);
    await page.goto(`${origin}/#settings/instance/users`);
    await page.getByRole("searchbox", { name: "Benutzer suchen" }).fill(stamp);
    const table = page.locator(".admin-user-table");
    await expect(table.locator("tbody tr")).toHaveCount(people.length, { timeout: 30_000 });
    await table.getByRole("checkbox", { name: "Alle angezeigten auswählen" }).check();

    // The second account is refused, the last one waits.
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    const sent: string[] = [];
    await page.route("**/api/command", async (route) => {
      const body = route.request().postDataJSON() as { action?: string; userId?: string } | null;
      if (body?.action !== "admin.user") return route.continue();
      sent.push(body.userId!);
      if (sent.length === 2) return route.fulfill({ status: 409, json: { error: "Dieses Konto bleibt." } });
      await new Promise((done) => setTimeout(done, 250));
      if (sent.length === people.length) await held;
      await route.continue();
    });
    // The app's own reload waits too, and the run does not wait for it. (That
    // one is asked for proves nothing: a blocked account is a change of the
    // people, which the live signal tells every tab.)
    let reloads = 0;
    await page.route("**/api/bootstrap*", async (route) => {
      reloads++;
      await held;
      await route.continue().catch(() => {});
    });

    const bar = page.getByRole("region", { name: "Aktionen für die Auswahl" });
    await bar.getByRole("button", { name: "Sperren", exact: true }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Sperren", exact: true }).click();
    await expect(bar.getByRole("button", { name: "3 von 4" })).toBeVisible({ timeout: 15_000 });
    await expect(bar.getByRole("button", { name: "3 von 4" })).toBeDisabled();
    await expect(bar.getByRole("status"), "said to screen readers as well").toHaveText(/^\d von 4$/);
    release();

    const refused = people.find((p) => p.id === sent[1])!;
    await expect(page.locator(".toast")).toContainText(`3 von 4 Konten erledigt. Nicht geklappt hat es bei: ${refused.name}. Dieses Konto bleibt.`);
    // It stays selected, the others are blocked.
    await expect(bar).toContainText("1 ausgewählt");
    await expect(table.getByRole("checkbox", { name: `${refused.name} auswählen` })).toBeChecked();
    await expect.poll(() => reloads).toBeGreaterThan(0);
    expect(new Set(sent).size).toBe(people.length);
  } finally {
    await context.close();
  }
});
