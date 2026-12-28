import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { keepInstanceAi } from "./instance-ai";

keepInstanceAi();

// Several saved AI providers (#1912, components/ai-saved-providers.tsx): with
// one, only "Anbieter hinzufügen" is new; the second one brings the list.
// One click switches, and back again, without entering anything; the key
// stays with its provider. No request reaches a provider.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const OPENAI = "openai";

async function command(page: Page, data: Record<string, unknown>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
}
// Through "Anbieter hinzufügen": a name, an address, a model and a key.
async function add(page: Page, card: ReturnType<Page["locator"]>, entry: { name: string; url: string; model: string; key: string }) {
  await card.getByRole("button", { name: "Anbieter hinzufügen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Anbieter hinzufügen", exact: true });
  await dialog.locator("#ai-saved-kind").selectOption(OPENAI);
  await dialog.locator("#ai-saved-name").fill(entry.name);
  await dialog.locator("#ai-saved-url").fill(entry.url);
  await dialog.locator("#ai-saved-model").fill(entry.model);
  await dialog.locator("#ai-saved-key").fill(entry.key);
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("the instance: add, switch there and back, delete", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await command(page, { action: "admin.ai", settings: { enabled: true, semanticSearch: false, provider: { kind: OPENAI, baseUrl: "http://127.0.0.1:9/v1", model: "first-model", embeddingModel: "" } }, apiKey: `sk-${randomBytes(8).toString("hex")}aaaa` });
  try {
    await page.goto("/#settings/instance/ai/ai-provider");
    const card = page.locator("#ai-provider");
    const list = card.getByRole("list", { name: "Gespeicherte Anbieter" });
    await expect(card.locator("#ai-admin-model")).toHaveValue("first-model", { timeout: 30_000 });
    await expect(list).toHaveCount(0);
    await expect(card.locator("#ai-admin-name")).toHaveCount(0);

    await add(page, card, { name: "Zweiter", url: "http://127.0.0.1:9/second/v1", model: "second-model", key: `sk-${randomBytes(8).toString("hex")}bbbb` });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(card.locator("#ai-admin-model")).toHaveValue("first-model");
    await expect(list.locator("[aria-current=true]")).toContainText("first-model");

    // Unsaved changes come first.
    await card.locator("#ai-admin-model").fill("changed");
    await expect(list.getByRole("button", { name: "Zweiter verwenden" })).toBeDisabled();
    await page.getByRole("button", { name: "Verwerfen", exact: true }).click();
    await expect(card.locator("#ai-admin-model")).toHaveValue("first-model");

    await list.getByRole("button", { name: "Zweiter verwenden" }).click();
    await expect(card.locator("#ai-admin-model")).toHaveValue("second-model");
    await expect(card.locator("#ai-admin-url")).toHaveValue("http://127.0.0.1:9/second/v1");
    await expect(card).toContainText("endet auf …bbbb");
    await expect(list.locator("[aria-current=true]")).toContainText("Zweiter");

    await list.getByRole("button", { name: /first-model verwenden$/ }).click();
    await expect(card.locator("#ai-admin-model")).toHaveValue("first-model");
    await expect(card).toContainText("endet auf …aaaa");

    // Deleting asks; with one left the list is gone.
    await list.getByRole("button", { name: "Aktionen für Zweiter" }).click();
    await page.getByRole("menuitem", { name: "Löschen …" }).click();
    await page.locator("[data-confirm-dialog]").getByRole("button", { name: "Löschen", exact: true }).click();
    await expect(list).toHaveCount(0);
    await expect(card.locator("#ai-admin-model")).toHaveValue("first-model");
  } finally {
    // Also after a failure: later files on this server find no saved provider.
    db.prepare("DELETE FROM ai_saved_providers WHERE user_id IS NULL").run();
    db.close();
  }
});

test("one's own: the second provider is used with one click", async ({ browser, page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `providers:${uid}`, "Pia", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "admin.ai", settings: { enabled: true, access: "everyone", guests: true, userProviders: true, provider: { kind: OPENAI, baseUrl: "http://127.0.0.1:9/v1", model: "instance-model", embeddingModel: "" } } });
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}), locale: "de-DE" });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const person = await context.newPage();
  try {
    await person.goto(`${origin}/#home`);
    await expect(person.locator(".sidebar, .workspace-switch").first()).toBeAttached({ timeout: 30_000 });
    const r = await person.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "ai.provider", provider: { kind: OPENAI, baseUrl: "https://one.example.com/v1", model: "own-one", embeddingModel: "" }, apiKey: `sk-${randomBytes(8).toString("hex")}1111` } });
    expect(r.ok(), await r.text()).toBe(true);
    const card = person.locator("section.setting-group", { has: person.locator("#ai-own-model") });
    // The first visit may still set up the workspace and go to the start page.
    await expect(async () => {
      await person.evaluate(() => {
        if (!location.hash.startsWith("#settings/ai")) location.hash = "settings/ai";
      });
      await expect(card.locator("#ai-own-model")).toHaveValue("own-one", { timeout: 5000 });
    }).toPass({ timeout: 45_000 });
    await add(person, card, { name: "Zwei", url: "https://two.example.com/v1", model: "own-two", key: `sk-${randomBytes(8).toString("hex")}2222` });
    const list = card.getByRole("list", { name: "Gespeicherte Anbieter" });
    // The instance's is in use until one of them is chosen.
    await expect(list.locator("[aria-current=true]")).toContainText("Ausgewählt");
    const use = list.getByRole("button", { name: "Zwei verwenden" });
    if (phone) expect((await use.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await use.click();
    await expect(card.locator("#ai-own-model")).toHaveValue("own-two");
    await expect(list.locator("[aria-current=true]")).toContainText("Aktiv");
    await expect(person.locator("#ai-features")).toContainText("two.example.com");
    await expect(card).toContainText("endet auf …2222");
  } finally {
    await context.close();
    db.prepare("DELETE FROM ai_saved_providers WHERE user_id=?").run(uid);
    db.close();
  }
});
