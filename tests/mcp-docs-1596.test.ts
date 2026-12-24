// #1596: every MCP tool is in the documentation, in German and English, and
// the tables name no tool that does not exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-docs-"));
const { mcpToolNames } = await import("../modules/mcp/mcp");

const caller: Identity = { id: "x", name: "Ada", email: "ada@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "", apiScope: "write", apiAi: true };
const names = mcpToolNames(caller);
const page = (name: string) => readFileSync(new URL(`../docs/content/docs/${name}.md`, import.meta.url), "utf8");

for (const [language, folder] of [["German", ""], ["English", "en/"]] as const)
  test(`the ${language} docs name every MCP tool`, () => {
    assert.ok(names.length > 50 && names.includes("record_activity") && names.includes("post_chat_message"));
    const text = ["mcp", "mcp-tools", "mcp-blocks"].map((name) => page(folder + name)).join("\n");
    assert.deepEqual(names.filter((name) => !text.includes(`\`${name}\``)), []);
    const table = page(`${folder}mcp`)
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .flatMap((line) => [...line.split("|")[1].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));
    assert.ok(table.length > 30);
    assert.deepEqual(table.filter((name) => !names.includes(name)), []);
  });
