import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { utilityStyles } from "./helpers/tailwind";

test("Add attendees stays circular with a dashed border until hover or expansion", async () => {
  const source = readFileSync("modules/meetings/ui/meeting-block.tsx", "utf8");
  const button = source.match(/<button\b[^<]*className="([^"]+)"[^<]*"Add attendees"/);
  assert.ok(button);
  const classes = button[1].split(/\s+/);
  const [style, ...utilities] = await utilityStyles([button[1], ...classes]);
  assert.deepEqual(utilities.map((u) => u["border-radius"]).filter(Boolean), ["50%"]);
  assert.equal(style.width, "calc(var(--spacing) * 6)");
  assert.equal(style.height, style.width);
  assert.equal(style["border-style"], "dashed");
  for (const variant of ["hover", "touch-hover", "aria-expanded"]) {
    assert.ok(classes.includes(`${variant}:border-solid`), variant);
  }
});

test("the survey question title has a single bottom rule that changes color on focus", async () => {
  const source = readFileSync("modules/forms/ui/survey-question-editor.tsx", "utf8");
  const title = source.match(/<label className="question-title">[^<]*<textarea\s+className="([^"]+)"/);
  assert.ok(title);
  const classes = title[1].split(/\s+/);
  const [style, ...utilities] = await utilityStyles([title[1], ...classes]);
  assert.deepEqual(utilities.map((u) => u["border-style"]).filter(Boolean), ["none none solid"]);
  assert.equal(style["border-bottom-width"], "1px");
  assert.equal(style["border-bottom-color"], "var(--border)");
  assert.ok(classes.includes("focus:border-b-primary"));
});
