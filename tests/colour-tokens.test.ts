// The danger tokens and the dark-mode gaps (#678, #679, #692, #700): every
// colour variable the style sheets use exists, light and dark, and keeps its
// contrast. The rendered colours are checked in tests/browser/ui-colours.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_PRESETS, contrast } from "../lib/workspace-theme";

const css = readFileSync("app/globals.css", "utf8");
const light = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
const darkStart = css.indexOf('[data-theme="dark"] {');
const dark = css.slice(darkStart, css.indexOf("}", darkStart));
const token = (block: string, name: string) => {
  const m = new RegExp(`\\n\\s*--${name}: ([^;]+);`).exec(block);
  assert.ok(m, `--${name}`);
  return m[1].trim();
};
const stylesheets = () =>
  readdirSync("app")
    .filter((f) => f.endsWith(".css"))
    .map((f) => [f, readFileSync(join("app", f), "utf8")] as const);

test("--danger keeps 4.5:1 as text and --on-danger 4.5:1 on --danger-solid, light and dark (#678)", () => {
  for (const block of [light, dark]) {
    const backgrounds = [block === light ? "#fcfbf8" : "#16151b", block === light ? "#f6f4ef" : "#1d1c23", block === light ? "#ebe8e0" : "#29272f"];
    for (const bg of backgrounds) assert.ok(contrast(token(block, "danger"), bg) >= 4.5, `--danger on ${bg}`);
    for (const fill of ["danger-solid", "danger-solid-hover"]) assert.ok(contrast(token(block, "on-danger"), token(block, fill)) >= 4.5, `--on-danger on --${fill}`);
    assert.ok(contrast(token(block, "danger"), token(block, "danger-soft")) >= 4.5, "--danger on --danger-soft");
  }
});

test("grey text keeps 4.5:1 on every ground it stands on, selected rows and tinted areas included", () => {
  for (const [name, block] of [["light", light], ["dark", dark]] as const)
    for (const ground of ["bg", "surface", "hover", "blue-light"]) {
      const ratio = contrast(token(block, "muted"), token(block, ground));
      assert.ok(ratio >= 4.5, `${name}: --muted on --${ground} ${ratio.toFixed(2)}`);
    }
});

test("a switch that is off is seen on every ground, in every background a workspace can choose", () => {
  for (const [mode, block] of [["light", light], ["dark", dark]] as const)
    for (const preset of BACKGROUND_PRESETS)
      for (const ground of ["bg", "surface", "sidebar", "hover"] as const) {
        const ratio = contrast(token(block, "switch-off"), preset[mode][ground]);
        assert.ok(ratio >= 3, `${preset.id}, ${mode}: --switch-off on --${ground} ${ratio.toFixed(2)}`);
      }
  assert.match(css, /\n\.switch \{[^}]*background: var\(--switch-off\);/);
  // Under the mouse too: buttons are highlighted in almost the page's colour.
  assert.match(css, /\n {2}\.switch:hover \{[^}]*background: var\(--switch-off\);/);
  // The switch of the dialogs' rows is a checkbox of its own.
  const dialogs = stylesheets().find(([file]) => file.endsWith("settings-dialog.css"))![1];
  assert.match(dialogs, /\ninput\.sd-switch \{[^}]*var\(--switch-off\);/);
});

