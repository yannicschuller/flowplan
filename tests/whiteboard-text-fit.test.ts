// Text that fits its element (#1017): the fit modes, the 6 px minimum
// everywhere and the exports drawing the fitted text like the board.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import {
  MIN_FONT_SIZE,
  fitProps,
  fitText,
  fontSizes,
  hasTextFit,
  shownFontSize,
  textFitOf,
  type TextMeasure,
} from "../modules/whiteboards/whiteboard-text-fit";
import { boardExtras, withValidExtras } from "../modules/whiteboards/whiteboard-embeds";
import { scaleOrigin, scaleSelection } from "../modules/whiteboards/whiteboard-groups";
import { cleanTemplateItems } from "../modules/whiteboards/whiteboard-user-templates";
import { whiteboardSvg } from "../modules/whiteboards/whiteboard-svg";

// A stand-in for the board's layout: characters half the font size wide,
// lines 1.3 × the font size high (the .wb-text line height).
const measureOf = (chars: number): TextMeasure => (size, width) => {
  const perLine = Math.max(1, Math.floor(width / (size * 0.5)));
  return Math.ceil(chars / perLine) * size * 1.3;
};
const LONG = "I have so much to say and I don't know what else to say but I hope I can say it all here.";
const measure = measureOf(LONG.length);
const rect = (props: Partial<WhiteboardItem> = {}): WhiteboardItem => ({
  id: "r",
  type: "shape",
  shape: "rectangle",
  x: 100,
  y: 100,
  w: 120,
  h: 60,
  z: 1,
  text: LONG,
  fontSize: 16,
  ...props,
});

test("only text elements and basic shapes have a text-fit mode; older elements are fixed", () => {
  assert.equal(hasTextFit({ type: "shape" }), true);
  assert.equal(hasTextFit({ type: "text" }), true);
  assert.equal(hasTextFit({ type: "sticky" }), false);
  assert.equal(hasTextFit({ type: "shape", lib: "flow:decision" }), false);
  assert.equal(textFitOf({}), "fixed");
  const invalid: Partial<WhiteboardItem> = {};
  Reflect.set(invalid, "textFit", "nonsense");
  assert.equal(textFitOf(invalid), "fixed");
  assert.equal(textFitOf({ textFit: "grow" }), "grow");
});

test("grow: the height never goes below what the text needs, and never shrinks", () => {
  const item = rect({ textFit: "grow" });
  const out = fitText(item, measure)!;
  // 100 px wide content at 16 px: 12 characters a line, 8 lines of 20.8 px.
  assert.equal(out.h, Math.ceil(8 * 16 * 1.3) + 20);
  assert.equal(out.overflow, false);
  assert.ok(out.h >= measure(16, item.w - 20) + 20);
  assert.deepEqual(fitProps(item, measure), { h: out.h });
  // Large enough already: nothing changes.
  assert.deepEqual(fitProps(rect({ textFit: "grow", h: 400 }), measure), {});
  // Dragging the top edge: it grows upwards, the bottom edge stays.
  const up = fitProps(item, measure, true);
  assert.equal(up.y! + up.h!, item.y + item.h);
  // Narrower means more lines, so taller.
  assert.ok(fitText(rect({ textFit: "grow", w: 80 }), measure)!.h > out.h);
  // Without text nothing is measured.
  assert.equal(fitText(rect({ textFit: "grow", text: "  " }), measure), null);
});

test("shrink: the largest font that fits, down to the 6 px minimum", () => {
  const item = rect({ textFit: "shrink" });
  const out = fitText(item, measure)!;
  assert.ok(out.fitSize! < 16 && out.fitSize! >= MIN_FONT_SIZE);
  assert.ok(measure(out.fitSize!, 100) <= 40.5, "the fitted text fits");
  assert.ok(measure(out.fitSize! + 0.5, 100) > 40.5, "half a pixel more would not");
  assert.equal(out.overflow, false);
  assert.equal(out.h, item.h);
  assert.deepEqual(fitProps(item, measure), { fitSize: out.fitSize });
  assert.equal(shownFontSize({ ...item, fitSize: out.fitSize }), out.fitSize);
  // Room enough: the chosen size, a stored smaller one goes.
  assert.deepEqual(fitProps(rect({ textFit: "shrink", h: 400, fitSize: 9 }), measure), { fitSize: undefined });
  // Far too small: the minimum, still marked as cut.
  const tiny = fitText(rect({ textFit: "shrink", w: 30, h: 24 }), measure)!;
  assert.equal(tiny.fitSize, MIN_FONT_SIZE);
  assert.equal(tiny.overflow, true);
});

