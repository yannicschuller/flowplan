// The texts of the code and where they are used, for `pnpm run i18n`
// (scripts/i18n.mjs: the catalogues in locales/) and the catalogue parts
// (scripts/i18n-parts.mjs: which screen needs which text).
//
// The English text of t(de, en), tr(de, en), ct(de, en), translate(…)(…),
// tr(…)(…) and (await serverT())(…) calls is the key; texts with variables get numbered placeholders
// (`Group ${name}` → "Group {0}"). A context after "||" ("Open||status")
// keeps two meanings of one English word apart. The tables of modules/i18n/i18n-errors.ts,
// modules/i18n/i18n-labels.ts and the saving states in modules/i18n/ui/i18n.tsx count as
// well. Collect browser imports (static and import()) and Start route paths.
// Server loader text is extracted but its code stays out of the browser graph.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parse } from "@babel/parser";
import { z } from "zod";

const TRANSLATORS = new Set(["t", "tr", "ct", "pick", "say", "bad"]);
const CURRIED = new Set(["translate", "tr", "serverT"]);
const TABLE_FILES = new Set(["modules/i18n/i18n-errors.ts", "modules/i18n/i18n-labels.ts", "modules/i18n/ui/i18n.tsx"]);
// Texts of marketplace packages (German and English only), never shown by the app.
const PACKAGE_TEXTS = new Set(["modules/marketplace/marketplace-official-extra/flowlets.ts"]);
export const SOURCE_DIRS = ["modules", "app", "src"];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") && name !== "routeTree.gen.ts" ? [path] : [];
  });
}
// The text of a string or template literal, variables as {0}, {1} …
function text(node) {
  if (!node) return null;
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral")
    return node.quasis.map((q, i) => (i ? `{${i - 1}}` : "") + q.value.cooked).join("");
  return null;
}
// /^„(.+)“ ist gesperrt\.$/ → "„{0}“ ist gesperrt."; null where a part has no
// fixed text (alternatives, optional groups).
function regexText(source) {
  let n = 0;
  const plain = source.replace(/^\^|\$$/g, "").replace(/\((?!\?)[^()|]*\)(?![?*+{])/g, () => `\uE000${n++}\uE000`).replace(/\\([.()[\]{}*+?^$|/\\])/g, "\uE001$1");
  if (/(?<!\uE001)[()[\]{}*+?^$|\\]/.test(plain) || /(?<!\uE001)\./.test(plain)) return null;
  return plain.replaceAll("\uE001", "").replace(/\uE000(\d+)\uE000/g, "{$1}");
}
const astNode = z.object({ type: z.string() });
function walk(node, visit) {
  if (!astNode.safeParse(node).success) return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments") continue;
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) walk(child, visit);
    else walk(value, visit);
  }
}
// Repository-relative path with "/" on every platform (TABLE_FILES, the key
// locations and the import graph use it).
const relPath = (root, file) => relative(root, file).split(sep).join("/");
// "@/modules/x", "./y" → the project file it names (project-relative), or
// null for packages, style sheets and anything else that is not code here.
function resolveImport(root, from, specifier) {
  let base;
  if (specifier.startsWith("@/")) base = join(root, specifier.slice(2));
  else if (specifier.startsWith(".")) base = resolve(dirname(from), specifier);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")])
    if (/\.(ts|tsx)$/.test(candidate) && existsSync(candidate) && statSync(candidate).isFile()) return relPath(root, candidate);
  return null;
}
const typeOnly = (node) =>
  node.importKind === "type" || node.exportKind === "type" || (node.type === "ImportDeclaration" && node.specifiers.length > 0 && node.specifiers.every((s) => s.importKind === "type"));

