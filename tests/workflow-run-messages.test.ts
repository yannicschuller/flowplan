// Messages of workflow runs in the reader's language (#849): the server
// stores a step's error and a run's error in German, the run history, the
// node panel and the test bar show them through modules/i18n/i18n-errors.ts. A step
// aiming at a page or record from the trigger's example data says what to
// pick in the dry run, and the example workflow of the seeded account
// (scripts/production-server.mjs) passes its dry run in a fresh workspace.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkflowEdge, WorkflowNode } from "../modules/workflows/graph";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workflow-messages-"));
const { id, run, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { englishMessage, localizedMessage } = await import("../modules/i18n/i18n-errors");
const { registerCatalog } = await import("../modules/i18n/i18n-catalogs");
const { SAMPLE_PAGE, SAMPLE_RECORD } = await import("../modules/workflows/nodes/types");
const { exampleWorkflowGraph } = await import("../scripts/production-server.mjs");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("Mara");
const wid = await createWorkspace(owner.id, "Flows");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
const page = async (title: string, parentId?: string) =>
  createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document", ...(!!parentId && { parentId }) })).id;
const node = (nid: string, type: string, config: WorkflowNode["config"]) => ({ id: nid, type, typeVersion: 1, label: nid, note: "", position: { x: 0, y: 0 }, disabled: false, config });
const edge = (from: string, to: string): WorkflowEdge => ({ id: `e_${from}_${to}`, from: { node: from, port: "out" }, to: { node: to, port: "in" } });

type Draft = { nodes: WorkflowNode[]; edges: { id: string; from: WorkflowEdge["from"]; to: { node: string; port: string } }[] };
type TriggerData = { kind: "sample" } | { kind: "page"; pageId: string } | { kind: "custom"; output: { inputs: { Seite: string }; startedBy: null; source: "workflow" } };

// Saves the graph as the draft of a new workflow and dry-runs it.
async function dryRun(graph: Draft, data: TriggerData = { kind: "sample" }) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title: "Flow" })).id;
  await act({ action: "workflow.draft", pageId, graph });
  const started = await act({ action: "workflow.test", pageId, mode: "dry", data });
  assert.equal(started.ok, true, JSON.stringify(started.issues));
  await drainWorkflows();
  const [runRow] = await all<{ status: string; error: string | null }>("SELECT status,error FROM workflow_runs WHERE id=?", started.runId);
  const steps = await all<{ node_id: string; status: string; error: string | null }>("SELECT node_id,status,error FROM workflow_steps WHERE run_id=?", started.runId);
  return { ...runRow, steps };
}

test("stored German run messages are shown in English, unknown ones as they are", () => {
  assert.equal(englishMessage("Seite nicht gefunden."), "Page not found.");
  assert.equal(localizedMessage("Seite nicht gefunden.", "en"), "Page not found.");
  // German readers see what the server stored.
  assert.equal(localizedMessage("Seite nicht gefunden.", "de"), "Seite nicht gefunden.");
  assert.equal(englishMessage(SAMPLE_PAGE), "The trigger’s example data names no real page. Under “Data of the trigger”, choose a page or the last real event.");
  assert.equal(englishMessage(SAMPLE_RECORD), "The trigger’s example data names no real record. Under “Data of the trigger”, choose a record or the last real event.");
  assert.equal(englishMessage("Kein Wert für n_trigger.page.parent."), "No value for n_trigger.page.parent.");
  assert.equal(englishMessage("Höchstens 20 Empfänger je Schritt."), "At most 20 recipients per step.");
  assert.equal(englishMessage("Name erwartet bei Zeichen 4."), "Name expected at character 4.");
  assert.equal(englishMessage("„}“ erwartet bei Zeichen 9."), "“}” expected at character 9.");
  assert.equal(englishMessage("Mehr als die Hälfte der letzten Läufe in einer Stunde ist fehlgeschlagen."), "More than half of the last runs within an hour failed.");
  // What has no English (an HTTP node's answer, a person's own text) stays as it is.
  assert.equal(localizedMessage("HTTP 502 von api.example.test", "en"), "HTTP 502 von api.example.test");
  assert.equal(localizedMessage("Bitte bis Freitag ergänzen", "en"), "Bitte bis Freitag ergänzen");
  // Further languages use their catalogue, English where it has none yet.
  registerCatalog("fr", JSON.parse(readFileSync(new URL("../locales/fr.json", import.meta.url), "utf8")));
  assert.notEqual(localizedMessage("Seite nicht gefunden.", "fr"), "Seite nicht gefunden.");
  assert.equal(localizedMessage("HTTP 502 von api.example.test", "fr"), "HTTP 502 von api.example.test");
});

