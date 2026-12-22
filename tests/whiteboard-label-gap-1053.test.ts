// #1053: a connector's label never touches its line. The label is centred
// on the route (half way along it, also for elbows and curves) in a box as
// high as its lines plus room, and drawn on a pill that covers the line
// behind the text – on the board, in the editing field and in the exports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONNECTOR_LABEL, connectorGeometry, connectorLabelBox, connectorLabelLines, pathMidpoint } from "../lib/whiteboard-geometry";
import type { WhiteboardItem } from "../lib/whiteboard-model";
import { whiteboardSvg } from "../lib/whiteboard-svg";
import { EXPORT_CSS } from "../components/whiteboard/board-export";

const item = (props: Partial<WhiteboardItem> & { id: string }): WhiteboardItem => ({ type: "shape", x: 0, y: 0, w: 100, h: 100, z: 1, ...props });
const map = (...items: WhiteboardItem[]) => new Map(items.map((i) => [i.id, i]));
const near = (a: { x: number; y: number }, b: { x: number; y: number }, eps = 0.01) =>
  assert.ok(Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps, `${JSON.stringify(a)} ≈ ${JSON.stringify(b)}`);
// The reporter's board: two boxes side by side, a straight arrow between.
const left = item({ id: "l", x: 0, y: 0, w: 120, h: 300 }),
  right = item({ id: "r", x: 400, y: 0, w: 120, h: 300 });
const arrow = (props: Partial<WhiteboardItem> = {}) =>
  item({ id: "c", type: "connector", from: { id: "l", x: 0, y: 0 }, to: { id: "r", x: 0, y: 0 }, text: "Wird gelesen von", ...props });

test("half way along a path: lines, H/V runs and curves", () => {
  near(pathMidpoint("M 0 0 L 100 0")!, { x: 50, y: 0 });
  // An L: 100 across, 100 down – the middle is the corner.
  near(pathMidpoint("M 0 0 H 100 V 100")!, { x: 100, y: 0 });
  // Uneven: 100 across, 300 down – 200 along is 100 down the second leg.
  near(pathMidpoint("M 0 0 H 100 V 300")!, { x: 100, y: 100 });
  // A symmetric S-curve passes through the middle of its ends.
  near(pathMidpoint("M 0 0 C 50 0 50 100 100 100")!, { x: 50, y: 50 }, 0.5);
  near(pathMidpoint("M 0 0 Q 50 100 100 0")!, { x: 50, y: 50 }, 0.5);
  near(pathMidpoint("M 5 5")!, { x: 5, y: 5 });
  assert.equal(pathMidpoint(""), null);
  assert.equal(pathMidpoint("m 0 0 l 10 10"), null);
  assert.equal(pathMidpoint("M 0 0 L 10"), null);
});

test("the reporter's straight arrow: the label is centred on the line, not hanging from it", () => {
  const g = connectorGeometry(arrow(), map(left, right, arrow()));
  assert.equal(g.a.y, g.b.y, "horizontal");
  const box = connectorLabelBox(g, "Wird gelesen von");
  // Before (#1053) the box went from 14 above the line to 14 below with the
  // text at its top: one 13 px line at line height ~1.2–1.5 ended at or
  // below the line. Now the line runs through the box's middle, where the
  // pill (canvas colour) covers it.
  assert.equal(box.cy, g.a.y);
  assert.equal(box.y + box.h / 2, g.a.y);
  assert.equal(box.cx, (g.a.x + g.b.x) / 2);
  assert.equal(box.x + box.w / 2, box.cx);
  assert.equal(box.w, CONNECTOR_LABEL.width);
  assert.ok(box.h >= CONNECTOR_LABEL.minHeight);
  // The pill reaches past the letters on both sides of the line.
  const pillHalf = (CONNECTOR_LABEL.fontSize * CONNECTOR_LABEL.lineHeight) / 2 + CONNECTOR_LABEL.padY;
  assert.ok(pillHalf > (CONNECTOR_LABEL.fontSize * CONNECTOR_LABEL.lineHeight) / 2, "room above and below the text");
  assert.ok(box.h / 2 >= pillHalf, "the box holds the pill");
});

