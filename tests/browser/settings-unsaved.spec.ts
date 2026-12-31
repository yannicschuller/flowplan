import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// What was typed in the settings is not lost by leaving: a dialog closed with
// Escape and a section left by its address ask first, an untouched one does
// not; a banner template and a refused network block keep the form.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function signIn(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `unsaved:${uid}`, "Unsaved Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    localStorage.setItem("flowplan-app-promo", "1");
    localStorage.setItem("flowplan-offline-offer", "never");
  });
}
const goTo = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

test.describe("unsaved input in the settings", () => {
  test.skip(() => !process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");

  test("dialogs and sections ask before what was typed goes", async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page);
    const ask = page.getByRole("alertdialog");
    const keep = ask.getByRole("button", { name: "Weiter bearbeiten" });
    const drop = ask.getByRole("button", { name: "Verwerfen" });

    // A dialog: untouched it closes at once, filled in it asks.
    await page.goto("/#settings/instance/rooms");
    const add = page.getByRole("button", { name: "Raum hinzufügen" }).first();
    const room = page.getByRole("dialog", { name: "Raum hinzufügen" });
    await add.click({ timeout: LOAD });
    await expect(room).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(room).toBeHidden();
    await add.click();
    await room.getByLabel("Name", { exact: true }).fill("Alster");
    await page.keyboard.press("Escape");
    await keep.click();
    await expect(room.getByLabel("Name", { exact: true })).toHaveValue("Alster");
    await page.keyboard.press("Escape");
    await drop.click();
    await expect(room).toBeHidden();

    // A section with a save bar: its address stays until one decides.
    await goTo(page, "#settings/autolinks");
    await page.getByRole("button", { name: "Regel hinzufügen" }).click({ timeout: LOAD });
    const name = page.getByLabel("Name (optional)");
    await name.fill("Tickets");
    await goTo(page, "#settings/appearance");
    await keep.click();
    await expect(page).toHaveURL(/#settings\/autolinks$/);
    await expect(name).toHaveValue("Tickets");
    await goTo(page, "#settings/appearance");
    await drop.click();
    await expect(page).toHaveURL(/#settings\/appearance/);
    await expect(name).toHaveCount(0);
    await goTo(page, "#settings/autolinks");
    await expect(page.getByRole("button", { name: "Regel hinzufügen" })).toBeVisible({ timeout: LOAD });
    await goTo(page, "#settings/appearance");
    await expect(name).toHaveCount(0);
    await expect(ask).toHaveCount(0);
  });

  test("a banner template and a refused network block leave what was typed", async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page);
    await page.goto("/#settings/instance/maintenance/banners");
    await page.getByRole("button", { name: "Neuer Banner" }).click({ timeout: LOAD });
    const heading = page.getByLabel("Überschrift", { exact: true });
    const ask = page.getByRole("alertdialog");
    // Nothing typed yet: one template after the other, without a question.
    await page.getByRole("button", { name: "Vorlage: Apps" }).click();
    await expect(heading).toHaveValue("Flowplan als App");
    await page.getByRole("button", { name: "Vorlage: Discord" }).click();
    await expect(heading).toHaveValue("Komm in die Community");
    await heading.fill("Sommerfest");
    await page.getByRole("button", { name: "Vorlage: Apps" }).click();
    await ask.getByRole("button", { name: "Weiter bearbeiten" }).click();
    await expect(heading).toHaveValue("Sommerfest");
    await page.getByRole("button", { name: "Vorlage: Apps" }).click();
    await ask.getByRole("button", { name: "Verwerfen" }).click();
    await expect(heading).toHaveValue("Flowplan als App");

    // A typing mistake in the network: the server refuses it, the field stays.
    await goTo(page, "#settings/instance/threats/blocks-rules");
    const form = page.locator(".security-block-form");
    const network = form.getByLabel("Netz", { exact: true });
    const block = form.getByRole("button", { name: "Netz sperren" });
    await network.fill("203.0.113.0,24", { timeout: LOAD });
    const asked: string[] = [];
    page.once("dialog", (dialog) => {
      asked.push(dialog.message());
      void dialog.accept();
    });
    const refused = page.waitForResponse((r) => r.url().endsWith("/api/admin/security") && r.request().method() === "POST");
    await block.click();
    expect((await refused).status()).toBe(400);
    expect(asked).toEqual(["Das ganze Netz 203.0.113.0,24 sperren? Das trifft alle Personen darin."]);
    await expect(block).toBeEnabled();
    await expect(network).toHaveValue("203.0.113.0,24");
  });

  test("changing a chat app starts with what is stored", async ({ page }) => {
    await signIn(page);
    const target = { id: "t1", service: "ntfy", mode: "", detail: "ntfy.example.test/alt", fields: { server: "https://ntfy.example.test", topic: "alt", auth: "token", user: "" }, secretHint: "…mnop", hasSecret: true, enabled: true, disabledReason: null, lastError: null, lastOkAt: null, blocked: false };
    const overview = { services: ["ntfy"], bot: null, allowedHosts: [], preview: true, ops: true, admin: false, targets: [target] };
    let sent: unknown = null;
    await page.route("**/api/messengers", async (route) => {
      if (route.request().method() === "POST") sent = route.request().postDataJSON();
      await route.fulfill({ json: overview });
    });
    await page.goto("/#settings/notifications/messengers");
    await page.locator("#messengers").getByRole("button", { name: "Ändern", exact: true }).click({ timeout: LOAD });
    const form = page.getByRole("form", { name: "ntfy verbinden" });
    await expect(form.getByLabel("Server-Adresse")).toHaveValue("https://ntfy.example.test");
    await expect(form.getByLabel("Anmeldung")).toHaveValue("token");
    await expect(form).toContainText("leer lassen: bleibt …mnop");
    await form.getByLabel("Thema").fill("neu");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(form).toBeHidden();
    expect(sent).toEqual({ action: "connect", service: "ntfy", server: "https://ntfy.example.test", topic: "neu", auth: "token" });
  });
});
