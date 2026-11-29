// A publication's own accent (#732, lib/workspace-theme.ts
// withPublicationAccent): derived like a workspace's, so a dark or a light
// accent gives readable buttons and links in light and dark – never the raw
// colour on the page root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { contrast, themeCss, themeVariables, withPublicationAccent, type WorkspaceLook } from "../lib/workspace-theme";

const PAGE = { light: "#ffffff", dark: "#191919" };

test("a publication's accent is derived for light and dark with readable contrast", () => {
  for (const accent of ["#1a237e", "#000000", "#ffeb3b", "#ffffff", "#7c3aed"]) {
    const look = withPublicationAccent(null, accent);
    assert.ok(look?.theme);
    for (const mode of ["light", "dark"] as const) {
      const vars = themeVariables(look.theme, mode);
      const blue = vars["--blue"]!,
        on = vars["--on-accent"]!;
      // Text on a primary button, and the accent as link colour on the page.
      assert.ok(contrast(blue, on) >= 4.5, `${accent} ${mode}: button ${blue} / ${on}`);
      assert.ok(contrast(blue, PAGE[mode]) >= 4.4, `${accent} ${mode}: link ${blue} on ${PAGE[mode]}`);
      assert.ok(vars["--blue-light"] && vars["--accent-strong"], "the whole palette");
    }
    const css = themeCss(look, () => "");
    assert.match(css, /html:root\{/);
    assert.match(css, /html:root\[data-theme="dark"\]\{/);
  }
});

test("the publication's accent wins over the workspace's; the rest of the look stays", () => {
  const workspace: WorkspaceLook = { theme: { accent: "#10b981", background: "sepia", fonts: { mono: "jetbrains-mono" } }, fonts: [] };
  const look = withPublicationAccent(workspace, "#1A237E");
  assert.equal(look?.theme?.accent, "#1a237e");
  assert.equal(look?.theme?.background, "sepia");
  assert.deepEqual(look?.theme?.fonts, { mono: "jetbrains-mono" });
  // The workspace's look itself is not changed.
  assert.equal(workspace.theme?.accent, "#10b981");
});

test("without a (valid) accent the workspace's look is used as it is", () => {
  const workspace: WorkspaceLook = { theme: { accent: "#10b981" }, fonts: [] };
  assert.equal(withPublicationAccent(workspace, undefined), workspace);
  assert.equal(withPublicationAccent(workspace, "red; background:url(x)"), workspace);
  assert.equal(withPublicationAccent(null, ""), null);
});