test("every German step error of the workflow nodes has an English version", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
  const missing: string[] = [];
  for (const file of files("modules/workflows"))
    for (const [, quote, text] of readFileSync(file, "utf8").matchAll(/new (?:StepError|PlaceholderError|ValueError)\(\s*(["`])((?:\\.|(?!\1).)*)\1/g)) {
      // Values as a number, which is what the patterns of modules/i18n/i18n-errors.ts expect.
      const sample = quote === "`" ? text.replace(/\$\{[^}]*\}/g, "5") : text;
      if (/[äöüß]|\b(nicht|kein\w*|Keine?|Ungültig\w*|Unbekannt\w*|Die|Der|Das|Diese\w*|Zu)\b/.test(sample) && englishMessage(sample) === sample) missing.push(`${file}: ${text}`);
    }
  assert.deepEqual(missing, []);
});

test("a page from the trigger's example data: the step says what to pick, in either language", async () => {
  const brief = await page("Brief");
  const graph = {
    nodes: [
      node("n_trigger", "trigger.page.created", { scope: { kind: "below", pageId: brief, depth: "children" } }),
      node("n_append", "action.page.append", { page: "{{n_trigger.page.parent}}", blocks: [{ type: "bullet", text: "{{n_trigger.page.link}}" }] }),
    ],
    edges: [edge("n_trigger", "n_append")],
  };
  const sample = await dryRun(graph);
  assert.equal(sample.status, "failed");
  assert.equal(sample.error, SAMPLE_PAGE);
  assert.equal(sample.steps.find((s) => s.node_id === "n_append")?.error, SAMPLE_PAGE);
  assert.match(localizedMessage(sample.error!, "en"), /^The trigger’s example data names no real page/);
  // With a real page as the trigger's data, as the message says, it passes.
  const child = await page("Kickoff", brief);
  const real = await dryRun(graph, { kind: "page", pageId: child });
  assert.equal(real.status, "succeeded", JSON.stringify(real));
  // A page from a placeholder that does not exist is still "not found" –
  // in the reader's language.
  const missing = await dryRun(
    {
      nodes: [
        node("n_starter", "trigger.manual", { inputs: [{ name: "Seite", type: "text", required: false }] }),
        node("n_append", "action.page.append", { page: "{{n_starter.inputs.Seite}}", blocks: [{ type: "bullet", text: "x" }] }),
      ],
      edges: [edge("n_starter", "n_append")],
    },
    { kind: "custom", output: { inputs: { Seite: id() }, startedBy: null, source: "workflow" } },
  );
  assert.equal(missing.status, "failed");
  assert.equal(missing.error, "Seite nicht gefunden.");
  assert.equal(localizedMessage(missing.error!, "en"), "Page not found.");
});

test("a record from the trigger's example data: the step says to pick a record", async () => {
  const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tickets" })).id;
  const result = await dryRun({
    nodes: [node("n_trigger", "trigger.page.created", { scope: { kind: "workspace" } }), node("n_update", "action.record.update", { record: "{{n_trigger.page.id}}", database: db, values: {} })],
    edges: [edge("n_trigger", "n_update")],
  });
  assert.equal(result.status, "failed");
  assert.equal(result.error, SAMPLE_RECORD);
});

test("the seeded account's example workflow passes its dry run with the example data", async () => {
  for (const language of ["de", "en"]) {
    const brief = await page(language === "de" ? "Projektbriefing" : "Project brief");
    const graph = exampleWorkflowGraph(language, brief);
    const result = await dryRun(graph);
    assert.equal(result.status, "succeeded", JSON.stringify(result));
    assert.ok(result.steps.every((s) => s.status === "succeeded"), JSON.stringify(result.steps));
  }
});