// keys: key → first place it occurs; german: key → the German texts next to
// it; germans: the same with those of the error patterns; fileKeys: file → its keys; dataKeys: file → its keys in tables and
// { de, en } objects; modules: file → { route, imports, lazy }.
export function scanSources(root) {
  const keys = new Map();
  const german = new Map();
  const germans = new Map();
  const fileKeys = new Map();
  const dataKeys = new Map();
  const modules = new Map();
  for (const file of SOURCE_DIRS.flatMap((d) => files(join(root, d)))) {
    const rel = relPath(root, file);
    if (PACKAGE_TEXTS.has(rel)) continue;
    const own = new Set();
    const data = new Set();
    // data: a text in a table or a { de, en } object rather than a call –
    // a value that may travel (to the browser, in an answer) before it is shown.
    const add = (key, node, de = null, isData = false, pattern = null) => {
      if (!key || !/\p{L}/u.test(key.replace(/\{\d+\}/g, ""))) return;
      own.add(key);
      if (isData) data.add(key);
      if (!keys.has(key)) keys.set(key, `${rel}:${node.loc.start.line}`);
      if (de) german.set(key, [...(german.get(key) ?? []), de]);
      for (const each of [de, pattern]) if (each) germans.set(key, (germans.get(key) ?? new Set()).add(each));
    };
    const ast = parse(readFileSync(file, "utf8"), {
      sourceType: "module",
      plugins: ["typescript", ...(file.endsWith(".tsx") ? ["jsx"] : [])],
    });
    const info = { imports: new Set(), lazy: new Set() };
    const serverOnly = new Set();
    // Start removes createServerOnlyFn(loader) from the client bundle.
    // Follow the same cut without excluding shared views in src/server.
    if (rel.startsWith("src/routes/")) walk(ast.program, (node) => {
      if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
      const arg = node.arguments[0];
      if (node.callee.name === "createServerOnlyFn" && arg?.type === "Identifier") serverOnly.add(arg.name);
      if (node.callee.name === "createFileRoute" && arg?.type === "StringLiteral") info.route = arg.value;
    });
    const table = TABLE_FILES.has(rel);
    walk(ast.program, (node) => {
      if ((node.type === "ImportDeclaration" || ((node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") && node.source)) && !typeOnly(node)) {
        if (node.type === "ImportDeclaration" && node.specifiers.length && node.specifiers.every((s) => s.importKind === "type" || serverOnly.has(s.local.name))) return;
        const target = resolveImport(root, file, node.source.value);
        if (target) info.imports.add(target);
      }
      if (node.type === "ImportExpression" || (node.type === "CallExpression" && node.callee.type === "Import")) {
        const target = text(node.source ?? node.arguments[0]);
        const resolved = target === null ? null : resolveImport(root, file, target);
        if (resolved) info.lazy.add(resolved);
      }
      // Tables marked "// i18n-table: 1" (English at that tuple index; several
      // indexes allowed) or "// i18n-table: values" (English object values).
      const marker = node.leadingComments?.map((c) => c.value.match(/i18n-table:\s*([\w ]+?)\s*(?:–|$)/)?.[1]).find(Boolean);
      if (marker && (node.type === "VariableDeclaration" || node.type === "ExportNamedDeclaration"))
        walk(node, (inner) => {
          if (marker === "values") {
            if (inner.type === "ObjectProperty" && inner.value.type === "StringLiteral") add(inner.value.value, inner.value, null, true);
            return;
          }
          if (inner.type !== "ArrayExpression") return;
          for (const index of marker.split(/\s+/).map(Number)) {
            // German sits just before the English ("[German, English]").
            const value = text(inner.elements[index]);
            if (value !== null) add(value, inner.elements[index], index > 0 ? text(inner.elements[index - 1]) : null, true);
          }
        });
      if (node.type === "CallExpression" && node.arguments.length >= 2) {
        const callee = node.callee;
        const named = callee.type === "Identifier" && TRANSLATORS.has(callee.name);
        // translate(locale)(de, en), tr(locale)(de, en), (await serverT())(de, en)
        const factory = callee.type === "AwaitExpression" ? callee.argument : callee;
        const curried = factory?.type === "CallExpression" && factory.callee.type === "Identifier" && CURRIED.has(factory.callee.name);
        if (named || curried) {
          const de = text(node.arguments[0]), en = text(node.arguments[1]);
          if (de !== null && en !== null) add(en, node.arguments[1], de);
        }
      }
      // { de: "Frage", en: "Question" }
      if (node.type === "ObjectExpression") {
        const prop = (name) => node.properties.find((p) => p.type === "ObjectProperty" && ((p.key.type === "Identifier" && p.key.name === name) || (p.key.type === "StringLiteral" && p.key.value === name)));
        const de = prop("de"), en = prop("en");
        if (de && en && text(de.value) !== null && text(en.value) !== null) add(text(en.value), en.value, text(de.value), true);
      }
      if (!table) return;
      // "German": "English"
      if (node.type === "ObjectProperty" && node.value.type === "StringLiteral" && (node.key.type === "StringLiteral" || node.key.type === "Identifier"))
        add(node.value.value, node.value, node.key.type === "StringLiteral" ? node.key.value : null, true);
      // [/^German (.+)$/, "English $1"]
      if (node.type === "ArrayExpression" && node.elements.length === 2 && node.elements[0]?.type === "RegExpLiteral" && node.elements[1]?.type === "StringLiteral")
        add(node.elements[1].value.replace(/\$(\d)/g, (_, n) => `{${Number(n) - 1}}`), node.elements[1], null, true, regexText(node.elements[0].pattern));
    });
    if (own.size) fileKeys.set(rel, own);
    if (data.size) dataKeys.set(rel, data);
    modules.set(rel, info);
  }
  return { keys, german, germans, fileKeys, dataKeys, modules };
}
