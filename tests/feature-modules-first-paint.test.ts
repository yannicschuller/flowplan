import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useFeatureModules } from "../lib/feature-modules-client";
import type { FeatureModulesBoot } from "../lib/feature-modules";

// The server renders the workspace shell, and its HTML is the first paint
// until hydration. An entry point of a switched-off feature ("Meetings" while
// scheduling is off in the workspace, #953) must not be in it: it vanished
// once the app hydrated, and the sidebar below moved up under the pointer.

function Nav({ boot }: { boot?: Partial<FeatureModulesBoot> }) {
  const { effective } = useFeatureModules(boot);
  return createElement("nav", null, effective.includes("scheduling") ? "" : "Meetings");
}

test("the server renders with the bootstrap's switched-off features", () => {
  const boot: Partial<FeatureModulesBoot> = { hidden: [], own: false, standard: [], workspaceOff: ["scheduling"] };
  assert.equal(renderToStaticMarkup(createElement(Nav, { boot })), "<nav></nav>");
});

test("without the bootstrap, nothing is hidden until hydration", () => {
  assert.equal(renderToStaticMarkup(createElement(Nav)), "<nav>Meetings</nav>");
});
