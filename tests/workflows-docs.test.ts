// The node reference of the documentation (docs/content/docs/
// workflow-nodes.md, en/…) names every node of the catalogue, so the two
// cannot drift apart (docs/specs/workflows.md §14).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NODE_TYPES } from "../modules/workflows/catalog";

test("the documentation's node reference names every node of the catalogue", () => {
  for (const file of ["workflow-nodes.md", "en/workflow-nodes.md"]) {
    const path = join("docs", "content", "docs", file);
    assert.ok(existsSync(path), path);
    const text = readFileSync(path, "utf8");
    for (const n of NODE_TYPES) assert.ok(text.includes(`\`${n.type}\``), `${file}: ${n.type}`);
  }
});
test("the in-app help knows the workflow pages", () => {
  const help = readFileSync("modules/ai/help-docs.json", "utf8");
  assert.ok(help.includes("workflow-nodes"));
  assert.ok(help.includes("Workflow-Knopf") || help.includes("Workflow button"));
});
