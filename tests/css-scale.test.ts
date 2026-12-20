// The scale (#1354): same elements look the same. Corners, font sizes and
// colours in app/*.css come from the tokens of app/globals.css
// (--radius-*, --text-*, the colour tokens; DESIGN.md "Skala"). The raw
// values still there are counted per file in
// tests/fixtures/css-scale-allowlist.json, and that list may only shrink:
// a file with more raw values than listed fails, a file with fewer prints a
// hint to tighten the list (node --import tsx scripts/css-scale.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ALLOWLIST_FILE, CATEGORIES, countRaw, currentCounts, tighten, type Allowlist } from "../scripts/css-scale";

const list = JSON.parse(readFileSync(ALLOWLIST_FILE, "utf8")) as Allowlist;
const current = currentCounts();

const HINT = {
  radius: "var(--radius-xs|sm|md|lg|full)",
  fontSize: "var(--text-xs|sm|md|base|lg|xl)",
  hex: "a colour token (var(--text), var(--muted), var(--danger), …)",
};

test("no style sheet has more raw corners, font sizes or hex colours than its allow-list entry", () => {
  const over: string[] = [];
  for (const [file, counts] of Object.entries(current))
    for (const c of CATEGORIES) {
      const allowed = list[file]?.[c] ?? 0;
      if (counts[c] > allowed) over.push(`${file}: ${counts[c]} raw ${c} (allowed ${allowed}) – use ${HINT[c]}`);
    }
  assert.deepEqual(over, [], `New CSS uses the scale tokens (DESIGN.md "Skala"); ${ALLOWLIST_FILE} may only shrink`);
});

test("the allow-list is tight (a hint, not a failure)", (t) => {
  const tighter = tighten(list, current);
  const lower: string[] = [];
  for (const file of Object.keys(list)) {
    if (!existsSync(file)) {
      lower.push(`${file}: no longer exists`);
      continue;
    }
    for (const c of CATEGORIES)
      if ((tighter[file]?.[c] ?? 0) < (list[file][c] ?? 0)) lower.push(`${file}: ${c} ${list[file][c]} → ${tighter[file]?.[c] ?? 0}`);
  }
  if (lower.length) t.diagnostic(`fewer raw values than allowed – tighten ${ALLOWLIST_FILE} with \`node --import tsx scripts/css-scale.ts\`:\n${lower.join("\n")}`);
});

test("the scale tokens are defined in :root, K-Note type steps and aliases", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const root = css.slice(css.indexOf(":root {"), css.indexOf("\n}", css.indexOf(":root {")));
  const token = (name: string) => new RegExp(`\\n\\s*--${name}: ([^;]+);`).exec(root)?.[1].trim();
  const expect = {
    "radius-xs": "4px", "radius-sm": "6px", "radius-md": "8px", "radius-lg": "12px", "radius-full": "999px",
    "text-xs": "12px", "text-sm": "12px", "text-md": "14px", "text-base": "16px", "text-lg": "18px", "text-xl": "20px",
    "control-sm": "28px", "control-md": "32px", "control-lg": "36px", "control-touch": "44px",
    "space-1": "4px", "space-2": "8px", "space-3": "12px", "space-4": "16px", "space-5": "20px", "space-6": "24px", "space-7": "28px", "space-8": "32px",
  };
  for (const [name, value] of Object.entries(expect)) assert.equal(token(name), value, `--${name}`);
  const steps = [...root.matchAll(/\n\s*--text-([\w-]+):/g)].map((m) => m[1]).sort();
  assert.deepEqual(steps, ["2xs", "base", "display-22", "display-24", "display-26", "display-28", "display-30", "display-32", "display-34", "display-36", "display-40", "display-42", "display-46", "field", "fixed-2xs", "fixed-base", "fixed-lg", "fixed-md", "fixed-sm", "fixed-sm-plus", "fixed-xs", "fixed-xs-plus", "heading-1", "heading-2", "lg", "login-title", "md", "md-plus", "menu-row", "monitoring-small", "monitoring-value", "page-title", "page-title-compact", "section-title", "settings-title", "settings-title-compact", "sidebar", "sm", "sm-plus", "xl", "xs", "xs-plus"], "keep the K-Note type scale and aliases stable");
});

test("the counter sees raw values and leaves tokens alone", () => {
  const css = `
    :root { --radius-md: 8px; --tone: #123456; }
    .a:hover { border-radius: 10px; font-size: 12.5px; color: #fff; }
    .b { border-top-left-radius: 2px; border-radius: var(--radius-md) 0 0 6px; font: 600 13px/1.4 var(--font-ui); }
    .c { border-radius: 50%; font-size: var(--text-sm); background: var(--tone, #abcdef); }
    /* .d { border-radius: 7px; color: #000; } */
  `;
  assert.deepEqual(countRaw(css), { radius: 2, fontSize: 2, hex: 2 });
});
