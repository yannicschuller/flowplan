import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync, statSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import { ZipFile } from "yazl";

// The introduction for people moving from another tool: "Woher kommst
// du?" with the export guide and the import of a Notion HTML export into the
// first space with the terms, starters by goal, the sample space, and
// afterwards the checklist "Erste Schritte" in the sidebar ticking itself.
// SHOTS=<dir> also writes screenshots there.

const FIXTURE = "tests/fixtures/import/notion-html";
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}
function notionZip() {
  const zip = new ZipFile();
  for (const path of files(FIXTURE)) zip.addBuffer(readFileSync(path), relative(FIXTURE, path));
  zip.end();
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}

test("moving from Notion: guide, import with the terms, starters, sample space and the checklist", async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  test.skip(info.project.name !== "desktop", "One run covers the flow; the phone layout is checked by onboarding.spec.ts.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shots = process.env.SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const shot = async (name: string) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  };
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  // A new account sees the introduction by itself.
  const stamp = Date.now();
  const account = { name: "Nora Umzug", email: `nora-${stamp}@example.test`, password: "ein-langes-passwort" };
  if (!(await page.request.post("/api/auth/register", { headers: { origin }, data: account })).ok()) {
    // Sign-up is closed once an instance has its first account: an
    // administrator opens it for this one registration.
    test.skip(!process.env.TEST_ADMIN_EMAIL, "Sign-up is closed and TEST_ADMIN_EMAIL is not given.");
    const admin = await browser.newContext({ baseURL: origin });
    const post = (path: string, data: unknown) => admin.request.post(path, { headers: { origin }, data });
    await post("/api/auth/password", { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD });
    expect((await post("/api/command", { action: "admin.settings", settings: { allowSignup: true } })).ok()).toBe(true);
    try {
      expect((await page.request.post("/api/auth/register", { headers: { origin }, data: account })).ok()).toBe(true);
    } finally {
      await post("/api/command", { action: "admin.settings", settings: { allowSignup: false } });
      await admin.close();
    }
  }
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await expect(dialog.getByRole("heading", { name: "Hallo Nora!" })).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole("heading", { name: "Hallo Nora!" })).toBeFocused();
  await dialog.getByRole("button", { name: "Weiter", exact: true }).click();

  // The first account of an instance is its administrator: who may create an
  // account, and what is still red, as a note.
  await expect(dialog.getByRole("heading", { name: /^(Instanz einrichten|Woher kommst du\?)$/ })).toBeVisible();
  if (await dialog.getByRole("heading", { name: "Instanz einrichten" }).isVisible()) {
    await expect(dialog.getByText("Bevor echte Daten hineinkommen")).toBeVisible();
    await shot("onboarding-admin-setup");
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  }

  // Where from: Notion, with where its export is, and the import.
  const heading = dialog.getByRole("heading", { name: "Woher kommst du?" });
  await expect(heading).toBeFocused();
  await dialog.getByRole("radio", { name: "Notion" }).check();
  await expect(dialog.getByRole("heading", { name: "So kommst du an deinen Export aus Notion" })).toBeVisible();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Export all workspace content" })).toBeVisible();
  await dialog.getByLabel("Export aus Notion importieren").setInputFiles({ name: "Notion-Export.zip", mimeType: "application/zip", buffer: await notionZip() });
  await expect(dialog.getByRole("status").filter({ hasText: "importiert" })).toContainText("Seiten", { timeout: 60_000 });
  await shot("onboarding-source-notion");
  // What it's called here: folded below the import.
  await dialog.getByText("Was du aus Notion kennst – und wie es in Flowplan heißt.").click();
  const table = dialog.getByRole("table", { name: "Begriffe aus Notion und in Flowplan" });
  await expect(table.getByRole("row", { name: /^Teamspace/ })).toContainText("Bereich");
  await expect(table.getByRole("row", { name: /^Synced block/ })).toContainText("Synchronisierter Block");
  await expect(table.getByRole("row", { name: /^Notion Calendar/ })).toContainText("Gibt es nicht");
  // Found again later (#1374): Settings → Über Flowplan, and the docs.
  await expect(dialog.locator(".onboarding-terms-later")).toContainText("Begriffe für Umsteiger");
  await shot("onboarding-terms-notion");
  await dialog.getByRole("button", { name: "Weiter", exact: true }).click();

  // What for: other starters for projects, and a sample space to try.
  await expect(dialog.getByRole("heading", { name: "Wofür nutzt du Flowplan vor allem?" })).toBeVisible();
  await dialog.getByRole("radio", { name: "Projekte & Tickets" }).check();
  await dialog.getByText("Gleich Seiten erstellen (optional)").click();
  await expect(dialog.getByRole("button", { name: /^Aufgaben/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: /^Sprint-Board/ }).click();
  await dialog.getByRole("button", { name: "Beispielbereich erstellen" }).click();
  await expect(dialog.getByText("„Beispielbereich“ ist erstellt")).toBeVisible();
  await expect(page.locator(".sidebar").getByText("Beispielbereich").first()).toBeAttached();
  await dialog.getByRole("button", { name: "1 erstellen und weiter" }).click();
  await expect(dialog.getByRole("heading", { name: "Alles bereit!" })).toBeVisible();
  await expect(dialog).toContainText("Sprint-Board");
  await expect(dialog).toContainText("Erste Schritte");
  await dialog.getByRole("button", { name: "Los geht's" }).click();
  await expect(dialog).toBeHidden();

  // The checklist: imported in the introduction already, so no import item.
  const list = page.getByRole("region", { name: "Erste Schritte" });
  await expect(list).toBeVisible();
  await expect(list.getByRole("checkbox")).toHaveCount(5);
  await expect(list.getByRole("button", { name: "Inhalte importieren" })).toHaveCount(0);
  await expect(list).toContainText("0 von 5");
  // A line starts what it names: "Suche …" opens the search, which ticks
  // the item. The list then folds to its head.
  await list.getByRole("button", { name: /^Suche und Befehle ausprobieren/ }).click();
  await expect(page.getByRole("dialog", { name: "Schnellsuche" })).toBeVisible();
  // (The sidebar is hidden from assistive technology while the search is open.)
  await expect(page.locator(".getting-started-count")).toHaveText("1 von 5");
  await page.keyboard.press("Escape");
  await expect(list.getByRole("checkbox")).toHaveCount(0);
  const head = list.getByRole("button", { name: /^Erste Schritte\s*1 von 5$/ });
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await head.click();
  await expect(list.getByRole("checkbox", { name: /Suche und Befehle ausprobieren/ })).toBeChecked();
  // A new page from the list ticks "Eine erste Seite schreiben"; opened by
  // hand, the list stays open.
  await list.getByRole("button", { name: "Eine erste Seite schreiben" }).click();
  const create = page.getByRole("dialog", { name: "Neue Seite" });
  await create.getByRole("textbox", { name: "Name" }).fill("Meine erste Seite");
  await create.getByRole("button", { name: "Seite erstellen" }).click();
  await expect(create).toBeHidden();
  await expect(list.getByRole("checkbox", { name: /Eine erste Seite schreiben/ })).toBeChecked();
  // Only the box ticks by hand.
  await list.getByRole("checkbox", { name: /Die App installieren/ }).check();
  await expect(list).toContainText("3 von 5");
  await shot("onboarding-checklist-sidebar");
  // The sample space goes after a question: it is deleted for good.
  await list.getByRole("button", { name: "„Beispielbereich“ entfernen" }).click();
  await page.getByRole("alertdialog", { name: /^„Beispielbereich“ entfernen\?/ }).getByRole("button", { name: "Entfernen" }).click();
  await expect(page.locator(".sidebar").getByText("Beispielbereich", { exact: true })).toHaveCount(0);
  // Hidden for good; the command palette shows it again.
  await list.getByRole("button", { name: "Erste Schritte ausblenden" }).click();
  await expect(list).toBeHidden();
  const boot = await (await page.request.get("/api/bootstrap")).json();
  expect(boot.gettingStarted).toMatchObject({ hidden: true, goal: "projects", source: "notion" });
  expect(boot.sampleSpace).toBeNull();
  expect(boot.pages.some((p: { title: string }) => p.title.startsWith("Besprechungen"))).toBe(true);
  // This device has an answer (the specs' storage): no card after a reload.
  await page.reload();
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.waitForTimeout(3500);
  await expect(page.getByRole("region", { name: "Auf diesem Gerät auch offline arbeiten?" })).toHaveCount(0);
  // Another browser of the same person asks once; "Später" closes it for a week.
  // (A device that was never asked: not the specs' pre-answered storage.)
  const other = await browser.newContext({ baseURL: origin, viewport: { width: 1280, height: 800 }, locale: "de-DE", storageState: { cookies: [], origins: [] } });
  const second = await other.newPage();
  await second.request.post("/api/auth/password", { headers: { origin }, data: { email: account.email, password: account.password } });
  await second.goto("/");
  const card = second.getByRole("region", { name: "Auf diesem Gerät auch offline arbeiten?" });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText("Seiten dieses Arbeitsbereichs");
  await expect(card.getByRole("button", { name: "Offline nutzen" })).toBeVisible();
  if (shots) await second.screenshot({ path: join(shots, "offline-offer-card.png") });
  // Switched on in the settings meanwhile (its marker and event): nothing left to ask.
  await second.evaluate(async () => {
    const { user } = await (await fetch("/api/bootstrap")).json();
    await (await caches.open("flowplan-settings")).put("/__flowplan-offline", new Response(JSON.stringify({ user: user.id })));
    window.dispatchEvent(new Event("flowplan:offline-changed"));
  });
  await expect(card).toBeHidden();
  await second.evaluate(async () => (await caches.open("flowplan-settings")).delete("/__flowplan-offline"));
  await second.reload();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole("button", { name: "Später", exact: true }).click();
  await expect(card).toBeHidden();
  expect(await second.evaluate(() => localStorage.getItem("flowplan-offline-offer"))).toMatch(/^later:\d+$/);
  await second.reload();
  await expect(second.locator(".sidebar")).toBeVisible();
  await second.waitForTimeout(3500);
  await expect(card).toHaveCount(0);
  await other.close();
  expect(errors).toEqual([]);
});
