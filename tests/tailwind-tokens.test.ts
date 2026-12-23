// The Tailwind entry (modules/ui/ui/tailwind.css, Tailwind step U0b,
// docs/research/tailwind-v4.md §4): its utilities read the app's own custom
// properties, it declares none of them, and no class name of the old CSS
// generates a utility. Compiled with Tailwind's own compiler, the classes
// given directly (the entry's @source list is empty until a module is
// converted).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { compile } from "tailwindcss";

import { ENTRY, loadStylesheet } from "./helpers/tailwind";

async function build(candidates: string[], entry = readFileSync(ENTRY, "utf8")) {
  const compiler = await compile(entry, { base: dirname(ENTRY), loadStylesheet });
  return withoutLegacy(compiler.build(candidates).replace(/\/\*[\s\S]*?\*\//g, ""));
}

// The compiled CSS without the old CSS's layer: the facade's rules
// (modules/ui/ui/facade.css, imported into @layer legacy) keep the old class
// names and declare their own custom properties on their elements, as
// app/globals.css did; what these tests look at is what Tailwind generates.
function withoutLegacy(css: string): string {
  const at = css.indexOf("@layer legacy {");
  if (at < 0) return css;
  let depth = 0;
  for (let i = css.indexOf("{", at); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(0, at) + withoutLegacy(css.slice(i + 1));
  }
  return css.slice(0, at);
}

// The rule of one class: `.name { … }` (escaped like Tailwind) up to its brace.
function rule(css: string, name: string) {
  const escaped = name.replace(/[:.]/g, (c) => `\\${c}`);
  const at = css.indexOf(`.${escaped} {`);
  return at < 0 ? null : css.slice(at, css.indexOf("}", at) + 1);
}

test("a utility prefix is not a legacy class collision", () => {
  const css = ".w-1 { width: 1px; }";
  assert.equal(rule(css, "w"), null);
  assert.equal(rule(css + "\n.w { width: auto; }", "w"), ".w { width: auto; }");
});

// Class names in the old style sheets (app/*.css, modules/**/*.css).
function oldClassNames() {
  const sheets = [
    ...readdirSync("app").filter((f) => f.endsWith(".css")).map((f) => join("app", f)),
    ...readdirSync("modules", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css") && join("modules", f) !== ENTRY).map((f) => join("modules", f)),
  ];
  const names = new Set<string>();
  for (const file of sheets) {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) names.add(m[1]);
  }
  return [...names];
}

const SAMPLES: [string, RegExp][] = [
  ["bg-background", /background-color: var\(--bg\)/],
  ["text-foreground", /color: var\(--text\)/],
  ["bg-primary", /background-color: var\(--blue\)/],
  ["text-primary-foreground", /color: var\(--on-accent\)/],
  ["text-muted-foreground", /color: var\(--muted\)/],
  ["bg-muted", /background-color: var\(--hover\)/],
  ["bg-destructive", /background-color: var\(--danger-solid\)/],
  ["border-border", /border-color: var\(--border\)/],
  ["bg-surface", /background-color: var\(--surface\)/],
  ["text-xs-plus", /font-size: var\(--text-xs-plus\)/],
  ["text-md", /font-size: var\(--text-md\)/],
  ["text-lg", /font-size: var\(--text-lg\)/],
  ["font-ui", /font-family: var\(--font-ui\)/],
  ["font-display", /font-family: var\(--font-display\)/],
  ["rounded-md", /border-radius: var\(--radius\)/],
  ["rounded-control", /border-radius: var\(--radius-control\)/],
  ["shadow-md", /--tw-shadow: var\(--shadow\)/],
  ["ease-out", /transition-timing-function: var\(--ease-out\)/],
  ["p-1.75", /padding: calc\(var\(--spacing\) \* 1\.75\)/],
];

test("utilities read the app's tokens", async () => {
  const css = await build(SAMPLES.map(([name]) => name));
  for (const [name, expected] of SAMPLES) {
    const found = rule(css, name);
    assert.ok(found, `${name} generates no rule`);
    assert.match(found, expected, name);
  }
});

test("variants follow the app's attributes and the phone width", async () => {
  const css = await build(["dark:bg-surface", "motion-off:transition-none", "pointer-mod:outline-none", "max-phone:hidden", "phone:flex"]);
  assert.match(css, /\.dark\\:bg-surface:where\(\[data-theme=dark\], \[data-theme=dark\] \*\)/);
  assert.match(css, /\.motion-off\\:transition-none:where\(\[data-motion=off\], \[data-motion=off\] \*\)/);
  assert.match(css, /\.pointer-mod\\:outline-none:where\(\[data-modality=pointer\], \[data-modality=pointer\] \*\)/);
  assert.match(css, /@media \(width < 768px\) \{\s*\.max-phone\\:hidden/);
  assert.match(css, /@media \(width >= 768px\) \{\s*\.phone\\:flex/);
});

test("Tailwind's own palette, sizes and fonts are gone", async () => {
  const css = await build(["bg-red-500", "text-2xl", "font-sans", "rounded-lg", "shadow-lg", "ease-in-out"]);
  for (const name of ["bg-red-500", "text-2xl", "font-sans", "rounded-lg", "shadow-lg", "ease-in-out"]) assert.equal(rule(css, name), null, name);
});

test("the entry declares none of the app's custom properties", async () => {
  const css = await build([...SAMPLES.map(([name]) => name), "text-2xs", "text-xs", "text-sm", "text-sm-plus", "text-md-plus", "text-base", "font-mono", "font-page-serif", "ease-standard", "ease-spring"]);
  const own = new Set(readFileSync(join("app", "globals.css"), "utf8").matchAll(/(--[\w-]+)\s*:/g).map((m) => m[1]));
  const declared = [...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]).filter((name) => own.has(name));
  assert.deepEqual([...new Set(declared)], []);
});

test("no class name of the old CSS generates a utility", async () => {
  const names = oldClassNames();
  // A floor that proves the style sheets were read; it falls as units move their CSS to Tailwind.
  assert.ok(names.length > 3000, `${names.length} class names`);
  const css = await build(names);
  const generated = names.filter((name) => rule(css, name));
  assert.deepEqual(generated, [], 'add them to @source not inline("…") in modules/ui/ui/tailwind.css');
});

test("the blocked names would be utilities without the block", async () => {
  // The block is what keeps them out: each one is a utility name of this theme.
  const entry = readFileSync(ENTRY, "utf8");
  const blocked = /@source not inline\("([^"]+)"\)/.exec(entry)?.[1].split(" ") ?? [];
  assert.deepEqual(blocked.toSorted(), ["fixed", "font-mono", "font-serif", "grid", "inline", "outline-popover", "ring", "size-full", "sr-only", "sticky"]);
  const css = await build(blocked, entry.replace(/@source not inline\([^)]*\);/, ""));
  // font-serif has no font of that name here; the others are utilities.
  assert.deepEqual(blocked.filter((name) => !rule(css, name)), ["font-serif"]);
});

// The code converted so far (the entry's @source files and folders), as candidates.
function convertedCandidates(entry = readFileSync(ENTRY, "utf8")) {
  const paths = [...entry.matchAll(/@source\s+"([^"]+)"/g)].map((m) => join(dirname(ENTRY), m[1]));
  const files = paths.flatMap((p) => (p.match(/\.[jt]sx?$/) ? [p] : readdirSync(p, { recursive: true, encoding: "utf8" }).map((f) => join(p, f)).filter((f) => /\.[jt]sx?$/.test(f))));
  return files.flatMap((f) => readFileSync(f, "utf8").split(/[\s"'`]+/)).filter(Boolean);
}
const keyframeNames = (css: string) => new Set([...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]));

// Keyframes Tailwind emits stand outside @layer legacy: one of an old name
// would mask an upstream edit of the old keyframes. Converted code reuses
// the old keyframes by name (tailwind.css, @utility animate-*).
test("the compiled utilities define no keyframes the old CSS defines", async () => {
  const entry = readFileSync(ENTRY, "utf8");
  const own = [...entry.matchAll(/@utility\s+([\w-]+)/g)].map((m) => m[1]);
  const candidates = [...convertedCandidates(entry), ...own, "animate-spin", "animate-ping", "animate-pulse", "animate-bounce"];
  const css = await build(candidates, entry);
  assert.match(css, /animation-name: spin/, "the converted spinner is compiled");
  const sheets = [
    ...readdirSync("app").filter((f) => f.endsWith(".css")).map((f) => join("app", f)),
    ...readdirSync("modules", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css") && join("modules", f) !== ENTRY).map((f) => join("modules", f)),
  ];
  const old = new Set(sheets.flatMap((f) => [...keyframeNames(readFileSync(f, "utf8"))]));
  assert.ok(old.has("spin") && old.has("fade-in"));
  assert.deepEqual([...keyframeNames(css)].filter((name) => old.has(name)), []);
  // The check sees it: an `animation` shorthand naming spin brings Tailwind's spin back.
  assert.deepEqual([...keyframeNames(await build(["animate-[spin_1s_linear_infinite]"], entry))], ["spin"]);
});

// The facade's menus and dialogs (unit U3): their rules come in the layer of
// the old CSS (modules/ui/ui/facade.css says why), with the theme's values.
test("the facade's rules compile into @layer legacy, on the spacing scale", async () => {
  const compiler = await compile(readFileSync(ENTRY, "utf8"), { base: dirname(ENTRY), loadStylesheet });
  const css = compiler.build([]).replace(/\/\*[\s\S]*?\*\//g, "");
  const legacy = css.slice(css.indexOf("@layer legacy {"));
  assert.ok(css.includes("@layer legacy {"), "no @layer legacy block");
  for (const selector of [".modal-overlay {", ".modal {", ".dropdown {", ".dropdown-item {", ".modal-heading {"]) {
    assert.ok(legacy.includes(selector), `${selector} not in @layer legacy`);
    assert.ok(!withoutLegacy(css).includes(selector), `${selector} outside @layer legacy`);
  }
  assert.match(legacy, /--modal-pad: calc\(var\(--spacing\) \* 5\)/);
  assert.match(legacy, /@media \(width < 768px\)/);
  assert.doesNotMatch(legacy, /--spacing\(/, "a --spacing() left uncompiled");
});

// The record header's rules are split between the facade and app/globals.css
// (the close button, the action sizes): both halves switch at one width, or
// between the two the actions wrap while the rest keeps the wide layout.
test("the facade's record header switches at the width of its rules in globals.css", async () => {
  const globals = readFileSync("app/globals.css", "utf8");
  const old = globals.match(/@media \(max-width: (\d+)px\) \{\s*\.modal-heading:has\(\.modal-heading-actions\) > \.icon-button/);
  assert.ok(old, "the close button's phone rule in app/globals.css");
  const compiler = await compile(readFileSync(ENTRY, "utf8"), { base: dirname(ENTRY), loadStylesheet });
  const legacy = compiler.build([]).replace(/\/\*[\s\S]*?\*\//g, "");
  const actions = legacy.slice(legacy.indexOf(".modal-heading-actions {"));
  const own = actions.match(/@media \(([^)]*)\) \{\s*order: 2;/);
  assert.ok(own, "the actions' own row on phones");
  assert.equal(own[1], `width <= ${Number(old[1]) / 16}rem`);
  const wrap = legacy.match(/@media \(([^)]*)\) \{\s*\.modal-heading:has\(\.modal-heading-actions\) \{\s*flex-wrap: wrap;/);
  assert.ok(wrap, "the heading wrapping on phones");
  assert.equal(wrap[1], `width <= ${Number(old[1]) / 16}rem`);
  // The dialog's other phone rule (scrolling only up and down) too: no rule of
  // the facade switches at max-sm.
  assert.doesNotMatch(legacy, /width < 40rem/);
});

test("phone-card-wrap gets isolation from the registered partial utilities", async () => {
  const phone = readFileSync("modules/screens/ui/database-phone.tsx", "utf8");
  assert.match(phone, /phone-card-wrap\s+[^$`"]*\bisolate\b/);
  // Supplying the class directly would hide a missing @source registration.
  assert.match(rule(await build([]), "isolate") ?? "", /isolation: isolate;/);
});
