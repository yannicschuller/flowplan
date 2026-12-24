// The cleaning of HTML, CSS and Markdown that people send reads every
// input in about linear time: inputs of the largest accepted size (2 MB
// for a page's HTML) are cleaned within a fixed budget, whatever they hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-scan-time-"));
const { cleanHtml } = await import("../modules/document-model/document-server");
const { markdownHtml } = await import("../modules/document-model/markdown-import");
const { inertSvgCss, sanitizeDrawioSvg } = await import("../modules/document-model/drawio-svg");
const { inertBrandCss, sanitizeBrandSvg } = await import("../modules/publishing/brand-svg");
const { styleMarks } = await import("../modules/import-export/importers/html");
const { replaceCssCalls } = await import("../modules/shared/css-calls");

const SIZE = 2_000_000;
const BUDGET_MS = 2000;
const fill = (unit: string, size = SIZE) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
function timed<T>(label: string, work: () => T): T {
  const started = performance.now();
  const result = work();
  const ms = performance.now() - started;
  assert.ok(ms < BUDGET_MS, `${label} took ${Math.round(ms)} ms`);
  return result;
}

test("frames in pasted HTML: a long unclosed tag is cleaned within the budget", () => {
  for (const unit of ['<iframe src="', '<iframe src="" src="" ', "<iframe ", "<iframe<iframe "]) timed(`cleanHtml ${unit}`, () => cleanHtml(fill(unit)));
});

test("frames in pasted HTML: a click-to-load provider's frame still becomes its card, others stay", () => {
  const map = "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2427.9!2d13.3755!3d52.5163!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x47a851c655f20989%3A0x26bbfb4e84674c63!2sBrandenburger%20Tor!5e0!3m2!1sde!2sde!4v1700000000000!5m2!1sde!2sde";
  const html = cleanHtml(`<p>a</p><iframe width="600" src='${map}'>\n</iframe><p>b</p><iframe title="<iframe" src="https://player.vimeo.com/video/76979871"></iframe>`);
  assert.match(html, /<p>a<\/p><div class="consent-embed" data-consent-embed="https:\/\/www\.google\.com\/maps\/embed\?pb=!1m18/);
  assert.match(html, /<\/div><p>b<\/p>/);
  assert.match(html, /<iframe[^>]*src="https:\/\/player\.vimeo\.com\/video\/76979871"/);
});

test("CSS of pictures: url() and image-set() calls are cut within the budget", () => {
  for (const clean of [inertSvgCss, inertBrandCss])
    for (const unit of ["url(", 'url("', "url('", "image-set(", "-webkit-image-set(", "url( ", "@font-face{"]) timed(`${clean.name} ${unit}`, () => clean(fill(unit)));
});

test("CSS of pictures: what stays and what goes", () => {
  for (const clean of [inertSvgCss, inertBrandCss]) {
    assert.equal(clean("fill:url(#grad)"), "fill:url(#grad)");
    assert.equal(clean('fill:url( "#grad" )'), 'fill:url( "#grad" )');
    assert.equal(clean("background:url(https://example.test/a.png);color:red"), "background:none;color:red");
    assert.equal(clean("background:url('https://example.test/a.png')"), "background:none");
    assert.equal(clean('background:image-set("https://example.test/a.png" 1x)'), "background:none");
    // An unclosed call runs to the end for a browser, too.
    assert.equal(clean("color:red;background:url(https://example.test/a.png"), "color:red;background:none");
    assert.equal(clean("a:url(#x) b:url(http://e.test/) c:url(#y)"), "a:url(#x) b:none c:url(#y)");
  }
  assert.equal(inertSvgCss("background:url(data:image/png;base64,AAAA)"), "background:url(data:image/png;base64,AAAA)");
  assert.equal(inertBrandCss("@font-face{src:url(https://e.test/f.woff)} .a{fill:red}"), " .a{fill:red}");
  assert.equal(inertBrandCss(".a{fill:red} @font-face{src:url(https://e.test/f.woff)"), ".a{fill:red} ");
  assert.equal(replaceCssCalls("x(1) x(2", /x\(/g, (inner) => `[${inner}]`), "[1] [2]");
});

test("draw.io pictures: a long style is cleaned within the budget, an overlong one left out", () => {
  const style = fill("url(", 1_500_000);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1" style="${style}"/><rect width="2" height="2" style="fill:url(https://e.test/)"/></svg>`;
  const clean = timed("sanitizeDrawioSvg", () => sanitizeDrawioSvg(svg));
  assert.doesNotMatch(clean, /url\(url\(/);
  assert.match(clean, /<rect width="2" height="2" style="fill:none"/);
  const html = `<div data-drawio="" data-drawio-svg="${svg.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}"></div>`;
  timed("cleanHtml draw.io", () => cleanHtml(html));
  const brand = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="1" height="1" fill="red" style="${fill("url(", 400_000)}"/></svg>`;
  const logo = timed("sanitizeBrandSvg", () => sanitizeBrandSvg(brand));
  assert.ok(logo && !logo.includes("url("));
});

test("Markdown links and imported inline styles are read within the budget", () => {
  for (const unit of ["[", "[a](http://", "[a](https://x"]) timed(`markdownHtml ${unit}`, () => markdownHtml(fill(unit)));
  assert.match(markdownHtml("see [the site](https://example.test/a) now"), /<a href="https:\/\/example\.test\/a"[^>]*>the site<\/a>/);
  for (const unit of ["text-decoration:", "text-decorationtext-decoration", "-x-text-decoration"]) timed(`styleMarks ${unit}`, () => styleMarks(fill(unit, 500_000)));
  assert.deepEqual(styleMarks("text-decoration: underline line-through"), { bold: false, italic: false, underline: true, strike: true });
  assert.equal(styleMarks("text-decoration-line:underline").underline, true);
  assert.equal(styleMarks("-webkit-text-decoration-line:line-through").strike, true);
  assert.equal(styleMarks("color:red;text-decoration:none").underline, false);
});
