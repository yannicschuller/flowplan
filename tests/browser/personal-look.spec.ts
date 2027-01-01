import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";

// #796: under Darstellung & Sprache each person chooses their own accent
// colour and background ("Eigene"), which replace the workspace's look just
// for them – rendered with the page (no flash after a reload); another
// member keeps the workspace's look. A test server may sign every test in
// as the same person, so the test puts the defaults back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, unknown>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
const rootVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.personalLook", look: null } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.plainLook", plain: false } });
});

test("a personal accent and background replace the workspace's look for one person only", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  // Imported here, not at the top: see playwright.config.ts.
  const { derivePalette, backgroundPreset } = await import("../../lib/workspace-theme");
  await page.emulateMedia({ colorScheme: "light" });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id as string;
  await command(page, { action: "workspace.theme", workspaceId, theme: { accent: "#be123c", background: "sepia" } });
  const workspaceBlue = derivePalette("#be123c", "light", "sepia").blue;
  const ownBlue = derivePalette("#0e7490", "light", "cool").blue;

  // A second member of the workspace, signed in in a browser of their own.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Look Kollegin", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  const mobile = info.project.name === "mobile";
  const context = await browser.newContext({ viewport: page.viewportSize(), isMobile: mobile, hasTouch: mobile, colorScheme: "light" });
  try {
    await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
    await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
    const other = await context.newPage();

    try {
      await page.goto("/#settings/appearance");
      const choice = page.getByRole("radiogroup", { name: "Darstellung in Arbeitsbereichen" });
      await expect(choice.getByRole("radio", { name: "Arbeitsbereich" })).toBeChecked({ timeout: 30_000 });
      await expect.poll(() => rootVar(page, "--blue")).toBe(workspaceBlue);

      // "Eigene", then a swatch and a background: applied at once.
      await choice.getByText("Eigene").click();
      await expect(choice.getByRole("radio", { name: "Eigene" })).toBeChecked();
      const accents = page.getByRole("radiogroup", { name: "Akzentfarbe" });
      await accents.getByRole("radio", { name: "Cyan", exact: true }).click();
      // Choosing saves: the arrow keys only move the focus (#2024).
      await expect(accents.getByRole("radio", { name: "Cyan", exact: true })).toBeChecked();
      await page.keyboard.press("ArrowRight");
      await expect(accents.getByRole("radio", { name: "Türkis", exact: true })).toBeFocused();
      await expect(accents.getByRole("radio", { name: "Cyan", exact: true })).toBeChecked();
      await page.getByRole("radiogroup", { name: "Hintergrund" }).getByRole("radio", { name: "Kühl" }).click();
      await expect.poll(() => rootVar(page, "--blue")).toBe(ownBlue);
      await expect.poll(() => rootVar(page, "--bg")).toBe(backgroundPreset("cool").light.bg);
      await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).personalLook).toEqual({ accent: "#0e7490", background: "cool" });

      // A reload keeps it, rendered with the page itself.
      const html = await (await page.request.get("/")).text();
      expect(html).toContain(`--blue:${ownBlue}`);
      expect(html).not.toContain(`--blue:${workspaceBlue}`);
      await page.reload();
      await expect.poll(() => rootVar(page, "--blue")).toBe(ownBlue);
      await expect(page.getByRole("radiogroup", { name: "Darstellung in Arbeitsbereichen" }).getByRole("radio", { name: "Eigene" })).toBeChecked({ timeout: 30_000 });

      // The other member still sees the workspace's look.
      await other.goto(`${origin}/`);
      await expect(other.locator("style[data-workspace-theme]")).toHaveCount(1, { timeout: 30_000 });
      await expect.poll(() => rootVar(other, "--blue")).toBe(workspaceBlue);
      await expect.poll(() => rootVar(other, "--bg")).toBe(backgroundPreset("sepia").light.bg);

      // Back to the workspace's look: its colours again, the own ones kept.
      await page.getByRole("radiogroup", { name: "Darstellung in Arbeitsbereichen" }).getByText("Arbeitsbereich").click();
      await expect.poll(() => rootVar(page, "--blue")).toBe(workspaceBlue);
      expect((await (await page.request.get("/api/bootstrap")).json()).personalLook).toEqual({ accent: "#0e7490", background: "cool" });
    } finally {
      await command(page, { action: "workspace.theme", workspaceId, theme: null });
    }
  } finally {
    await context.close();
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(uid);
    db.prepare("DELETE FROM members WHERE workspace_id=? AND user_id=?").run(workspaceId, uid);
    db.close();
  }
});
