// An uploaded SVG logo or app icon (#1127, modules/publishing/branding.ts), cleaned on the
// server before it is stored: only drawing elements, no scripts, no
// <foreignObject>, no event handlers, no frames or animations and no
// address that loads anything – references only within the picture (#id)
// and embedded raster images (data:image/png, jpeg, webp). Style sheets
// stay (logos exported from design tools carry their colours in classes),
// without @import or url() to the outside. The picture is shown as an
// <img> and served with a sandboxing policy anyway; the cleaning also keeps
// the icon generator (sharp, librsvg) from reaching any file or address.
// Pure: tests/branding.test.ts.
import sanitize from "sanitize-html";
import { cssUrlAddress, MAX_INLINE_CSS, replaceCssCalls } from "@/modules/shared/css-calls";

// The largest SVG accepted, before and after cleaning.
export const MAX_BRAND_SVG = 512 * 1024;

const TAGS = [
  "svg", "g", "defs", "symbol", "use", "title", "desc", "style",
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "textPath", "image",
  "clipPath", "mask", "pattern", "marker", "linearGradient", "radialGradient", "stop",
  "filter", "feGaussianBlur", "feOffset", "feBlend", "feFlood", "feComposite", "feMerge", "feMergeNode",
  "feColorMatrix", "feDropShadow", "feMorphology", "feComponentTransfer", "feFuncA", "feFuncR", "feFuncG", "feFuncB",
];
const REFERENCES = new Set(["href", "xlink:href", "src"]);
// Attributes that load, submit or redirect anything, or set a base for it.
const DROPPED = new Set(["srcset", "action", "formaction", "srcdoc", "xml:base", "ping", "background", "poster", "data", "codebase", "dynsrc", "lowsrc", "externalresourcesrequired"]);
// Presentation attributes that may hold url(…).
const PAINT = /^(fill|stroke|filter|clip-path|mask|marker|marker-start|marker-mid|marker-end|cursor)$/i;
const DATA_RASTER = /^data:image\/(png|jpe?g|webp)[;,]/i;

// CSS without anything that loads or runs: url() only within the picture
// (#id) or to an embedded raster image, no @import, no expression() or
// bindings.
export function inertBrandCss(css: string) {
  const cleaned = css
    .replace(/@import[^;]*;?/gi, "")
    // An unclosed rule is cut to the end (a single scan, no search for
    // a "}" again from every "@font-face").
    .replace(/@font-face\s*\{[^}]*\}?/gi, "")
    .replace(/expression\s*\(/gi, "none(")
    .replace(/(-moz-binding|behavior)\s*:[^;]*;?/gi, "");
  // The calls are cut out by modules/shared/css-calls.ts, which scans each stretch once.
  return replaceCssCalls(replaceCssCalls(cleaned, IMAGE_SET, () => "none"), URL_CALL, (inner, whole) => {
    const address = cssUrlAddress(inner).trim();
    return address.startsWith("#") || DATA_RASTER.test(address) ? whole : "none";
  });
}
const IMAGE_SET = /(?:-webkit-)?image-set\s*\(/gi;
const URL_CALL = /url\s*\(/gi;

function attributes(tag: string, input: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(input)) {
    const lower = name.toLowerCase();
    if (lower.startsWith("on") || DROPPED.has(lower)) continue;
    if (REFERENCES.has(lower)) {
      const text = value.trim();
      // Within the picture, or an embedded raster image on <image>.
      if (text.startsWith("#") && !/[\s"'<>]/.test(text)) out[name] = text;
      else if (tag === "image" && DATA_RASTER.test(text)) out[name] = text;
      continue;
    }
    if (lower === "style" || (PAINT.test(lower) && /url\s*\(/i.test(value))) {
      if (value.length <= MAX_INLINE_CSS) out[name] = inertBrandCss(value);
      continue;
    }
    if (/javascript:|vbscript:|data:/i.test(value)) continue;
    out[name] = value;
  }
  return out;
}

// The cleaned SVG document, or null when it is none (no <svg> root, too
// large, nothing left to draw).
export function sanitizeBrandSvg(input: string): string | null {
  if (!input || input.length > MAX_BRAND_SVG) return null;
  // Without XML declaration, comments before the root and DOCTYPE (no
  // entities of its own, nothing external).
  const start = input.search(/<svg[\s>]/i);
  if (start < 0) return null;
  const before = input.slice(0, start);
  // Only a declaration, a DOCTYPE and comments may come before the root.
  if (before.replace(/<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>|\s+/gi, "").replace(/^﻿/, "")) return null;
  const clean = sanitize(input.slice(start).replaceAll("&nbsp;", "&#160;"), {
    parser: { xmlMode: true, decodeEntities: true },
    allowedTags: TAGS,
    // Every attribute passes to transformTags, which keeps the safe ones.
    allowedAttributes: false,
    allowedSchemes: [],
    allowedSchemesByTag: { image: ["data"] },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    nonTextTags: ["script", "textarea", "option", "noscript", "iframe", "object", "embed", "foreignObject", "foreignobject", "animate", "set", "animateTransform", "animateMotion", "handler", "listener"],
    transformTags: { "*": (tagName, attribs) => ({ tagName, attribs: attributes(tagName, attribs) }) },
    // <style> is checked below: its text is CSS, not markup.
    allowVulnerableTags: true,
  })
    .trim()
    // The style sheets' text without anything that loads, and without
    // markup (raw text in XML).
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (_, open: string, css: string, close: string) => open + inertBrandCss(css).replace(/[<&]/g, "") + close);
  if (!/^<svg[\s>]/.test(clean) || clean.length > MAX_BRAND_SVG) return null;
  // Something to draw (not only an empty root).
  if (!/<(path|rect|circle|ellipse|line|polyline|polygon|text|image|use)[\s>/]/.test(clean)) return null;
  // The namespace an <img> needs to show it.
  return /^<svg[^>]*\sxmlns=/.test(clean) ? clean : clean.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
}
