import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Administration → Überwachung in five tabs (modules/settings/ui/admin/monitoring.tsx):
// each tab has its own address and asks only for its own part of
// /api/admin/monitoring (?view=<tab>); the old addresses of single cards
// open their tab; the key figures lead to theirs; the tab row never makes
// the page scroll sideways on a phone.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signInAdmin(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `monitoring-tabs:${uid}`, "Tab Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  db.close();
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

test("tabs: own addresses, only their own data, old anchors and key figures lead to their tab", async ({ page }) => {
  await signInAdmin(page);
  const views: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname === "/api/admin/monitoring" && r.method() === "GET") views.push(url.searchParams.get("view") ?? "(whole)");
  });

  await page.goto(`${origin}/#settings/instance/monitoring`);
  const tabs = page.getByRole("tablist", { name: "Bereiche der Überwachung" });
  await expect(tabs.getByRole("tab")).toHaveText(["Übersicht", "Nutzung", "Fehler & Sicherheit", "Chat & Anrufe", "Betrieb"]);
  await expect(tabs.getByRole("tab", { name: "Übersicht" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Zustand", exact: true })).toContainText("Datenbank", { timeout: 30_000 });
  // The newest events (on a shared test server other specs' events may be newer than the start).
  await expect(page.getByRole("region", { name: "Neueste Ereignisse", exact: true }).locator(".mon-events > li").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Schnellzugriff", exact: true })).toBeVisible();
  // The overview asked for its own part only – never the whole dashboard.
  expect([...new Set(views)]).toEqual(["overview"]);
  // No sideways scroll of the page (phones: the tab row scrolls by itself).
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(1);

  // A key figure leads to its card in its tab.
  await page.locator(".mon-kpi", { hasText: "Fehler 24 Std." }).click();
  await expect(page).toHaveURL(/#settings\/instance\/monitoring\/errors$/);
  await expect(tabs.getByRole("tab", { name: "Fehler & Sicherheit" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#errors")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Abgewiesene Anfragen", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Ereignisse", exact: true })).toBeVisible();
  expect(views).toContain("security");
  expect(views).not.toContain("usage");

  // An old address of a card opens its tab and the card.
  views.length = 0;
  await page.goto(`${origin}/#settings/instance/monitoring/server`);
  await expect(tabs.getByRole("tab", { name: "Betrieb" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#server")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Warteschlangen", exact: true })).toBeVisible();
  await expect(page.locator("#metrics")).toBeAttached();
  await expect.poll(() => [...new Set(views)]).toEqual(["operations"]);
  expect(await overflow()).toBeLessThanOrEqual(1);

  // Keyboard: arrows move and open, Home goes to the first tab; back
  // returns to the tab before.
  await tabs.getByRole("tab", { name: "Betrieb" }).focus();
  await page.keyboard.press("Home");
  await expect(tabs.getByRole("tab", { name: "Übersicht" })).toBeFocused();
  await expect(page).toHaveURL(/#settings\/instance\/monitoring\/overview$/);
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "Nutzung" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Anfragen & Fehler", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Speicher", exact: true })).toBeVisible();
  await page.goBack();
  await expect(tabs.getByRole("tab", { name: "Übersicht" })).toHaveAttribute("aria-selected", "true");

  // Chat & Anrufe as before.
  await page.goto(`${origin}/#settings/instance/monitoring/chat-calls`);
  await expect(tabs.getByRole("tab", { name: "Chat & Anrufe" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#chat-calls")).toBeVisible({ timeout: 30_000 });
  expect(await overflow()).toBeLessThanOrEqual(1);
});
