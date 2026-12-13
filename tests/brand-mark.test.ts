// The mark as a loading animation (#851, modules/ui/ui/brand-mark.tsx,
// app/brand-mark.css): the shapes stay those of the mark (public/icon.svg,
// logoSvg), only classes are added; the animation lives in the stylesheet
// (no style attribute – strict CSP) and stops for "reduce motion".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrandMark } from "../modules/ui/ui/brand-mark";
import { logoSvg } from "../modules/appearance/workspace-theme";

const render = (animation?: "flow" | "stack") => renderToStaticMarkup(createElement(BrandMark, { size: 56, animation }));
// The drawing: every shape with its attributes, without classes and the
// gradient's generated id.
function logoElements(svg: string) {
  return [...svg.matchAll(/<(rect|path|g|stop|linearGradient|svg)\b([^>]*)>/g)].map(([, tag, attributes]) =>
    `${tag}${attributes.replace(/ class="[^"]*"/g, "").replace(/url\(#[^)]*\)|id="[^"]*"/g, "ID")}`,
  );
}

test("the animated mark draws exactly the shapes of the still mark and of public/icon.svg", () => {
  const still = logoElements(render());
  assert.equal(still.length, 9);
  for (const animation of ["flow", "stack"] as const) assert.deepEqual(logoElements(render(animation)), still, animation);
  // The same geometry as the icon (logoSvg is public/icon.svg byte for byte).
  const icon = logoSvg();
  for (const d of ["M16 6.8 25.2 11.4 16 16 6.8 11.4Z", "M6.8 16 16 20.6 25.2 16", "M6.8 20.6 16 25.2 25.2 20.6"]) {
    assert.ok(icon.includes(`d="${d}"`), d);
    assert.ok(render("flow").includes(`d="${d}"`), d);
  }
  assert.match(render("flow"), /<rect width="32" height="32" rx="9"/);
  assert.match(render("flow"), /opacity="\.72"/);
  assert.match(render("flow"), /opacity="\.42"/);
  assert.match(render("flow"), /stroke-width="2\.3"/);
  assert.match(render("flow"), /viewBox="0 0 32 32"/);
});

test("the classes follow the prop; the mark stays hidden from screen readers and has no style attribute", () => {
  assert.match(render(), /<svg class="brand-mark" /);
  assert.match(render("flow"), /<svg class="brand-mark brand-mark-flow" /);
  assert.match(render("stack"), /<svg class="brand-mark brand-mark-stack" /);
  for (const animation of [undefined, "flow", "stack"] as const) {
    const svg = render(animation);
    assert.match(svg, /aria-hidden="true"/);
    assert.doesNotMatch(svg, /style=/);
    assert.match(svg, /class="brand-mark-ink brand-mark-plan"/);
    assert.match(svg, /class="brand-mark-l1"/);
    assert.match(svg, /class="brand-mark-l2"/);
  }
});

test("the stylesheet holds the approved timings and leaves the still mark for reduced motion", () => {
  const css = readFileSync("app/brand-mark.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /--brand-mark-dur: 1\.6s/);
  assert.match(css, /\.brand-mark-flow \.brand-mark-l1 \{\s*animation: brand-mark-pulse var\(--brand-mark-dur\) ease-in-out infinite;/);
  assert.match(css, /\.brand-mark-flow \.brand-mark-l2 \{[^}]*animation-delay: calc\(var\(--brand-mark-dur\) \* 0\.22\)/);
  assert.match(css, /@keyframes brand-mark-pulse \{\s*0%,\s*100% \{\s*opacity: 0\.25;\s*\}\s*35% \{\s*opacity: 1;/);
  assert.match(css, /\.brand-mark-stack \.brand-mark-plan \{\s*animation: brand-mark-drop calc\(var\(--brand-mark-dur\) \* 1\.6\) cubic-bezier\(0\.2, 0\.8, 0\.2, 1\) infinite;/);
  assert.match(css, /\.brand-mark-stack \.brand-mark-l1 \{[^}]*brand-mark-rise calc\(var\(--brand-mark-dur\) \* 1\.6\) ease-out infinite;[^}]*0\.18\)/);
  assert.match(css, /\.brand-mark-stack \.brand-mark-l2 \{[^}]*brand-mark-rise[^}]*0\.36\)/);
  assert.match(css, /\[data-motion="reduced"\], \[data-motion="off"\]\) [^{]*\{\s*animation: none;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\{\s*animation: none;/);
  // Loaded with every page.
  assert.match(readFileSync("src/routes/__root.tsx", "utf8"), /import "@\/app\/brand-mark\.css";?/);
});