test("elbows and curves: the label sits on the route itself", () => {
  // An elbow out of the right side and into the top of a shape further
  // down: the middle of the ends is off the line, the route's middle is on it.
  const below = item({ id: "b", x: 400, y: 400, w: 120, h: 80 });
  const elbow = item({ id: "e", type: "connector", route: "elbow", from: { id: "l", x: 0, y: 0 }, to: { id: "b", x: 0, y: 0 }, text: "ja" });
  const g = connectorGeometry(elbow, map(left, below, elbow));
  const box = connectorLabelBox(g, "ja");
  const onRoute = g.d
    .replace(/^M /, "")
    .split(/ (?=[HVL])/)
    .reduce<{ at: { x: number; y: number }; hit: boolean }>(
      (acc, part) => {
        const [cmd, ...nums] = part.split(" ");
        const p = cmd === "H" ? { x: +nums[0], y: acc.at.y } : cmd === "V" ? { x: acc.at.x, y: +nums[0] } : cmd === "L" ? { x: +nums[0], y: +nums[1] } : { x: +cmd, y: +nums[0] };
        const between = (v: number, s: number, e: number) => v >= Math.min(s, e) - 0.01 && v <= Math.max(s, e) + 0.01;
        const hit = acc.hit || (between(box.cx, acc.at.x, p.x) && between(box.cy, acc.at.y, p.y) && (Math.abs(acc.at.x - p.x) < 0.01 || Math.abs(acc.at.y - p.y) < 0.01));
        return { at: p, hit };
      },
      { at: { x: 0, y: 0 }, hit: false },
    ).hit;
  assert.ok(onRoute, `label centre ${box.cx},${box.cy} on ${g.d}`);
  // Facing sides (the common case): as before, the middle of the ends.
  const straightElbow = arrow({ route: "elbow" });
  const ge = connectorGeometry(straightElbow, map(left, right, straightElbow));
  near({ x: connectorLabelBox(ge, "x").cx, y: connectorLabelBox(ge, "x").cy }, { x: (ge.a.x + ge.b.x) / 2, y: (ge.a.y + ge.b.y) / 2 });
  // A curve between offset boxes: its middle.
  const lower = item({ id: "r", x: 400, y: 200, w: 120, h: 300 });
  const curve = arrow({ route: "curved" });
  const gc = connectorGeometry(curve, map(left, lower, curve));
  const bc = connectorLabelBox(gc, "x");
  near({ x: bc.cx, y: bc.cy }, { x: (gc.a.x + gc.b.x) / 2, y: (gc.a.y + gc.b.y) / 2 }, 0.5);
});

test("multi-line and long labels: the box grows with the lines, centred on the line", () => {
  assert.equal(connectorLabelLines("kurz"), 1);
  assert.equal(connectorLabelLines("eins\nzwei\ndrei"), 3);
  assert.ok(connectorLabelLines("x".repeat(60)) >= 3, "wraps at the box width");
  assert.ok(connectorLabelLines("读".repeat(20)) >= 2, "CJK counts a full em");
  const g = { a: { x: 0, y: 100 }, b: { x: 300, y: 100 }, d: "M 0 100 L 300 100" };
  const one = connectorLabelBox(g, "eins"),
    three = connectorLabelBox(g, "eins\nzwei\ndrei");
  assert.equal(one.h, CONNECTOR_LABEL.minHeight);
  assert.ok(three.h >= 3 * CONNECTOR_LABEL.fontSize * CONNECTOR_LABEL.lineHeight + 2 * CONNECTOR_LABEL.padY);
  assert.equal(three.y + three.h / 2, 100);
  // An unreadable path falls back to the middle of the ends.
  const odd = connectorLabelBox({ a: { x: 0, y: 0 }, b: { x: 10, y: 20 }, d: "m 0 0 l 10 20" }, "x");
  near({ x: odd.cx, y: odd.cy }, { x: 5, y: 10 });
});

test("the Markdown export's SVG draws the label centred on a pill", () => {
  const items = [left, right, arrow({ text: "Wird gelesen von\nund geprüft" })];
  const svg = whiteboardSvg(items, { image: () => null, page: () => null, record: () => null, label: (de) => de })!;
  const g = connectorGeometry(items[2], map(...items));
  const box = connectorLabelBox(g, items[2].text!);
  assert.match(svg, new RegExp(`<foreignObject x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}">`));
  assert.match(svg, /<span class="wb-connector-pill">Wird gelesen von\nund geprüft<\/span>/);
  assert.match(svg, /\.wb-connector-label span\{background:#fff/);
  assert.match(svg, /\.wb-connector-pill\{[^}]*white-space:pre-wrap/);
});

test("board, dark canvas and PNG/SVG/PDF exports give the label its pill", () => {
  const globals = readFileSync("app/globals.css", "utf8"),
    board = readFileSync("app/whiteboard-board.css", "utf8");
  const rule = (css: string, selector: string) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
  assert.match(rule(globals, ".wb-connector-label"), /align-items: center/);
  assert.match(rule(globals, ".wb-connector-pill"), /background: var\(--board\)/);
  assert.match(rule(board, ".wb-dark-canvas .wb-connector-pill"), /background: var\(--bg\)/);
  assert.match(EXPORT_CSS, /\.wb-connector-pill\{[^}]*background:#ffffff/);
  // The board and the editing field use the same box.
  const render = readFileSync("components/whiteboard/render.tsx", "utf8"),
    whiteboard = readFileSync("components/whiteboard/whiteboard.tsx", "utf8");
  assert.match(render, /connectorLabelBox\(\{ a, b, d \}, item\.text\)/);
  assert.match(render, /className="wb-connector-pill"/);
  assert.match(whiteboard, /connectorLabelBox\(connectorGeometry\(it, byId\), it\.text \|\| ""\)/);
});
