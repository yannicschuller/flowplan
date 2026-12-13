// The 3D viewer (#384): which files it opens and with what type an upload
// is stored, its size limits, the measuring arithmetic and the standard
// views, the document block, and that the test fixtures are real files
// (the STEP box read by the same OpenCascade build the browser uses).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as Y from "yjs";
import {
  MB,
  MODEL_EXTENSIONS,
  MODEL_LIMITS,
  isCadFormat,
  isModelName,
  looksLikeModel,
  modelFormatOf,
  modelFormatOfFile,
  modelFormatOfMime,
  modelTooLarge,
  modelUnit,
  modelUploadMime,
} from "../modules/files/model-formats";
import {
  FACE_VIEWS,
  VIEW_KEYS,
  boxCenter,
  boxRadius,
  boxSize,
  cubeDirection,
  cubeMatrix,
  cubeViewName,
  dimensionLines,
  dimensionSide,
  fitDistance,
  formatBox,
  formatLength,
  measureDistance,
  orbitDirection,
  roundLength,
  screenScale,
  viewDirection,
  zoomDistance,
  type CubeKey,
  type Vec3,
} from "../modules/viewers/model-geometry";
import { uploadMime } from "../modules/files/upload-safety";
import { stepBox, stlCube } from "./helpers/model-fixtures";

test("3D files are recognised by their extension, in any case", () => {
  const cases: [string, string | null][] = [
    ["Halter.stl", "stl"],
    ["teil.STL", "stl"],
    ["scan.obj", "obj"],
    ["szene.glb", "glb"],
    ["szene.gltf", "gltf"],
    ["druck.3mf", "3mf"],
    ["Gehäuse.step", "step"],
    ["Gehäuse.STP", "step"],
    ["alt.iges", "iges"],
    ["alt.igs", "iges"],
    ["  Abstand.stl  ", "stl"],
    ["notiz.txt", null],
    ["stl", null],
    ["model.stl.zip", null],
    ["", null],
  ];
  for (const [name, format] of cases) assert.equal(modelFormatOf(name), format, name);
  assert.equal(isModelName("a.3mf"), true);
  assert.equal(isModelName("a.pdf"), false);
  // DXF and DWG are drawings (2D, tests/drawing-viewer.test.ts).
  assert.deepEqual(MODEL_EXTENSIONS.sort(), [".3mf", ".dwg", ".dxf", ".glb", ".gltf", ".iges", ".igs", ".obj", ".step", ".stl", ".stp"]);
  assert.equal(isCadFormat("step"), true);
  assert.equal(isCadFormat("iges"), true);
  assert.equal(isCadFormat("stl"), false);
});

test("3D types: the stored model/* types, older aliases, type before name", () => {
  assert.equal(modelFormatOfMime("model/stl"), "stl");
  assert.equal(modelFormatOfMime("application/sla"), "stl");
  assert.equal(modelFormatOfMime("model/gltf-binary"), "glb");
  assert.equal(modelFormatOfMime("model/step; charset=x"), "step");
  assert.equal(modelFormatOfMime("application/octet-stream"), null);
  assert.equal(modelFormatOfFile({ name: "x.bin", mime: "model/3mf" }), "3mf");
  assert.equal(modelFormatOfFile({ name: "x.igs", mime: "application/octet-stream" }), "iges");
});

test("uploads named like 3D files get their type when the content fits", () => {
  const stl = stlCube();
  assert.equal(uploadMime("", "Würfel.stl", stl), "model/stl");
  assert.equal(uploadMime("application/octet-stream", "box.step", Buffer.from(stepBox())), "model/step");
  assert.equal(uploadMime("", "ascii.stl", Buffer.from("solid cube\nendsolid cube\n")), "model/stl");
  assert.equal(uploadMime("", "m.glb", Buffer.concat([Buffer.from("glTF"), Buffer.alloc(16)])), "model/gltf-binary");
  assert.equal(uploadMime("", "m.gltf", Buffer.from('{"asset":{"version":"2.0"}}')), "model/gltf+json");
  assert.equal(uploadMime("", "d.3mf", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0])), "model/3mf");
  assert.equal(uploadMime("", "m.obj", Buffer.from("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")), "model/obj");
  // Content that does not match the name: a plain download, never the claimed type.
  assert.equal(uploadMime("text/html", "fake.glb", Buffer.from("<html><script>alert(1)</script>")), "application/octet-stream");
  assert.equal(uploadMime("", "fake.step", Buffer.from("not a step file")), "application/octet-stream");
  assert.equal(uploadMime("", "fake.3mf", Buffer.from("plain")), "application/octet-stream");
  assert.equal(modelUploadMime("binary.obj", new Uint8Array([1, 0, 2, 3])), "application/octet-stream");
  // Other files keep the usual check.
  assert.equal(uploadMime("application/pdf", "a.pdf", Buffer.from("%PDF-1.7")), "application/pdf");
  assert.equal(uploadMime("image/png", "a.png", Buffer.from("no png")), "application/octet-stream");
  assert.equal(looksLikeModel("stl", new Uint8Array(10)), false);
});

