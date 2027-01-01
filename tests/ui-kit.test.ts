// The shared UI building blocks (#1354, components/ui-kit): roles, names and
// states as screen readers get them, rendered on the server like the app's
// first paint. Their look is in app/ui-kit.css and the gallery scene "ui-kit".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, Chip, CountBadge, DialogHeader, EmptyState, IconButton, ListRow, SectionHeader, SheetHeader } from "../components/ui-kit";
import { SCENES } from "../scripts/gallery/scenes";

const html = (element: ReactElement) => renderToStaticMarkup(element);
const icon = h("svg", { "data-icon": "" });

test("Button: type=button by default, variants and sizes as classes, a shortcut as <kbd>", () => {
  const plain = html(h(Button, null, "Save"));
  assert.match(plain, /^<button type="button" class="ui-button ui-button-secondary ui-size-md">/);
  assert.match(plain, /<span class="ui-button-label">Save<\/span>/);
  assert.match(html(h(Button, { type: "submit", variant: "primary", size: "lg" }, "Go")), /type="submit" class="ui-button ui-button-primary ui-size-lg"/);
  assert.match(html(h(Button, { variant: "danger", shortcut: "⌘⌫" }, "Delete")), /<kbd class="ui-button-kbd">⌘⌫<\/kbd>/);
  assert.match(html(h(Button, { icon }, "New")), /<svg data-icon=""><\/svg><span class="ui-button-label">New/);
});

test("Button: loading is busy and not pressable, the spinner replaces the icon", () => {
  const busy = html(h(Button, { loading: true, icon }, "Save"));
  assert.match(busy, /disabled=""/);
  assert.match(busy, /aria-busy="true"/);
  assert.match(busy, /class="spin"/);
  assert.doesNotMatch(busy, /data-icon/);
  const off = html(h(Button, { disabled: true }, "Save"));
  assert.match(off, /disabled=""/);
  assert.doesNotMatch(off, /aria-busy/);
});

test("IconButton: its label is the name and the tooltip; pressed toggles say so", () => {
  const plain = html(h(IconButton, { label: "More", icon }));
  assert.match(plain, /type="button"/);
  assert.match(plain, /aria-label="More"/);
  assert.match(plain, /title="More"/);
  assert.doesNotMatch(plain, /aria-pressed|data-active/);
  const on = html(h(IconButton, { label: "Star", icon, pressed: true }));
  assert.match(on, /aria-pressed="true"/);
  assert.match(on, /data-active="true"/);
  assert.match(html(h(IconButton, { label: "Star", icon, pressed: false })), /aria-pressed="false"/);
  assert.match(html(h(IconButton, { label: "Edit", icon, active: true, size: "sm" })), /data-active="true" class="ui-icon-button ui-size-sm"/);
  // Its key is in the tooltip, never in the name.
  const keyed = html(h(IconButton, { label: "Bold", icon, shortcut: "Mod+B" }));
  assert.match(keyed, /aria-label="Bold"/);
  assert.match(keyed, /title="Bold \(Ctrl \+ B\)"/);
  assert.match(keyed, /aria-keyshortcuts="Control\+B"/);
  assert.doesNotMatch(plain, /aria-keyshortcuts/);
  // The label is required: no icon-only button without a name.
  // @ts-expect-error label is missing
  void h(IconButton, { icon });
});

test("Chip: a button when it does something, pressed state, a labelled ×", () => {
  assert.match(html(h(Chip, { children: "Web" })), /^<span class="ui-chip"><span class="ui-chip-label">Web<\/span><\/span>$/);
  const filter = html(h(Chip, { onClick: () => {}, pressed: true, children: "Unread" }));
  assert.match(filter, /^<button type="button" class="ui-chip" data-pressed="true" aria-pressed="true"/);
  // A chip that opens a menu reports that, not a pressed state.
  const menu = html(h(Chip, { onClick: () => {}, caret: true, expanded: true, children: "Sort" }));
  assert.match(menu, /aria-expanded="true"/);
  assert.doesNotMatch(menu, /aria-pressed/);
  const tag = html(h(Chip, { onRemove: () => {}, removeLabel: "Remove tag Design", children: "Design" }));
  assert.match(tag, /class="ui-chip ui-chip-removable"/);
  assert.match(tag, /<button type="button" class="ui-chip-remove" aria-label="Remove tag Design" title="Remove tag Design">/);
  // Never a button inside a button.
  assert.doesNotMatch(tag, /<button[^>]*>(?:(?!<\/button>).)*<button/);
  // @ts-expect-error the × needs its label
  void h(Chip, { onRemove: () => {}, children: "Design" });
});

