import { z } from "zod";
import { test, expect, type Browser } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The hint on a newer release (modules/admin/update-check.ts, modules/settings/ui/
// admin/update-hint.tsx). The test server asks a local stand-in for
// GitHub's Releases API (scripts/e2e-server.mjs): this spec writes the
// release it answers with into <data dir>.release.json and reads the
// requests it got from <data dir>.release-requests.jsonl.
// UPDATE_HINT_SHOTS=<dir> also copies the screenshots there.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(browser: Browser, db: DatabaseSync, mobile: boolean, admin: boolean) {
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `update-${admin ? "admin" : "person"}:${uid}`, admin ? "Update Admin" : "Update Person", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(admin ? ["flowplan-admins"] : []), Date.now() + 600000);
  const context = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  return { uid, context, page: await context.newPage() };
}

test("instance administrators see a newer release, its security notes and can put it off", async ({ browser }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const data = process.env.FLOWPLAN_DATA_DIR!;
  const mobile = testInfo.project.name === "mobile";
  const db = new DatabaseSync(join(data, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const html = "https://github.com/yannicschuller/flowplan/releases/tag/v99.0.0";
  writeFileSync(
    `${data}.release.json`,
    JSON.stringify({
      tag_name: "v99.0.0",
      name: "v99.0.0",
      html_url: html,
      published_at: "2026-11-30T09:00:00Z",
      draft: false,
      prerelease: false,
      body: "### Security\n\n- Share links no longer reveal the workspace name ([#900](https://github.com/yannicschuller/flowplan/issues/900)).\n\n### New\n\n- Something new.",
    }),
  );
  // Asked afresh: whatever another spec's visit stored is forgotten.
  db.prepare("DELETE FROM instance_state WHERE key='updateCheck' OR key LIKE 'updateLater:%'").run();
  db.prepare("DELETE FROM instance_settings WHERE key='updateCheck'").run();
  rmSync(`${data}.release-requests.jsonl`, { force: true });
  const admin = await signIn(browser, db, mobile, true);
  const person = await signIn(browser, db, mobile, false);
  const shots = process.env.UPDATE_HINT_SHOTS;
  const shot = async (name: string) => {
    const path = testInfo.outputPath(`${name}.png`);
    await admin.page.locator(".update-hint").screenshot({ path });
    if (shots) {
      mkdirSync(shots, { recursive: true });
      copyFileSync(path, join(shots, `${name}.png`));
    }
  };
  try {
    const page = admin.page;
    const { build, installMethod } = await (await page.request.get(`${origin}/api/admin`)).json();
    // The command fits the way the test server runs (modules/admin/update-howto.ts):
    // Docker Compose in a container, none without one.
    const { updateHowTo } = await import("../../modules/admin/update-howto");
    const command = updateHowTo(installMethod).command;
    await page.goto(`${origin}/#settings/instance`);
    const hint = page.locator(".update-hint");
    await expect(hint.getByRole("heading", { name: `K-Note 99.0.0 ist verfügbar (du hast ${build.version})` })).toBeVisible({ timeout: 15000 });
    await expect(hint.getByText("Sicherheitsupdate", { exact: true })).toBeVisible();
    await expect(hint.getByRole("listitem")).toHaveText(["Share links no longer reveal the workspace name (#900)."]);
    await expect(hint.getByRole("link", { name: "Versionshinweise" })).toHaveAttribute("href", html);
    await expect(hint.getByRole("link", { name: "So aktualisierst du" })).toHaveAttribute("href", "https://docs.flowplan.org/de/updates");
    if (command) await expect(hint.getByRole("textbox")).toHaveValue(command);
    else await expect(hint.getByRole("textbox")).toHaveCount(0);
    await shot(mobile ? "update-hint-phone" : "update-hint-light");
    if (!mobile) {
      await page.emulateMedia({ colorScheme: "dark" });
      // Colours fade over (transitions) before the picture.
      await page.waitForTimeout(400);
      await shot("update-hint-dark");
      await page.emulateMedia({ colorScheme: "light" });
    }
    // The request carried nothing about the instance.
    const requests = readFileSync(`${data}.release-requests.jsonl`, "utf8").trim().split("\n").map((l) => z.looseObject({ url: z.string(), headers: z.record(z.string(), z.string()) }).parse(JSON.parse(l)));
    expect(requests.length).toBe(1);
    expect(requests[0].url).toBe("/repos/yannicschuller/flowplan/releases/latest");
    expect(requests[0].headers["user-agent"]).toBe("Flowplan");
    expect(requests[0].headers.cookie).toBeUndefined();
    expect(JSON.stringify(requests[0])).not.toContain(build.version);
    expect(JSON.stringify(requests[0])).not.toContain(new URL(origin).port);
    // Name & Version shows it as well (without "Später").
    await page.goto(`${origin}/#settings/instance/general`);
    await expect(page.locator(".update-hint h3")).toHaveText(`K-Note 99.0.0 ist verfügbar (du hast ${build.version})`);
    await expect(page.locator(".update-hint").getByRole("button", { name: "Später" })).toHaveCount(0);
    // "Jetzt prüfen" beside the state, with the time of the last check.
    await expect(page.locator(".update-check-now").getByRole("button", { name: "Jetzt prüfen" })).toBeVisible();
    await expect(page.locator(".update-check-now")).toContainText(/Zuletzt geprüft: (gerade eben|vor \d+ Min\.)/);
    // "Später" hides this version on the overview, also after a reload.
    await page.goto(`${origin}/#settings/instance`);
    await hint.getByRole("button", { name: "Später" }).click();
    await expect(hint).toHaveCount(0);
    await expect.poll(() => db.prepare("SELECT value FROM instance_state WHERE key=?").get(`updateLater:${admin.uid}`)?.value).toBe("99.0.0");
    await page.reload();
    await expect(page.locator('[data-tile="version"]')).toBeVisible({ timeout: 15000 });
    await expect(hint).toHaveCount(0);
    // A person without the admin group sees no hint and gets no data.
    await person.page.goto(`${origin}/${mobile ? "#settings" : "#settings/overview"}`);
    await expect(person.page.locator(mobile ? ".sv-side-home a:visible" : ".sv-start-setup").first()).toBeVisible({ timeout: 15000 });
    await expect(person.page.locator(".update-hint")).toHaveCount(0);
    expect((await person.page.request.get(`${origin}/api/admin/summary`)).status()).toBe(403);
    expect((await person.page.request.get(`${origin}/api/admin`)).status()).toBe(403);
    // Still asked only once.
    expect(readFileSync(`${data}.release-requests.jsonl`, "utf8").trim().split("\n").length).toBe(1);
  } finally {
    await admin.context.close();
    await person.context.close();
    if (existsSync(`${data}.release.json`)) rmSync(`${data}.release.json`);
    db.prepare("DELETE FROM instance_state WHERE key='updateCheck' OR key LIKE 'updateLater:%'").run();
    db.prepare("DELETE FROM sessions WHERE user_id IN (?,?)").run(admin.uid, person.uid);
    db.prepare("UPDATE users SET disabled=1 WHERE id IN (?,?)").run(admin.uid, person.uid);
    db.close();
  }
});
