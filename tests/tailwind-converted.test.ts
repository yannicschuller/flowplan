// Folders converted to Tailwind (scripts/modules/tailwind-converted.mjs):
// the @source lines of the Tailwind entry, the Oxlint overrides that turn the
// shadcn/* rules on, and the CSS entries of rewrites.json name the same
// folders; and no style sheet styles a converted class again (an upstream
// rule that merged cleanly). The lists are empty until the first module is
// converted, so the logic runs on fixtures as well.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkRepo, emittedClasses, COMPONENT_FOLDER, folderOf, ignoredConverted, keyViolations, lintFolders, restyleProblems, parseJsonc, prefixViolations, pxValues, REQUIRED_RULES, sourceFolders, sourceProblems, strayTargets } from "../scripts/modules/tailwind-converted.mjs";
import { cssRewritesOf, cssRulesOf } from "../.claude/skills/sync-upstream/css-rules.mjs";

// The rules of REQUIRED_RULES at "error": what a converted path needs.
const ALL_ON = Object.fromEntries(REQUIRED_RULES.map((name) => [name, "error"]));

const VIEWERS = {
  from: "modules/viewers/ui/html-viewer.css",
  names: ["*"],
  prefixes: ["html-viewer-"],
  to: ["modules/viewers/ui/html-viewer.tsx"],
  note: "Tailwind: the html viewer's styles are utilities in its TSX.",
};

test("this checkout: the converted folders agree, and no style sheet styles a converted class", async () => {
  const { problems } = await checkRepo();
  assert.deepEqual(problems, []);
});

test("a glob is reduced to its folder", () => {
  assert.equal(folderOf("modules/viewers/ui/**/*.tsx"), "modules/viewers/ui");
  assert.equal(folderOf("modules/viewers/ui/**"), "modules/viewers/ui");
  assert.equal(folderOf("modules/viewers/ui/"), "modules/viewers/ui");
});

test("@source folders are read relative to the entry; not and inline sources are no folders", () => {
  const css = [
    '@import "tailwindcss/utilities.css" layer(utilities) source(none);',
    '@source "../../viewers/ui";',
    "@source '../../forms/ui/**/*.tsx';",
    '@source not inline("inline fixed sticky grid size-full font-serif font-mono");',
    '@source inline("underline");',
  ].join("\n");
  assert.deepEqual(sourceFolders(css, "modules/ui/ui/tailwind.css"), ["modules/forms/ui", "modules/viewers/ui"]);
});

test("Oxlint's config is read with its comments; only overrides with shadcn rules on count", () => {
  const config = parseJsonc(`// converted folders
{
  "jsPlugins": ["@shadcn/lint"], /* no rule at the root */
  "overrides": [
    { "files": ["modules/viewers/ui/**"], "rules": { "shadcn/no-unknown-classes": "error" } },
    { "files": ["modules/forms/ui/**"], "rules": { "shadcn/no-raw-colors": "off" } },
    { "files": ["tests/**"], "rules": { "eslint/no-debugger": "error" } },
    { "files": ["modules/ai/ui/*.tsx"], "rules": { "shadcn/no-raw-colors": ["warn", {}] } },
    { "files": ["modules/forms/ui/form-view.tsx"], "rules": { "shadcn/no-raw-colors": "error" } }
  ]
}`);
  const { folders, problems } = lintFolders(config, []);
  assert.deepEqual(folders, ["modules/ai/ui", "modules/forms/ui/form-view.tsx", "modules/viewers/ui"]);
  assert.deepEqual(problems, ['.oxlintrc.json: override files "modules/ai/ui/*.tsx" is not "<folder>/**" or a file']);
});