test("the number of the chosen mask keeps 4.5:1 on its colour, light and dark", () => {
  const study = stylesheets().find(([file]) => file === "study.css")![1];
  const palette = stylesheets().find(([file]) => file === "palette.css")![1];
  const grounds = [...study.matchAll(/--occlusion-asked: (#\w{6});/g)].map((m) => m[1]);
  assert.equal(grounds.length, 2);
  for (const rule of [/\.occlusion-edit-mask\.selected \.occlusion-number \{[^}]*fill: var\(--([\w-]+)\);/, /\.occlusion-list li\.selected \.occlusion-badge \{[^}]*\bcolor: var\(--([\w-]+)\);/]) {
    const ink = token(palette, rule.exec(study)![1]);
    for (const ground of grounds) assert.ok(contrast(ink, ground) >= 4.5, `${ink} on ${ground} ${contrast(ink, ground).toFixed(2)}`);
  }
});

test("the border of a focused field reaches 3:1, light and dark (#2024)", () => {
  for (const [name, block] of [["light", light], ["dark", dark]] as const) {
    for (const ground of ["bg", "surface", "sidebar", "hover", "border"]) {
      const ratio = contrast(token(block, "focus-border"), token(block, ground));
      assert.ok(ratio >= 3, `${name}: --focus-border on --${ground} ${ratio.toFixed(2)}`);
    }
  }
});

test("no style sheet uses the undefined --red or --background, nor a fallback for --danger (#678)", () => {
  for (const [file, text] of stylesheets()) {
    assert.ok(!/var\(--red\b/.test(text), `${file}: var(--red)`);
    assert.ok(!/var\(--background\b/.test(text), `${file}: var(--background)`);
    assert.ok(!/var\(--danger,/.test(text), `${file}: var(--danger, …)`);
  }
});

test("destructive buttons are red, not the brand's orange signal (#678)", () => {
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("}", at));
  };
  assert.match(rule(".button.danger-solid"), /background: var\(--danger-solid\)/);
  assert.match(rule(".button.danger-solid"), /color: var\(--on-danger\)/);
  for (const selector of [".danger", ".dropdown .dropdown-item.danger", ".record-menu .dropdown-item.danger"]) assert.match(rule(selector), /var\(--danger\)/, selector);
});

test("focus ring, cell selection, raised segment and avatars have dark values (#679)", () => {
  for (const name of ["focus-ring", "cell-selection", "cell-selection-strong", "raised", "avatar-text", "avatar-tint-0", "avatar-tint-1", "avatar-tint-2", "avatar-tint-3", "primary-hover"]) {
    token(light, name);
    token(dark, name);
  }
  for (const i of [0, 1, 2, 3]) {
    assert.ok(contrast(token(light, "avatar-text"), token(light, `avatar-tint-${i}`)) >= 4.5, `light avatar ${i}`);
    assert.ok(contrast(token(dark, "avatar-text"), token(dark, `avatar-tint-${i}`)) >= 4.5, `dark avatar ${i}`);
  }
  // From the theme's own colours: a fixed one disappears in dark themes with
  // another background (#2081).
  assert.match(token(dark, "raised"), /^color-mix\(in srgb, var\(--text\) \d+%, var\(--hover\)\)$/);
  for (const [file, text] of stylesheets()) assert.ok(!text.includes("#3a3842"), `${file}: the segment colour is --raised`);
});

test("the primary button's hover is --accent-strong and only with a mouse (#692)", () => {
  assert.equal(token(light, "primary-hover"), "var(--accent-strong)");
  assert.equal(token(dark, "primary-hover"), "var(--accent-strong)");
  assert.match(css, /@media \(hover: hover\) \{\s*\.button\.primary:hover \{/);
});

test("page tags and table tags share one pair per colour name (#700)", () => {
  const pages = readFileSync("app/page-properties.css", "utf8");
  for (const name of ["blue", "green", "red", "yellow"]) {
    assert.ok(pages.includes(`.page-tag-${name} { --tag-bg: var(--chip-${name}-bg); --tag-fg: var(--chip-${name}-fg); }`), `page-tag-${name}`);
    const at = css.indexOf(`.tag-${name} {`);
    assert.match(css.slice(at, css.indexOf("}", at)), new RegExp(`background: var\\(--chip-${name}-bg\\);\\s*color: var\\(--chip-${name}-fg\\);`), `tag-${name}`);
    token(light, `chip-${name}-bg`);
    token(dark, `chip-${name}-bg`);
  }
  assert.ok(!/\[data-theme="dark"\] \.page-tag-(blue|green|red|yellow) /.test(pages), "no dark copies of the shared colours");
});
