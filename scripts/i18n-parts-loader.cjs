// In production Vite builds each lazy module listed in catalog-parts.json
// waits for its translations before executing:
//
//   "use client";
//   import { loadCatalogParts as __catalogParts } from "@/modules/i18n/catalog-parts-client";
//   await __catalogParts(["settings", "shared"]);
//   … the file as written
//
// Its imports still run first (each awaits its own parts), its own code –
// components and texts computed when the module loads – after. Files not in
// the list pass unchanged.
"use strict";

const { readFileSync, statSync } = require("node:fs");
const { join, relative, sep } = require("node:path");

const PARTS_FILE = join("modules", "i18n", "catalog-parts.json");
let cached = null;
function partsOf(root) {
  const path = join(root, PARTS_FILE);
  const mtime = statSync(path).mtimeMs;
  if (!cached || cached.path !== path || cached.mtime !== mtime) cached = { path, mtime, files: JSON.parse(readFileSync(path, "utf8")).files };
  return cached.files;
}
// Leading comments and directives ("use client"): the await goes after them.
const PROLOGUE = /^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/|(["'])use [a-z ]+\1\s*;?)*/;

function injectParts(source, parts) {
  if (!parts || !parts.length) return source;
  const at = PROLOGUE.exec(source)[0].length;
  const code =
    `import { loadCatalogParts as __flowplanCatalogParts } from "@/modules/i18n/catalog-parts-client";\n` +
    `await __flowplanCatalogParts(${JSON.stringify(parts)});\n`;
  // Keep the line numbers of the file: the two lines join its first line.
  return `${source.slice(0, at)}${code.replace(/\n/g, " ")}${source.slice(at)}`;
}

function i18nPartsLoader(source) {
  const root = this.rootContext || process.cwd();
  const file = relative(root, this.resourcePath).split(sep).join("/");
  if (typeof this.addDependency === "function") this.addDependency(join(root, PARTS_FILE));
  return injectParts(source, partsOf(root)[file]);
}
module.exports = Object.assign(i18nPartsLoader, { injectParts });