test("a file stands for itself while the rest of its folder is not converted", () => {
  assert.deepEqual(sourceFolders('@source "../../viewers/ui/viewer-state.tsx";\n', "modules/ui/ui/tailwind.css"), ["modules/viewers/ui/viewer-state.tsx"]);
  const on = { files: ["modules/viewers/ui/viewer-state.tsx"], rules: ALL_ON };
  assert.deepEqual(lintFolders({ overrides: [on] }), { folders: ["modules/viewers/ui/viewer-state.tsx"], problems: [] });
  // Its folder turned off afterwards turns the file off too.
  assert.equal(lintFolders({ overrides: [on, { files: ["modules/viewers/ui/**"], rules: { "shadcn/no-unknown-classes": "off" } }] }).problems.length, 1);
  assert.deepEqual(strayTargets([{ ...VIEWERS, to: ["modules/viewers/ui/viewer-state.tsx"] }], ["modules/viewers/ui/viewer-state.tsx"]), []);
  assert.equal(strayTargets([{ ...VIEWERS, to: ["modules/viewers/ui/html-viewer.tsx"] }], ["modules/viewers/ui/viewer-state.tsx"]).length, 1);
});

test("a later override that turns a shadcn rule off again is a problem (later overrides win)", () => {
  const on = { files: ["modules/viewers/ui/**"], rules: { "shadcn/no-unknown-classes": "error" } };
  const later = (files: string[], level: string) => ({ files, rules: { "shadcn/no-unknown-classes": level } });
  const lintFoldersOf = (config: { overrides: object[] }) => lintFolders(config, []);
  assert.deepEqual(lintFoldersOf({ overrides: [on, later(["modules/viewers/ui/legacy/**"], "off")] }).problems, [
    '.oxlintrc.json: override 2 sets shadcn/no-unknown-classes to "off" for "modules/viewers/ui/legacy/**", after override 1 turned it on for "modules/viewers/ui/**"',
  ]);
  // warn lets the file through as well (Oxlint exits 0 on warnings); error again is fine.
  assert.equal(lintFoldersOf({ overrides: [on, later(["modules/viewers/ui/viewer-state.tsx"], "warn")] }).problems.length, 1);
  assert.deepEqual(lintFoldersOf({ overrides: [on, later(["modules/viewers/ui/viewer-state.tsx"], "error")] }).problems, []);
  assert.equal(lintFoldersOf({ overrides: [on, later(["**/*.tsx"], "off")] }).problems.length, 1);
  // Off first, then on: the later one wins, no problem; another folder: no problem.
  assert.deepEqual(lintFoldersOf({ overrides: [later(["modules/viewers/ui/**"], "off"), on, later(["modules/forms/ui/**"], "off")] }).problems, []);
});

test("a converted path needs every required shadcn rule at error, not any one of them", () => {
  const files = ["modules/viewers/ui/**"];
  assert.deepEqual(lintFolders({ overrides: [{ files, rules: ALL_ON }] }).problems, []);
  assert.deepEqual(lintFolders({ overrides: [{ files, rules: { "shadcn/no-unknown-classes": "error" } }] }).problems, [
    '.oxlintrc.json: "modules/viewers/ui" is converted, but shadcn/no-raw-colors, shadcn/no-arbitrary-values, shadcn/require-static-classes not "error" there',
  ]);
  // "warn" is on, but not enough; an option array counts by its level.
  const warned = { ...ALL_ON, "shadcn/no-raw-colors": "warn", "shadcn/no-arbitrary-values": ["error", { allow: ["*-[*rem]"] }] };
  assert.deepEqual(lintFolders({ overrides: [{ files, rules: warned }] }).problems, ['.oxlintrc.json: "modules/viewers/ui" is converted, but shadcn/no-raw-colors not "error" there']);
  // Split over two overrides of the same path: together they cover it.
  const [a, b] = [REQUIRED_RULES.slice(0, 2), REQUIRED_RULES.slice(2)].map((names) => ({ files, rules: Object.fromEntries(names.map((n) => [n, 2])) }));
  assert.deepEqual(lintFolders({ overrides: [a, b] }).problems, []);
});