test("CountBadge: nothing for 0, a cap, the emphasised variant", () => {
  assert.equal(html(h(CountBadge, { count: 0 })), "");
  assert.equal(html(h(CountBadge, { count: 0, showZero: true })), '<span class="ui-count">0</span>');
  assert.equal(html(h(CountBadge, { count: 7 })), '<span class="ui-count">7</span>');
  assert.equal(html(h(CountBadge, { count: 120, emphasis: true, title: "120 unread" })), '<span class="ui-count ui-count-emphasis" title="120 unread">99+</span>');
  // With a label the number is hidden from screen readers, the label read.
  assert.equal(
    html(h(CountBadge, { count: 3, label: "3 due today" })),
    '<span class="ui-count" title="3 due today"><span aria-hidden="true">3</span><span class="sr-only">3 due today</span></span>',
  );
});

test("ListRow: button or link, aria-current when active, actions beside it, guide lines per level", () => {
  const row = html(h(ListRow, { title: "Tasks", icon, count: 12, onClick: () => {} }));
  assert.match(row, /^<div class="ui-list-row"><button class="ui-list-row-main" type="button">/);
  assert.match(row, /<span class="ui-list-row-icon" aria-hidden="true">/);
  assert.match(row, /<span class="ui-list-row-title">Tasks<\/span>/);
  assert.match(row, /<span class="ui-count">12<\/span>/);
  assert.doesNotMatch(row, /aria-current/);

  const active = html(h(ListRow, { title: "Home", href: "#home", active: true }));
  assert.match(active, /data-active="true"/);
  assert.match(active, /<a class="ui-list-row-main" aria-current="page" href="#home">/);
  assert.match(html(h(ListRow, { title: "Home", active: true, current: "true" })), /<button class="ui-list-row-main" aria-current="true"/);

  // Actions are siblings of the row's button, not inside it.
  const withActions = html(h(ListRow, { title: "Roadmap", actions: h(IconButton, { label: "More", icon }) }));
  assert.match(withActions, /<\/button><span class="ui-list-row-actions"><button type="button" aria-label="More"/);

  const nested = html(h(ListRow, { title: "Ideas", level: 2, leaf: true, subtitle: "Today" }));
  assert.equal(nested.match(/class="ui-list-row-guide"/g)?.length, 2);
  assert.match(nested, /class="ui-list-row-toggle-space"/);
  assert.match(nested, /class="ui-list-row ui-list-row-two-lines"/);
  assert.match(nested, /<span class="ui-list-row-subtitle">Today<\/span>/);

  const folder = html(h(ListRow, { title: "Projects", expanded: false, onToggle: () => {} }));
  assert.match(folder, /<button type="button" class="ui-list-row-toggle" aria-expanded="false" aria-label="Aufklappen">/);
  assert.match(html(h(ListRow, { title: "Projects", expanded: true, onToggle: () => {} })), /aria-expanded="true" aria-label="Einklappen"/);
  // A disabled row with a link is a disabled button (a link cannot be).
  assert.match(html(h(ListRow, { title: "Gone", href: "#x", disabled: true })), /<button class="ui-list-row-main" type="button" disabled="">/);
});

test("SectionHeader: a plain label, or a toggle with aria-expanded; actions at the end", () => {
  const plain = html(h(SectionHeader, { label: "Favorites" }));
  assert.match(plain, /<span class="ui-section-header-label"><span class="ui-section-header-text">Favorites<\/span><\/span>/);
  assert.doesNotMatch(plain, /<button/);
  const folding = html(h(SectionHeader, { label: "Favorites", collapsed: true, onToggle: () => {}, controls: "fav", actions: h(IconButton, { label: "New page", icon, size: "sm" }) }));
  assert.match(folding, /data-collapsed="true"/);
  assert.match(folding, /<button type="button" class="ui-section-header-label" aria-expanded="false" aria-controls="fav">/);
  assert.match(folding, /<span class="ui-section-header-actions"><button type="button" aria-label="New page"/);
  // A panel's own title: the label inside a heading.
  assert.match(html(h(SectionHeader, { label: "Favorites", heading: 2 })), /^<div class="ui-section-header"><h2 class="ui-section-header-heading"><span class="ui-section-header-label">/);
  assert.match(html(h(SectionHeader, { label: "Chat", heading: 3, onToggle: () => {} })), /<h3 class="ui-section-header-heading"><button type="button" class="ui-section-header-label"/);
});