test("size limits: 200 MB for meshes, 100 MB for STEP and IGES", () => {
  assert.equal(MODEL_LIMITS.mesh, 200 * MB);
  assert.equal(MODEL_LIMITS.cad, 100 * MB);
  assert.equal(modelTooLarge("stl", 200 * MB), null);
  assert.equal(modelTooLarge("stl", 200 * MB + 1), 200);
  assert.equal(modelTooLarge("glb", 150 * MB), null);
  assert.equal(modelTooLarge("step", 100 * MB), null);
  assert.equal(modelTooLarge("step", 101 * MB), 100);
  assert.equal(modelTooLarge("iges", 150 * MB), 100);
  // Without a known length (no Content-Length) nothing is refused up front.
  assert.equal(modelTooLarge("step", NaN), null);
});

test("units: CAD in millimetres, glTF in metres, 3MF as declared, STL/OBJ assumed", () => {
  assert.deepEqual(modelUnit("step"), { unit: "mm", assumed: false });
  assert.deepEqual(modelUnit("glb"), { unit: "m", assumed: false });
  assert.deepEqual(modelUnit("3mf"), { unit: "mm", assumed: false });
  assert.deepEqual(modelUnit("3mf", "inch"), { unit: "in", assumed: false });
  assert.deepEqual(modelUnit("3mf", "micron"), { unit: "µm", assumed: false });
  assert.deepEqual(modelUnit("stl"), { unit: "mm", assumed: true });
  assert.deepEqual(modelUnit("obj"), { unit: "mm", assumed: true });
});

test("measuring: the distance of two points, with a scale", () => {
  assert.equal(measureDistance([0, 0, 0], [3, 4, 0]), 5);
  assert.equal(measureDistance([1, 2, 3], [1, 2, 3]), 0);
  assert.equal(measureDistance([-10, -10, -10], [10, -10, -10]), 20);
  // A space diagonal of a 20 mm cube.
  assert.ok(Math.abs(measureDistance([-10, -10, -10], [10, 10, 10]) - 20 * Math.sqrt(3)) < 1e-9);
  // A model shown at a tenth of its size: scene distances times ten.
  assert.equal(measureDistance([0, 0, 0], [0, 0, 2.5], 10), 25);
  // glTF in metres shown in millimetres.
  assert.equal(measureDistance([0, 0, 0], [0.012, 0, 0], 1000), 12);
});

test("lengths are rounded to the size and written in the reader's notation", () => {
  assert.equal(roundLength(12.3456), 12.3);
  assert.equal(roundLength(1.23456), 1.23);
  assert.equal(roundLength(123.456), 123);
  assert.equal(roundLength(0.012345), 0.0123);
  assert.equal(roundLength(0), 0);
  assert.equal(formatLength(12.3456, "mm", "en"), "12.3 mm");
  assert.equal(formatLength(12.3456, "mm", "de-DE"), "12,3 mm");
  assert.equal(formatLength(20, "mm", "de-DE"), "20 mm");
  assert.equal(formatLength(1234.5, "mm", "en"), "1,235 mm");
  assert.equal(formatBox([30, 20, 10], "mm", "de-DE"), "30 × 20 × 10 mm");
  assert.equal(formatBox([0.5, 0.25, 1.75], "m", "en"), "0.5 × 0.25 × 1.75 m");
});

