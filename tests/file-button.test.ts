// Upload buttons are reached with the keyboard: a hidden file input inside a
// <label> drawn as a button takes no focus, so the shared FileButton
// (components/file-button.tsx) is used instead (#2024).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("no hidden file input inside a label", () => {
  const found: string[] = [];
  for (const file of readdirSync("components", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".tsx"))) {
    const source = readFileSync(`components/${file}`, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    for (const label of source.match(/<label\b[\s\S]*?<\/label>/g) ?? [])
      if ((label.match(/<input\b[\s\S]*?\/>/g) ?? []).some((input) => /type="file"/.test(input) && /\shidden\b/.test(input))) found.push(`${file}: ${label.slice(0, 80)}`);
  }
  assert.deepEqual(found, []);
});
