// The whiteboard's moderation tools (components/whiteboard/whiteboard.tsx,
// facilitation.tsx): one setup panel at a time, panels that fit their width,
// and the running tools stacked in one column instead of on top of each
// other. The browser checks are in tests/browser/whiteboard-facilitation.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const board = readFileSync("components/whiteboard/whiteboard.tsx", "utf8");
const facilitation = readFileSync("components/whiteboard/facilitation.tsx", "utf8");
const css = readFileSync("app/globals.css", "utf8");
const rule = (selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css);
  assert.ok(match, selector);
  return match[1];
};

test("one setup panel at a time: vote, timer, private mode and estimating share one state", () => {
  assert.match(board, /\[toolPanel, setToolPanel\] = useState<ToolPanel \| null>\(null\)/);
  assert.doesNotMatch(board, /votingOpen|timerOpen/);
  // facilitation.tsx keeps no panel state of its own.
  assert.doesNotMatch(facilitation, /useState<"private" \| "estimate"/);
  assert.match(facilitation, /const \{ panel, setPanel \} = o;/);
  assert.match(board, /panel: toolPanel,\s*setPanel: setToolPanel,/);
  // Opening a menu (Moderation, "+", actions) closes the setup panel.
  assert.match(board, /const closePopovers = \(\) => \{[^}]*setToolPanel\(null\);[^}]*\};/);
});

test("the running tools sit in one column at the top", () => {
  const running = board.indexOf('<div className="wb-running"');
  assert.ok(running > 0);
  const end = board.indexOf("{facilitation.banners}", running);
  for (const part of ['className="wb-presenting"', "className={`wb-timer"]) {
    const at = board.indexOf(part, running);
    assert.ok(at > running && at < end, part);
  }
  assert.match(rule(".wb-running"), /display: grid;[\s\S]*gap: 6px;/);
  for (const selector of [".wb-timer", ".wb-presenting"]) assert.doesNotMatch(rule(selector), /position: absolute/, selector);
});

test("a setup panel fits its width: no sideways scrolling, long labels wrap", () => {
  const panel = rule(".wb-panel");
  assert.match(panel, /box-sizing: border-box;/);
  assert.match(panel, /max-width: calc\(100% - 24px\);/);
  assert.match(panel, /overflow: hidden auto;/);
  assert.match(panel, /grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(rule(".wb-panel .wb-check"), /white-space: normal;/);
  assert.match(rule(".wb-panel :is(input:not([type=\"checkbox\"]), .fp-select, .button)"), /max-width: 100%;/);
});
