import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Settings → Instance → Displays (#1473): the switch, pairing with the code
// of a screen (through the address in its QR code), what the display shows,
// a message to it, and removing it – with the display's side played through
// its own API. And a member's own displays under Offline & devices (#1516).
const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const db = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};
const setDisplays = (on: boolean, members = true) => {
  const d = db();
  for (const [key, value] of [["displays", on], ["memberDisplays", members]] as const)
    d.prepare("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value));
  d.close();
};
const signInAdmin = (page: Page) => signIn(page, "Dana Display", ["flowplan-admins"]);
async function signIn(page: Page, name: string, groups: string[] = []) {
  const d = db();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `displays-admin:${uid}`, name, `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 600000);
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin(), httpOnly: true, sameSite: "Lax" }]);
}
type Pairing = { pairId: string; secret: string; code: string; url: string };
async function askForCode(request: APIRequestContext): Promise<Pairing> {
  // Ten codes an hour per address: every screen here has its own.
  const headers = { "X-Forwarded-For": `10.${[...randomBytes(3)].join(".")}` };
  const response = await request.post("/api/display/pair", { headers, data: { deviceId: randomUUID(), platform: "tvos", model: "Apple TV 4K", appVersion: "1.5.0", osVersion: "19.1", lang: "de" } });
  expect(response.status()).toBe(201);
  return (await response.json()) as Pairing;
}

// General and content go one after the other: the button stays until both are stored.
const saved = (dialog: Locator) => expect(dialog.getByRole("button", { name: "Speichern" })).toHaveCount(0);

test.afterEach(() => {
  setDisplays(false);
  // What a failed test left behind.
  const d = db();
  d.prepare("DELETE FROM displays WHERE name IN ('Empfang','Küche','Wohnzimmer')").run();
  d.close();
});

test("a display is paired from its QR code, gets content and a message, and is removed", async ({ page, playwright }) => {
  setDisplays(false);
  // The screen: a client without the administrator's session.
  const screen = await playwright.request.newContext({ baseURL: origin() });
  await signInAdmin(page);
  await page.goto("/#settings/instance/displays");
  const allow = page.getByRole("switch", { name: "Displays erlauben" });
  await expect(allow).toBeVisible({ timeout: 30_000 });
  await expect(allow).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#pair")).toHaveCount(0);
  await expect(page.locator("#display-list")).toContainText("Noch kein Display");
  await allow.click();
  await expect(page.locator("#pair")).toBeVisible();

  // A code nobody asked for.
  const code = page.getByLabel("Code auf dem Display");
  await code.fill("aaaa2222");
  await expect(code).toHaveValue("AAAA 2222");
  await page.locator("#pair").getByRole("button", { name: "Weiter" }).click();
  await expect(page.locator("#pair")).toContainText("Diesen Code gibt es nicht");

  // The address of the QR code fills the code in and waits for a person.
  const pairing = await askForCode(screen);
  await page.goto(`/${new URL(pairing.url).hash}`);
  await expect(page).toHaveURL(new RegExp(`#settings/instance/displays/pair/${pairing.code}$`));
  await expect(code).toHaveValue(`${pairing.code.slice(0, 4)} ${pairing.code.slice(4)}`);
  await page.locator("#pair").getByRole("button", { name: "Weiter" }).click();
  await expect(page.locator("#pair")).toContainText("Apple TV · Apple TV 4K");
  await page.locator("#pair").getByLabel("Name").fill("Empfang");
  await page.locator("#pair").getByRole("button", { name: "Koppeln" }).click();

  // What it shows: a welcome screen.
  const dialog = page.getByRole("dialog", { name: "Empfang" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/#settings\/instance\/displays$/);
  await dialog.getByRole("button", { name: "Inhalt hinzufügen" }).click();
  await dialog.getByLabel("Was", { exact: true }).selectOption("welcome");
  await dialog.getByLabel("Überschrift").fill("Willkommen im Haus");
  await dialog.getByLabel("Gäste").fill("Frau Novak, ACME");
  await dialog.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await expect(dialog.getByRole("group", { name: "Playlist" })).toContainText("Willkommen im Haus");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await saved(dialog);

  // The screen fetches its token and reads what is on.
  const polled = await (await screen.post("/api/display/pair/poll", { data: { pairId: pairing.pairId, secret: pairing.secret } })).json();
  expect(polled.state).toBe("paired");
  const headers = { Authorization: `Bearer ${polled.token}` };
  const state = async () => await (await screen.get("/api/display/state", { headers })).json();
  const first = await state();
  expect(first.display.name).toBe("Empfang");
  expect(first.playlist.items).toHaveLength(1);
  expect((await screen.post("/api/display/heartbeat", { headers, data: { appVersion: "1.5.0", osVersion: "19.1", showing: first.playlist.items[0].id, uptime: 5, error: null } })).ok()).toBe(true);

  // A message from the actions.
  await dialog.getByRole("tab", { name: "Aktionen" }).click();
  await dialog.getByLabel("Text", { exact: true }).fill("Um 11 Uhr Probealarm");
  // Not sent yet: neither Escape nor another section drops it unasked.
  const keep = page.getByRole("alertdialog").getByRole("button", { name: "Weiter bearbeiten" });
  await page.keyboard.press("Escape");
  await keep.click();
  await dialog.getByRole("tab", { name: "Zeiten" }).click();
  await keep.click();
  await dialog.getByRole("button", { name: "Senden" }).click();
  await expect(dialog.getByRole("button", { name: "Ausblenden" })).toBeVisible();
  expect((await state()).message).toMatchObject({ text: "Um 11 Uhr Probealarm", level: "info" });

  // The list names its state, what it shows and whose rights that has.
  await dialog.getByRole("button", { name: "Schließen" }).first().click();
  const row = page.locator(".display-list li", { hasText: "Empfang" });
  await expect(row).toContainText("Online");
  await expect(row).toContainText("Zeigt: Willkommen im Haus");
  await expect(row).toContainText("Mit den Leserechten von Dana Display");
  await expect(row).toContainText("Gekoppelt von Dana Display");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await row.getByRole("button", { name: "Empfang bearbeiten" }).click();
  await dialog.getByRole("tab", { name: "Aktionen" }).click();
  await dialog.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).last().getByRole("button", { name: "Entfernen" }).click();
  await expect(row).toHaveCount(0);
  expect((await screen.get("/api/display/state", { headers })).status()).toBe(401);
  await screen.dispose();
});

test("times: windows and playlists by time of day are saved", async ({ page, playwright }, info) => {
  setDisplays(true);
  const screen = await playwright.request.newContext({ baseURL: origin() });
  await signInAdmin(page);
  const pairing = await askForCode(screen);
  await page.goto(`/#settings/displays/pair/${pairing.code}`);
  const pair = page.locator("#pair");
  await expect(pair).toBeVisible({ timeout: 30_000 });
  await pair.getByRole("button", { name: "Weiter" }).click();
  await pair.getByLabel("Name").fill("Küche");
  await pair.getByRole("button", { name: "Koppeln" }).click();
  const dialog = page.getByRole("dialog", { name: "Küche" });
  // On a phone the row of tabs goes on at the right, and says so.
  if (info.project.name === "mobile") await expect(dialog.getByRole("tablist")).toHaveAttribute("data-more-end", "");
  await dialog.getByRole("tab", { name: "Zeiten" }).click();
  await dialog.getByLabel("Immer an").uncheck();
  const window = dialog.getByRole("group", { name: "Zeitfenster 1" });
  await window.getByLabel("Von").fill("22:00");
  await window.getByLabel("Bis").fill("06:00");
  await expect(window).toContainText("bis zum nächsten Tag");
  await dialog.getByRole("button", { name: "Playlist hinzufügen" }).click();
  await dialog.getByLabel("Name der Playlist").fill("Frühstück");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await saved(dialog);
  await dialog.getByRole("tab", { name: "Inhalte" }).click();
  await expect(dialog.getByRole("group", { name: /^Frühstück/ })).toBeVisible();
  const d = db();
  const stored = JSON.parse((d.prepare("SELECT schedule FROM displays WHERE name='Küche'").get() as { schedule: string }).schedule);
  d.prepare("DELETE FROM displays WHERE name='Küche'").run();
  d.close();
  expect(stored.power).toEqual([{ days: [1, 2, 3, 4, 5], from: "22:00", to: "06:00" }]);
  expect(stored.slots).toMatchObject([{ name: "Frühstück", from: "07:00", to: "10:00" }]);
  await screen.dispose();
});

test("a member pairs the TV at home from its QR code, fills it and removes it", async ({ page, playwright }, info) => {
  setDisplays(true);
  const screen = await playwright.request.newContext({ baseURL: origin() });
  await signIn(page, "Mia Member");
  const pairing = await askForCode(screen);
  // Not the administration's section: her own displays, with the code.
  await page.goto(`/${new URL(pairing.url).hash}`);
  await expect(page).toHaveURL(new RegExp(`#settings/devices/pair/${pairing.code}$`), { timeout: 30_000 });
  const group = page.locator("#displays");
  await expect(group.getByLabel("Code auf dem Display")).toHaveValue(`${pairing.code.slice(0, 4)} ${pairing.code.slice(4)}`);
  await group.getByRole("button", { name: "Weiter" }).click();
  await expect(group).toContainText("Apple TV · Apple TV 4K");
  // The hint asks to compare the code: it is still there to compare (#2060).
  await expect(group).toContainText(`${pairing.code.slice(0, 4)} ${pairing.code.slice(4)}`);
  await expect(group.getByLabel("Art", { exact: true })).toHaveCount(0);
  await expect(group.getByLabel("Raum", { exact: true })).toHaveCount(0);
  await group.getByLabel("Name").fill("Wohnzimmer");
  await page.screenshot({ path: info.outputPath("pair.png") });
  await group.getByRole("button", { name: "Koppeln" }).click();

  const dialog = page.getByRole("dialog", { name: "Wohnzimmer" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/#settings\/devices$/);
  await dialog.getByRole("button", { name: "Inhalt hinzufügen" }).click();
  // Her pages are looked up over her own address.
  await expect(dialog.getByRole("searchbox", { name: "Seite suchen" })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByLabel("Was", { exact: true }).locator("option", { hasText: "Raumübersicht" })).toHaveCount(0);
  await dialog.getByLabel("Was", { exact: true }).selectOption("welcome");
  await dialog.getByLabel("Überschrift").fill("Guten Morgen");
  await dialog.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await dialog.getByRole("tab", { name: "Allgemein" }).click();
  await expect(dialog.getByLabel("Zum Präsentieren freigeben")).toHaveCount(0);
  await dialog.getByLabel("Name").fill("Küche");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  const renamed = page.getByRole("dialog", { name: "Küche" });
  await expect(renamed).toBeVisible();
  await saved(renamed);
  await page.screenshot({ path: info.outputPath("general.png") });

  const polled = await (await screen.post("/api/display/pair/poll", { data: { pairId: pairing.pairId, secret: pairing.secret } })).json();
  const headers = { Authorization: `Bearer ${polled.token}` };
  const state = await (await screen.get("/api/display/state", { headers })).json();
  expect(state.display).toMatchObject({ name: "Küche", kind: "wall" });
  expect(state.playlist.items).toMatchObject([{ type: "welcome", title: "Guten Morgen" }]);

  // Switched off for members: it keeps running and can only go.
  await page.getByRole("dialog", { name: "Küche" }).getByRole("button", { name: "Schließen" }).first().click();
  await group.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("list.png") });
  setDisplays(true, false);
  await page.goto("/#settings/devices/displays");
  await page.reload();
  const row = page.locator(".display-list li", { hasText: "Küche" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(group).toContainText("Deine Displays laufen weiter");
  await page.screenshot({ path: info.outputPath("switched-off.png") });
  await expect(page.locator("#pair")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect((await screen.get("/api/display/state", { headers })).status()).toBe(200);
  await row.getByRole("button", { name: "Küche entfernen" }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).last().getByRole("button", { name: "Entfernen" }).click();
  await expect(row).toHaveCount(0);
  expect((await screen.get("/api/display/state", { headers })).status()).toBe(401);

  // With nothing left the group is gone; a code from a screen says why, also
  // with these settings open already.
  await page.reload();
  await expect(page.locator("#offline")).toBeVisible({ timeout: 30_000 });
  await expect(group).toHaveCount(0);
  await page.goto(`/#settings/displays/pair/${pairing.code}`);
  await expect(group).toContainText("Du kannst hier kein Display koppeln");
  await screen.dispose();
});
