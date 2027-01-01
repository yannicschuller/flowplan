import { test, expect, type Locator } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #2081: words that are longer in other languages than in German and English
// were cut off: the severity of an incident in the inbox on a phone, and
// "Jemandem direkt schreiben" at the end of the sidebar's chat list.
test("in Russian and Polish the inbox's severity and the chat list's last row are whole", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(150_000);
  const phone = info.project.name !== "desktop";
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `long-words:${uid}`, "Lena Lang", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  db.prepare("INSERT INTO notifications(id,user_id,body,kind,link,created_at,subtype,severity,params) VALUES(?,?,?,?,?,?,?,?,?)").run(
    randomUUID(),
    uid,
    "Sicherheitsvorfall: Abtasten von Adressen und IDs.",
    "incident",
    `#settings/instance/threats/incident/${randomUUID()}`,
    now,
    "incident",
    "warn",
    JSON.stringify({ rule: "probing", detail: "60 × 404" }),
  );
  db.close();
  const context = await browser.newContext({
    ...(phone ? { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } }),
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: Record<string, unknown>) => {
    const answer = await context.request.post(`${origin}/api/command`, { headers: { origin }, data });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  };
  const cut = (label: Locator) => label.evaluate((el) => el.scrollWidth - el.clientWidth);
  try {
    const { id: workspaceId } = await command({ action: "workspace.create", name: "Lange Wörter" });
    await command({ action: "workspace.modules", workspaceId, turnOn: ["chat"] });
    const page = await context.newPage();
    for (const [language, warning, write] of [
      ["ru", "Предупреждение", "Написать кому-то напрямую"],
      ["pl", "Ostrzeżenie", "Napisz do kogoś bezpośrednio"],
    ]) {
      await command({ action: "profile.language", language });
      await page.goto("about:blank");
      if (phone) {
        await page.goto(`${origin}/#inbox`);
        const severity = page.locator(".inbox-severity").first();
        await expect(severity).toHaveText(warning, { timeout: 60_000 });
        expect(await cut(severity), warning).toBeLessThanOrEqual(0);
        // Inside its line, which cuts off what sticks out, and the time still there.
        const line = (await page.locator(".inbox-detail").first().boundingBox())!,
          box = (await severity.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(line.x + line.width + 0.5);
        await expect(page.locator(".inbox .notification-row time").first()).toBeInViewport({ ratio: 1 });
      } else {
        await page.goto(`${origin}/#chat`);
        await expect(page.locator(".chat-overview")).toBeVisible({ timeout: 60_000 });
        await page.locator("aside.sidebar").getByRole("tab").nth(-1).waitFor();
        const label = page.locator(".chat-nav-add > span");
        if (!(await label.isVisible())) await page.locator("aside.sidebar").getByRole("tab", { name: language === "ru" ? /^Чат/ : /^Czat/ }).click();
        await expect(label).toHaveText(write);
        expect(await cut(label), write).toBeLessThanOrEqual(0);
      }
    }
  } finally {
    await context.close();
  }
});
