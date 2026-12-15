import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// "KI: Titel erzeugen" (#845) in the workflow editor: added from the
// palette behind a manual trigger, set to a page from a placeholder, the
// pattern checked as you type (a property on a page is an error, "…" is
// needed), and the settings saved with the draft.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function open(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
}

test("the title node: added from the palette, its settings checked and saved with the draft", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Editing is for tablets and computers.");
  test.setTimeout(120_000);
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
  const workflow = createdResult(await command({ action: "page.create", ...where, title: "Seiten benennen", kind: "workflow" })).id;
  const start = { id: "n_start001", type: "trigger.manual", typeVersion: 1, label: "Start", note: "", position: { x: 0, y: 0 }, disabled: false, config: { inputs: [{ name: "seite", type: "text", required: true }] } };
  await command({ action: "workflow.draft", pageId: workflow, graph: { nodes: [start], edges: [] } });
  await open(page, workflow);

  // Behind the trigger, from the palette's AI group.
  await page.locator(".react-flow__node", { hasText: "Start" }).click();
  await page.locator(".wf-side").getByRole("option", { name: "KI: Titel erzeugen" }).click();
  const panel = page.locator(".wf-panel");
  await expect(panel.getByRole("heading", { name: "KI: Titel erzeugen" })).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  // A record by default: the record's settings, no page.
  await expect(panel.getByLabel("Titel für")).toHaveValue("record");
  await expect(panel.getByLabel("Titel aus")).toBeVisible();
  await expect(panel.getByLabel("Titel ersetzen")).toHaveValue("default");

  // A page from the trigger's input.
  await panel.getByLabel("Titel für").selectOption("page");
  await expect(panel.getByLabel("Titel aus")).toBeHidden();
  await panel.getByRole("radio", { name: "Aus Platzhalter" }).check();
  await panel.getByRole("textbox", { name: "Platzhalter oder Seiten-ID" }).fill("{{Start.inputs.seite}}");
  await panel.getByLabel("Bezeichnung").fill("Titel erzeugen");

  // The pattern, checked as you type.
  const pattern = panel.getByLabel("Muster (optional)");
  await pattern.fill("[{Kategorie}] …");
  const issues = panel.getByRole("list", { name: "Prüfung" });
  await expect(issues).toContainText("Eigenschaften wie {…} gibt es im Muster nur bei Einträgen.");
  await pattern.fill("Rechnung");
  await expect(issues).toContainText("Das Muster braucht genau ein „…“ für den erzeugten Teil.");
  await pattern.fill("Rechnung: …");
  await expect(panel.getByText("Das Muster braucht genau ein")).toHaveCount(0);
  await expect(panel.getByText("Eigenschaften wie {…}")).toHaveCount(0);
  await panel.getByLabel("Höchstens Zeichen").fill("60");
  await panel.getByLabel("Titel ersetzen").selectOption("always");

  // Saved with the draft.
  await expect
    .poll(async () => {
      const state = await (await page.request.get(`/api/workflows/${workflow}`)).json();
      const node = state.draft.graph.nodes.find((n: { type: string }) => n.type === "ai.title");
      return node && { label: node.label, ...node.config };
    }, { timeout: 15_000 })
    .toMatchObject({ label: "Titel erzeugen", target: "page", page: "{{n_start001.inputs.seite}}", pattern: "Rechnung: …", maxLength: 60, overwrite: "always" });
  // The card says what it names.
  await expect(page.locator(".react-flow__node", { hasText: "Titel erzeugen" })).toContainText("Rechnung: …");
  expect(errors).toEqual([]);
});
