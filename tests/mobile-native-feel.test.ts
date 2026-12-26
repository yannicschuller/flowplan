// The native feel on phones (#1354, mobile track part 1): haptics, the
// direction of page changes, pull to refresh, the keyboard button's strip
// and the title of a menu shown as a sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { haptic, hapticRoute, VIBRATION } from "../modules/ui/haptics";
import { DIRECTION_MS, noteViewDirection, takeViewDirection, traverseDirection } from "../modules/settings-kit/view-direction";
import { PULL_HOLD, PULL_MAX, PULL_SLOP, PULL_THRESHOLD, pullArmed, pullDistance, startsPull } from "../modules/ui/pull-refresh";
import { KEYBOARD_SHEETS, sheetReachesFab } from "../modules/app-shell/keyboard-fab";
import { menuSheetTitle } from "../modules/ui/menu-sheet";

const media = (matches: boolean) => () => ({ matches });

test("haptics go to the app's bridge, else vibrate on touch-only screens, never on the desktop", () => {
  const kinds: string[] = [];
  const app = { FlowplanApp: { haptic: (kind: string) => kinds.push(kind) }, navigator: { vibrate: () => true }, matchMedia: media(false) };
  assert.equal(hapticRoute(app), "app");
  haptic("success", app);
  assert.deepEqual(kinds, ["success"]);
  // Android's Chrome: a short vibration.
  const patterns: (number | number[])[] = [];
  const phone = { navigator: { vibrate: (p: number | number[]) => (patterns.push(p), true) }, matchMedia: media(true) };
  assert.equal(hapticRoute(phone), "vibrate");
  haptic("light", phone);
  assert.deepEqual(patterns, [VIBRATION.light]);
  // A desktop browser (a mouse, or a laptop's touch screen with a mouse).
  assert.equal(hapticRoute({ navigator: { vibrate: () => true }, matchMedia: media(false) }), null);
  // iOS Safari has no vibrate; the server has no window.
  assert.equal(hapticRoute({ navigator: {}, matchMedia: media(true) }), null);
  assert.equal(hapticRoute(undefined), null);
  // A bridge that throws never breaks what called it.
  assert.doesNotThrow(() => haptic("light", { FlowplanApp: { haptic: () => { throw new Error("gone"); } } }));
});