test("fixed: the size stays, text that does not fit is flagged", () => {
  const item = rect();
  const out = fitText(item, measure)!;
  assert.deepEqual(out, { h: 60, fitSize: undefined, overflow: true });
  assert.equal(fitText(rect({ h: 400 }), measure)!.overflow, false);
  assert.deepEqual(fitProps(item, measure), {});
  // Switched from "shrink" to "fixed": the shrunk size goes.
  assert.deepEqual(fitProps(rect({ textFit: "fixed", fitSize: 9 }), measure), { fitSize: undefined });
  // A stored fitSize shows only in "shrink".
  assert.equal(shownFontSize(rect({ fitSize: 9 })), 16);
  assert.equal(shownFontSize(rect({ textFit: "grow", fitSize: 9 })), 16);
  assert.equal(shownFontSize(rect({ textFit: "shrink", fitSize: 30 })), 16);
});

test("6 px fonts: the picker, stored values, templates and scaling", () => {
  assert.equal(fontSizes[0], 6);
  assert.equal(MIN_FONT_SIZE, 6);
  assert.deepEqual(boardExtras({ textFit: "shrink", fitSize: 6 }), { textFit: "shrink", fitSize: 6 });
  // Wrong values from a client are dropped, never shown.
  const invalid: Partial<WhiteboardItem> = { fitSize: 2 };
  Reflect.set(invalid, "textFit", "huge");
  assert.deepEqual(boardExtras(invalid), {});
  assert.equal(withValidExtras(rect({ fitSize: 1 })).fitSize, undefined);
  const [kept] = cleanTemplateItems([rect({ fontSize: 6, textFit: "shrink", fitSize: 6 })]);
  assert.equal(kept.fontSize, 6);
  assert.equal(kept.textFit, "shrink");
  assert.equal(kept.fitSize, 6);
  const [dropped] = cleanTemplateItems([{ ...rect(), textFit: "nope" }]);
  assert.equal(dropped.textFit, undefined);
  // Scaling a selection small: fonts stop at 6 px.
  const box = { x: 100, y: 100, w: 400, h: 200 };
  const out = scaleSelection([scaleOrigin(rect({ fontSize: 8, w: 400, h: 200 })), scaleOrigin(rect({ id: "b", x: 300, y: 200, w: 200, h: 100 }))], box, { x: 100, y: 100, w: 40, h: 20 });
  assert.equal(out[0].props.fontSize, 6);
});

test("scaling a selection: grow keeps the font and rewraps, fixed and shrink scale it", () => {
  const items = [rect({ id: "g", textFit: "grow" }), rect({ id: "f", x: 260 }), rect({ id: "s", x: 420, textFit: "shrink" })];
  const box = { x: 100, y: 100, w: 440, h: 60 };
  const half = { x: 100, y: 100, w: 220, h: 30 };
  const out = new Map(scaleSelection(items.map(scaleOrigin), box, half).map((c) => [c.id, c.props]));
  assert.equal(out.get("g")!.fontSize, undefined, "grow: the font stays");
  assert.equal(out.get("g")!.w, 60);
  assert.equal(out.get("f")!.fontSize, 8);
  assert.equal(out.get("s")!.fontSize, 8);
  // The board then fits the grown one: taller than scaled, all text inside.
  const grown = fitProps({ ...items[0], ...out.get("g")! }, measure);
  assert.ok(grown.h! > 30);
  assert.ok(grown.h! >= measure(16, 60 - 20) + 20);
});

test("exports draw the fitted text like the board", () => {
  const ctx = { image: () => null, page: () => null, record: () => null, label: (de: string) => de };
  const shrunk = rect({ textFit: "shrink", fitSize: 9.5 });
  const grown = rect({ id: "g", x: 300, textFit: "grow", h: 190 });
  const svg = whiteboardSvg([shrunk, grown, rect({ id: "f", x: 500, fitSize: 7 })], ctx)!;
  const boxes = [...svg.matchAll(/<div class="wb-text"([^>]*)>/g)].map((m) => m[1]);
  assert.match(boxes[0], /data-fit="shrink"/);
  assert.match(boxes[0], /font-size:9\.5px/);
  assert.match(boxes[1], /data-fit="grow"/);
  assert.match(svg, /<foreignObject x="0" y="0" width="120" height="190">/);
  // Fixed: the chosen size, no fit mark; the board's line height.
  assert.doesNotMatch(boxes[2], /data-fit/);
  assert.match(boxes[2], /font-size:16px/);
  assert.match(svg, /\.wb-text\{[^}]*line-height:1\.3/);
  assert.match(svg, /\.wb-text\[data-fit=grow\],\.wb-text\[data-fit=shrink\]\{overflow:visible\}/);
});
