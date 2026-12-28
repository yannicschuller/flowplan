// The test files as one esbuild bundle with shared chunks (.test-bundle/): a
// test process then loads a few hundred chunks instead of about 2200 modules
// through tsx, which halves the suite's CPU time. Used by scripts/test.mjs
// (`pnpm test`); `pnpm run test:tsx` runs the sources as before.
//
//   node scripts/test-bundle.mjs                    every tests/*.test.ts
//   node scripts/test-bundle.mjs tests/a.test.ts    these files
//
// Left unbundled, and run through tsx by scripts/test.mjs: a test that uses
// node's mock.module, imports by a computed path or draws views with
// tests/helpers/render-database.ts, which puts a module of its own in the place
// of lazy-view (all three need the real module files), and the ones in OWN_PATH.
import { build } from "esbuild";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { reactCompiled } from "./react-compiler.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const BUNDLE_DIR = ".test-bundle";
const outdir = join(root, BUNDLE_DIR);
const requireFromRoot = createRequire(join(root, "package.json"));

const UNBUNDLED = /\bmock\.module\(|\bimport\(\s*[^"'\s)]|\/helpers\/render-database"/;
// Tests that check their own file name in a stack trace.
const OWN_PATH = ["tests/error-details.test.ts"];

// Packages that stay outside the bundle and load from node_modules:
// - Playwright: they find their own files and optional packages at run time.
// - react, react-dom: one copy for the bundle and for what node loads itself.
// - tesseract.js, pdfjs-dist: they start worker scripts next to their own files.
// - @tanstack/react-start/server: its handler imports the app's virtual
//   entries (#tanstack-start-entry …) only when a request runs; the server
//   projections in src/server/ load it (tests/share-node-widgets.test.ts).
const EXTERNAL = [
  "@tailwindcss/postcss",
  "playwright",
  "playwright-core",
  "@playwright/test",
  "@opentelemetry/api",
  "chromium-bidi",
  "chromium-bidi/*",
  "react",
  "react/*",
  "react-dom",
  "react-dom/*",
  "scheduler",
  "tesseract.js",
  "pdfjs-dist",
  "pdfjs-dist/*",
  "@tanstack/react-start/server",
];

// A bundled module no longer sits where its source did: its own location is
// written into it, so `new URL("./x", import.meta.url)` and __dirname still
// name the source's folder (fixtures, worker scripts, data files).
const sourceLocation = {
  name: "source-location",
  setup(b) {
    b.onLoad({ filter: /\.(c|m)?(j|t)sx?$/ }, (args) => {
      const source = readFileSync(args.path, "utf8");
      const compiled = reactCompiled(args.path, source);
      const text = compiled ?? source;
      const meta = /\bimport\.meta\.(url|dirname|filename)\b/.test(text);
      const cjs = /\b__(dirname|filename)\b/.test(text) && !/\b(const|let|var)\s+__(dirname|filename)\b/.test(text);
      if (!meta && !cjs) return compiled === undefined ? undefined : { contents: text, loader: "js" };
      const file = JSON.stringify(args.path);
      const dir = JSON.stringify(dirname(args.path));
      const head =
        (meta ? `var __bundled_url = ${JSON.stringify(pathToFileURL(args.path).href)}, __bundled_dir = ${dir}, __bundled_file = ${file};` : "") +
        (cjs ? `var __dirname = ${dir}, __filename = ${file};` : "");
      const body = meta
        ? text
            .replace(/\bimport\.meta\.url\b/g, "__bundled_url")
            .replace(/\bimport\.meta\.dirname\b/g, "__bundled_dir")
            .replace(/\bimport\.meta\.filename\b/g, "__bundled_file")
        : text;
      // On the first line, so the line numbers stay the source's.
      const hashbang = body.startsWith("#!") ? body.slice(0, body.indexOf("\n") + 1) : "";
      return { contents: hashbang + head + body.slice(hashbang.length), loader: compiled === undefined ? args.path.match(/\.(?:c|m)?((?:j|t)sx?)$/)[1] : "js" };
    });
  },
};

// import("a-commonjs-package"): node gives its exports as named exports,
// esbuild's split chunks only as `default`. A small ES module in between names
// them, read from the package itself.
const isCommonJs = (file) => {
  if (file.endsWith(".cjs")) return true;
  if (!file.endsWith(".js")) return false;
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) return JSON.parse(readFileSync(manifest, "utf8")).type !== "module";
  }
  return true;
};
const commonJsNamespace = {
  name: "commonjs-namespace",
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, async (args) => {
      if (args.kind !== "dynamic-import" || args.pluginData?.inner || args.path.startsWith("node:")) return undefined;
      const found = await b.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: { inner: true } });
      if (found.errors.length) return undefined;
      if (found.external || !found.path.includes("node_modules") || !isCommonJs(found.path)) return found;
      return { path: found.path, namespace: "commonjs-namespace" };
    });
    b.onLoad({ filter: /.*/, namespace: "commonjs-namespace" }, (args) => {
      let names = [];
      try {
        names = Object.keys(requireFromRoot(args.path)).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== "default");
      } catch {
        // A package that does not load here: its default export only.
      }
      const lines = [`const whole = require(${JSON.stringify(args.path)});`, "export default whole;", ...names.map((name) => `export const ${name} = whole.${name};`)];
      return { contents: lines.join("\n") + "\n", resolveDir: dirname(args.path), loader: "js" };
    });
  },
};

