import { test, expect, type Locator, type Page } from "@playwright/test";
import { ZipFile } from "yazl";

// "Importieren" as an assistant (components/import-wizard.tsx):
//   - the quick path: a Markdown ZIP or a CSV dropped on the first step is
//     recognised, "Was & wohin" shows what was found, "Jetzt importieren"
//     imports with the defaults and "Öffnen" opens it;
//   - the whole way: Obsidian chosen, the vault uploaded, its preview, an
//     option switched off (the templates folder stays pages), the summary,
//     the import;
//   - the quick search offers "Importieren …"; phones: full screen, no
//     sideways scrolling.
// Screenshots of every step on request: IMPORTWIZ_SHOTS=<folder>.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.IMPORTWIZ_SHOTS || "";

function writeZip(entries: [string, string][]) {
  const zip = new ZipFile();
  for (const [name, data] of entries) zip.addBuffer(Buffer.from(data), name);
  zip.end();
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
}
async function openWizard(page: Page) {
  await page.goto("/#settings/data");
  await page.getByRole("button", { name: "Importieren …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Importieren" });
  await expect(dialog).toBeVisible();
  return dialog;
}
const currentStep = (dialog: Locator) => dialog.getByRole("navigation", { name: "Schritte" }).locator('li[aria-current="step"]');
async function shot(page: Page, name: string) {
  if (!shots) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/after-${name}.png` });
}
async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}
async function pagesWith(page: Page, tag: string) {
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return (boot.pages as { id: string; title: string; kind: string; parent_id: string | null }[]).filter((p) => p.title.includes(tag));
}

test("quick path: a dropped Markdown ZIP is recognised and imported with the defaults", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const tag = `${info.project.name}${Date.now()}`;
  const archive = await writeZip([
    [`Wiki ${tag}/Start ${tag}.md`, `# Start\n\n- [ ] Aufgabe ${tag}\n`],
    [`Wiki ${tag}/Kunden ${tag}.csv`, "Name,Umsatz\nACME,10\nGlobex,20\n"],
  ]);
  const dialog = await openWizard(page);
  await expect(currentStep(dialog)).toContainText("Quelle");
  await dialog.getByLabel("Datei für den Import").setInputFiles({ name: "wiki.zip", mimeType: "application/zip", buffer: archive });
  // Straight to "Was & wohin": the ZIP's names counted in the browser.
  await expect(currentStep(dialog)).toContainText("Was & wohin");
  const found = dialog.getByRole("region", { name: "Vorschau des Imports" });
  await expect(found).toContainText("1 Seite");
  await expect(found).toContainText("1 Datenbank");
  await expect(dialog.getByLabel("Zielbereich des Imports")).toBeVisible();
  if (info.project.name === "mobile") await noSidewaysScroll(page);
  await dialog.getByRole("button", { name: "Jetzt importieren" }).click();
  await expect(dialog.getByText("Import abgeschlossen")).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toContainText("Importiert: 1 Seite, 1 Datenbank, 2 Einträge.");
  await dialog.getByRole("button", { name: "Öffnen" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#page=/);
  const titles = (await pagesWith(page, tag)).map((p) => p.title);
  expect(titles).toContain(`Kunden ${tag}`);
  expect(titles).toContain(`Start ${tag}`);
  expect(errors).toEqual([]);
});

test("quick path: a dropped CSV shows its columns and becomes a new database", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const tag = `${info.project.name}${Date.now()}`;
  const dialog = await openWizard(page);
  await dialog
    .getByLabel("Datei für den Import")
    .setInputFiles({ name: `Kunden ${tag}.csv`, mimeType: "text/csv", buffer: Buffer.from("Name,Umsatz,Seit\nACME,10,2024-01-02\nGlobex,20,2023-05-06\n") });
  await expect(currentStep(dialog)).toContainText("Was & wohin");
  const found = dialog.getByRole("region", { name: "Vorschau des Imports" });
  await expect(found).toContainText("2 Einträge, 3 Spalten");
  await expect(found.getByRole("columnheader", { name: "Umsatz" })).toBeVisible();
  await expect(found.getByRole("cell", { name: "Globex" })).toBeVisible();
  if (info.project.name === "mobile") await noSidewaysScroll(page);
  await dialog.getByRole("button", { name: "Jetzt importieren" }).click();
  await expect(dialog).toContainText("Neue Datenbank: 2 Einträge, 3 Eigenschaften.", { timeout: 30_000 });
  await dialog.getByRole("button", { name: "Öffnen" }).click();
  await expect(page.locator(".title-cell").filter({ hasText: "Globex" }).first()).toBeVisible({ timeout: 20_000 });
  const [database] = await pagesWith(page, tag);
  expect(database.kind).toBe("database");
  expect(errors).toEqual([]);
});

