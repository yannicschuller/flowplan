import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
// Shared by the specs of the setup wizards (sso-wizard, backup-target-wizard,
// domain-wizard): an administrator's session written straight into the test
// server's database (as instance-backup.spec.ts does – the demo account is
// no administrator and may not add domains), and screenshots on request:
// SETUP_WIZARD_SHOTS=<folder> takes before/after pictures at 1440×900 and
// 390×844, light and dark.
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { JsonValue } from "../../modules/shared/json-value";

export const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
export const shots = process.env.SETUP_WIZARD_SHOTS || "";

export type Device = { id: string; width: number; height: number };
export async function adminContext(browser: Browser, label: string, device: Device = { id: "desktop", width: 1440, height: 900 }, colorScheme: "light" | "dark" = "light"): Promise<{ context: BrowserContext; page: Page; command: (data: Record<string, JsonValue | undefined>) => Promise<Record<string, JsonValue | undefined>> }> {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `${label}:${uid}`, `Admin ${label}`, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 3_600_000);
  db.close();
  const phone = device.width < 600;
  const context = await browser.newContext({
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    viewport: { width: device.width, height: device.height },
    isMobile: phone,
    hasTouch: phone,
    colorScheme,
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await context.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
  const page = await context.newPage();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return z.record(z.string(), parsedJson.optional()).parse(await r.json());
  };
  return { context, page, command };
}

export const devices: Device[] = [
  { id: "desktop", width: 1440, height: 900 },
  { id: "phone", width: 390, height: 844 },
];
export async function shot(page: Page, name: string) {
  if (!shots) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${shots}/${name}.png` });
}
