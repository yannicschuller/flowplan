import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";

// #775: a section of the settings opened from another place – an incident
// from the inbox, a settings link on a page – is one step of the history:
// the browser's back, the app's swipe (window.FlowplanNavigation.back(),
// modules/settings-kit/app-back.ts) and the section's own back button (phones) go back to
// that place, and the back button names it ("Posteingang"). Opened from the
// settings' start page, back still goes to the start page.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

function seed() {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `back775:${uid}`, "Ada Admin", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  const incident = randomUUID(),
    marker = `m${randomBytes(4).toString("hex")}`,
    now = Date.now();
  d.prepare(
    "INSERT INTO security_incidents(id,rule,key,severity,actor_id,network,address_key,detail,first_at,last_at,count,resolved_at,resolved_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(incident, "probing", `${marker}:0`, "warn", null, "203.0.113.0/24", "", `${marker} 60 verschiedene Anfragen mit 401/403/404`, now - 60_000, now - 60_000, 1, null, null);
  d.prepare("INSERT INTO notifications(id,user_id,body,kind,link,subtype,severity,params) VALUES(?,?,?,?,?,?,?,?)").run(
    randomUUID(),
    uid,
    "Sicherheitsvorfall: Abtasten von Adressen und IDs.",
    "incident",
    `#settings/instance/threats/incident/${incident}`,
    "incident",
    "warn",
    JSON.stringify({ rule: "probing", detail: `${marker} 60 verschiedene Anfragen` }),
  );
  d.close();
  return { token, incident };
}

// On phones the page runs as in the iPhone app (its web view, the bridge of
// flowplan-app's src/bridge-script.ts), with the left edge on "Zurück".
async function signIn(page: Page, token: string, app: boolean) {
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript((app) => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
      if (app) localStorage.setItem("flowplan.edge-swipe", "back");
    } catch {}
    if (!app) return;
    Object.assign(window, { ReactNativeWebView: { postMessage: () => {} } });
    Object.assign(window, { FlowplanApp: { platform: "ios", version: "1.1.9", refresh: () => {}, haptic: () => {}, backState: () => {}, openSettings: () => {}, edgeSwipe: () => {}, forwardState: () => {} } });
  }, app);
}
// What the app's swipe from the left edge calls (modules/settings-kit/app-back.ts).
const appBack = (page: Page) => page.evaluate(() => {
  const w: Window & { FlowplanNavigation?: { back: () => boolean } } = window;
  if (w.FlowplanNavigation === undefined) throw new Error("Missing FlowplanNavigation");
  return w.FlowplanNavigation.back();
});

const incidentHeading = (page: Page) => page.getByRole("heading", { name: "Abtasten von Adressen und IDs" });
const sectionBack = (page: Page) => page.locator(".topbar .history-button.named");
const inbox = (page: Page) => page.locator(".inbox");
const hash = (page: Page) => page.evaluate(() => location.hash);
const historyLength = (page: Page) => page.evaluate(() => history.length);
const openIncident = async (page: Page) => {
  await page.goto("/#inbox");
  const item = inbox(page).getByRole("button", { name: /^Zum Vorfall: Abtasten/ });
  await expect(item).toBeVisible({ timeout: 20_000 });
  const before = await historyLength(page);
  await item.click();
  await expect(incidentHeading(page)).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/#settings\/instance\/threats\/incident\//);
  // Exactly one new entry in the history.
  expect(await historyLength(page)).toBe(before + 1);
};