for (const theme of shots ? (["light", "dark"] as const) : (["light"] as const))
  test(`the whole way: Obsidian, preview, an option off, summary, import (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name === "mobile" && !shots, "the full run on desktop");
    const device = info.project.name === "mobile" ? "phone" : "desktop";
    await page.emulateMedia({ colorScheme: theme });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page);
    const tag = `${info.project.name}${theme}${Date.now()}`;
    const vault = await writeZip([
      [".obsidian/app.json", "{}"],
      [".obsidian/templates.json", JSON.stringify({ folder: "Vorlagen" })],
      [`Start ${tag}.md`, `# Start\n\nSiehe [[Notiz ${tag}]].\n`],
      [`Notiz ${tag}.md`, "Eine Notiz.\n"],
      [`Vorlagen/Protokoll ${tag}.md`, "# {{title}}\n\nAm {{date}}\n"],
    ]);
    const dialog = await openWizard(page);
    await shot(page, `1-source-${device}-${theme}`);
    // Step 1: the search finds the tile.
    await dialog.getByLabel("Quelle suchen").fill("obsid");
    await expect(dialog.locator("label[data-source]")).toHaveCount(1);
    await dialog.locator('label[data-source="obsidian"]').click();
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Step 2: where the export is, the file.
    await expect(currentStep(dialog)).toContainText("Datei");
    await expect(dialog.locator("#step-dialog-title")).toBeFocused();
    await expect(dialog).toContainText("So kommst du an deinen Export aus Obsidian");
    await shot(page, `2-file-${device}-${theme}`);
    await dialog.getByLabel("Datei für den Import").setInputFiles({ name: "Tresor.zip", mimeType: "application/zip", buffer: vault });
    // Step 3: the server's preview.
    await expect(currentStep(dialog)).toContainText("Was & wohin");
    const found = dialog.getByRole("region", { name: "Vorschau des Imports" });
    await expect(found).toContainText("Obsidian: Tresor", { timeout: 30_000 });
    await expect(found).toContainText("1 Vorlage");
    await shot(page, `3-what-${device}-${theme}`);
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Step 4: the importer's options.
    await expect(currentStep(dialog)).toContainText("Optionen");
    const templates = dialog.getByRole("switch", { name: "Vorlagen-Ordner als Vorlagen" });
    await expect(templates).toHaveAttribute("aria-checked", "true");
    await templates.click();
    await expect(templates).toHaveAttribute("aria-checked", "false");
    await expect(dialog).toContainText("wird eine normale Seite");
    await shot(page, `4-options-${device}-${theme}`);
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Step 5: the summary, then the import.
    await expect(currentStep(dialog)).toContainText("Import");
    await expect(dialog.locator(".import-wizard-summary")).toContainText("Obsidian");
    await shot(page, `5-import-${device}-${theme}`);
    await dialog.getByRole("button", { name: "Importieren", exact: true }).click();
    await expect(dialog.getByText("Import abgeschlossen")).toBeVisible({ timeout: 30_000 });
    await shot(page, `6-done-${device}-${theme}`);
    // Switched off: the template note is a page like the others.
    const titles = (await pagesWith(page, tag)).map((p) => p.title);
    expect(titles).toContain(`Protokoll ${tag}`);
    expect(titles).toContain(`Start ${tag}`);
    await dialog.getByRole("button", { name: "Fertig" }).click();
    await expect(dialog).toBeHidden();
    expect(errors).toEqual([]);
  });