test("EmptyState: icon hidden, title as heading, text, action", () => {
  const empty = html(h(EmptyState, { icon, title: "No tags yet", text: "Add one.", action: h(Button, null, "Add"), role: "status" }));
  assert.match(empty, /^<div class="ui-empty-state" role="status"><span class="ui-empty-state-icon" aria-hidden="true">/);
  assert.match(empty, /<h2 class="ui-empty-state-title">No tags yet<\/h2><p class="ui-empty-state-text">Add one.<\/p><div class="ui-empty-state-action">/);
  assert.match(html(h(EmptyState, { title: "Empty", size: "sm" })), /^<div class="ui-empty-state ui-empty-state-sm"><h2/);
});

test("DialogHeader draws the Modal's heading markup; SheetHeader adds the grab handle", () => {
  const heading = html(h(DialogHeader, { title: "Settings", subtitle: "Sheet 3", onClose: () => {}, stuck: true, actions: h("button", null, "x") }));
  assert.equal(
    heading,
    '<div class="modal-heading" data-stuck="true"><h2><span class="modal-title">Settings</span><span class="modal-subtitle" title="Sheet 3">Sheet 3</span></h2>' +
      '<button type="button" class="icon-button" aria-label="Schließen">' +
      heading.match(/<svg[\s\S]*?<\/svg>/)![0] +
      '</button><div class="modal-heading-actions"><button>x</button></div></div>',
  );
  assert.match(html(h(DialogHeader, { title: "Filter", closeLabel: "Close filter", onClose: () => {} })), /aria-label="Close filter"/);
  // Without a way to close, no close button.
  assert.doesNotMatch(html(h(DialogHeader, { title: "Filter" })), /icon-button/);
  // The Modal of components/ui.tsx draws its heading with them (#1354):
  // the sheet's on phones, Radix's Title and Close inside.
  const ui = readFileSync("components/ui.tsx", "utf8");
  assert.match(ui, /<SheetHeader title=\{title\} subtitle=\{subtitle\} actions=\{actions\} stuck=\{stuck\} titleAs=\{Dialog.Title\} closeAs=\{Dialog.Close\} \/>/);
  assert.match(ui, /<DialogHeader title=\{title\} subtitle=\{subtitle\} actions=\{actions\} stuck=\{stuck\} titleAs=\{Dialog.Title\} closeAs=\{Dialog.Close\} \/>/);
  assert.doesNotMatch(ui, /className="modal-heading"/);
  assert.match(html(h(SheetHeader, { title: "Filter", onClose: () => {} })), /^<div class="sheet-handle" aria-hidden="true"><\/div><div class="modal-heading">/);
});

test("the style sheet is loaded with the app and the gallery shows every block", () => {
  assert.match(readFileSync("app/layout.tsx", "utf8"), /import "\.\/ui-kit\.css";/);
  const css = readFileSync("app/ui-kit.css", "utf8");
  for (const block of ["ui-button", "ui-icon-button", "ui-chip", "ui-count", "ui-list-row", "ui-section-header", "ui-empty-state"]) assert.match(css, new RegExp(`\\.${block}\\b`));
  // No literal colours: tokens only, so light and dark follow.
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /#[0-9a-f]{3,8}\b|rgba?\(/i);
  const scene = SCENES.find((s) => s.id === "ui-kit");
  assert.ok(scene, "gallery scene ui-kit");
  assert.equal(scene.path, "/ui-kit");
  const gallery = readFileSync("components/ui-kit/gallery.tsx", "utf8");
  for (const name of ["Button", "IconButton", "Chip", "CountBadge", "ListRow", "SectionHeader", "EmptyState", "DialogHeader", "SheetHeader"])
    assert.match(gallery, new RegExp(`<${name}\\b`), `${name} on the gallery page`);
});