test("the scattered haptics all go through modules/ui/haptics.ts", () => {
  for (const file of ["modules/ui/drag-feedback.ts", "modules/ui/ui/pointer-drag.ts", "modules/app-shell/ui/page-tree-row.tsx", "modules/ui/ui/sheet-gesture.ts", "modules/ui/ui/touch-feedback.tsx", "modules/app-shell/ui/drawer-swipe.ts", "modules/app-shell/ui/forward-swipe.ts"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /from "@\/modules\/ui\/haptics"|from "\.\/haptics"/, file);
    assert.doesNotMatch(source, /\.haptic\?\.\(|navigator\.vibrate/, file);
  }
  // Long presses tick through it as well.
  for (const file of ["modules/app-shell/ui/workspace-app.tsx", "modules/files/ui/media-library.tsx", "modules/notebooks/ui/notebook-overview.tsx"])
    assert.doesNotMatch(readFileSync(file, "utf8"), /navigator\.vibrate/, file);
});

test("a step back slides from the left, anything else from the right, and a note is used once", () => {
  assert.equal(takeViewDirection(0), "forward");
  noteViewDirection("back", 100);
  assert.equal(takeViewDirection(150), "back");
  assert.equal(takeViewDirection(160), "forward");
  // A note that waited too long no longer counts.
  noteViewDirection("back", 0);
  assert.equal(takeViewDirection(DIRECTION_MS + 1), "forward");
  assert.equal(traverseDirection(5, 4), "back");
  assert.equal(traverseDirection(4, 5), "forward");
  assert.equal(traverseDirection(4, 4), null);
  assert.equal(traverseDirection(undefined, 4), null);
});

test("the slide is for phones and full motion only, and the back paths note it", () => {
  const transitions = readFileSync("modules/app-shell/view-transition.ts", "utf8");
  assert.match(transitions, /motionLevel\(\) === "normal" && window\.matchMedia\(PHONE_MEDIA\)\.matches/);
  assert.match(readFileSync("modules/settings-kit/app-back.ts", "utf8"), /noteViewDirection\("back"\)/);
  assert.match(readFileSync("modules/settings-kit/history-nav.ts", "utf8"), /noteViewDirection\("back"\)/);
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /html\[data-view-direction="back"\]::view-transition-new\(fp-main\)/);
  assert.match(css, /@keyframes view-push-in \{\s*from \{\s*opacity: 0;\s*translate: calc\(32px \* var\(--motion-move\)\) 0;/);
});

test("pull to refresh: a rubber band that arms past the threshold, only down and at the top", () => {
  assert.equal(pullDistance(0), 0);
  assert.equal(pullDistance(-20), 0);
  assert.ok(pullDistance(40) < 40, "follows less than the finger");
  assert.ok(pullDistance(1000) <= PULL_MAX);
  let last = 0;
  for (let finger = 10; finger < 600; finger += 10) {
    const way = pullDistance(finger);
    assert.ok(way >= last, "never goes back up while the finger goes down");
    last = way;
  }
  assert.equal(pullArmed(pullDistance(100)), false);
  assert.equal(pullArmed(pullDistance(200)), true);
  assert.ok(PULL_HOLD < PULL_THRESHOLD && PULL_THRESHOLD < PULL_MAX);
  assert.equal(startsPull(0, PULL_SLOP + 1, 0), true);
  assert.equal(startsPull(0, PULL_SLOP, 0), false, "a tap");
  assert.equal(startsPull(0, 40, 12), false, "the list is scrolled");
  assert.equal(startsPull(40, 30, 0), false, "sideways");
  assert.equal(startsPull(0, -30, 0), false, "up");
});

test("pull to refresh is in the inbox, My tasks and databases opened as their page", () => {
  assert.match(readFileSync("modules/notifications/ui/inbox.tsx", "utf8"), /<PullToRefresh onRefresh=\{props\.onRefresh\} \/>/);
  assert.match(readFileSync("modules/app-shell/ui/page-view/shell-screens.tsx", "utf8"), /onRefresh=\{\(\) => refresh\(\{ page: false \}\)\}/);
  // The fork returns the widget before the page, so the page's PullToRefresh never shows in it.
  const myTasks = readFileSync("modules/tasks/ui/my-tasks.tsx", "utf8");
  assert.ok(myTasks.indexOf("if (widget) {", 1000) < myTasks.indexOf("<PullToRefresh"), "the widget returns before the pull");
  assert.match(readFileSync("modules/screens/ui/database-view.tsx", "utf8"), /phoneLayout && routeNavigation && !compact && !record && \(view\.type === "table" \|\| view\.type === "list"\) && <PullToRefresh onRefresh=\{async \(\) => \{ await onRefresh\(\); \}\} \/>/);
});

test("the keyboard button keeps a strip free in every sheet that reaches it, without flicker", () => {
  assert.equal(sheetReachesFab([], 500, false, 56), false);
  assert.equal(sheetReachesFab([null, 300], 500, false, 56), false);
  assert.equal(sheetReachesFab([600], 500, false, 56), true);
  // Shown: a sheet just above the button keeps the strip (no flip-flop).
  assert.equal(sheetReachesFab([510], 500, true, 56), false);
  assert.equal(sheetReachesFab([530], 500, true, 56), true);
  for (const sheet of [".modal", ".comment-popover-sheet", ".menu-sheet", ".cell-popover-sheet", "[data-sheet-drag]"]) assert.ok(KEYBOARD_SHEETS.includes(sheet));
  // Tailwind: the strip is a variant on the sheet (comment-popover.tsx), the utility in tailwind.css.
  assert.match(readFileSync("modules/comments/ui/comment-popover.tsx", "utf8"), /\[html\.hide-keyboard-fab-shown_&\]:pb-hide-keyboard-fab/);
  assert.match(readFileSync("modules/ui/ui/tailwind.css", "utf8"), /@utility pb-hide-keyboard-fab \{\s*padding-bottom: calc\(var\(--control-touch\) \+ var\(--space-3\)\);/);
});

test("a menu's sheet is named by the code, its label, its button, else 'Menü'", () => {
  assert.equal(menuSheetTitle({ sheetTitle: "Ansicht", label: "x" }, "Menü"), "Ansicht");
  assert.equal(menuSheetTitle({ label: "  Aktionen für  Seite " }, "Menü"), "Aktionen für Seite");
  assert.equal(menuSheetTitle({ label: "", trigger: "Mehr" }, "Menü"), "Mehr");
  assert.equal(menuSheetTitle({}, "Menü"), "Menü");
  assert.equal(menuSheetTitle({ trigger: "a".repeat(80) }, "Menü").length, 60);
});

test("one sheet: every dialog by default, every dropdown through MenuContent, context menus as the dialog's sheet", () => {
  const ui = readFileSync("modules/ui/ui/ui.tsx", "utf8");
  assert.match(ui, /sheet: sheetNow = true,/);
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = `${dir}/${name}`;
      return statSync(path).isDirectory() ? walk(path) : path.endsWith(".tsx") ? [path] : [];
    });
  // Radix's menu content only through modules/ui/ui/menu-sheet.tsx.
  const pending = new Set(["modules/ui/ui/menu-sheet.tsx"]);
  for (const file of walk("modules")) {
    if (pending.has(file)) continue;
    assert.doesNotMatch(readFileSync(file, "utf8"), /<Dropdown\.(Sub)?Content\b/, file);
  }
  const context = readFileSync("modules/ui/ui/context-menu.tsx", "utf8");
  assert.match(context, /phoneChunk(<\w+>)?\(\(\) => import\("\.\/context-menu-sheet"\)/);
  assert.doesNotMatch(context, /from "\.\/ui"/, "the Modal stays out of pages that only use the floating menu");
  // A context menu's sheet has the rows of every menu sheet, no boxed groups.
  const contextSheet = readFileSync("modules/ui/ui/context-menu-sheet.tsx", "utf8");
  assert.match(contextSheet, /className=\{`dropdown-item\$\{item\.danger \? " danger" : ""\}`\}/);
  assert.doesNotMatch(contextSheet, /phone-rows|phone-action-sheet/);
  // A long press's lift does not close or choose in the menu's sheet.
  assert.match(readFileSync("modules/ui/ui/lifted-finger.ts", "utf8"), /\["mousedown", "mouseup", "click", "contextmenu"\]/);
  assert.match(readFileSync("modules/ui/ui/menu-sheet.tsx", "utf8"), /swallowLiftedFinger\(element\)/, "not in the chunk that is missing offline");
  assert.match(readFileSync("modules/ui/ui/menu-sheet.tsx", "utf8"), /lazy\(\(\) => loadChrome\(\)/);
  // One grab bar for every sheet.
  const before = (file: string) => (readFileSync(file, "utf8").match(/\.sheet-handle::before \{/g) ?? []).length;
  assert.equal(before("app/mobile-ux.css"), 1);
  for (const file of ["app/globals.css", "app/comment-margin.css", "app/side-panel.css"]) assert.equal(before(file), 0, file);
  const css = readFileSync("app/mobile-ux.css", "utf8");
  assert.match(css, /\[data-radix-popper-content-wrapper\]:has\(> \.menu-sheet\)/);
  assert.match(css, /html\.keyboard-docked :is\(\.modal\.modal-sheet:not\(\.np-dialog, :has\(\.editor-toolbar, \.rich-text-field\)\), \.menu-sheet\) \{\s*top: var\(--keyboard-visible-end\);/);
});

test("a phone's chunk falls back instead of failing offline (#1354)", async () => {
  const { phoneChunk } = await import("../modules/ui/phone-chunk");
  let calls = 0;
  const get = phoneChunk(
    () => {
      calls++;
      return calls === 1 ? Promise.reject(new Error("Failed to load chunk")) : Promise.resolve("loaded");
    },
    "(max-width: 600px)",
    "fallback",
  );
  assert.equal(await get(), "fallback");
  // A later try loads it again.
  assert.equal(await get(), "loaded");
  assert.equal(await get(), "loaded");
  assert.equal(calls, 2);
});