test("the quick search offers the import", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "a keyboard shortcut");
  await signIn(page);
  await page.goto("/#home");
  const input = page.getByLabel("Suchen oder Befehl");
  await expect(async () => {
    if (!(await input.isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await input.fill("> importieren");
  await expect(page.locator(".command-actions")).toContainText("Importieren …");
  await input.press("Enter");
  await expect(page.getByRole("dialog", { name: "Importieren" })).toBeVisible();
});

test("a second import shows the one that runs, and can cancel it (#1819)", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const job = "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00";
  let cancelled = false,
    asked = 0;
  await page.route("**/api/import/source?*", (route) => route.fulfill({ status: 409, json: { error: "Es läuft schon ein Import. Bitte warte, bis er fertig ist.", running: { job, label: "Notion" } } }));
  // The first answer fails as behind an overloaded server: it asks again.
  await page.route("**/api/import/source/job?*", (route) =>
    asked++ === 0
      ? route.fulfill({ status: 500, json: { error: "Interner Fehler" } })
      : route.fulfill({ json: cancelled ? { status: "failed", code: 499, error: "Der Import wurde abgebrochen." } : { status: "running", progress: 0.42, cancellable: true } }),
  );
  await page.route("**/api/import/source/job", (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: job, action: "cancel" });
    cancelled = true;
    return route.fulfill({ json: { cancelled: true } });
  });
  const dialog = await openWizard(page);
  await dialog.getByLabel("Datei für den Import").setInputFiles({ name: "Notizen.enex", mimeType: "application/xml", buffer: Buffer.from("<en-export></en-export>") });
  await expect(dialog.getByText("Es läuft noch ein Import: „Notion“.", { exact: false })).toBeVisible();
  await expect(dialog.getByText("Wird verarbeitet … 42 %")).toBeVisible({ timeout: 15_000 });
  await noSidewaysScroll(page);
  await dialog.getByRole("button", { name: "Import abbrechen", exact: true }).click();
  await expect(dialog.getByText("wurde abgebrochen, es wurde nichts erstellt", { exact: false })).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole("button", { name: "Noch einmal prüfen", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a Markdown ZIP shows the page it is at and can be cancelled", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const job = "5d1c3f0a-8f7b-4b0e-9a65-2f7f0f6f1a11";
  let cancelled = false;
  const keys: (string | undefined)[] = [];
  await page.route("**/api/import/zip", (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    return route.fulfill({ status: 202, json: { job } });
  });
  await page.route("**/api/import/source/job?*", (route) =>
    route.fulfill({ json: cancelled ? { status: "failed", code: 499, error: "Der Import wurde abgebrochen." } : { status: "running", progress: 0.4, step: { phase: "prepare", done: 8, total: 20 }, cancellable: true } }),
  );
  await page.route("**/api/import/source/job", (route) => {
    cancelled = true;
    return route.fulfill({ json: { cancelled: true } });
  });
  const dialog = await openWizard(page);
  await dialog.getByLabel("Datei für den Import").setInputFiles({ name: "wiki.zip", mimeType: "application/zip", buffer: await writeZip([["Start.md", "# Start\n"]]) });
  await dialog.getByRole("button", { name: "Jetzt importieren" }).click();
  await expect(dialog.getByText("Seite 8 von 20 wird vorbereitet … 40 %")).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole("button", { name: "Import abbrechen", exact: true }).click();
  await expect(dialog.getByText("Es wurde nichts importiert.")).toBeVisible({ timeout: 15_000 });
  expect(keys).toEqual([expect.stringMatching(/^[\w-]{8,}$/)]);
  expect(errors).toEqual([]);
});

test("closing the window lets the import go on, and a message says how it ended", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const tag = `${info.project.name}${Date.now()}`;
  // The preview runs as always; the import itself stands at half way until let go.
  let importing = false,
    held = true;
  await page.route("**/api/import/source?*", (route) => {
    if (!new URL(route.request().url()).searchParams.get("dryRun")) importing = true;
    return route.fallback();
  });
  await page.route("**/api/import/source/job?*", (route) => (importing && held ? route.fulfill({ json: { status: "running", progress: 0.5, cancellable: true } }) : route.fallback()));
  const dialog = await openWizard(page);
  const note = `<en-export><note><title>Notiz ${tag}</title><content><![CDATA[<en-note><div>Text</div></en-note>]]></content></note></en-export>`;
  await dialog.getByLabel("Datei für den Import").setInputFiles({ name: "Notizen.enex", mimeType: "application/xml", buffer: Buffer.from(note) });
  await dialog.getByRole("button", { name: "Jetzt importieren" }).click({ timeout: 30_000 });
  await expect(dialog.getByText("Wird verarbeitet … 50 %")).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole("button", { name: "Import abbrechen", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Der Import läuft im Hintergrund weiter." })).toBeVisible();
  held = false;
  const ended = page.getByRole("status").filter({ hasText: "Importiert:" });
  await expect(ended).toBeVisible({ timeout: 30_000 });
  await ended.getByRole("button", { name: "Öffnen" }).click();
  await expect(page).toHaveURL(/#page=/);
  expect((await pagesWith(page, tag)).length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("files as pages while the server is away: Cancel ends the import, the next one brings only the rest", async ({ page }, info) => {
  test.setTimeout(90_000);
  await signIn(page);
  const tag = `${info.project.name}${Date.now()}`;
  const files = ["Eins", "Zwei"].map((name) => ({ name: `${name} ${tag}.md`, mimeType: "text/markdown", buffer: Buffer.from(`# ${name} ${tag}\n\nText\n`) }));
  let away = true;
  await page.route("**/api/command", async (route) => {
    const body = route.request().postData() ?? "";
    if (away && body.includes('"page.import"') && body.includes(`Zwei ${tag}`)) return route.abort("connectionreset");
    return route.fallback();
  });
  const dialog = await openWizard(page);
  const importBoth = async () => {
    await dialog.getByLabel("Datei für den Import").setInputFiles(files);
    await expect(currentStep(dialog)).toContainText("Was & wohin");
    await dialog.getByRole("button", { name: "Jetzt importieren" }).click();
  };
  await importBoth();
  await expect(dialog.getByText("Keine Verbindung zum Server. Der Import versucht es weiter.").first()).toBeVisible({ timeout: 20_000 });
  await dialog.locator(".import-wizard-running").getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(dialog.getByText("Abgebrochen: 1 von 2 Dateien sind importiert, die übrigen nicht.")).toBeVisible({ timeout: 10_000 });
  away = false;
  await dialog.getByRole("button", { name: "Weiteren Import" }).click();
  await importBoth();
  await expect(dialog.getByText("Import abgeschlossen")).toBeVisible({ timeout: 30_000 });
  expect((await pagesWith(page, tag)).map((p) => p.title).sort()).toEqual([`Eins ${tag}`, `Zwei ${tag}`]);
});