test("the bounding box: size, centre and radius", () => {
  const min: Vec3 = [-10, 0, 5],
    max: Vec3 = [20, 20, 15];
  assert.deepEqual(boxSize(min, max), [30, 20, 10]);
  assert.deepEqual(boxCenter(min, max), [5, 10, 10]);
  assert.ok(Math.abs(boxRadius(min, max) - Math.hypot(30, 20, 10) / 2) < 1e-9);
  assert.deepEqual(boxSize([1, 1, 1], [0, 0, 0]), [0, 0, 0]);
});

test("standard views: front, top, side and isometric for Z-up and Y-up models", () => {
  const close = (a: Vec3, b: Vec3) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  assert.deepEqual(viewDirection("front", "z"), { from: [0, -1, 0], up: [0, 0, 1] });
  assert.deepEqual(viewDirection("top", "z"), { from: [0, 0, 1], up: [0, 1, 0] });
  assert.deepEqual(viewDirection("right", "z"), { from: [1, 0, 0], up: [0, 0, 1] });
  const s = 1 / Math.sqrt(3);
  assert.ok(close(viewDirection("iso", "z").from, [s, -s, s]));
  assert.deepEqual(viewDirection("front", "y"), { from: [0, 0, 1], up: [0, 1, 0] });
  assert.deepEqual(viewDirection("top", "y"), { from: [0, 1, 0], up: [0, 0, -1] });
  assert.ok(close(viewDirection("iso", "y").from, [s, s, s]));
  // Every view's up is perpendicular to where it looks from (except iso).
  for (const up of ["y", "z"] as const)
    for (const view of ["front", "top", "right"] as const) {
      const d = viewDirection(view, up);
      assert.equal(d.from[0] * d.up[0] + d.from[1] * d.up[1] + d.from[2] * d.up[2], 0, `${view} ${up}`);
    }
});

// The view cube (#791).
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const near = (a: number[], b: number[], eps = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);

test("view cube: the six faces, back, left and bottom included, per up axis", () => {
  // Z-up (STL, 3MF, STEP, IGES): front at −Y, top +Z.
  assert.deepEqual(viewDirection("back", "z"), { from: [0, 1, 0], up: [0, 0, 1] });
  assert.deepEqual(viewDirection("left", "z"), { from: [-1, 0, 0], up: [0, 0, 1] });
  // From below the front is at the top of the screen (tilting the front view up).
  assert.deepEqual(viewDirection("bottom", "z"), { from: [0, 0, -1], up: [0, -1, 0] });
  // Y-up (glTF, OBJ): front at +Z, top +Y.
  assert.deepEqual(viewDirection("back", "y"), { from: [0, 0, -1], up: [0, 1, 0] });
  assert.deepEqual(viewDirection("left", "y"), { from: [-1, 0, 0], up: [0, 1, 0] });
  assert.deepEqual(viewDirection("right", "y"), { from: [1, 0, 0], up: [0, 1, 0] });
  assert.deepEqual(viewDirection("bottom", "y"), { from: [0, -1, 0], up: [0, 0, 1] });
  // Opposite faces look from opposite sides; up on the screen is
  // perpendicular to the direction for every face.
  for (const up of ["y", "z"] as const) {
    for (const [a, b] of [["front", "back"], ["left", "right"], ["top", "bottom"]] as const)
      assert.ok(near(viewDirection(a, up).from, viewDirection(b, up).from.map((v) => -v)), `${a}/${b} ${up}`);
    for (const view of FACE_VIEWS) {
      const d = viewDirection(view, up);
      assert.equal(dot3(d.from, d.up), 0, `${view} ${up}`);
    }
  }
});

