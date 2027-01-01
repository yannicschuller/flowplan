import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

// #535: the incidents under Einstellungen → Instanz → Sicherheit come in
// pages of 20 from the server ("Weitere laden", "20 von 47"), searchable
// (rule, detail, network, person) and filtered by status and severity –
// open ones first. A deep link opens an incident that is not on the first
// page.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SHOTS_DIR || "test-results/security-incidents";

function seed() {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `incidents:${uid}`, "Ida Admin", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  // A word only these incidents have: other specs may open incidents too.
  const marker = `m${randomBytes(4).toString("hex")}`;
  const now = Date.now();
  const insert = d.prepare(
    "INSERT INTO security_incidents(id,rule,key,severity,actor_id,network,address_key,detail,first_at,last_at,count,resolved_at,resolved_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const ids: string[] = [];
  for (let i = 0; i < 45; i++) {
    const incident = randomUUID();
    ids.push(incident);
    insert.run(incident, "probing", `${marker}:${i}`, "warn", null, "203.0.113.0/24", "", `${marker} 60 verschiedene Anfragen mit 401/403/404, z. B. 404 /api/pages/${i}`, now - 3_600_000 - i * 60_000, now - 3_600_000 - i * 60_000, 1 + (i % 4), now - i * 60_000, uid);
  }
  insert.run(randomUUID(), "privilege_change", `${marker}:c`, "critical", uid, "", "", `${marker} scim.token.create`, now - 120_000, now - 120_000, 1, null, null);
  insert.run(randomUUID(), "brute_force_account", `${marker}:w`, "warn", null, "198.51.100.0/24", "", `${marker} ida@example.test: 10`, now - 60_000, now - 60_000, 3, null, null);
  d.close();
  return { token, marker, oldest: ids.at(-1)! };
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

test("incidents: search, filters, pages of 20 and a deep link past the first page", async ({ page }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const { token, marker, oldest } = seed();
  await signIn(page, token);
  await page.goto(`${origin}/#settings/instance/threats/incidents`);
  const section = page.locator("#incidents");
  const search = section.getByRole("searchbox", { name: "Vorfälle durchsuchen" });
  await expect(search).toBeVisible({ timeout: 20_000 });
  const count = section.getByRole("status").filter({ hasText: / von / });
  const open = section.getByRole("list", { name: "Offene Vorfälle" });
  const done = section.getByRole("list", { name: "Erledigte Vorfälle" });

  await search.fill(marker);
  await expect(count).toHaveText("20 von 47");
  // Open ones first: critical, then the warning; then the resolved ones.
  await expect(open.locator(".security-incident-title")).toHaveText(["Rechte oder Anmeldung der Instanz geändert", "Passwort-Raten bei einem Konto"]);
  await expect(open.getByRole("button", { name: "Als erledigt markieren" })).toHaveCount(2);
  await expect(done.locator("> li")).toHaveCount(18);
  await expect(section.getByRole("heading", { name: "Erledigt", exact: true })).toBeVisible();
  const status = section.getByRole("group", { name: "Status" });
  await expect(status.getByRole("button", { name: /^Offen/ })).toHaveText("Offen 2");
  await expect(status.getByRole("button", { name: /^Erledigt/ })).toHaveText("Erledigt 45");
  await page.screenshot({ path: join(shots, `${testInfo.project.name}-search.png`), fullPage: false });

  const more = section.getByRole("button", { name: "Weitere laden" });
  await more.click();
  await expect(count).toHaveText("40 von 47");
  await more.click();
  await expect(count).toHaveText("47 von 47");
  await expect(more).toHaveCount(0);
  await expect(done.locator("> li")).toHaveCount(45);

  // Only the open ones, then only critical.
  await status.getByRole("button", { name: /^Offen/ }).click();
  await expect(count).toHaveText("2 von 2");
  await expect(done).toHaveCount(0);
  await section.getByRole("combobox", { name: "Schwere" }).selectOption("critical");
  await expect(count).toHaveText("1 von 1");
  await expect(open.locator(".security-incident-title")).toHaveText(["Rechte oder Anmeldung der Instanz geändert"]);
  await section.getByRole("combobox", { name: "Schwere" }).selectOption("all");
  await status.getByRole("button", { name: /^Alle/ }).click();

  // A path inside the detail; an event name; the rule's title.
  await search.fill(`${marker} 60 verschiedene Anfragen mit 401/403/404, z. B. 404 /api/pages/44`);
  await expect(count).toHaveText("1 von 1");
  await search.fill(`${marker} scim.token`);
  await expect(count).toHaveText("1 von 1");
  await search.fill("ida@example.test: 10");
  await expect(open.locator(".security-incident-title")).toContainText(["Passwort-Raten bei einem Konto"]);

  // Nothing found: say so, and back to everything.
  await search.fill(`${marker}-nothing`);
  await expect(section.getByText("Keine passenden Vorfälle")).toBeVisible();
  if (testInfo.project.name === "desktop") await page.screenshot({ path: join(shots, "desktop-empty.png") });
  await section.getByRole("button", { name: "Suche und Filter zurücksetzen" }).click();
  await expect(search).toHaveValue("");
  await expect(count).toHaveText(/^20 von \d+$/);

  // The oldest incident is on the third page – its link opens it all the same.
  await page.goto(`${origin}/#settings/instance/threats/incident/${oldest}`);
  await expect(page.getByRole("heading", { name: "Abtasten von Adressen und IDs" })).toBeVisible();
  await expect(page.getByText(`${marker} 60 verschiedene Anfragen mit 401/403/404, z. B. 404 /api/pages/44`).first()).toBeVisible();
  await page.getByRole("link", { name: "Alle Vorfälle" }).click();
  await expect(search).toBeVisible();

  // "Alle erledigt" asks in the app's own dialog, not in the browser's.
  const native: string[] = [];
  page.on("dialog", (dialog) => {
    native.push(dialog.message());
    void dialog.dismiss();
  });
  await section.getByRole("button", { name: "Alle erledigt" }).click();
  const ask = page.getByRole("alertdialog", { name: "Alle offenen Vorfälle als erledigt markieren?" });
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  expect(native).toEqual([]);

  // Dark.
  await page.emulateMedia({ colorScheme: "dark" });
  await search.fill(marker);
  await expect(count).toHaveText("20 von 47");
  await page.screenshot({ path: join(shots, `${testInfo.project.name}-dark.png`) });
});

// What the list keeps while one filters: a filter chosen right after typing
// is not undone by the search that still waited, and a list without a hit
// follows the refresh of the page as one with hits does.
test("incidents: a filter right after typing stays, and an empty list fills by itself", async ({ page }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(testInfo.project.name !== "desktop", "Once is enough.");
  const { token, marker } = seed();
  await signIn(page, token);
  await page.goto(`${origin}/#settings/instance/threats/incidents`);
  const section = page.locator("#incidents");
  const search = section.getByRole("searchbox", { name: "Vorfälle durchsuchen" });
  await expect(search).toBeVisible({ timeout: 20_000 });
  const count = section.getByRole("status").filter({ hasText: / von / });
  const openOnly = section.getByRole("group", { name: "Status" }).getByRole("button", { name: /^Offen/ });

  // Both in one go: the search waits 250 ms, the click comes before that.
  await search.evaluate(async (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 50));
    [...document.querySelectorAll<HTMLButtonElement>("#incidents .segmented button")].find((b) => b.textContent!.startsWith("Offen"))!.click();
  }, marker);
  await expect(openOnly).toHaveAttribute("aria-pressed", "true");
  await expect(count).toHaveText("2 von 2");
  await page.waitForTimeout(600);
  await expect(openOnly).toHaveAttribute("aria-pressed", "true");
  await expect(count).toHaveText("2 von 2");

  // Nothing yet for this search. Then an incident comes in; the page asks
  // again (every 30 s, and when its tab is shown again).
  await search.fill(`${marker}-later`);
  await expect(section.getByText("Keine passenden Vorfälle")).toBeVisible();
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  d.prepare("INSERT INTO security_incidents(id,rule,key,severity,actor_id,network,address_key,detail,first_at,last_at,count,resolved_at,resolved_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    randomUUID(), "brute_force_account", `${marker}:later`, "warn", null, "198.51.100.0/24", "", `${marker}-later ida@example.test: 12`, Date.now(), Date.now(), 1, null, null,
  );
  d.close();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(count).toHaveText("1 von 1", { timeout: 40_000 });
  await expect(section.getByRole("list", { name: "Offene Vorfälle" }).locator(".security-incident-title")).toHaveText(["Passwort-Raten bei einem Konto"]);
});

