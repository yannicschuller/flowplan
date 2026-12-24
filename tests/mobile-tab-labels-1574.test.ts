// The bottom bar's captions stay on one line (#1574), and a tab's unread
// badge sits on its icon (#1576).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file: string) => readFileSync(file, "utf8");

test("the inbox tab has a short word in every language, part of its full name", () => {
  for (const locale of ["en", "es", "fr", "hi", "pl", "pt", "ru", "zh", "zh-Hant", "reference/de"]) {
    const catalogue = JSON.parse(read(`locales/${locale}.json`)) as Record<string, string>;
    const short = catalogue["Inbox||tab bar"];
    // A tab is about 70 px wide: one word of at most 11 letters at 11 px.
    assert.ok(short && !/\s/.test(short) && [...short].length <= 11, `${locale}: ${short}`);
    // The visible label is part of the button's name (WCAG 2.5.3).
    assert.ok(catalogue["Inbox, {0} unread"].toLowerCase().includes(short.toLowerCase()), `${locale}: ${short}`);
  }
  assert.match(read("modules/app-shell/ui/mobile-tab-bar.tsx"), /t\("Posteingang", "Inbox\|\|tab bar"\)/);
  assert.match(read("app/globals.css"), /\.mobile-tab > span:last-child:not\(\.mobile-tab-new-icon\) \{[^}]*white-space: nowrap;/);
});

test("the sidebar tabs' badges and dots are placed on the icon, after the name for screen readers", () => {
  const tabs = read("modules/app-shell/ui/sidebar-tabs.tsx");
  const name = tabs.indexOf('className="sidebar-tab-name sidebar-tab-label"');
  const icon = tabs.slice(name, tabs.indexOf("</button>", name));
  assert.match(icon, /<span className="sidebar-tab-icon">\s*<Icon [^]*<ChatTabBadge [^]*<MailTabBadge [^]*<CalendarTabDot [^]*<\/span>/);
  assert.match(read("app/globals.css"), /\.sidebar-tab-icon \{\s*position: relative;\s*order: -1;/);
});
