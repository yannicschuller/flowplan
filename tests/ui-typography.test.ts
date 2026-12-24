import assert from "node:assert/strict";
import { utilityStyles } from "./helpers/tailwind";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import postcss from "postcss";

const styles = ["app/globals.css", "app/mobile-ux.css", "app/timeline.css"].map((file) => postcss.parse(readFileSync(file, "utf8"), { from: file }));

test("UI roles keep their font-size tokens on desktop and touch", async () => {
  const help = readFileSync("modules/app-shell/ui/help-menu.tsx", "utf8");
  const timeline = readFileSync("modules/databases/ui/timeline-frame.tsx", "utf8");
  const headings = [...help.matchAll(/<h3 className="([^"]*\bsidebar-more-heading\b[^"]*)"/g)];
  const days = [...timeline.matchAll(/<span className="([^"]*\btimeline-axis-day\b[^"]*)"/g)];
  assert.equal(headings.length, 1);
  assert.equal(days.length, 2);
  const compiled = await utilityStyles([...headings, ...days].map((match) => match[1]));
  assert.deepEqual(compiled.map((style) => style["font-size"]), ["var(--text-sidebar)", "var(--text-fixed-sm)", "var(--text-fixed-sm)"]);

  const roles = new Map([
    [".main-nav > button", "sidebar"],
    [".button.compact", "md"],
    [":is(.page-menu, .page-menu-sub) .dropdown-item", "menu-row"],
    [".page-menu-sheet-list button.dropdown-item", "menu-row"],
    [".workspace-switch > span:nth-child(2)", "sidebar"],
    [".page-nav-title", "sidebar"],
    [".favorite-nav", "sidebar"],
    [".nav-section-title", "sidebar"],
    [".add-space", "sidebar"],
    [".sidebar .add-space", "sidebar"],
    [".sidebar-more", "sidebar"],
    [".auth-login .login-head :is(.auth-login-heading, .auth-login-subheading)", "login-title"],
    [".auth-login .login-form input:not([type=\"checkbox\"])", "field"],
    [".auth-login .login-column .button.wide", "fixed-base"],
    [".row-property input", "field"],
    [".settings-section h2", "section-title"],
    [".calendar-hour small", "fixed-xs"],
    [".timeline-axis > span", "fixed-xs"],
    [".shortcut-custom, .shortcut-fixed", "xs"],
    [".search-results small", "sm"],
    [".palette-list .palette-path", "sm"],
  ]);
  const seen = new Set<string>();
  const columnHeaders: string[] = [];
  for (const sheet of styles) {
    sheet.walkRules((rule) => {
      if (rule.selector === ".data-table th button") {
        rule.walkDecls("font-size", ({ value }) => {
          columnHeaders.push(value);
        });
      }
      const selector = rule.selectors.join(", ");
      const token = roles.get(selector);
      if (!token) return;
      rule.walkDecls("font-size", (declaration) => {
        assert.equal(declaration.value, `var(--text-${token})`, selector);
        seen.add(selector);
      });
    });
  }
  assert.deepEqual(seen, new Set(roles.keys()));
  assert.deepEqual(columnHeaders, ["var(--text-fixed-sm)", "var(--text-md)"]);
});

test("touch scaling leaves controls with their own breakpoints alone", () => {
  const values = new Map<string, string[]>();
  // Some take the variable a theme sets (docs/specs/themes.md): its default counts.
  const themed = new Map<string, string>();
  styles[0].walkRules(":root", (rule) => {
    rule.walkDecls(/^--(sidebar-text-size|page-title-base|page-title-narrow|section-title-size)$/, ({ prop, value }) => {
      if (!themed.has(prop)) themed.set(prop, value);
    });
  });
  styles[0].walkRules(":root", (rule) => {
    // --text-scale is the person's text size (#857), a factor.
    rule.walkDecls(/^--text-(?!scale$)/, ({ prop, value }) => {
      const size = themed.get(/^var\((--[\w-]+)\)$/.exec(value)?.[1] ?? "") ?? value;
      values.set(prop, [...(values.get(prop) ?? []), size]);
    });
  });
  assert.deepEqual(values.get("--text-base"), ["16px", "16px"]);
  assert.deepEqual(values.get("--text-fixed-base"), ["16px"]);
  assert.deepEqual(values.get("--text-menu-row"), ["16px"]);
  assert.deepEqual(values.get("--text-field"), ["16px"]);
  assert.deepEqual(values.get("--text-sidebar"), ["14px"]);
  assert.deepEqual(values.get("--text-section-title"), ["18px"]);
  assert.deepEqual(values.get("--text-heading-2"), ["20px"]);
  assert.deepEqual(values.get("--text-page-title-compact"), ["32px"]);
  assert.deepEqual(values.get("--text-monitoring-value"), ["14px"]);
  for (const [token, sizes] of values) {
    for (const value of sizes) {
      assert.match(value, /^(\d+)px$/, token);
      assert.equal(Number(value.slice(0, -2)) % 2, 0, `${token} must use even pixels`);
    }
  }
});

test("named display roles map to their even pixel sizes and Tailwind references", () => {
  const expected = [22, 24, 26, 28, 30, 32, 34, 36, 40, 42, 46];
  const css = readFileSync("app/globals.css", "utf8");
  const tailwind = readFileSync("modules/ui/ui/tailwind.css", "utf8");
  for (const size of expected) {
    const token = `--text-display-${size}`;
    assert.match(css, new RegExp(`${token}: ${size}px;`), token);
    assert.match(tailwind, new RegExp(`${token}: var\\(${token}\\);`), token);
  }
});
