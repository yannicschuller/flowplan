import { test, expect } from "@playwright/test";

// PDF templates (#1206): the editor from the database's export menu (a
// template saved, its preview drawn, a mistake shown with its line), then
// "PDF (aktuelle Ansicht)" with the template chosen gives a PDF file.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a database's PDF template: edit with preview and errors, then download a PDF with it", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Einsätze ${Date.now()}`, kind: "database" })).id;
  const titleField = (await (await page.request.get(`/api/pages/${db}`)).json()).database.fields[0].id;
  for (const name of ["Wartung Nord", "Wartung Süd"]) await command({ action: "row.create", pageId: db, cells: { [titleField]: name } });
  await page.goto(`/#page=${db}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
  await expect(page.getByText("Wartung Süd").first()).toBeVisible();

  await page.getByRole("button", { name: "Exportieren", exact: true }).click();
  await page.getByRole("menuitem", { name: "PDF-Vorlagen …" }).click();
  const editor = page.getByRole("dialog", { name: "PDF-Vorlagen" });
  await expect(editor).toBeVisible();
  // On phones source and preview take turns (a switch above them).
  const panes = editor.getByRole("group", { name: "Anzeigen" });
  const pane = async (name: "Quelltext" | "Vorschau") => {
    if (await panes.isVisible()) await panes.getByRole("button", { name }).click();
  };
  // The starter template, previewed with sample data.
  await pane("Vorschau");
  await expect(editor.locator(".pdf-template-page").first()).toBeVisible({ timeout: 30_000 });
  await pane("Quelltext");
  // A template without a name is not saved: "Neue Vorlage" is only the hint.
  await expect(editor.getByLabel("Name")).toHaveValue("");
  await expect(editor.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await editor.getByLabel("Name").fill("Servicebericht");
  const source = editor.getByLabel("Typst-Quelltext");
  // The buttons stay in view: at the top of a long template, and over the
  // preview, which a phone shows instead of the template (#2081).
  const save = editor.getByRole("button", { name: "Speichern" });
  const inView = async () => {
    await editor.evaluate((dialog) => dialog.scrollTo(0, 0));
    await expect(save).toBeInViewport({ ratio: 1 });
  };
  await source.evaluate((el) => (el.style.height = "1600px"));
  await inView();
  await source.evaluate((el) => (el.style.height = ""));
  await pane("Vorschau");
  await inView();
  await pane("Quelltext");
  // The source is as close to its label as the name to its own.
  const close = await editor.evaluate((dialog) => {
    const labels = [...dialog.querySelectorAll(".pdf-template-form .pdf-template-field > span:not(.fp-select)")];
    return [labels[0], labels.at(-1)!].map((label) => (label.nextElementSibling ?? dialog.querySelector(".pdf-template-source"))!.getBoundingClientRect().top - label.getBoundingClientRect().bottom);
  });
  expect(Math.abs(close[0] - close[1]), String(close)).toBeLessThanOrEqual(1);
  // A mistake: the message names its line.
  await source.fill(`#import "/flowplan.typ": *\n= Bericht\n#nichtda`);
  await expect(editor.getByRole("alert")).toContainText("Zeile 3", { timeout: 30_000 });
  await source.fill(`#import "/flowplan.typ": *\n#show: flowplan-style\n#for r in data.records [\n  #pagebreak(weak: true)\n  = #r.title\n  #properties(r)\n]`);
  await expect(editor.getByRole("alert")).toHaveCount(0, { timeout: 30_000 });
  // The pages drawn (pdf.js) before the screenshot.
  await expect.poll(async () => await editor.locator(".pdf-template-page").first().evaluate((c) => (c as HTMLCanvasElement).width), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `test-results/pdf-templates-editor-${info.project.name}.png` });
  if (await panes.isVisible()) {
    // The code at the size of the other code fields (a phone here), lines not wrapped.
    expect(await source.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).whiteSpace])).toEqual(["15px", "pre"]);
    await pane("Vorschau");
    await expect(editor.locator(".pdf-template-page").first()).toBeVisible();
    await page.screenshot({ path: `test-results/pdf-templates-preview-${info.project.name}.png` });
    await pane("Quelltext");
  }
  await editor.getByRole("button", { name: "Speichern" }).click();
  await expect(editor.locator(".pdf-template-list")).toContainText("Servicebericht");
  // Changes that are not saved go only after a question: with Escape,
  // "Schließen" and another template; an untouched new one goes without.
  const question = page.getByRole("alertdialog", { name: /^Verwerfen\?/ });
  const list = editor.locator(".pdf-template-list");
  await list.getByRole("button", { name: "Neue Vorlage" }).click();
  await expect(editor.getByLabel("Name")).toHaveValue("");
  await expect(editor.getByLabel("Name")).toHaveAttribute("placeholder", "Neue Vorlage");
  await list.getByRole("button", { name: "Servicebericht" }).click();
  await expect(editor.getByLabel("Name")).toHaveValue("Servicebericht");
  await editor.getByLabel("Name").fill("Entwurf");
  for (const leave of [() => page.keyboard.press("Escape"), () => editor.locator(".modal-actions").getByRole("button", { name: "Schließen" }).click(), () => list.getByRole("button", { name: "Neue Vorlage" }).click()]) {
    await leave();
    await question.getByRole("button", { name: "Weiter bearbeiten" }).click();
    await expect(question).toHaveCount(0);
    await expect(editor.getByLabel("Name")).toHaveValue("Entwurf");
  }
  await list.getByRole("button", { name: "Servicebericht" }).click();
  await question.getByRole("button", { name: "Verwerfen" }).click();
  await expect(editor.getByLabel("Name")).toHaveValue("Servicebericht");
  await editor.locator(".modal-actions").getByRole("button", { name: "Schließen" }).click();

  // The dialog offers it as the database's default.
  await page.getByRole("button", { name: "Exportieren", exact: true }).click();
  await page.getByRole("menuitem", { name: "PDF (aktuelle Ansicht)" }).click();
  const dialog = page.getByRole("dialog", { name: "PDF herunterladen" });
  await expect(dialog.getByLabel("PDF-Vorlage")).toHaveValue(/[0-9a-f-]{36}/);
  await page.screenshot({ path: `test-results/pdf-templates-dialog-${info.project.name}.png` });
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "PDF herunterladen" }).click()]);
  const bytes = await (await import("node:fs/promises")).readFile((await download.path())!);
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  // One page per record from the template's loop (no title page, no contents).
  expect(bytes.toString("latin1")).toMatch(/\/Type\s*\/Pages\b[^>]*?\/Count\s+2\b/);
  expect(errors).toEqual([]);
});
