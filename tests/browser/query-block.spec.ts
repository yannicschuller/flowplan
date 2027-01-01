import { test, expect, type Page } from "@playwright/test";

// The query block (#808): "/Abfrage" inserts it with its settings open; a
// filter typed as text shows the matching pages, a new matching page appears
// by itself (the workspace's live signal), and after a reload the block
// keeps its settings. "/Aufgaben-Abfrage" lists tasks; ticking one off in
// the block ticks it off at its source. On phones too.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id as string;
  return { workspaceId: boot.workspace.id as string, spaceId: boot.spaces[0].id as string, command, create };
}

test("a query block from the slash menu shows matching pages, live and after a reload", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await setup(page);
  const mark = `Spec808${info.project.name}${Date.now()}`;
  const host = await create(`Abfrage ${mark}`);
  await create(`${mark} Alpha`);
  let failing = true;
  await page.route("**/api/query-block/options?*", (route) => (failing ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }) : route.continue()));
  await page.goto(`/#page=${host}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/Abfrage");
  await expect(page.locator(".slash-menu")).toContainText("Abfrage");
  await page.keyboard.press("Enter");
  const block = editor.locator(".query-block");
  await expect(block).toHaveCount(1);
  // The settings are open: the filter as text.
  const settings = block.locator(".query-settings");
  await expect(settings).toBeVisible({ timeout: 20_000 });
  // The choices failed to load: said with another try, not as empty lists.
  const failed = settings.locator(".load-failed");
  await expect(failed).toContainText("Konnte nicht geladen werden.");
  failing = false;
  await failed.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(failed).toHaveCount(0);
  await expect(block.locator(".query-block-note")).toContainText("Wähle eine Sammlung");
  // Nothing chosen yet: no "0 Treffer", and the settings say the same (#1646).
  await expect(block.locator(".query-block-count")).toHaveCount(0);
  await expect(settings.locator(".collection-empty")).toContainText("Füge mindestens eine hinzu");
  // Its buttons directly below, without an empty list between them.
  const note = (await settings.locator(".collection-empty").boundingBox())!;
  expect((await settings.locator(".collection-group-actions").first().boundingBox())!.y - note.y - note.height).toBeLessThan(20);
  // The heading (#1344): one compact line, and a space typed between two
  // words stays (it was trimmed away on every keystroke).
  const heading = settings.getByRole("textbox", { name: "Überschrift", exact: true });
  await heading.click();
  await page.keyboard.type("Meine Seiten");
  await expect(heading).toHaveValue("Meine Seiten");
  expect((await heading.boundingBox())!.height).toBeLessThan(48);
  await expect(block).toContainText("Meine Seiten");
  await settings.getByRole("button", { name: "Als Text bearbeiten" }).click();
  await settings.getByRole("textbox", { name: "Abfrage", exact: true }).fill(`title:${mark}`);
  const results = block.locator(".query-block-results");
  await expect(results).toContainText(`${mark} Alpha`, { timeout: 20_000 });
  await expect(results).not.toContainText(`Abfrage ${mark}`.replace(mark, "x"));
  // As a table with the space as a column.
  await settings.getByRole("button", { name: "Tabelle", exact: true }).click();
  await settings.getByRole("checkbox", { name: "Bereich", exact: true }).check();
  await expect(results.locator("table.query-table th")).toContainText(["Titel", "Geändert", "Bereich"]);
  await settings.getByRole("button", { name: "Fertig" }).click();
  await expect(settings).toHaveCount(0);
  // A new matching page appears without a reload.
  await create(`${mark} Beta`);
  await expect(results).toContainText(`${mark} Beta`, { timeout: 30_000 });
  // The settings are saved in the document.
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${host}`)).json()).html as string, { timeout: 20_000 })
    .toContain("data-query-block");
  await page.reload();
  const again = page.getByLabel("Dokumentinhalt", { exact: true }).locator(".query-block");
  await expect(again.locator("table.query-table")).toContainText(`${mark} Alpha`, { timeout: 30_000 });
  await expect(again.locator("table.query-table")).toContainText(`${mark} Beta`);
  // A link opens the page.
  await again.getByRole("link", { name: `${mark} Alpha` }).click();
  await expect(page).toHaveURL(/#page=/);
  expect(errors).toEqual([]);
});

test("a task query lists tasks and ticks them off at their source", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { workspaceId, spaceId, command, create } = await setup(page);
  // The task in a page of its own: the block shows the first 10 tasks (by
  // due date), and the specs before this one leave open tasks with dates in
  // the own page "Aufgaben" – this one was cut off there (#1214).
  const text = `Spec808 Aufgabe ${info.project.name} ${Date.now()}`;
  const source = await command({
    action: "page.import",
    workspaceId,
    spaceId,
    title: `Aufgabenquelle ${Date.now()}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${text}</p></li></ul>`,
    format: "html",
  });
  const host = await create(`Aufgaben-Abfrage ${Date.now()}`);
  await page.goto(`/#page=${host}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/Aufgaben-Abfrage");
  await page.keyboard.press("Enter");
  const block = editor.locator(".query-block");
  const settings = block.locator(".query-settings");
  await expect(settings).toBeVisible({ timeout: 20_000 });
  // Every open task below its page.
  await settings.getByRole("combobox", { name: "Zugewiesen an" }).selectOption("any");
  await settings.getByRole("combobox", { name: "Wo", exact: true }).selectOption("page");
  const where = settings.getByRole("combobox", { name: "Seite", exact: true });
  await expect(where.locator(`option[value="${source.id}"]`)).toHaveCount(1, { timeout: 20_000 });
  await where.selectOption(source.id);
  await settings.getByRole("button", { name: "Fertig" }).click();
  const row = block.locator(".query-task", { hasText: text });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.getByRole("checkbox").check();
  // Ticked off in its document.
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${source.id}`)).json()).html as string, { timeout: 20_000 })
    .toMatch(/data-checked="true"/);
  // Open tasks only: it leaves the block.
  await expect(row).toHaveCount(0, { timeout: 20_000 });
  expect(errors).toEqual([]);
});
