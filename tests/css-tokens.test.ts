// Every custom property the style sheets read is defined (#703). An
// undefined var() fails silently: the declaration falls back to its
// fallback or becomes invalid – var(--font-sans) in a `font:` shorthand
// dropped the whole shorthand, var(--accent, #3479ef) kept an unthemed blue
// in dark mode. So every var(--x) in app/*.css – with a fallback too, since
// a fallback only hides the miss – needs either a declaration `--x: …` in
// app/*.css (the tokens in :root and [data-theme="dark"], or a property a
// rule sets for its children) or an entry below: properties set at runtime
// from script, each with the file that sets it (checked, so the list does
// not go stale).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { contrast } from "../lib/workspace-theme";

// Set from script (element.style.setProperty, CSSOM) or by a library.
const RUNTIME: [string, string[], string][] = [
  ["components/office/sheet/toolbar.tsx", ["--sheet-swatch"], "a colour of the spreadsheet's cells and tabs, from the file"],
  ["components/office/sheet/chart-layer.tsx", ["--sheet-x", "--sheet-y"], "how far a spreadsheet is scrolled, for the charts over its cells"],
  ["components/office/sheet/overlay.tsx", ["--peer"], "the colour of somebody else in an office file"],
  ["components/office/document/toolbar.tsx", ["--picked"], "the text or highlight colour at the caret, from the file"],
  ["components/rich-text-editor.tsx", ["--bar-shift"], "the format bar moved sideways to stay inside the window"],
  ["components/scheduling/scheduling-grid.tsx", ["--sg-hour"], "the width of an hour in the scheduling grid, from the visible width"],
  ["components/document-preview.tsx", ["--preview-room"], "the room above a document's text as its editor last had it"],
  // A workspace's look (#196, #277, #591): written into :root only when the
  // look sets an accent or a logo colour; every use keeps a fallback with
  // Flowplan's own colour (tests/accent-literals.test.ts).
  ["lib/workspace-theme.ts", ["--accent", "--accent-soft", "--avatar-bg", "--avatar-ink", "--logo-from", "--logo-to", "--logo-ink", "--logo-glow"], "a workspace's look"],
  ["components/ui.tsx", ["--avatar-tint", "--modal-heading-bottom"], "an avatar's tint by name; the sticky dialog heading's height"],
  ["lib/content-labels.ts", ["--callout-label-note", "--callout-label-tip", "--callout-label-important", "--callout-label-warning", "--callout-label-caution", "--page-break-label"], "translated CSS content labels"],
  ["lib/collaboration-cursors.ts", ["--cursor-color"], "a collaborator's colour"],
  ["lib/columns-view.ts", ["--handle-left"], "the column resize handle"],
  ["components/ai-ask.tsx", ["--ask-field-height", "--ask-vv-height", "--ask-vv-top"], "the ask panel over the on-screen keyboard"],
  ["components/viewer3d/dialog.tsx", ["--viewcube-transform", "--viewer3d-menu-x", "--dimension-x", "--dimension-y"], "the 3D viewer's view cube, View menu and dimension labels (#791)"],
  ["components/sidebar-resize.tsx", ["--ask-width", "--sidebar-width"], "dragged widths"],
  ["components/text-menu.tsx", ["--float-x", "--float-y"], "the text menu's place, from which it moves with the document (#1186)"],
  ["components/block-menu.tsx", ["--float-x", "--float-y", "--float-max-height"], "a block menu's place and its level below its entry (#253, #1187)"],
  ["components/my-task-assign-dialog.tsx", ["--assign-left", "--assign-top"], "\"Zuweisen …\" opened at a record's people chip (#1131)"],
  ["components/workspace-app.tsx", ["--overlay-width", "--side-dock-width", "--doclist-width"], "the workspace's panes"],
  ["components/frame-tabs.tsx", ["--frame-left", "--frame-top", "--frame-right", "--frame-bottom", "--frame-share"], "a frame's box in the split tree (#993)"],
  ["lib/app-text-scale.ts", ["--app-text-scale"], "the system's text size in the apps (#1570), only while it is above normal; its use falls back to 1"],
  ["lib/text-size-pref.ts", ["--ui-text-scale"], "how much that text size enlarges the interface, only for Large and Extra large; every use falls back to 1"],
  ["lib/text-size-pref.ts", ["--text-scale"], "a person's text size (#857), written into :root only when it isn't Normal; every use falls back to 1"],
  ["components/side-panel.tsx", ["--side-panel-inline-width", "--side-panel-width"], "the side panel's width"],
  ["components/board-card-drag.ts", ["--drop-gap"], "the gap a dragged board card opens"],
  ["components/document-block-controls.tsx", ["--handle-box-up", "--handle-box-down", "--handle-area-up", "--handle-area-down"], "how far a block handle grows on touch screens before it meets a neighbour (#1315, lib/block-handle-reach.ts)"],
  ["components/block-arrange.tsx", ["--arrange-shift"], "a block's row following the finger in \"Blöcke anordnen\" (#1315)"],
  ["components/settings/user/theme-preview.tsx", ["--preview-scale"], "the theme editor's preview window scaled to its column"],
  ["components/sidebar-tabs.tsx", ["--tab-drag-x"], "a sidebar tab dragged into another order (#1082)"],
  ["components/sidebar-tab-swipe.ts", ["--sidebar-swipe-x"], "the sidebar's list following a swipe to the next tab (#1082)"],
  ["components/office/office-screen.tsx", ["--peer"], "the colour of somebody else in an office file, also in its editors"],
  ["components/office/slides/view.tsx", ["--os-sign", "--os-sign-ink", "--os-sign-font"], "a list sign in a slide: its indent, colour and font"],
  ["components/office/slides/tools.tsx", ["--os-ink"], "the chosen colour below a colour button of the presentation editor"],
  ["components/office/slides/present.tsx", ["--os-ms"], "how long the transition to a slide takes, from the file"],
  ["components/cell-popover.tsx", ["--cell-popover-left", "--cell-popover-top", "--cell-popover-width"], "a measured popover position"],
  ["components/chip-popover.tsx", ["--chip-popover-room"], "the room below a chip"],
  ["components/date-picker.tsx", ["--date-picker-left", "--date-picker-top", "--date-picker-room"], "the shared date picker's measured position (#1137)"],
  ["components/option-picker.tsx", ["--option-list-left", "--option-list-top", "--option-list-width", "--option-list-max"], "a measured list position"],
  ["components/link-preview.tsx", ["--preview-left", "--preview-top"], "a measured preview position"],
  ["components/find-in-page.tsx", ["--topbar-bottom", "--find-right"], "the top bar's (or a dialog heading's) measured bottom edge and the dialog's right one for the find bar"],
  ["components/table-scroll-width.ts", ["--table-scroll-width"], "the visible width of a grouped table for its sticky group rows"],
  ["components/list-title-width.tsx", ["--list-title-edge", "--list-title-width"], "a list view's title width and the edge of its titles (#932)"],
  ["components/workspace-wizard.tsx", ["--wizard-accent"], "the accent colour chosen for a new workspace, in its sidebar preview"],
  ["components/document-outline.tsx", ["--dialog-top", "--dialog-right", "--dialog-bottom", "--outline-top", "--outline-right"], "the outline's measured position"],
  ["components/comment-margin.tsx", ["--card-top", "--margin-extent"], "the comment cards' positions"],
  ["components/expand-viewer.tsx", ["--expand-w", "--expand-h", "--expand-x", "--expand-y", "--expand-view-x", "--expand-view-y", "--expand-view-w", "--expand-view-h", "--expand-view-rotate", "--expand-view-sx", "--expand-view-sy"], "the size and place of a picture in the viewer of images and diagrams (#1046), cropped and turned as in the page (#1139)"],
  ["lib/image-view-dom.ts", ["--fp-view-x", "--fp-view-y", "--fp-view-w", "--fp-view-h", "--fp-view-rotate", "--fp-view-sx", "--fp-view-sy", "--fp-view-aspect", "--fp-view-width"], "a cropped or turned picture's placement (#804)"],
  ["components/cover-frame.tsx", ["--fp-cover-y"], "a cropped cover's vertical position (#804)"],
  ["components/calls/call-stage.tsx", ["--call-pointer-x", "--call-pointer-y", "--call-zoom", "--call-pan-x", "--call-pan-y", "--call-cols"], "a pointer on a shared screen in a call (#952), its zoom, the gallery's columns"],
  ["components/pdf-links.tsx", ["--pdf-link-x", "--pdf-link-y", "--pdf-link-w", "--pdf-link-h"], "a PDF link's area on its page (#813)"],
  ["components/toast.tsx", ["--toast-lift"], "a toast above the message field"],
  ["components/notebook/sheet-tapes.tsx", ["--tape-x", "--tape-y", "--tape-w", "--tape-h"], "a tape strip's box on its sheet (#814)"],
  ["components/pull-to-refresh.tsx", ["--pull", "--pull-turn"], "pull to refresh following the finger (#1354)"],
  ["components/comment-popover.tsx", ["--comment-sheet-room", "--popover-left", "--popover-top", "--popover-max-height", "--sheet-bottom", "--sheet-height"], "the comment popover and sheet"],
  ["components/code-block-static.ts", ["--code-collapsed-lines", "--code-gutter"], "a code block's line count and gutter"],
  ["components/contacts.tsx", ["--contact-hue"], "a contact's hue by name"],
  ["components/database-calendar.tsx", ["--calendar-columns", "--calendar-weekdays"], "the calendar grid"],
  ["components/database-timeline.tsx", ["--bar-left", "--timeline-depth", "--unlink-at", "--unlink-index"], "timeline bars and the × at the end of their arrows"],
  ["components/survey-runner.tsx", ["--scale-count", "--scale-half"], "the numbers of a survey's scale, in one row or two"],
  ["components/workflow/node-card.tsx", ["--wf-port", "--wf-ports"], "an output's place among those of its node"],
  ["components/database-view.tsx", ["--sticky-left"], "where each frozen column of a table sticks (#1172)"],
  ["components/timeline-frame.tsx", ["--timeline-day", "--timeline-line", "--timeline-line-offset", "--timeline-scroll", "--timeline-week-offset", "--timeline-weekend-color", "--timeline-width"], "the timeline's scale"],
  ["components/upload-bar.tsx", ["--upload-share"], "upload progress"],
  ["components/file-thumbnails.tsx", ["--file-thumb", "--file-thumbs-width"], "the size of a Files cell's image thumbnails and the column's room for them (#1311)"],
  ["components/forward-swipe.ts", ["--forward-swipe-x", "--forward-swipe-y"], "a swipe's offset"],
  ["components/sheet-gesture.ts", ["--sheet-pin-bottom", "--sheet-pin-top", "--sheet-pin-x", "--sheet-scrim", "--sheet-scrim-transition"], "a dragged sheet and its fading scrim"],
  ["components/sheet-viewer-dialog.tsx", ["--sheet-after", "--sheet-before", "--sheet-width", "--w"], "spreadsheet viewer columns"],
  ["components/keep-caret.ts", ["--keyboard-cover", "--keyboard-visible-top"], "the on-screen keyboard"],
  ["components/mobile-tab-bar.tsx", ["--keyboard-inset", "--keyboard-visible-end", "--shell-height"], "the on-screen keyboard; the shell height from the visual viewport in Safari (#777)"],
  ["components/new-page-dialog.tsx", ["--np-height"], "the new-page sheet's height"],
  ["components/sticky-table-head.ts", ["--bulk-top", "--sticky-head-y", "--sticky-head-start", "--sticky-head-end", "--sticky-head-lift"], "a table head kept in view, moved by the scroll itself (#1180)"],
  ["components/sticky-table-foot.ts", ["--sticky-foot-y", "--sticky-foot-room", "--sticky-bar-y", "--table-hscroll-width", "--sticky-foot-start", "--sticky-foot-end", "--sticky-foot-lift", "--sticky-bar-start", "--sticky-bar-end", "--sticky-bar-lift"], "a long table's footer and stand-in scrollbar kept in view (#1099), moved by the scroll itself (#1180)"],
  ["components/survey-results.tsx", ["--heat"], "a result's share"],
  ["components/settings/admin/sftp-backup.tsx", ["--sftp-progress"], "the SFTP backup's progress and the space on its target"],
  ["components/row-timer.tsx", ["--timer-right", "--timer-bottom"], "the running timer's place on a dragged card's preview (#1039)"],
  ["components/option-color-list.tsx", ["--option-drag-x", "--option-drag-y"], "an option dragged in the property settings (#1105)"],
  ["components/select.tsx", ["--select-room"], "the room a select's list has to the edge of the visible area"],
  ["components/image-annotator.tsx", ["--swatch"], "a colour swatch (also the ink colour pickers)"],
  ["components/ink/color-picker.tsx", ["--hue"], "the picked hue"],
  ["components/ink/draw-block-editor.tsx", ["--dot-color", "--dot-size", "--dot-x", "--dot-y"], "the pen's preview dot"],
  ["components/ink/ink-panel.tsx", ["--arrow", "--mark"], "the tool panel's arrow and mark"],
  ["components/ink/panel-parts.tsx", ["--p", "--t"], "a slider's position"],
  ["components/whiteboard/board-color-picker.tsx", ["--own-color"], "a board's own colour"],
  ["components/whiteboard/board-comment.tsx", ["--wb-comment-left", "--wb-comment-top"], "a board comment's position"],
  ["components/whiteboard/connect-handles.tsx", ["--wb-connect-left", "--wb-connect-top"], "the connected-shape picker's position (#942)"],
  ["components/whiteboard/board-export.ts", ["--wb-cell-fill", "--wb-cell-fill-text"], "a table cell's fill on a board"],
  ["components/whiteboard/render.tsx", ["--wb-cell-head", "--wb-cell-head-text", "--wb-cell-line", "--wb-cell-text"], "a board table's colours"],
  ["components/whiteboard/title-card.tsx", ["--wb-board-top", "--wb-head-h", "--wb-running-inset"], "where a whiteboard page's title card sits, the room it takes and what goes beside it (#994)"],
  ["components/vocabulary-host.tsx", ["--vocabulary-left", "--vocabulary-max", "--vocabulary-top"], "where a vocabulary term's card goes and how tall it may be (#1799)"],
];
// Set by Radix on its menu content (@radix-ui/react-dropdown-menu).
const LIBRARY_PREFIXES = ["--radix-"];

