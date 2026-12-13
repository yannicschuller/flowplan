// `cn` (modules/ui/cn.ts): class joining and Tailwind conflict resolution
// with the tables `cn build` fitted to the fork (scripts/cn-tables.mjs).
// The tables are committed, so they must be current, and they must know the
// fork's type scale (`text-xs-plus` is a size, not a colour).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { cn } from "../modules/ui/cn";
import { TEXT_SIZES, UTILITY_GROUPS } from "../modules/ui/cn-theme.mjs";
const { generate, OUT, THEME_CSS } = await import("../scripts/cn-tables.mjs");

test("the committed tables are current (pnpm run cn)", async () => {
  assert.equal(await generate(), readFileSync(OUT, "utf8"), `${OUT} is outdated: pnpm run cn`);
});

test("cn joins like clsx", () => {
  assert.equal(cn("a", false, null, undefined, 0, "", { b: true, c: false }, ["d", ["e"]]), "a b d e");
});

test("the fork's type scale merges as font size, apart from text colour", () => {
  const typeScaleCases: [string, string][] = [
    ["text-xs-plus text-foreground", "text-xs-plus text-foreground"],
    ["text-sm-plus text-muted-foreground", "text-sm-plus text-muted-foreground"],
    ["text-xs-plus text-sm", "text-sm"],
    ["text-sm text-md-plus", "text-md-plus"],
    ["text-md-plus text-2xs", "text-2xs"],
    ["text-muted-foreground text-foreground", "text-foreground"],
    ["text-base text-secondary-text", "text-base text-secondary-text"],
    ["text-md text-sm", "text-sm"],
  ];
  for (const [input, merged] of typeScaleCases) assert.equal(cn(input), merged);
});

test("conflicts: the later class wins", () => {
  assert.equal(cn("bg-surface", "bg-primary"), "bg-primary");
  const conflictCases: [string, string][] = [
    ["hover:bg-surface hover:bg-primary", "hover:bg-primary"],
    ["hover:bg-surface bg-primary", "hover:bg-surface bg-primary"],
    // Both theme radii and Tailwind's rounded-full share a conflict group.
    ["rounded-full rounded-md", "rounded-md"],
    ["rounded-md rounded-control", "rounded-control"],
    ["rounded-control rounded-full", "rounded-full"],
    // A class named like a utility is merged as one: do not mix old classes with utilities.
    ["inline flex", "flex"],
  ];
  for (const [input, merged] of conflictCases) assert.equal(cn(input), merged);
});

// A class from a group the tables lack must not be taken for one they keep:
// `text-left` is alignment, not colour; `bg-cover` size, not colour.
test("utilities of compatible groups are both kept", () => {
  const pairs: [string, string][] = [
    ["text-left text-foreground", "text-left text-foreground"],
    ["bg-cover bg-red-500", "bg-cover bg-red-500"],
    ["font-medium font-mono", "font-medium font-mono"],
    ["p-2 p-4", "p-4"],
  ];
  for (const [input, merged] of pairs) assert.equal(cn(input), merged, input);
});

test("the fork's theme merges like tailwind-merge", () => {
  const cases: [string, string][] = [
    ["text-xs-plus text-foreground", "text-xs-plus text-foreground"],
    ["text-xs-plus text-lg", "text-lg"],
    ["p-2 p-4", "p-4"],
    ["px-2 p-4", "p-4"],
    ["p-4 px-2", "p-4 px-2"],
    ["mt-2 mt-4", "mt-4"],
    ["border-0 border-y", "border-0 border-y"],
    ["flex-1 flex-wrap", "flex-1 flex-wrap"],
    ["w-full w-4", "w-4"],
    ["gap-2 gap-x-3", "gap-2 gap-x-3"],
    ["font-ui font-mono", "font-mono"],
  ];
  for (const [input, merged] of cases) assert.equal(cn(input), merged, input);
});

const textNames = (css: string) => [...css.matchAll(/--text-([a-z0-9]+(?:-[a-z0-9]+)*)\s*:/g)].map((m) => m[1]);

test("the scale in cn-theme.mjs is the one app/globals.css defines", () => {
  const globals = readFileSync("app/globals.css", "utf8");
  const root = globals.slice(globals.indexOf(":root {"), globals.indexOf("\n}", globals.indexOf(":root {")));
  assert.deepEqual(textNames(root), TEXT_SIZES);
});

// U0b adds the Tailwind entry; its `@theme` must name the same sizes, or
// classes Tailwind generates would not merge (or the reverse).
test("the scale agrees with the @theme of the Tailwind entry, once it exists", { skip: !existsSync(THEME_CSS) && `${THEME_CSS} does not exist yet` }, () => {
  const css = readFileSync(THEME_CSS, "utf8");
  const themes = [...css.matchAll(/@theme[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join("\n");
  assert.deepEqual([...new Set(textNames(themes))].sort(), [...TEXT_SIZES].sort());
});

// The entry's own utilities (@utility) merge with Tailwind's of the same property.
test("the entry's @utility classes merge with their property's group", () => {
  const cases: [string, string][] = [
    ["position-fixed relative", "relative"],
    ["absolute position-fixed", "position-fixed"],
    ["shadow-sheet shadow-md", "shadow-md"],
    ["shadow-md shadow-off", "shadow-off"],
    ["shadow-sheet max-sm:shadow-off", "shadow-sheet max-sm:shadow-off"],
    ["animate-fade-in animate-spinner", "animate-spinner"],
    ["animate-spinner motion-reduce:animate-spinner-slow", "animate-spinner motion-reduce:animate-spinner-slow"],
  ];
  for (const [input, merged] of cases) assert.equal(cn(input), merged, input);
});

test("cn-theme.mjs lists every @utility of the Tailwind entry", { skip: !existsSync(THEME_CSS) && `${THEME_CSS} does not exist yet` }, () => {
  const css = readFileSync(THEME_CSS, "utf8");
  const utilities = [...css.matchAll(/@utility\s+([\w-]+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(Object.values(UTILITY_GROUPS).flat().sort(), utilities);
});