test("view cube: edges and corners look from between their faces", () => {
  const s = 1 / Math.sqrt(3),
    h = Math.SQRT1_2;
  // The corner front-right-top is the isometric view.
  assert.equal(cubeViewName([1, 1, 1]), "iso");
  assert.equal(cubeViewName([0, 0, 1]), "top");
  assert.equal(cubeViewName([1, 1, 0]), "front-right");
  assert.equal(cubeViewName([-1, -1, -1]), "back-left-bottom");
  assert.equal(cubeViewName([0, -1, 1]), "back-top");
  // Z-up: the corner back-left-bottom from (−1, +1, −1), up is +Z.
  const corner = cubeDirection([-1, -1, -1], "z");
  assert.ok(near(corner.from, [-s, s, -s]));
  assert.deepEqual(corner.up, [0, 0, 1]);
  // Y-up: the edge front-top from (0, +1, +1).
  assert.ok(near(cubeDirection([0, 1, 1], "y").from, [0, h, h]));
  assert.ok(near(cubeDirection([1, 0, -1], "y").from, [h, -h, 0]));
  // All 26 directions are unit vectors and distinct.
  for (const up of ["y", "z"] as const) {
    const seen = new Set<string>();
    for (const r of [-1, 0, 1])
      for (const f of [-1, 0, 1])
        for (const u of [-1, 0, 1]) {
          if (!r && !f && !u) continue;
          const { from } = cubeDirection([r, f, u], up);
          assert.ok(Math.abs(Math.hypot(...from) - 1) < 1e-9);
          seen.add(from.map((v) => v.toFixed(4)).join());
          seen.add(cubeViewName([r, f, u]));
        }
    assert.equal(seen.size, 52);
  }
});