export const allTests = () =>
  readdirSync(join(root, "tests"))
    .filter((name) => name.endsWith(".test.ts"))
    .sort()
    .map((name) => `tests/${name}`);

export const bundledPath = (test) => `${BUNDLE_DIR}/${test.replace(/\.ts$/, ".mjs")}`;

// Bundles `tests` (paths from the repository root) and returns which of them
// are in the bundle and which run through tsx.
export async function bundleTests(tests = allTests()) {
  const unbundled = tests.filter((test) => OWN_PATH.includes(test) || UNBUNDLED.test(readFileSync(join(root, test), "utf8")));
  const bundled = tests.filter((test) => !unbundled.includes(test));
  rmSync(outdir, { recursive: true, force: true });
  const started = Date.now();
  const entryPoints = [...bundled, "tests/helpers/cleanup.mjs"];
  if (bundled.includes("tests/processes.test.ts")) entryPoints.push("tests/helpers/process-worker.ts");
  const result = await build({
    absWorkingDir: root,
    entryPoints,
    define: { "process.env.FLOWPLAN_TEST_PROCESS_WORKER": JSON.stringify(bundledPath("tests/helpers/process-worker.ts")) },
    outdir,
    outbase: root,
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "node",
    target: "node26",
    jsx: "automatic",
    sourcemap: "linked",
    sourcesContent: false,
    outExtension: { ".js": ".mjs" },
    chunkNames: "chunks/[name]-[hash]",
    external: EXTERNAL,
    loader: { ".node": "copy", ".wasm": "copy" },
    // require() of a node builtin or an external package from bundled CommonJS code.
    banner: { js: 'import { createRequire as __bundleCreateRequire } from "node:module"; var require = __bundleCreateRequire(import.meta.url);' },
    plugins: [commonJsNamespace, sourceLocation],
    metafile: true,
    logLevel: "error",
    logLimit: 40,
  });
  // Worker threads start from the TypeScript sources
  // (new Worker(new URL("./x.ts", import.meta.url))): only they get tsx.
  writeFileSync(join(outdir, "preload.mjs"), 'import { isMainThread } from "node:worker_threads";\nif (!isMainThread) await import("tsx");\n');
  writeFileSync(join(outdir, "meta.json"), JSON.stringify(result.metafile));
  return { bundled, unbundled, seconds: (Date.now() - started) / 1000, files: Object.keys(result.metafile.outputs).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tests = process.argv.slice(2).map((file) => relative(root, resolve(file)));
  const { bundled, unbundled, seconds, files } = await bundleTests(tests.length ? tests : undefined);
  console.log(`bundled ${bundled.length} test files (${unbundled.length} left for tsx) in ${seconds.toFixed(1)} s: ${files} files in ${BUNDLE_DIR}/`);
}