test('override files and @source paths with "." or ".." segments are refused', () => {
  const dotted = { files: ["modules/viewers/ui/../ui/viewer-state.tsx"], rules: ALL_ON };
  assert.deepEqual(lintFolders({ overrides: [dotted] }).problems, ['.oxlintrc.json: override files "modules/viewers/ui/../ui/viewer-state.tsx" has a "." or ".." segment; Oxlint does not resolve it']);
  assert.equal(lintFolders({ overrides: [{ files: ["./modules/viewers/ui/**"], rules: ALL_ON }] }).problems.length, 1);
  const css = ['@source "../../viewers/ui/viewer-state.tsx";', '@source "../../viewers/ui/../ui/html-viewer.tsx";', '@source "../../viewers/./ui/**";', '@source not "../../forms/../forms/ui";'].join("\n");
  assert.deepEqual(sourceProblems(css, "modules/ui/ui/tailwind.css", []), [
    'modules/ui/ui/tailwind.css: @source "../../viewers/ui/../ui/html-viewer.tsx" has a "." or ".." segment; write the path without it',
    'modules/ui/ui/tailwind.css: @source "../../viewers/./ui/**" has a "." or ".." segment; write the path without it',
    'modules/ui/ui/tailwind.css: @source "../../forms/../forms/ui" has a "." or ".." segment; write the path without it',
  ]);
});

test("@source not that takes converted code out of the scan is a problem", () => {
  const at = "modules/ui/ui/tailwind.css";
  const files = ["modules/viewers/ui/viewer-state.tsx", "modules/viewers/ui/legacy/old.tsx"];
  const problems = (line: string) => sourceProblems(`@source "../../viewers/ui";\n${line}\n`, at, ["modules/viewers/ui"], files);
  assert.deepEqual(problems('@source not "../../viewers/ui/legacy";'), [`${at}: @source not "../../viewers/ui/legacy" takes converted code out of the scan (modules/viewers/ui/legacy/old.tsx)`]);
  assert.equal(problems('@source not "../../viewers";').length, 1);
  assert.equal(problems('@source not "../../viewers/ui/*.tsx";').length, 1);
  assert.equal(problems("@source not '../../viewers/ui/viewer-state.tsx';").length, 1);
  // Other code, and the blocked class names: no problem.
  assert.deepEqual(problems('@source not "../../forms/ui";'), []);
  assert.deepEqual(problems('@source not inline("fixed grid");'), []);
});

test("an arbitrary value in px is refused; rem, var() and selectors pass", () => {
  const text = [
    '<div className="p-[13px] min-h-[calc(3.25rem+var(--safe-top,0rem))] rounded-[0.5rem]" />',
    '<div className="max-[600px]:hidden [width:3px] mt-[calc(1rem+2px)] [&_.view-unavailable]:py-7 z-(--z-viewer)" />',
  ].join("\n");
  assert.deepEqual(pxValues([{ file: "modules/viewers/ui/x.tsx", text }]), [
    'modules/viewers/ui/x.tsx:1: "p-[13px]" is an arbitrary value in px; use the scale, else rem',
    'modules/viewers/ui/x.tsx:2: "max-[600px]" is an arbitrary value in px; use the scale, else rem',
    'modules/viewers/ui/x.tsx:2: "[width:3px]" is an arbitrary value in px; use the scale, else rem',
    'modules/viewers/ui/x.tsx:2: "mt-[calc(1rem+2px)]" is an arbitrary value in px; use the scale, else rem',
  ]);
  // Tailwind's underscore is a space, and units are case-insensitive in CSS.
  assert.equal(pxValues([{ file: "x.tsx", text: '<div className="grid-cols-[1rem_2px_1fr] p-[calc(1rem+2PX)]" />' }]).length, 2);
  // Inside calc() over a custom property, and in a custom property's fallback (with or without a type hint): still px.
  assert.deepEqual(
    pxValues([{ file: "x.tsx", text: '<div className="w-[calc(var(--cube)*1.75+12px)] top-(--y,0px) max-sm:w-(--w,calc(1rem+2px)) text-(length:--size,2px)" />' }]).map((p) => p.split('"')[1]),
    ["w-[calc(var(--cube)*1.75+12px)]", "top-(--y,0px)", "max-sm:w-(--w,calc(1rem+2px))", "text-(length:--size,2px)"],
  );
  // rem, em, % and a fallback without px are not.
  assert.deepEqual(pxValues([{ file: "x.tsx", text: '<div className="top-(--y,0rem) w-[calc(var(--cube)*1.75)] text-[1.75em] min-h-[56%] [--cube:4.75rem]" />' }]), []);
});