test("view cube: the cube shows the face the camera looks at, upright", () => {
  // The camera's rotation (world → view rows: right, up, towards the
  // viewer) for a cube direction, as three.js's lookAt builds it.
  const rotation = (key: CubeKey, up: "y" | "z") => {
    const d = cubeDirection(key, up);
    const z = d.from;
    const x = cross3(d.up, z);
    const lx = Math.hypot(...x);
    const xn: Vec3 = [x[0] / lx, x[1] / lx, x[2] / lx];
    const y = cross3(z, xn);
    return [...xn, ...y, ...z];
  };
  // The front view of a Z-up model shows the cube as it is.
  assert.deepEqual(cubeMatrix(rotation([0, 1, 0], "z"), "z"), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(cubeMatrix(rotation([0, 1, 0], "y"), "y"), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // For every direction: the cube's matching point (x right, y down, z
  // front in the cube's CSS axes) faces the viewer (CSS +z).
  const apply = (m: number[], v: Vec3): Vec3 => {
    const row = (i: number) => m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2];
    return [row(0), row(1), row(2)];
  };
  for (const up of ["y", "z"] as const)
    for (const view of [...FACE_VIEWS, "iso"] as const) {
      const key = VIEW_KEYS[view];
      const m = cubeMatrix(rotation(key, up), up);
      const local: Vec3 = [key[0], -key[2], key[1]];
      const seen = apply(m, local);
      const length = Math.hypot(...local);
      assert.ok(near(seen, [0, 0, length], 1e-4), `${view} ${up}: ${seen.join(",")}`);
      // Top: the back edge at the top of the screen (CSS −y).
      if (view === "top") assert.ok(near(apply(m, [0, 0, -1]), [0, -1, 0], 1e-4), `top ${up}`);
      if (view === "bottom") assert.ok(near(apply(m, [0, 0, 1]), [0, -1, 0], 1e-4), `bottom ${up}`);
    }
});

test("view cube: turning to a view goes round the model, not through it", () => {
  for (const up of ["y", "z"] as const) {
    const front = viewDirection("front", up).from;
    const back = viewDirection("back", up).from;
    const topUp = viewDirection("top", up).from;
    // Ends where it starts and where it is going.
    assert.ok(near(orbitDirection(front, back, 0, up), front));
    assert.ok(near(orbitDirection(front, back, 1, up), back));
    // Front to back: halfway it looks from a side, level (not from the top).
    const half = orbitDirection(front, back, 0.5, up);
    assert.ok(Math.abs(dot3(half, topUp)) < 1e-9);
    assert.ok(Math.abs(Math.abs(dot3(half, viewDirection("right", up).from)) - 1) < 1e-9);
    // Every step is a unit vector.
    for (const t of [0.1, 0.33, 0.8]) assert.ok(Math.abs(Math.hypot(...orbitDirection(front, viewDirection("iso", up).from, t, up)) - 1) < 1e-9);
    // Top to bottom passes the side it was turned to, never the centre.
    const fromTop = orbitDirection(topUp, viewDirection("bottom", up).from, 0.5, up);
    assert.ok(Math.abs(Math.hypot(...fromTop) - 1) < 1e-9);
    assert.ok(Math.abs(dot3(fromTop, topUp)) < 1e-9);
  }
});

test("dimension lines: width, depth and height outside the box, with arrows, per up axis", () => {
  // Z-up: 30 wide (X), 20 deep (Y), 10 high (Z); the front at −Y.
  const z = dimensionLines([-10, 0, 5], [20, 20, 15], "z");
  assert.deepEqual(
    z.map((l) => [l.axis, l.value]),
    [
      ["width", 30],
      ["depth", 20],
      ["height", 10],
    ],
  );
  const gap = 30 * 0.12;
  const [width, depth, height] = z;
  // Width: along the bottom front edge, moved out to the front (−Y).
  assert.ok(near(width.from, [-10, -gap, 5]));
  assert.ok(near(width.to, [20, -gap, 5]));
  assert.ok(near(width.label, [5, -gap, 5]));
  // Depth: along the bottom right edge, moved out to the right (+X).
  assert.ok(near(depth.from, [20 + gap, 0, 5]));
  assert.ok(near(depth.to, [20 + gap, 20, 5]));
  // Height: up the front left edge, moved out to the left (−X).
  assert.ok(near(height.from, [-10 - gap, 0, 5]));
  assert.ok(near(height.to, [-10 - gap, 0, 15]));
  for (const line of z) {
    // Two extension lines, the line and four arrow strokes.
    assert.equal(line.segments.length, 7);
    // The line is as long as the edge.
    assert.ok(Math.abs(Math.hypot(...line.to.map((v, i) => v - line.from[i])) - line.value) < 1e-9);
    // Each extension line starts on the box.
    for (const [a] of line.segments.slice(0, 2)) assert.ok(a[0] >= -10 - 1e-9 && a[0] <= 20 + 1e-9 && a[1] >= -1e-9 && a[1] <= 20 + 1e-9 && a[2] >= 5 - 1e-9 && a[2] <= 15 + 1e-9);
    // The arrowheads start at the ends of the line and point inwards from there.
    const [, , , a1, , b1] = line.segments;
    assert.ok(near(a1[0], line.from) && near(b1[0], line.to));
  }
  // Y-up: height along Y, depth along Z with the front at +Z.
  const y = dimensionLines([0, 0, 0], [4, 6, 2], "y");
  assert.deepEqual(
    y.map((l) => [l.axis, l.value]),
    [
      ["width", 4],
      ["depth", 2],
      ["height", 6],
    ],
  );
  const g = 6 * 0.12;
  assert.ok(near(y[0].from, [0, 0, 2 + g]));
  assert.ok(near(y[0].to, [4, 0, 2 + g]));
  assert.ok(near(y[2].from, [-g, 0, 2]));
  assert.ok(near(y[2].to, [-g, 6, 2]));
  // The lines move to the edges the camera sees. From the left (Z-up):
  // the depth on the left, the height at the back of the left side, moved
  // out to the back.
  const left = dimensionSide(viewDirection("left", "z").from, "z");
  assert.deepEqual(left, { right: -1, front: 1, frontish: false });
  const fromLeft = dimensionLines([-10, 0, 5], [20, 20, 15], "z", left);
  assert.ok(near(fromLeft[1].from, [-10 - gap, 0, 5]));
  assert.ok(near(fromLeft[2].from, [-10, 20 + gap, 5]));
  assert.ok(near(fromLeft[2].to, [-10, 20 + gap, 15]));
  // From the back right: the width along the back edge, moved out to the back.
  const back = dimensionSide(cubeDirection([1, -1, 1], "z").from, "z");
  assert.deepEqual(back, { right: 1, front: -1, frontish: true });
  assert.ok(near(dimensionLines([-10, 0, 5], [20, 20, 15], "z", back)[0].from, [-10, 20 + gap, 5]));
  // The isometric view keeps the lines in front and on the right.
  assert.deepEqual(dimensionSide(viewDirection("iso", "y").from, "y"), { right: 1, front: 1, frontish: true });
  // A flat model has no height line.
  assert.deepEqual(
    dimensionLines([0, 0, 0], [10, 10, 0], "z").map((l) => l.axis),
    ["width", "depth"],
  );
  // The labels read as the bar below does: the same rounding and locale.
  const size = boxSize([0, 0, 0], [12.345, 20, 0.5]);
  const labels = dimensionLines([0, 0, 0], [12.345, 20, 0.5], "z").map((l) => formatLength(l.value, "mm", "de"));
  assert.deepEqual(labels, ["12,3 mm", "20 mm", "0,5 mm"]);
  assert.equal(formatBox(size, "mm", "de"), "12,3 × 20 × 0,5 mm");
});

test("fitting: the whole model in the view, also on a narrow phone screen", () => {
  // Sphere of radius r in a 40° view: r / sin(20°) without margin.
  assert.ok(Math.abs(fitDistance(10, 40, 1.5, 1) - 10 / Math.sin((20 * Math.PI) / 180)) < 1e-9);
  // Portrait: the narrower horizontal angle decides, so the camera stands farther.
  assert.ok(fitDistance(10, 40, 0.5) > fitDistance(10, 40, 1.5));
  assert.ok(fitDistance(0, 40, 1) > 0);
  // Zoom steps stay within a hundredth and twenty times the fitted distance.
  assert.equal(zoomDistance(100, 1, 100), 80);
  assert.equal(zoomDistance(100, -1, 100), 125);
  assert.equal(zoomDistance(1.1, 1, 100), 1);
  assert.equal(zoomDistance(1900, -1, 100), 2000);
  // Labels keep their size on the screen: 26 px of a 520 px view.
  assert.ok(Math.abs(screenScale(26, 520, 90) - 0.1) < 1e-9);
});

test("a 3D file block survives cleaning and saving as a document", async () => {
  const { cleanHtml, htmlState, stateHtml } = await import("../modules/document-model/document-server");
  const id = "0f5c6a1e-2b3c-4d5e-8f90-123456789abc";
  const block = `<div data-model="/api/files/${id}" data-title="Halter.step" class="model-block"><a href="/api/files/${id}">Halter.step</a></div>`;
  const clean = cleanHtml(`<p>Vorher</p>${block}<p>Nachher</p>`);
  assert.match(clean, new RegExp(`data-model="/api/files/${id}"`));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(clean));
  const html = stateHtml(doc);
  assert.match(html, new RegExp(`<div data-model="/api/files/${id}" data-title="Halter.step" class="model-block"><a href="/api/files/${id}"[^>]*>Halter.step</a></div>`));
  // The address comes from the inner link (rewritten like any link) …
  const other = "1a2b3c4d-2b3c-4d5e-8f90-123456789abc";
  const moved = new Y.Doc();
  Y.applyUpdate(moved, htmlState(`<div data-model="/api/files/${id}" data-title="a.stl"><a href="/api/files/${other}">a.stl</a></div>`));
  assert.match(stateHtml(moved), new RegExp(`data-model="/api/files/${other}"`));
  // … and only Flowplan files become 3D blocks.
  const foreign = new Y.Doc();
  Y.applyUpdate(foreign, htmlState(`<div data-model="https://example.com/x.stl" data-title="x.stl"><a href="https://example.com/x.stl">x.stl</a></div>`));
  assert.doesNotMatch(stateHtml(foreign), /data-model=/);
});

