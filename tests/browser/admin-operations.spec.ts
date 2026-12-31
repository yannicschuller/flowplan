import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Creates an admin session directly in the test server's database. Refuses to
// run without an explicit data directory so real data is never touched.
test("admins see operations metrics and quotas block uploads beyond the limit", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(
    !process.env.FLOWPLAN_DATA_DIR,
    "FLOWPLAN_DATA_DIR of the test server is required.",
  );
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = new DatabaseSync(
    join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"),
  );
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(
    uid,
    `ops-admin:${uid}`,
    "Ops Admin",
    `${uid}@example.test`,
    Date.now(),
  );
  db.prepare(
    "INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)",
  ).run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    JSON.stringify(["flowplan-admins"]),
    Date.now() + 300000,
  );
  const adminContext = await browser.newContext(
    testInfo.project.name === "mobile"
      ? {
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        }
      : {},
  );
  await adminContext.addCookies([
    {
      name: "flowplan_session",
      value: token,
      url: origin,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const admin = await adminContext.newPage();
  try {
    await admin.goto(`${origin}/#settings/instance`);
    // The settings' start page at the instance (#532): its overview, and
    // every section of the instance in the sidebar.
    await expect(admin.getByRole("heading", { name: "Instanz auf einen Blick" })).toBeVisible();
    await expect(admin.locator('.sv-start-tile[data-tile="monitoring"]')).toBeVisible();
    // The instance's groups start folded (#744): "Betrieb" opens. (On
    // phones the list is a screen of its own.)
    if (testInfo.project.name === "mobile") await admin.goto(`${origin}/#settings`);
    const sidebar = admin.getByRole("navigation", { name: "Bereiche der Einstellungen" });
    await sidebar.getByRole("button", { name: "Betrieb", exact: true }).click();
    await expect(sidebar.getByRole("link", { name: /^Überwachung/ })).toBeVisible();
    await admin.goto(`${origin}/#settings/instance/general`);
    // The running version and commit (the test server runs from a checkout).
    const build = admin.locator(".admin-build");
    await expect(build).toContainText(/^v\d+\.\d+\.\d+/);
    await expect(build.getByRole("link")).toHaveAttribute("href", /github\.com\/yannicschuller\/flowplan\/commit\/[0-9a-f]{40}$/);
    await admin.screenshot({ path: `test-results/admin-verification/${testInfo.project.name}-version.png` });
    await admin.goto(`${origin}/#settings/instance/monitoring`);
    // The live dashboard in tabs: health of each part on the overview,
    // the charts under Nutzung, the queues under Betrieb.
    const health = admin.getByRole("region", { name: "Zustand" });
    // (The dev server may compile the dashboard on first use.)
    await expect(health).toContainText("Datenbank", { timeout: 20_000 });
    await expect(health).toContainText("Hintergrunddienste");
    await expect(admin.locator(".live-badge.live")).toBeVisible();
    const tabs = admin.getByRole("tablist", { name: "Bereiche der Überwachung" });
    await tabs.getByRole("tab", { name: "Betrieb" }).click();
    await expect(admin).toHaveURL(/#settings\/instance\/monitoring\/operations$/);
    await expect(admin.getByRole("region", { name: "Warteschlangen" })).toContainText("Suchindex", { timeout: 20_000 });
    // The alerts' test and check use the stored address: not while another one stands in the field.
    const alerts = admin.locator("form.mon-form").filter({ hasText: "Webhook-Adresse" });
    const address = alerts.getByLabel("Webhook-Adresse");
    const save = alerts.locator("button[type=submit]");
    const sendTest = alerts.getByRole("button", { name: "Test senden" });
    await address.fill("https://alt.example.test");
    await save.click();
    await expect(sendTest).toBeEnabled();
    await address.fill("https://neu.example.test/");
    await expect(sendTest).toBeDisabled();
    await expect(sendTest).toHaveAttribute("title", "Zuerst speichern.");
    await expect(alerts.getByRole("button", { name: "Jetzt prüfen" })).toBeDisabled();
    await address.fill("https://alt.example.test/");
    await expect(sendTest).toBeEnabled();
    await address.fill("");
    await save.click();
    await expect(sendTest).toHaveCount(0);
    // Arrow keys move between the tabs: left of Betrieb is Chat & Anrufe.
    await tabs.getByRole("tab", { name: "Betrieb" }).press("ArrowLeft");
    await expect(tabs.getByRole("tab", { name: "Chat & Anrufe" })).toBeFocused();
    await expect(tabs.getByRole("tab", { name: "Chat & Anrufe" })).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab", { name: "Nutzung" }).click();
    await expect(admin.getByRole("region", { name: "Anfragen & Fehler" })).toBeVisible({ timeout: 20_000 });
    await expect(admin.getByRole("region", { name: "Zustand" })).toHaveCount(0);
    await admin.screenshot({
      path: `test-results/admin-verification/${testInfo.project.name}-metrics.png`,
    });
    await admin.goto(`${origin}/#settings/instance/workspaces`);
    // Every account starts with a workspace of the same name (this admin's
    // too): the demo account's, found by its owner.
    await admin.getByRole("searchbox", { name: "Arbeitsbereiche suchen" }).fill(boot.user.email);
    const quota = admin.getByLabel(`Kontingent ${boot.workspace.name}`).first();
    await quota.fill("1");
    await quota.blur();
    await expect
      .poll(
        () =>
          (
            db
              .prepare("SELECT quota_mb FROM workspaces WHERE id=?")
              .get(boot.workspace.id) as { quota_mb: number | null }
          ).quota_mb,
      )
      .toBe(1);
    // The demo user's upload beyond the remaining quota is rejected.
    const p = await (
      await page.request.post("/api/command", {
        headers: { origin },
        data: {
          action: "page.create",
          workspaceId: boot.workspace.id,
          spaceId: boot.spaces[0].id,
          title: `Quote ${testInfo.project.name}`,
        },
      })
    ).json();
    const upload = await page.request.post("/api/upload", {
      headers: { origin },
      multipart: {
        pageId: p.id,
        file: {
          name: "big.bin",
          mimeType: "application/octet-stream",
          buffer: Buffer.alloc(2 * 1024 * 1024),
        },
      },
    });
    expect(upload.status()).toBe(413);
    expect(await upload.text()).toContain("Speicherkontingent");
    await quota.fill("");
    await quota.blur();
    await expect
      .poll(
        () =>
          (
            db
              .prepare("SELECT quota_mb FROM workspaces WHERE id=?")
              .get(boot.workspace.id) as { quota_mb: number | null }
          ).quota_mb,
      )
      .toBeNull();
    await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.delete", pageId: p.id },
    });
  } finally {
    await adminContext.close();
    // The admin received a personal workspace on first visit; deactivate instead of deleting.
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(uid);
    db.prepare("UPDATE users SET disabled=1 WHERE id=?").run(uid);
    db.close();
  }
});