test("an ignore pattern that matches a converted file is a problem", () => {
  const patterns = ["node_modules/**", "dist/**", "modules/viewers/**", "legacy", "!modules/viewers/ui/keep.tsx"];
  const files = ["modules/viewers/ui/html-viewer.tsx", "modules/viewers/ui/legacy/old.tsx"];
  assert.deepEqual(ignoredConverted(patterns, ["modules/viewers/ui"], files), [
    '.oxlintrc.json: ignorePatterns "modules/viewers/**" excludes converted files (modules/viewers/ui/html-viewer.tsx)',
    '.oxlintrc.json: ignorePatterns "legacy" excludes converted files (modules/viewers/ui/legacy/old.tsx)',
  ]);
  assert.deepEqual(ignoredConverted(["node_modules/**", "integrations/n8n/**"], ["modules/viewers/ui"], files), []);
});

test("a CSS entry's code must lie in a converted folder; CSS targets may lie anywhere", () => {
  const rewrites = [
    VIEWERS,
    { from: "app/globals.css", selectors: [".dropdown"], to: ["modules/ui/ui/tailwind.css"], note: "Tailwind: facade." },
    { from: "modules/platform/db.ts", names: ["statement"], to: "modules/platform/db.ts", note: "Drizzle: not CSS." },
  ];
  assert.deepEqual(strayTargets(rewrites, ["modules/viewers/ui"]), []);
  assert.equal(strayTargets(rewrites, []).length, 1);
  assert.match(strayTargets(rewrites, [])[0], /html-viewer\.tsx is not in a converted folder/);
});

test("only an explicit single-selector rewrite can use an emitted utility in a partial TSX file", async () => {
  const emitted = await emittedClasses(`
    @import "tailwindcss/utilities.css" layer(utilities) source(none);
    @layer legacy { .legacy { display: flex } }
    @source inline("flex made-up");
  `, process.cwd());
  const target = "modules/example/ui/item.tsx";
  const entry = { from: "app/items.css", names: [".item"], to: [target], inlineUtilities: true };
  const valid = '<span className="item flex" />';
  const check = (text: string | undefined) => strayTargets([entry], [], () => text, emitted);
  assert.deepEqual(check(valid), []);
  for (const text of [
    undefined, '<span className="item" />', '<span className="item-extra flex" />',
    '<span className="item legacy made-up grid" />', '<span className={ok ? "item" : "flex"} />',
    '<><span className="item" /><span className="flex" /></>', '// className="item flex"',
  ]) assert.match(check(text).join("\n"), /\.item .*item\.tsx needs the hook/);
  for (const change of [{ inlineUtilities: false }, { prefixes: ["item-"] }, { names: ["*"] }, { names: [".item", ".other"] }]) {
    assert.match(strayTargets([{ ...entry, ...change }], [], () => valid, emitted).join("\n"), /not in a converted folder/);
  }
  const both = { ...entry, to: [target, "modules/example/ui/other.tsx"] };
  assert.equal(strayTargets([both], [], (file: string) => file === target ? valid : undefined, emitted).length, 1);
  assert.equal(keyViolations([{ path: entry.from, text: ".item { display: flex }" }], [entry]).length, 1);
});

test("a rule using a converted class prefix is reported, except in the entry's own CSS targets", () => {
  const sheets = [
    { path: "app/globals.css", text: ".frame { color: red }\n@media (max-width: 600px) {\n  .page .html-viewer-frame { width: 100% }\n}\n" },
    { path: "modules/ui/ui/tailwind.css", text: "@layer components { .html-viewer-kept { display: block } }\n" },
    { path: "app/other.css", text: ".html-viewer { color: red }\n" }, // the prefix needs the dash
  ];
  const entries = [{ ...VIEWERS, to: [...VIEWERS.to, "modules/ui/ui/tailwind.css"] }];
  assert.deepEqual(prefixViolations(sheets, entries), [
    "app/globals.css: @media (max-width: 600px) › .page .html-viewer-frame uses .html-viewer-frame, converted to Tailwind (modules/viewers/ui/html-viewer.css → modules/viewers/ui/html-viewer.tsx, modules/ui/ui/tailwind.css)",
  ]);
  assert.deepEqual(prefixViolations(sheets, [{ ...VIEWERS, prefixes: [] }]), []);
});

