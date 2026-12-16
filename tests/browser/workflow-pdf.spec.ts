import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// "PDF erzeugen" (#1207) in the workflow editor: added from the palette
// behind a record trigger, the settings of the chosen source and target
// shown (the Files property of the triggering database, a document,
// the layout), and saved with the draft.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function open(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
}

test("the PDF node: added from the palette, its settings follow source and target, saved with the draft", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Editing is for tablets and computers.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const db = createdResult(await command({ action: "page.create", ...where, title: "Rechnungen PDF", kind: "database" })).id;
  const state = await (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: state.database.version,
    fields: [...state.database.fields, { id: "belege", name: "Belege", type: "files" }],
    views: state.database.views,
  });
  const workflow = createdResult(await command({ action: "page.create", ...where, title: "Rechnung als PDF", kind: "workflow" })).id;
  const start = { id: "n_start001", type: "trigger.record.created", typeVersion: 1, label: "Neu", note: "", position: { x: 0, y: 0 }, disabled: false, config: { database: db, includeForm: true } };
  await command({ action: "workflow.draft", pageId: workflow, graph: { nodes: [start], edges: [] } });
  await open(page, workflow);

  await page.locator(".react-flow__node", { hasText: "Neu" }).click();
  await page.locator(".wf-side").getByRole("option", { name: "PDF erzeugen" }).click();
  const panel = page.locator(".wf-panel");
  await expect(panel.getByRole("heading", { name: "PDF erzeugen" })).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  // The triggering record into its Files property by default.
  await expect(panel.getByLabel("PDF aus")).toHaveValue("record");
  await expect(panel.getByLabel("Ablegen")).toHaveValue("record");
  await expect(panel.getByLabel("Layout")).toHaveValue("");
  await expect(panel.getByLabel("Druckvorlage")).toBeVisible();
  const files = panel.getByLabel("Dateien-Eigenschaft");
  await expect(files.locator("option", { hasText: "Belege" })).toHaveCount(1);
  await files.selectOption("belege");
  await panel.getByRole("textbox", { name: "Dateiname (optional, mit Platzhaltern)", exact: true }).fill("Rechnung");
  await page.screenshot({ path: info.outputPath("workflow-pdf-record.png") });

  // A view's records into a document: other settings.
  await panel.getByLabel("PDF aus").selectOption("view");
  await expect(panel.getByLabel("Ansicht")).toBeVisible();
  await panel.getByLabel("Ablegen").selectOption("page");
  await expect(panel.getByLabel("Dateien-Eigenschaft")).toBeHidden();
  await expect(panel.getByText("Dokument (leer: die Seite selbst)")).toBeVisible();
  await page.screenshot({ path: info.outputPath("workflow-pdf-view.png") });
  await panel.getByLabel("Ablegen").selectOption("record");
  await panel.getByLabel("PDF aus").selectOption("record");

  await expect
    .poll(async () => {
      const wf = await (await page.request.get(`/api/workflows/${workflow}`)).json();
      const node = wf.draft.graph.nodes.find((n: { type: string }) => n.type === "action.pdf.create");
      return node && node.config;
    }, { timeout: 15_000 })
    .toMatchObject({ source: "record", save: "record", field: "belege", fileName: "Rechnung" });
  expect(errors).toEqual([]);
});