test("the fixtures: a binary STL cube and a STEP box OpenCascade reads", async () => {
  const stl = stlCube(20);
  assert.equal(stl.length, 84 + 12 * 50);
  assert.equal(stl.readUInt32LE(80), 12);
  const step = stepBox(30, 20, 10);
  assert.ok(step.length < 8 * 1024, `${step.length} bytes`);
  const require = createRequire(import.meta.url);
  type Mesh = { attributes: { position: { array: number[] } }; index: { array: number[] } };
  type Reader = { ReadFile(format: string, bytes: Uint8Array, options: { linearUnit: string }): { success: boolean; meshes: Mesh[] } };
  const createReader: () => Promise<Reader> = require("occt-import-js");
  const occt = await createReader();
  const result = occt.ReadFile("step", new TextEncoder().encode(step), { linearUnit: "millimeter" });
  assert.equal(result.success, true);
  assert.equal(result.meshes.length, 1);
  const position = result.meshes[0].attributes.position.array;
  const min: Vec3 = [Infinity, Infinity, Infinity],
    max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], position[i + k]);
      max[k] = Math.max(max[k], position[i + k]);
    }
  assert.deepEqual(boxSize(min, max).map((v) => Math.round(v * 1000) / 1000), [30, 20, 10]);
  // Six faces of two triangles each.
  assert.equal(result.meshes[0].index.array.length / 3, 12);
});