test("events: the last chosen filter wins over an answer that comes later (#2024)", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const { token } = seed();
  await signIn(page, token);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const event = (subject: string) => ({ events: [{ id: 1, at: Date.UTC(2026, 0, 5, 9), kind: "login.failure", severity: "info", actor: null, subject, network: "", country: "", device: "", detail: "", address: "" }], more: false });
  await page.route(/\/api\/admin\/security\?events=1/, async (route) => {
    const kind = new URL(route.request().url()).searchParams.get("kind");
    if (kind === "login.") await held;
    await route.fulfill({ json: event(kind === "login." ? "slow@example.test" : "fast@example.test") });
  });
  await page.goto(`${origin}/#settings/instance/threats/events`);
  const section = page.locator("#events");
  const kind = section.getByRole("combobox", { name: "Art" });
  await expect(kind).toBeVisible({ timeout: 20_000 });
  const late = page.waitForResponse((r) => r.url().includes("kind=login."));
  await kind.selectOption("login.");
  await kind.selectOption("share.");
  await expect(section.getByText("fast@example.test").first()).toBeVisible();
  release();
  await (await late).finished();
  await page.waitForTimeout(300);
  await expect(section.getByText("fast@example.test").first()).toBeVisible();
  await expect(section.getByText("slow@example.test")).toHaveCount(0);
  // Every row's button says whose sessions it ends.
  await expect(page.locator("#sessions").getByRole("button", { name: "Sitzungen beenden: Ida Admin", exact: true }).first()).toBeAttached();
});

test.use({ deviceScaleFactor: 2 });
test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});
