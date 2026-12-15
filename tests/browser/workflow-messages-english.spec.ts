import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import type { JsonValue } from "../../modules/shared/json-value";

// A workflow's dry run in the English interface (#849): the step's error,
// stored in German by the server, shows in English in the test bar and in
// the run; the trigger's example data that names no real page says what
// to pick instead of "Page not found".
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.use({ locale: "en-GB", extraHTTPHeaders: { "Accept-Language": "en-GB,en;q=0.9" } });

async function signIn(page: Page) {
  await page.context().addCookies([{ name: "flowplan-lang", value: "en", url: origin }]);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded", workspaceId: boot.workspace.id });
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  return { command, where };
}
const node = (id: string, type: string, label: string, x: number, config: Record<string, JsonValue | undefined>) => ({ id, type, typeVersion: 1, label, note: "", position: { x, y: 0 }, disabled: false, config });
const edge = { id: "e_1", from: { node: "n_trigger1", port: "out" }, to: { node: "n_append1", port: "in" } };

test("a dry run's errors are English in the English interface", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The editor is for tablets and computers.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, where } = await signIn(page);
  const tag = Date.now();

  // 1. A page from the trigger's input that does not exist: "Page not found."
  const missing = createdResult(await command({ action: "page.create", ...where, title: `Missing page ${tag}`, kind: "workflow" })).id;
  await command({
    action: "workflow.draft",
    pageId: missing,
    graph: {
      nodes: [
        node("n_trigger1", "trigger.manual", "Start", 0, { inputs: [{ name: "target", type: "text", required: false }] }),
        node("n_append1", "action.page.append", "Add a line", 300, { page: "{{n_trigger1.inputs.target}}", blocks: [{ type: "bullet", text: "Hello" }] }),
      ],
      edges: [edge],
    },
  });
  await page.goto(`/#page=${missing}`);
  await page.getByRole("button", { name: "Dry run", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Dry run" });
  await dialog.getByLabel("Data of the trigger").selectOption("custom");
  await dialog.getByLabel("target").fill("00000000-0000-4000-8000-000000000000");
  await dialog.getByRole("button", { name: "Start the dry run" }).click();
  const bar = page.locator(".wf-testbar");
  await expect(bar).toContainText("Dry run: failed – Page not found.", { timeout: 30_000 });
  await expect(bar).not.toContainText("Seite");
  // The run itself: the run's and the step's error.
  await bar.getByRole("button", { name: "View the run" }).click();
  await expect(page.locator(".wf-step-error").first()).toHaveText("Page not found.");
  await expect(page.locator("body")).not.toContainText("Seite nicht gefunden");

  // 2. A page from the trigger's example data: what to pick instead.
  const brief = createdResult(await command({ action: "page.create", ...where, title: `Brief ${tag}`, kind: "document" })).id;
  const sample = createdResult(await command({ action: "page.create", ...where, title: `Example data ${tag}`, kind: "workflow" })).id;
  await command({
    action: "workflow.draft",
    pageId: sample,
    graph: {
      nodes: [
        node("n_trigger1", "trigger.page.created", "New sub-page", 0, { scope: { kind: "below", pageId: brief, depth: "children" } }),
        node("n_append1", "action.page.append", "Link it on the brief", 300, { page: "{{n_trigger1.page.parent}}", blocks: [{ type: "bullet", text: "{{n_trigger1.page.link}}" }] }),
      ],
      edges: [edge],
    },
  });
  await page.goto(`/#page=${sample}`);
  await page.getByRole("button", { name: "Dry run", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Dry run" });
  await dialog.getByRole("button", { name: "Start the dry run" }).click();
  await expect(page.locator(".wf-testbar")).toContainText("The trigger’s example data names no real page. Under “Data of the trigger”, choose a page", { timeout: 30_000 });
  expect(errors).toEqual([]);
});
