// Back closes what lies on top (lib/back-layers.ts, lib/app-back.ts,
// lib/phone-back.ts). Radix and aria-modal dialogs are found in the
// document; a popover or menu made by hand has to register, or back on a
// phone leaves the page under it, or closes the sheet it stands in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { parse } from "@babel/parser";

const root = join(import.meta.dirname, "..");
const files = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
// useBarPopover (whiteboard/item-tools.tsx) is useMenuKeys for the board's bar.
const REGISTERS = /\b(useBackLayer|useMenuKeys|useBarPopover|addBackCloser)(<[^>]*>)?\(/;

// Layers back does not close, each with its reason.
const EXEMPT: Record<string, string> = {
  "components/chat/chat-call.tsx": "the notice of a call that begins: it lies beside the page and waits for no answer",
  "components/confirm-dialog.tsx": "Radix' dialog (data-state) with its role set",
  "components/context-menu-sheet.tsx": "the list inside a Modal",
  "components/link-preview.tsx": "a contact's card at its link: leaving the link closes it",
  "components/menu-sheet.tsx": "the menu inside Radix' sheet, which carries the data-state back looks for",
  "components/public-calendar-grid.tsx": "a page for visitors, without the app's back",
  "components/text-menu.tsx": "the tools of a text selection: they go with the selection",
  "components/whiteboard/rack-panels.tsx": "the library beside the board; on phones a Modal",
  "components/whiteboard/shape-library.tsx": "the library beside the board; on phones a Modal",
  "components/whiteboard/facilitation.tsx": "whiteboard.tsx registers its panel (toolPanel)",
};

const LAYER = /^(dialog|menu|alertdialog)$/;
// Layers written as JSX: role="dialog|menu|alertdialog" without aria-modal
// (back finds a modal one in the document).
function jsxLayers(text: string) {
  const found: number[] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    if (node.type === "JSXOpeningElement") {
      const value = (wanted: string): string => {
        const at = node.attributes.find((a: any) => a.type === "JSXAttribute" && a.name.name === wanted)?.value;
        return at ? text.slice(at.start, at.end) : "";
      };
      const modal = value("aria-modal");
      const roles = [...value("role").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
      if (roles.some((r) => LAYER.test(r)) && (!modal || modal.includes("false"))) found.push(node.loc.start.line);
    }
    for (const key in node) if (key !== "loc") visit(node[key]);
  };
  visit(parse(text, { sourceType: "module", plugins: ["typescript", "jsx"] }).program.body);
  return found;
}

const all = [...files("components"), ...files("lib")].map((name) => ({ name: relative(root, join(root, name)), text: readFileSync(join(root, name), "utf8") }));

test("every dialog and menu made by hand tells back that it is open", () => {
  const missing: string[] = [];
  const used = new Set<string>();
  for (const { name, text } of all) {
    const lines = name.endsWith(".tsx") && text.includes("role=") ? jsxLayers(text) : [];
    // Built with the DOM's own means (the editor's node views).
    for (const m of text.matchAll(/setAttribute\("role", "(?:dialog|menu|alertdialog)"\)/g)) lines.push(text.slice(0, m.index).split("\n").length);
    if (!lines.length || REGISTERS.test(text)) continue;
    if (EXEMPT[name]) used.add(name);
    else missing.push(...lines.map((line) => `${name}:${line}`));
  }
  assert.deepEqual(missing, [], "call useBackLayer(open, close) (components/use-back-layer.ts), or make it a Modal");
  assert.deepEqual(Object.keys(EXEMPT).filter((name) => !used.has(name)), [], "no longer needed in EXEMPT");
});

test("what closes on a press elsewhere and on Escape closes on back too", () => {
  // No layer to go back from: a drag, a field, or a mode of the page.
  const NOT_A_LAYER: Record<string, string> = {
    "components/block-captions-view.ts": "the caret leaves a caption",
    "components/comment-margin.tsx": "the comment beside its text, in the page",
    "components/database-toolbar.tsx": "the search field folds",
    "components/document-block-controls.tsx": "drags and chosen blocks",
    "components/document-outline.tsx": "the outline beside the text",
    "components/frame-tabs.tsx": "drags and the field of a new name",
    "components/ink/draw-block-editor.tsx": "drawing inside the page ends",
    "components/menu-sheet-chrome.tsx": "the drag of a Radix menu's sheet",
    "components/notebook/notebook-audio.tsx": "a long press on a stroke and the mode to seek by strokes (its menu: ink/ink-menu.tsx)",
    "components/office/sheet/typing.ts": "typing in a cell",
    "components/pdf-panel.tsx": "choosing a region of the PDF",
    "components/pointer-drag.ts": "a drag",
    "lib/tabs-view.ts": "drags and the field of a tab's name (its menu: components/tabs-tools.tsx)",
    "lib/toggle-view.ts": "the field of a title",
  };
  const missing = all
    .filter(({ text }) => /addEventListener\(\s*"(pointerdown|mousedown)"/.test(text) && text.includes('"Escape"') && !REGISTERS.test(text))
    .map(({ name }) => name)
    .filter((name) => !EXEMPT[name] && !NOT_A_LAYER[name]);
  assert.deepEqual(missing, []);
});

test("the options of every whiteboard tool close on back and lie over the title card", () => {
  // They are groups, not menus: the search above does not find them.
  const board = readFileSync(join(root, "components/whiteboard/whiteboard.tsx"), "utf8");
  assert.match(board, /useBackLayer\(menuFor === tool && TOOL_MENUS\.has\(tool\) && !shapeMenuOpen, \(\) => setMenuFor\(null\)\)/);
  const layer = (file: string, selector: string) => {
    const css = readFileSync(join(root, file), "utf8");
    const at = css.indexOf(`\n${selector} {\n  position: absolute;`);
    assert.ok(at >= 0, selector);
    return Number(/z-index: (\d+)/.exec(css.slice(at, css.indexOf("}", at)))![1]);
  };
  assert.ok(layer("app/globals.css", ".wb-shape-menu") > layer("app/whiteboard-title-card.css", ".wb-title-card"));
});
