// Mistakes of style sheets that only a phone shows, in every one of them.
// (What a `(hover: hover)` block hides: tests/hover-touch.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "..", "app");
const sheets = readdirSync(dir)
  .filter((f) => f.endsWith(".css"))
  .map((file) => ({ file: `app/${file}`, css: readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")) }));
const line = (css: string, at: number) => css.slice(0, at).split("\n").length;

test("what a finger needs does not wait for (hover: none) alone", () => {
  // An iPad with a trackpad and some Android phones report a hover while the
  // person taps: `(hover: none), (any-pointer: coarse)` (#1354, #1567).
  const found = sheets.flatMap(({ file, css }) =>
    [...css.matchAll(/@media ([^{]+)\{/g)].filter((m) => /\(hover: none\)/.test(m[1]) && !/pointer: coarse/.test(m[1])).map((m) => `${file}:${line(css, m.index)}`),
  );
  assert.deepEqual(found, []);
});

test("rows right above the keyboard end before the button that hides it", () => {
  // .hide-keyboard-fab lay on the icons of a mail's row and on the send
  // button of the AI's and a call's chat.
  const css = sheets.find((s) => s.file === "app/globals.css")!.css;
  const rule = /html\.keyboard-docked:has\(\.hide-keyboard-fab\) :is\(([^{]*)\) \{\s*padding-right: calc\(var\(--control-touch\)/.exec(css)?.[1] ?? "";
  for (const row of [".chat-composer-bar", ".mail-compose-foot", ".ai-ask-tools", ".call-chat-form"]) assert.ok(rule.includes(row), row);
});

test("nothing is as tall as the screen without its toolbars", () => {
  // On a phone 100vh is the screen with the browser's bars folded away: the
  // end of such a panel lies behind them. dvh is what is really there. A vh
  // line just before the same property in dvh is a fallback.
  const ALLOWED: Record<string, string> = {
    "app/call-view.css height: 100vh": "the browser's own full screen has no bars",
    "app/globals.css height: 100vh": "what takes the taps below the keyboard's end, down past the screen",
    "app/globals.css height: 400vh": "the ink's touch shield, larger than any screen",
  };
  const found: string[] = [];
  for (const { file, css } of sheets) {
    for (const m of css.matchAll(/(?<![\w-])((?:min-|max-)?height):([^;{}]*?)\b(\d+)vh\b[^;{}]*;([^;}]*)/g)) {
      if (Number(m[3]) < 80) continue;
      // The last way out of var(…, 100vh) stands beside a smaller limit.
      if (/var\([^)]*,\s*$/.test(m[2])) continue;
      if (m[4].includes(`${m[1]}:`) && m[4].includes("dvh")) continue;
      if (/@media print\s*\{[^@]*$/.test(css.slice(0, m.index))) continue;
      found.push(`${file}:${line(css, m.index)} ${m[1]}: ${(m[2] + m[3]).trim()}vh`);
    }
  }
  assert.deepEqual(
    found.filter((x) => !ALLOWED[x.replace(/:\d+ /, " ")]),
    [],
  );
});

test("safe areas come from --safe-*, not from env()", () => {
  // The Android app keeps the page clear of the system bars itself and sets
  // --safe-* to 0 there; env() still reports them, and the room doubled (#61).
  const found = sheets.flatMap(({ file, css }) =>
    [...css.matchAll(/^(.*)env\(safe-area-inset/gm)].filter((m) => !/^\s*--safe-(top|right|bottom|left):/.test(m[1])).map((m) => `${file}:${line(css, m.index)}`),
  );
  assert.deepEqual(found, []);
});