test("the calendar wizard's cw- rewrite is a prefix, so a future cw-* rule is caught", () => {
  const rewrites = z.looseObject({ rewrites: z.array(z.looseObject({ from: z.string().optional(), names: z.array(z.string()).optional(), classes: z.array(z.string()).optional(), prefixes: z.array(z.string()).optional() })) }).parse(JSON.parse(readFileSync(".claude/skills/sync-upstream/rewrites.json", "utf8"))).rewrites;
  const entry = rewrites.find((r) => r.from === "modules/scheduling/ui/scheduling-wizards.css" && r.names?.includes(".cw-field"));
  assert.ok(entry?.from, "the cw entry is present");
  const cw = { ...entry, from: entry.from };
  assert.deepEqual(cw.prefixes, ["cw-"]);
  assert.ok(!cw.classes?.includes("cw-"), 'an exact "cw-" class token matches no rule');
  // A cw-* rule upstream has not added yet: covered by the prefix, in its own
  // sheet (port list) and anywhere else (prefix guard), except the entry's CSS target.
  const unseen = cssRulesOf(".cw-unseen-step { display: grid }\n")[0];
  assert.ok(cssRewritesOf([cw], cw.from, unseen).includes(cw));
  assert.equal(prefixViolations([{ path: "app/globals.css", text: ".cw-unseen-step { display: grid }\n" }], [cw]).length, 1);
  assert.deepEqual(prefixViolations([{ path: "modules/ui/ui/tailwind.css", text: ".cw-unseen-step { display: grid }\n" }], [cw]), []);
  const known = cssRulesOf(".cw-field { margin: 0 }\n")[0];
  assert.ok(cssRewritesOf([cw], cw.from, known).includes(cw));
});

test("no-restyle is an error in converted code and off in the components' folder", () => {
  const on = { files: ["modules/viewers/ui/a.tsx"], rules: { ...ALL_ON, "shadcn/no-restyle": ["error", { allow: ["layout"] }] } };
  const components = { files: [`${COMPONENT_FOLDER}/**`], rules: { ...ALL_ON, "shadcn/no-restyle": "off" } };
  const folders = ["modules/viewers/ui/a.tsx", COMPONENT_FOLDER];
  assert.deepEqual(restyleProblems({ overrides: [on, components] }, folders), []);
  assert.deepEqual(restyleProblems({ overrides: [{ ...on, rules: ALL_ON }, components] }, folders), ['.oxlintrc.json: "modules/viewers/ui/a.tsx" is converted, but shadcn/no-restyle is not "error" there']);
  assert.deepEqual(restyleProblems({ overrides: [on, { ...components, rules: ALL_ON }], rules: { "shadcn/no-restyle": "error" } }, folders), [
    `.oxlintrc.json: shadcn/no-restyle is on in "${COMPONENT_FOLDER}", the components' own folder; turn it off there`,
  ]);
});

test("a rule moved out of a sheet by key is reported when that sheet has it again", () => {
  const entry = { from: "app/globals.css", names: [".dropdown", "@media (max-width: 600px) › .modal"], to: ["modules/ui/ui/facade.css"], note: "Tailwind: facade." };
  const sheets = [
    { path: "app/globals.css", text: ".dropdown { padding: 5px }\n.dropdown .x { gap: 0 }\n.modal { gap: 0 }\n@media (max-width: 600px) {\n  .modal { overflow-x: hidden }\n}\nbutton, .dropdown { transition: none }\n" },
    { path: "app/mobile-ux.css", text: ".dropdown { padding: 0 }\n" },
    { path: "modules/ui/ui/facade.css", text: ".dropdown { padding: 0.3125rem }\n" },
  ];
  assert.deepEqual(keyViolations(sheets, [entry]), [
    "app/globals.css: .dropdown is a rule moved to modules/ui/ui/facade.css; change it there",
    "app/globals.css: @media (max-width: 600px) › .modal is a rule moved to modules/ui/ui/facade.css; change it there",
  ]);
  assert.deepEqual(keyViolations(sheets, [{ ...entry, names: ["*"] }]), []);
});