test("an incident opened from the inbox goes back to the inbox", async ({ page }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const mobile = testInfo.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { token } = seed();
  await signIn(page, token, mobile);

  // The browser's back (the web view's history).
  await openIncident(page);
  if (mobile) await expect(sectionBack(page)).toHaveText("Posteingang");
  await page.goBack();
  // Wide screens: the inbox is a panel over the place the person was at
  // (here the start page); the address names that place.
  expect(await hash(page)).toBe(mobile ? "#inbox" : "#home");
  if (mobile) await expect(inbox(page)).toBeVisible();

  if (mobile) {
    // The app's swipe from the left edge.
    await openIncident(page);
    expect(await appBack(page)).toBe(true);
    await expect.poll(() => hash(page)).toBe("#inbox");
    await expect(inbox(page)).toBeVisible();
    // Back went through the history: forward opens the incident again.
    await page.goForward();
    await expect(incidentHeading(page)).toBeVisible();
    await page.goBack();
    await expect.poll(() => hash(page)).toBe("#inbox");

    // One arrow only: the section has no second one below the top bar.
    await openIncident(page);
    await expect(page.locator(".settings-detail-bar")).toBeHidden();
    await expect(sectionBack(page)).toHaveAccessibleName("Zurück zu „Posteingang“");
    await page.goBack();
    await expect.poll(() => hash(page)).toBe("#inbox");
    // The top bar's back arrow.
    await openIncident(page);
    await sectionBack(page).click();
    await expect.poll(() => hash(page)).toBe("#inbox");
    await expect(inbox(page)).toBeVisible();
  } else {
    // The settings dialog's ✕ leads back to the place before it.
    await openIncident(page);
    await page.getByRole("dialog", { name: "Einstellungen & Mitglieder" }).getByRole("button", { name: "Schließen" }).click();
    await expect.poll(() => hash(page)).toBe("#home");
    await expect(inbox(page)).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("a settings link from a page goes back to the page; within the settings back goes to the start page", async ({ page }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const mobile = testInfo.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { token } = seed();
  await signIn(page, token, mobile);
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Zurück 775" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const pageId = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Notizen 775", kind: "document" })).id;

  await page.goto(`/#page=${pageId}`);
  await expect(page.locator(".page-title")).toHaveValue("Notizen 775");
  const before = await historyLength(page);
  // A link to a section with its anchor, as a page or a notification has it.
  await page.evaluate(() => (location.hash = "#settings/account"));
  await expect(page.locator(".settings-detail[data-detail=account]")).toBeVisible({ timeout: 20_000 });
  expect(await historyLength(page)).toBe(before + 1);
  if (mobile) {
    await expect(sectionBack(page)).toHaveText("Notizen 775");
    await sectionBack(page).click();
  } else await page.goBack();
  await expect(page.locator(".page-title")).toHaveValue("Notizen 775");
  expect(await hash(page)).toBe(`#page=${pageId}`);

  // From the settings' start page: back names and goes to the start page.
  // (Wide screens: the start page is the dialog's "Übersicht"; #settings opens Darstellung.)
  const start = mobile ? "#settings" : "#settings/overview";
  await page.goto(`/${start}`);
  await expect(page.locator(".sv-start")).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => (location.hash = "#settings/account"));
  await expect(page.locator(".settings-detail[data-detail=account]")).toBeVisible();
  if (mobile) {
    await expect(sectionBack(page)).toHaveText("Einstellungen");
    await sectionBack(page).click();
  } else await page.goBack();
  await expect.poll(() => hash(page)).toBe(start);

  // Section to section inside the settings: the section's back button and
  // the app's swipe go to the start page, as before.
  await page.evaluate(() => (location.hash = "#settings/account"));
  await expect(page.locator(".settings-detail[data-detail=account]")).toBeVisible();
  await page.evaluate(() => (location.hash = "#settings/instance/threats"));
  await expect(page.locator(".settings-detail[data-detail=threats]")).toBeVisible();
  if (mobile) {
    await expect(sectionBack(page)).toHaveText("Einstellungen");
    expect(await appBack(page)).toBe(true);
    await expect.poll(() => hash(page)).toBe("#settings");
  } else {
    await page.goBack();
    await expect.poll(() => hash(page)).toBe("#settings/account");
  }
  expect(errors).toEqual([]);
});
