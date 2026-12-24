// The desktop app 1.5.0's side of the web app: the window frame's opt-in
// and CSS (modules/ui/desktop-chrome.ts, app/desktop-chrome.css), the kept tab
// layout skipped when the app says so (modules/app-shell/ui/frame-tabs.tsx) and the
// deep links #meeting/<id>?join=1 and #journal/today.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shellSource } from "./helpers/shell-source";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { optInDesktopChrome } from "../modules/ui/desktop-chrome";
import { parseMeetingHash, parseMeetingJoinHash } from "../modules/shared/meeting-rules";
import { stepOf } from "../modules/settings-kit/navigation-place";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

test("the workspace opts in to the window frame: title bar, overlay and material, once per load", () => {
  const calls: { titleBar: boolean; material: boolean; overlay: boolean }[] = [];
  const optIn = (features: { titleBar: boolean; material: boolean; overlay: boolean }) => {
    calls.push(features);
  };
  assert.equal(optInDesktopChrome({ windowChrome: { optIn } }), true);
  assert.deepEqual(calls, [{ titleBar: true, material: true, overlay: true }]);
  // A browser or an older app: nothing.
  assert.equal(optInDesktopChrome(undefined), false);
  assert.equal(optInDesktopChrome({}), false);
  assert.equal(optInDesktopChrome({ windowChrome: { optIn: "no" } }), false);
  assert.equal(
    optInDesktopChrome({
      windowChrome: {
        optIn: () => {
          throw new Error("gone");
        },
      },
    }),
    false,
  );
  assert.match(shellSource(), /useLayoutSync\(\(\) => \{\s*optInDesktopChrome\(desktopApp\(window\)\);\s*\}, \[\]\);/);
});

test("the frame's CSS: only under the app's attributes, room at the top left, drag area, Mica behind the sidebar", () => {
  const css = read("app/desktop-chrome.css");
  assert.match(read("src/routes/__root.tsx"), /import "@\/app\/desktop-chrome\.css";?/);
  // Every rule is keyed on an attribute the app sets: nothing in a browser.
  const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith("@media"));
  assert.ok(selectors.length > 5);
  // Selector lists split at their top-level commas (not those inside :is()).
  const parts = (selector: string) => {
    const out = [""];
    let depth = 0;
    for (const c of selector) {
      if (c === "(") depth++;
      if (c === ")") depth--;
      if (c === "," && !depth) out.push("");
      else out[out.length - 1] += c;
    }
    return out.map((p) => p.trim());
  };
  for (const selector of selectors) for (const part of parts(selector)) assert.match(part, /^html\[data-desktop-(titlebar="inset"|titlebar="overlay"|material="mica")\]/, part);
  // Not in full screen; the inset from the app's custom property.
  for (const selector of selectors.filter((s) => s.includes("titlebar") && s !== `html[data-desktop-titlebar="inset"]`)) assert.match(selector, /:not\(\[data-desktop-fullscreen\]\)/);
  assert.match(css, /var\(--desktop-titlebar-inset-left, 0px\)/);
  assert.match(css, /-webkit-app-region: drag/);
  assert.match(css, /-webkit-app-region: no-drag/);
  assert.match(css, /\.sidebar-toolbar \{\s*padding-left: max\(19px, var\(--desktop-inset\)\)/);
  assert.match(css, /color-mix\(in srgb, var\(--sidebar\) 62%, transparent\)/);
  // A look that differs from Windows' own (Mica follows Windows) keeps the sidebar solid.
  assert.match(css, /prefers-color-scheme: dark\) \{\s*html\[data-desktop-material="mica"\]\[data-theme="light"\] \.app-shell:not\(\.desktop-collapsed\) > \.sidebar \{\s*background: var\(--sidebar\);/);
  assert.match(css, /prefers-color-scheme: light\) \{\s*html\[data-desktop-material="mica"\]\[data-theme="dark"\] \.app-shell:not\(\.desktop-collapsed\) > \.sidebar \{\s*background: var\(--sidebar\);/);
  // The overlay (Windows and Linux, #1374): the window buttons' room from
  // Chromium's env(titlebar-area-*), plus the update button's; the top bar's
  // colours for the buttons; a docked panel's head takes the room instead.
  assert.match(css, /--desktop-titlebar-controls: max\(0px, calc\(100vw - env\(titlebar-area-x, 0px\) - env\(titlebar-area-width, 100vw\)\)\);/);
  assert.match(css, /--desktop-titlebar-color: var\(--bg\);\s*--desktop-titlebar-symbol-color: var\(--text\);/);
  assert.match(css, /html\[data-desktop-titlebar="overlay"\]:not\(\[data-desktop-fullscreen\]\) \.topbar \{\s*padding-right: max\(14px, calc\(var\(--desktop-titlebar-controls\) \+ var\(--desktop-titlebar-inset-right\)\)\);/);
  assert.match(css, /:is\(\.ask-panel-head, \.side-panel-head\) \{\s*-webkit-app-region: drag;\s*padding-right: max\(10px, calc\(var\(--desktop-titlebar-controls\)/);
  // Views over the whole window (#1697): every bar leaves the buttons' room,
  // the view above the top bar is no drag area.
  // The fork's bars carry an attribute; their look is in utilities.
  assert.ok(css.split("[data-window-bar]").length - 1 >= 6, "the bars");
  for (const file of ["ui/ui/viewer-parts", "ui/ui/viewer-state", "pdf/ui/pdf-viewer-dialog", "study/ui/focus-core", "whiteboards/ui/prototype-player", "editor-kit/ui/expand-viewer", "office/ui/office-page"]) assert.match(read(`modules/${file}.tsx`), /data-window-bar/, file);
  assert.match(css, /--desktop-room-right: calc\(var\(--desktop-titlebar-controls\) \+ var\(--desktop-titlebar-inset-right\)\);/);
  // No style attributes anywhere (strict CSP): the app sets the properties through the CSSOM.
  assert.doesNotMatch(read("modules/ui/desktop-chrome.ts"), /style/);
});

test("the kept tab layout is skipped when the desktop app's restoreLayout is false", () => {
  assert.match(read("modules/app-shell/ui/frame-tabs.tsx"), /if \(!next && plain && desktopApp\(\)\?\.restoreLayout !== false\) next = restore\(readStored\(\(\) => localStorage, key\)/);
});

test("deep links: #meeting/<id>?join=1 joins, #journal/today opens today's page", () => {
  const meeting = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(parseMeetingJoinHash(`meeting/${meeting}?join=1`), meeting);
  assert.equal(parseMeetingJoinHash(`#meetings/${meeting.toUpperCase()}?join=1`), meeting);
  assert.equal(parseMeetingJoinHash(`meeting/${meeting}`), null);
  assert.equal(parseMeetingJoinHash(`meeting/${meeting}?join=0`), null);
  assert.equal(parseMeetingJoinHash("meeting/x?join=1"), null);
  // The plain meeting address stays what it was; the join link is no step of its own.
  assert.deepEqual(parseMeetingHash(`meeting/${meeting}`), { id: meeting });
  assert.equal(stepOf(`meeting/${meeting}?join=1`), null);
  assert.equal(stepOf("journal/today"), null);
  const app = shellSource();
  assert.match(app, /\} else if \(parseMeetingJoinHash\(fragment\)\) \{/);
  assert.match(app, /joinCall\(\{ kind: "meeting", id \}/);
  assert.match(app, /\} else if \(fragment === "journal\/today"\) \{[\s\S]{0,400}shortcutRef\.current\("journalToday"\)/);
});
