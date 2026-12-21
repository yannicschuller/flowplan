import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Tabs inside long settings sections (modules/settings/ui/settings-tabs.tsx,
// modules/settings/settings-tabs.ts).
//
// Test plan
//   1. Administration → KI: three tabs, the first chosen; a click chooses a
//      tab and gives it its address; arrow keys, Home and End move the
//      choice and the focus; back goes to the tab before; only the chosen
//      tab's content is drawn.
//   2. An address of a card inside a tab (search, hints, docs) opens that
//      tab and shows the card: Speicher & Sicherung → restore,
//      Benachrichtigungen → push test, Darstellung & Sprache → line numbers.
//   3. Name & Version: five tabs, no list of "more instance settings".
//   4. Phone: the tab row scrolls sideways by itself, never the page; the
//      chosen tab is scrolled into the row.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function signIn(page: Page, groups: string[]) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `tabs:${uid}`, "Tabs Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 600000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

test.describe("tabs in long settings sections", () => {
  test.skip(() => !process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");

  test("Administration → KI: click, keys, addresses and back", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "Keyboard on the desktop project.");
    await signIn(page, ["flowplan-admins"]);
    await page.goto("/#settings/instance/ai");
    const tabs = page.getByRole("tablist", { name: "Bereiche der KI-Einstellungen" });
    await expect(tabs.getByRole("tab")).toHaveText(["Anbieter & Zugriff", "Kontingente & Preise", "Nutzung"], { timeout: LOAD });
    const provider = tabs.getByRole("tab", { name: "Anbieter & Zugriff" });
    const quotas = tabs.getByRole("tab", { name: "Kontingente & Preise" });
    const usage = tabs.getByRole("tab", { name: "Nutzung" });
    await expect(provider).toHaveAttribute("aria-selected", "true");
    const panel = page.getByRole("tabpanel", { name: "Anbieter & Zugriff" });
    await expect(panel.getByRole("region", { name: "Wer KI nutzen darf" })).toBeVisible({ timeout: LOAD });
    await expect(page.locator("#quota-limits")).toHaveCount(0);

    await quotas.click();
    await expect(page).toHaveURL(/#settings\/instance\/ai\/quotas-prices$/);
    await expect(quotas).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#quota-limits")).toBeVisible({ timeout: LOAD });
    await expect(page.getByRole("region", { name: "Preise für die Kostenschätzung" })).toBeVisible({ timeout: LOAD });
    await expect(page.locator("#ai-switch")).toHaveCount(0);

    await quotas.press("ArrowRight");
    await expect(usage).toBeFocused();
    await expect(usage).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/#settings\/instance\/ai\/usage$/);
    await expect(page.locator("#ai-statistics")).toBeVisible({ timeout: LOAD });
    await usage.press("ArrowRight");
    await expect(provider).toBeFocused();
    await provider.press("End");
    await expect(usage).toHaveAttribute("aria-selected", "true");
    await usage.press("Home");
    await expect(provider).toHaveAttribute("aria-selected", "true");
    // Only the chosen tab can be reached with Tab.
    await expect(tabs.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);

    // Every choice is a step: back goes through End and the arrow keys.
    await page.goBack();
    await expect(usage).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/#settings\/instance\/ai\/usage$/);
    await page.goBack();
    await expect(provider).toHaveAttribute("aria-selected", "true");
    await page.goBack();
    await expect(usage).toHaveAttribute("aria-selected", "true");
    await page.goBack();
    await expect(quotas).toHaveAttribute("aria-selected", "true");
  });

  test("an address of a card opens its tab", async ({ page }, info) => {
    // Wide screens show Benachrichtigungen and Darstellung & Sprache as one page without tabs (settings-tabs.tsx, "merge").
    const mobile = info.project.name === "mobile";
    await signIn(page, ["flowplan-admins"]);
    await page.goto("/#settings/instance/storage/restore");
    await expect(page.getByRole("tab", { name: "Umzug & Wiederherstellen" })).toHaveAttribute("aria-selected", "true", { timeout: LOAD });
    await expect(page.getByRole("region", { name: "Aus Sicherung wiederherstellen" })).toBeVisible({ timeout: LOAD });
    await expect(page.getByRole("region", { name: "Einstellungen der Sicherung" })).toHaveCount(0);
    // Two cards once named "Belegung": the picture is "Auf einen Blick".
    await page.getByRole("tab", { name: "Belegung" }).click();
    await expect(page.getByRole("region", { name: "Auf einen Blick" })).toBeVisible({ timeout: LOAD });
    await expect(page.getByRole("region", { name: "Belegung" })).toBeVisible({ timeout: LOAD });

    await page.goto("/#settings/notifications/push-test");
    if (mobile) await expect(page.getByRole("tab", { name: "Kanäle" })).toHaveAttribute("aria-selected", "true", { timeout: LOAD });
    else await expect(page.getByRole("tab", { name: "Kanäle" })).toHaveCount(0);
    await expect(page.locator("#push")).toBeVisible({ timeout: LOAD });
    if (mobile) await expect(page.locator("#kinds")).toHaveCount(0);

    await page.goto("/#settings/appearance/line-numbers");
    if (mobile) await expect(page.getByRole("tab", { name: "Editor" })).toHaveAttribute("aria-selected", "true", { timeout: LOAD });
    else await expect(page.getByRole("tab", { name: "Editor" })).toHaveCount(0);
    await expect(page.getByRole("switch", { name: "Zeilennummern standardmäßig anzeigen" })).toBeVisible();

    await page.goto("/#settings/instance/threats/setup");
    await expect(page.getByRole("tab", { name: "Sperren & Regeln" })).toHaveAttribute("aria-selected", "true", { timeout: LOAD });
    await expect(page.getByRole("region", { name: "Erkennung & Anbindung" })).toBeVisible({ timeout: LOAD });
  });

  test("Name & Version in seven tabs; on a phone the row scrolls, not the page", async ({ page }, info) => {
    await signIn(page, ["flowplan-admins"]);
    await page.goto("/#settings/instance/general");
    const tabs = page.getByRole("tablist", { name: "Bereiche der Instanz-Einstellungen" });
    await expect(tabs.getByRole("tab")).toHaveText(["Instanz", "Branding", "Funktionen", "Neue Konten", "Anrufe", "Mail", "Einstellungsdatei"], { timeout: LOAD });
    await expect(page.getByRole("region", { name: "Version" })).toBeVisible({ timeout: LOAD });
    await expect(page.getByText("Weitere Einstellungen der Instanz")).toHaveCount(0);
    await page.goto("/#settings/instance/general/settings-file");
    const last = tabs.getByRole("tab", { name: "Einstellungsdatei" });
    await expect(last).toHaveAttribute("aria-selected", "true", { timeout: LOAD });
    await expect(page.locator("#settings-file")).toBeVisible({ timeout: LOAD });
    if (info.project.name === "desktop") return;
    // The page itself never scrolls sideways; the chosen tab is in view.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const row = await tabs.boundingBox();
    await expect.poll(async () => {
      const box = await last.boundingBox();
      return !!box && !!row && box.x >= row.x - 1 && box.x + box.width <= row.x + row.width + 1;
    }).toBe(true);
  });
});