test("a converted class is found in attribute selectors, escaped idents and @scope preludes", () => {
  const sheets = [
    { path: "app/a.css", text: '[class~="html-viewer-frame"] { gap: 0 }\n' },
    { path: "app/b.css", text: ".\\68 tml-viewer-frame { gap: 0 }\n" },
    { path: "app/c.css", text: "@scope (.html-viewer-frame) {\n  .child { gap: 0 }\n}\n" },
  ];
  assert.deepEqual(prefixViolations(sheets, [VIEWERS]).map((v) => v.split(":")[0]), ["app/a.css", "app/b.css", "app/c.css"]);
});

// A whole checkout, with git: one converted folder, then each place drifting.
test("a fixture checkout: agreement, then each kind of drift", async () => {
  const root = mkdtempSync(join(tmpdir(), "flowplan-tw-converted-"));
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const oxlint = (files: string[]) => JSON.stringify({ jsPlugins: ["@shadcn/lint"], overrides: files.map((f) => ({ files: [f], rules: { ...ALL_ON, "shadcn/no-restyle": "error" } })) });
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    write("modules/ui/ui/tailwind.css", '@source "../../viewers/ui";\n');
    write(".oxlintrc.json", `// converted\n${oxlint(["modules/viewers/ui/**"])}`);
    write(".claude/skills/sync-upstream/rewrites.json", JSON.stringify({ rewrites: [VIEWERS] }));
    write("app/globals.css", ".frame { color: red }\n");
    execFileSync("git", ["add", "-A"], { cwd: root });
    assert.deepEqual(await checkRepo(root), { folders: ["modules/viewers/ui"], problems: [] });

    write(".oxlintrc.json", oxlint(["modules/forms/ui/**"]));
    assert.deepEqual((await checkRepo(root)).problems, [
      'modules/viewers/ui: in @source of modules/ui/ui/tailwind.css, but no .oxlintrc.json override turns the shadcn/* rules on for "modules/viewers/ui/**"',
      "modules/forms/ui: linted as converted in .oxlintrc.json, but not an @source of modules/ui/ui/tailwind.css",
    ]);

    write(".oxlintrc.json", oxlint(["modules/viewers/ui/**"]));
    write("app/globals.css", ".frame { color: red }\n.html-viewer-bar { gap: 4px }\n");
    assert.deepEqual((await checkRepo(root)).problems, [
      "app/globals.css: .html-viewer-bar uses .html-viewer-bar, converted to Tailwind (modules/viewers/ui/html-viewer.css → modules/viewers/ui/html-viewer.tsx)",
    ]);

    write("app/globals.css", ".frame { color: red }\n");
    // Oxlint skips the converted folder: it would exit 0 with nothing checked.
    write(".oxlintrc.json", JSON.stringify({ ...JSON.parse(oxlint(["modules/viewers/ui/**"])), ignorePatterns: ["modules/**"] }));
    assert.deepEqual((await checkRepo(root)).problems, ['.oxlintrc.json: ignorePatterns "modules/**" excludes converted files (modules/viewers/ui/…)']);

    write(".oxlintrc.json", oxlint(["modules/viewers/ui/**"]));
    write("modules/viewers/ui/frame.tsx", 'export const Frame = () => <div className="p-[13px]" />;\n');
    write("modules/ui/ui/tailwind.css", '@source "../../viewers/ui";\n@source not "../../viewers/ui/frame.tsx";\n');
    execFileSync("git", ["add", "-A"], { cwd: root });
    assert.deepEqual((await checkRepo(root)).problems, [
      'modules/ui/ui/tailwind.css: @source not "../../viewers/ui/frame.tsx" takes converted code out of the scan (modules/viewers/ui/frame.tsx)',
      'modules/viewers/ui/frame.tsx:1: "p-[13px]" is an arbitrary value in px; use the scale, else rem',
    ]);
    rmSync(join(root, "modules/viewers/ui/frame.tsx"));
    execFileSync("git", ["add", "-A"], { cwd: root });

    write("modules/ui/ui/tailwind.css", "/* nothing converted */\n");
    write(".oxlintrc.json", oxlint([]));
    assert.match((await checkRepo(root)).problems.join("\n"), /html-viewer\.tsx is not in a converted folder \(none\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
