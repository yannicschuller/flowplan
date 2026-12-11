import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Administration → Überwachung → Server (#1054): "Was den nativen Speicher
// hat wachsen lassen" – the background work that grew a process's native
// memory most in the last day (lib/native-memory.ts, kept in memory). The
// test server's own work decides whether there are rows: the section
// shows either its table, with growth and "Nach 1 Minute", or the
// sentence that no task grew it noticeably.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

const db = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};
async function signIn(page: Page) {
  const d = db();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `native-growth:${uid}`, "Ada Admin", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
}
test.beforeEach(() => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
});

test("server details: what grew native memory, as a table or the empty sentence", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await page.goto(`${origin}/#settings/instance/monitoring/server`);
  const card = page.getByRole("region", { name: "Server", exact: true });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("heading", { name: "Was den nativen Speicher hat wachsen lassen" })).toBeVisible();
  const table = card.locator('table[aria-label="Was den nativen Speicher hat wachsen lassen"]');
  const empty = card.getByText("In den letzten 24 Stunden hat keine Aufgabe den nativen Speicher merklich wachsen lassen.");
  await expect(table.or(empty)).toBeVisible();
  if (await table.isVisible()) {
    const first = table.locator("tbody tr").first();
    await expect(first).toContainText(/\+\d[\d.,]*\s?MB/);
    // A fixed code of the work, never a file name.
    await expect(first.locator("code.mon-route")).toHaveText(/^(job|duty|thread)\.[a-z0-9.-]+$/);
  }
  await expect(card.getByText(/„Nach 1 Minute“: was davon eine Minute später noch belegt war/)).toBeVisible();
});
