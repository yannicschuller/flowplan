import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// "Inhalt melden" (lib/content-reports.ts) end to end: a visitor without an
// account reports a published page from the link in its footer and gets
// the confirmation; an administrator sees the report under Einstellungen →
// Instanz → Meldungen, ends the publication – the public page is gone, the
// owner has the statement of reasons in the inbox, the report is closed
// and keeps no data of the notifier.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SHOTS_DIR || "test-results/content-reports";

const database = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};
function seedAdmin() {
  const d = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `reports:${uid}`, "Rita Admin", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  d.close();
  return token;
}
async function signIn(page: Page, token: string) {
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
}

test.use({ deviceScaleFactor: 2 });
test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test("report a published page, the administrator ends the publication, the owner is told", async ({ page, browser }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const errors: string[] = [];
  const device = testInfo.project.name;
  // The owner: a demo account publishes a page.
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const title = `Gemeldete Seite ${device} ${Date.now()}`;
  const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title });
  await command({ action: "page.publish", pageId: created.id, enabled: true });
  const token = (await (await page.request.get(`/api/pages/${created.id}`)).json()).page.public_token as string;

  // A visitor without an account: the link in the footer, the form.
  const visitorContext = await browser.newContext({ viewport: page.viewportSize()!, isMobile: device === "mobile", hasTouch: device === "mobile", deviceScaleFactor: 2, locale: "de-DE" });
  const visitor = await visitorContext.newPage();
  visitor.on("pageerror", (e) => errors.push(e.message));
  await visitor.goto(`${origin}/share/${token}`);
  await expect(visitor.getByRole("heading", { name: title })).toBeVisible();
  const link = visitor.getByRole("navigation", { name: "Rechtliches" }).getByRole("link", { name: "Inhalt melden" });
  await expect(link).toBeVisible();
  await link.click();
  await expect(visitor).toHaveURL(new RegExp(`/report\\?share=${token}$`));
  await expect(visitor.getByRole("heading", { name: "Inhalt melden" })).toBeVisible();
  // The reported page is shown, not editable.
  await expect(visitor.getByRole("link", { name: `${origin}/share/${token}` })).toBeVisible();
  // The reason is chosen from the app's own list and has to be chosen.
  const reason = visitor.getByRole("combobox", { name: "Grund" });
  const field = visitor.locator(".report-form .fp-select");
  await expect(field).toBeVisible();
  await visitor.getByRole("button", { name: "Meldung senden" }).click();
  await expect(reason).toBeFocused();
  if (device === "desktop") {
    await field.click();
    await visitor.locator(".fp-select-list").getByText("Persönliche Daten ohne Einwilligung", { exact: true }).click();
    await expect(reason).toHaveValue("privacy");
    await expect(field).toContainText("Persönliche Daten ohne Einwilligung");
  }
  await reason.selectOption("copyright");
  await visitor.getByRole("textbox", { name: /Was ist an dem Inhalt nicht in Ordnung/ }).fill("Die Fotos im zweiten Abschnitt stammen aus meinem Portfolio, ohne Erlaubnis.");
  await visitor.getByRole("textbox", { name: "Name", exact: true }).fill("Nora Fotografin");
  await visitor.getByRole("textbox", { name: "E-Mail-Adresse", exact: true }).fill("nora@example.test");
  await visitor.getByRole("checkbox", { name: /in gutem Glauben/ }).check();
  await visitor.screenshot({ path: join(shots, `report-form-${device}.png`), fullPage: true });
  // CSAM: name and address become optional.
  await visitor.getByRole("combobox", { name: "Grund" }).selectOption("csam");
  await expect(visitor.getByRole("textbox", { name: "E-Mail-Adresse (freiwillig)" })).toBeVisible();
  await visitor.getByRole("combobox", { name: "Grund" }).selectOption("copyright");
  await visitor.getByRole("button", { name: "Meldung senden" }).click();
  const done = visitor.getByRole("status").filter({ hasText: "deine Meldung ist eingegangen" });
  await expect(done).toBeVisible();
  const reference = (await visitor.locator(".report-reference").textContent())!.trim();
  expect(reference).toMatch(/^R-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await visitor.screenshot({ path: join(shots, `report-sent-${device}.png`) });
  // Without scripts the same field is the browser's own.
  const plainContext = await browser.newContext({ javaScriptEnabled: false, locale: "de-DE" });
  const plain = await plainContext.newPage();
  await plain.goto(`${origin}/report?share=${token}`);
  const plainReason = plain.getByRole("combobox", { name: "Grund" });
  await expect(plainReason).toBeVisible();
  await expect(plainReason).toHaveCSS("opacity", "1");
  await expect(plain.locator(".report-form .fp-select")).toHaveCount(0);
  await plainReason.selectOption("spam");
  await expect(plainReason).toHaveValue("spam");
  await plainContext.close();
  // No cookie for the visitor.
  expect((await visitorContext.cookies()).filter((c) => !c.name.startsWith("flowplan_locale"))).toEqual([]);

  // The administrator: the list, the report, the decision.
  const adminContext = await browser.newContext({ viewport: page.viewportSize()!, isMobile: device === "mobile", hasTouch: device === "mobile", deviceScaleFactor: 2, locale: "de-DE" });
  const admin = await adminContext.newPage();
  admin.on("pageerror", (e) => errors.push(e.message));
  await signIn(admin, seedAdmin());
  await admin.goto(`${origin}/#settings/instance/reports/list`);
  const list = admin.locator("#list");
  await list.getByRole("searchbox", { name: "Meldungen durchsuchen" }).fill(reference);
  const item = list.getByRole("link", { name: new RegExp(reference) });
  await expect(item).toBeVisible({ timeout: 20_000 });
  await expect(item).toContainText("Urheberrechtsverletzung");
  await expect(item).toContainText(title);
  await admin.screenshot({ path: join(shots, `report-admin-list-${device}.png`) });
  await item.click();
  await expect(admin.getByRole("heading", { name: "Urheberrechtsverletzung" })).toBeVisible();
  await expect(admin.getByText("Nora Fotografin · nora@example.test")).toBeVisible();
  await expect(admin.getByText("Die Fotos im zweiten Abschnitt")).toBeVisible();
  await admin.getByRole("textbox", { name: /Anmerkung/ }).fill("Bilder ohne Nutzungsrecht.");
  await admin.screenshot({ path: join(shots, `report-admin-detail-${device}.png`), fullPage: true });
  await admin.getByRole("button", { name: "Veröffentlichung beenden" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Veröffentlichung beenden" }).click();
  await expect(admin.getByRole("heading", { name: "Entscheidung" })).toBeVisible();
  await expect(admin.getByText("Veröffentlichung beendet", { exact: true }).first()).toBeVisible();
  await expect(admin.getByText("gelöscht nach der Entscheidung")).toBeVisible();
  await expect(admin.getByText("1 Person hat eine Begründung bekommen.")).toBeVisible();
  await admin.screenshot({ path: join(shots, `report-admin-decided-${device}.png`), fullPage: true });

  // The public page is gone.
  const gone = await visitor.goto(`${origin}/share/${token}`);
  expect(gone?.status()).toBe(404);
  // The owner got the statement of reasons; the report is closed without the notifier's data.
  const d = database();
  const notice = d.prepare("SELECT subtype,params FROM notifications WHERE user_id=? AND kind='security' AND subtype='content_restricted' AND params LIKE ?").get(boot.user.id, `%${reference}%`) as { subtype: string; params: string } | undefined;
  const report = d.prepare("SELECT status,decision,note,notifier_name,notifier_email FROM content_reports WHERE reference=?").get(reference) as Record<string, unknown>;
  d.close();
  expect(notice?.subtype).toBe("content_restricted");
  expect(JSON.parse(notice!.params)).toMatchObject({ reason: "copyright", page: title, ref: reference, note: "Bilder ohne Nutzungsrecht.", action: "publication" });
  expect(report).toMatchObject({ status: "actioned", decision: "restricted", note: "Bilder ohne Nutzungsrecht.", notifier_name: null, notifier_email: null });
  // The owner sees it in the inbox.
  await page.goto("/#inbox");
  await expect(page.getByText("Veröffentlichung beendet").first()).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
  await visitorContext.close();
  await adminContext.close();
});
