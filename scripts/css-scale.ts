// The scale guard (#1354): counts, per style sheet in app/, the raw values
// that should come from the scale tokens of app/globals.css – corners in px
// (border-radius and its long forms, above 2 px: hairline details like a
// caret or a progress bar keep 1–2 px), font sizes in px (font-size and the
// font shorthand) and hex colours. Custom property definitions (`--x: …`)
// are the tokens themselves and don't count.
//
// tests/css-scale.test.ts compares the counts with
// tests/fixtures/css-scale-allowlist.json, which may only shrink. After
// moving a file onto the tokens, tighten the list with
//
//   node --import tsx scripts/css-scale.ts
//
// It only lowers counts and drops files that reached zero; it never raises
// a count or adds a file (without a list it writes the current counts).
import { z } from "zod";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ScaleCounts = { radius: number; fontSize: number; hex: number };
export type Allowlist = Record<string, Partial<ScaleCounts>>;

export const ALLOWLIST_FILE = "tests/fixtures/css-scale-allowlist.json";
export const CATEGORIES = ["radius", "fontSize", "hex"] as const;

const RADIUS = /^border(?:-[a-z]+)*-radius$/;
const PX = /(?<![\w.#-])(\d*\.?\d+)px\b/g;
const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;

export function countRaw(source: string): ScaleCounts {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, " ");
  const counts: ScaleCounts = { radius: 0, fontSize: 0, hex: 0 };
  // A declaration: a property, a colon and a value up to `;` or `}` (a
  // selector with a pseudo-class ends in `{` and doesn't match).
  for (const m of css.matchAll(/(?:^|[{;\s])([-\w]+)\s*:\s*([^;{}]*)(?=[;}])/g)) {
    const [, prop, value] = m;
    if (prop.startsWith("--")) continue;
    if (RADIUS.test(prop) && [...value.matchAll(PX)].some((px) => Number(px[1]) > 2)) counts.radius++;
    if ((prop === "font-size" || prop === "font") && PX.test(value)) counts.fontSize++;
    PX.lastIndex = 0;
    counts.hex += value.match(HEX)?.length ?? 0;
  }
  return counts;
}

export function stylesheets(dir = "app") {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".css"))
    .sort()
    .map((f) => join(dir, f));
}

export function currentCounts(dir = "app") {
  const out: Record<string, ScaleCounts> = {};
  for (const file of stylesheets(dir)) out[file] = countRaw(readFileSync(file, "utf8"));
  return out;
}

// The list after tightening: each count lowered to today's, files at zero
// removed; never a higher count or a new file.
export function tighten(list: Allowlist | null, current: Record<string, ScaleCounts>) {
  const out: Allowlist = {};
  const files = list ? Object.keys(list) : Object.keys(current);
  for (const file of files.sort()) {
    const now = current[file];
    if (!now) continue;
    const entry: Partial<ScaleCounts> = {};
    for (const c of CATEGORIES) {
      const value = list ? Math.min(list[file]?.[c] ?? 0, now[c]) : now[c];
      if (value > 0) entry[c] = value;
    }
    if (Object.keys(entry).length) out[file] = entry;
  }
  return out;
}

export function readAllowlist() {
  const count = z.number().int().nonnegative().optional();
  return z.record(z.string(), z.object({ radius: count, fontSize: count, hex: count })).parse(JSON.parse(readFileSync(ALLOWLIST_FILE, "utf8")));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const list = existsSync(ALLOWLIST_FILE) ? readAllowlist() : null;
  const next = tighten(list, currentCounts());
  writeFileSync(ALLOWLIST_FILE, `${JSON.stringify(next, null, 2)}\n`);
  const total = (l: Allowlist) => CATEGORIES.map((c) => `${c} ${Object.values(l).reduce((n, e) => n + (e[c] ?? 0), 0)}`).join(", ");
  console.log(`${ALLOWLIST_FILE}: ${total(next)}${list ? ` (was ${total(list)})` : ""}`);
}
