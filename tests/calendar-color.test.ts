// The colours of calendars (modules/shared/calendar-color.ts, #1737): the chosen one
// before the device's, never anything but #rrggbb; and entries on a tint of
// any colour keep readable text in light and dark (app/globals.css
// .calendar-tinted).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shownCalendarColor } from "../modules/shared/calendar-color";
import { contrast } from "../modules/appearance/workspace-theme";

test("the chosen colour comes before the device's; anything else than #rrggbb is none", () => {
  assert.equal(shownCalendarColor({ color: "#FF9500", custom_color: null }), "#ff9500");
  assert.equal(shownCalendarColor({ color: "#ff9500", custom_color: "#34C759" }), "#34c759");
  assert.equal(shownCalendarColor({ color: null, custom_color: null }), null);
  assert.equal(shownCalendarColor({ color: "red;background:url(x)", custom_color: "#fff" }), null);
});

test("the text on the tint of any colour has a contrast of 4.5:1 and more", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const share = Number(/\.calendar-tinted \{[^}]*background: color-mix\(in srgb, var\(--swatch\) (\d+)%, var\(--bg\)\)/.exec(css)![1]) / 100;
  // The tokens of light (first) and dark.
  const token = (name: string) => [...css.matchAll(new RegExp(`^  --${name}: (#[0-9a-f]{6});`, "gm"))].map((m) => m[1]).slice(0, 2);
  const [bg, text] = [token("bg"), token("text")];
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const mix = (a: string, b: string) => `#${[0, 1, 2].map((i) => Math.round(part(a, i) * share + part(b, i) * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
  const steps = ["00", "55", "aa", "ff"];
  for (const mode of [0, 1])
    for (const r of steps) for (const g of steps) for (const b of steps) assert.ok(contrast(text[mode], mix(`#${r}${g}${b}`, bg[mode])) >= 4.5, `${mode ? "dark" : "light"} #${r}${g}${b}`);
});
