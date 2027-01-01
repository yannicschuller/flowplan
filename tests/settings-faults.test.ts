// Small faults of the settings and the administration (#2060) that no type
// or lint check sees: a ring's sign, a value cut from its unit, an action
// column in the middle of a table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Read in English: only there a time has a space before AM/PM.
(globalThis as { document?: unknown }).document = { documentElement: { lang: "en" } };
const { bytes, percent, ms, clock, dateTime } = await import("../components/settings/admin/monitoring-format");
delete (globalThis as { document?: unknown }).document;
const { setClockPrefLocal } = await import("../lib/clock");
const { UsageOverview } = await import("../components/settings/previews");
const { UserSettingsProvider } = await import("../components/settings/user-context");
const { ResponsiveTable } = await import("../components/settings-ui");

test("without AI on the instance the quota's ring shows a dash, not the sign for unlimited", () => {
  const boot = { ai: null, workspace: { id: "w", role: "member" } } as unknown as ComponentProps<typeof UserSettingsProvider>["boot"];
  const props = { boot } as ComponentProps<typeof UserSettingsProvider>;
  const html = renderToStaticMarkup(createElement(UserSettingsProvider, props, createElement(UsageOverview, { quota: null })));
  assert.match(html, /–/);
  assert.doesNotMatch(html, /∞/);
});

test("the monitoring's values stay on one line with their unit, times with AM/PM", (t) => {
  setClockPrefLocal("12");
  const at = new Date(2026, 3, 7, 18, 3).getTime();
  // Chromium writes a plain space before AM/PM, where Node has one that does not break.
  const parts = Intl.DateTimeFormat.prototype.formatToParts;
  t.mock.method(Intl.DateTimeFormat.prototype, "formatToParts", function (this: Intl.DateTimeFormat, date?: number) {
    return parts.call(this, date).map((p) => ({ ...p, value: p.value.replace(/\u202f/g, " ") }));
  });
  assert.match(clock(at), /^6:03\u00a0pm$/i);
  // The date before it may still wrap.
  assert.match(dateTime(at), / .*6:03\u00a0pm$/i);
  for (const text of [bytes(12), bytes(31 * 1024 ** 2), bytes(3 * 1024 ** 4), percent(0.42), ms(12), ms(3400)]) assert.match(text, /^[\d.,]+\u00a0\S+$/, text);
});

test("a table's column of actions, the one without a heading, stands at the row's end", () => {
  const html = renderToStaticMarkup(
    createElement(ResponsiveTable<string>, {
      label: "Tokens",
      rows: ["one"],
      rowKey: (row: string) => row,
      columns: [
        { key: "name", header: "Name", render: (row: string) => row },
        { key: "act", header: "", render: () => createElement("button", null, "Delete") },
      ],
    }),
  );
  assert.match(html, /<th scope="col" class="end"><span class="sr-only">/);
  assert.match(html, /<td[^>]* class="end"><button>Delete/);
  assert.match(html, /<th scope="col">Name/);
});