const stylesheets = () => readdirSync("app").filter((f) => f.endsWith(".css")).map((f) => join("app", f));
// Comments blanked, line breaks kept (for the line numbers).
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
const sheets = stylesheets().map((file) => ({ file, css: strip(readFileSync(file, "utf8")) }));

const defined = new Set<string>();
for (const { css } of sheets) for (const m of css.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
const runtime = new Map(RUNTIME.flatMap(([file, names]) => names.map((n) => [n, file] as const)));

test("every custom property read in app/*.css is defined in the style sheets or set at runtime", () => {
  const missing: string[] = [];
  for (const { file, css } of sheets)
    css.split("\n").forEach((line, i) => {
      for (const m of line.matchAll(/var\(\s*(--[\w-]+)/g)) {
        const name = m[1];
        if (defined.has(name) || runtime.has(name) || LIBRARY_PREFIXES.some((p) => name.startsWith(p))) continue;
        missing.push(`${file}:${i + 1} ${name}`);
      }
    });
  assert.deepEqual(missing, [], "use an existing token (DESIGN.md, app/globals.css :root) or define it in :root and [data-theme=\"dark\"]");
});

// Only a workspace with a look of its own has them (lib/workspace-theme.ts):
// without a fallback the whole declaration is void everywhere else.
test("the look's own accent is read with a fallback, or as --blue", () => {
  const found = sheets.flatMap(({ file, css }) => css.split("\n").flatMap((line, i) => (/var\(\s*--accent(?:-soft|-ink|-hover)?\s*\)/.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : [])));
  assert.deepEqual(found, [], "use var(--blue), or var(--accent, <the place's own colour>)");
});

test("the runtime list is current: each property is set in its file and read in the style sheets", () => {
  const read = new Set(sheets.flatMap(({ css }) => [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])));
  for (const [file, names] of RUNTIME) {
    assert.ok(existsSync(file), file);
    const source = readFileSync(file, "utf8");
    for (const name of names) {
      assert.match(source, new RegExp(`${name}(?![\\w-])`), `${name} is not set in ${file}`);
      assert.ok(read.has(name), `${name} is no longer read in app/*.css – remove it from the list`);
    }
  }
});

// Status colours (#739): errors take --danger, success --ok, "almost full"
// --warn (and the orange it replaced) – not hand copies. Only token
// definitions may still hold them (the chip palette, the release notes'
// section colours).
test("no hand-copied status red, green or orange outside custom property definitions", () => {
  const LITERAL = /#(?:a43c3f|f3b0b0|3f6d52|a8d8b9|d9822b|bf6a17|e8a35a)\b/gi;
  const found: string[] = [];
  for (const { file, css } of sheets)
    css.split("\n").forEach((line, i) => {
      if (LITERAL.test(line) && !/^\s*--[\w-]+\s*:/.test(line)) found.push(`${file}:${i + 1} ${line.trim()}`);
      LITERAL.lastIndex = 0;
    });
  assert.deepEqual(found, [], "use var(--danger) / var(--ok) / var(--warn)");
});

test("--ok keeps 4.5:1 as text on the page and surface backgrounds, light and dark (#739)", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const block = (start: string) => {
    const at = css.indexOf(start);
    return css.slice(at, css.indexOf("}", at));
  };
  const token = (text: string, name: string) => {
    const m = new RegExp(`\\n\\s*--${name}: ([^;]+);`).exec(text);
    assert.ok(m, `--${name}`);
    return m[1].trim();
  };
  for (const text of [block(":root {"), block('[data-theme="dark"] {')])
    for (const bg of ["bg", "surface"]) assert.ok(contrast(token(text, "ok"), token(text, bg)) >= 4.5, `--ok on --${bg}`);
});

test("--warn keeps 3:1 as a bar on the page, the surface and the bars' track, light and dark (#739)", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const block = (start: string) => {
    const at = css.indexOf(start);
    return css.slice(at, css.indexOf("}", at));
  };
  const token = (text: string, name: string) => {
    const m = new RegExp(`\\n\\s*--${name}: ([^;]+);`).exec(text);
    assert.ok(m, `--${name}`);
    return m[1].trim();
  };
  for (const text of [block(":root {"), block('[data-theme="dark"] {')])
    for (const bg of ["bg", "surface", "hover"]) assert.ok(contrast(token(text, "warn"), token(text, bg)) >= 3, `--warn on --${bg}`);
});

// Large numbers are read, not looked at (DESIGN.md, #2063): the display face
// keeps to entrances, a key figure stands in the interface's font.
test("no rule for numbers uses the display face", () => {
  const found: string[] = [];
  for (const { file, css } of sheets)
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      if (/var\(--font-display\)/.test(m[2]) && /tabular-nums/.test(m[2])) found.push(`${file} ${m[1].trim()}`);
  assert.deepEqual(found, [], "use var(--font-ui), weight 600");
});
