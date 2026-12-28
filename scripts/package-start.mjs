// Assemble a self-contained Node application after the Start/Vite build.
// The output can run outside the checkout with "node server.js".
import { nodeFileTrace } from "@vercel/nft"
import { build } from "esbuild"
import { randomUUID } from "node:crypto"
import { copyFileSync, existsSync, globSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { gzipSync } from "node:zlib"

const root = process.cwd()
// Packaging replaces the output's node_modules. Check the destination of
// an output symlink before removing anything from the previous package.
const output = resolve(process.env.FLOWPLAN_START_DIST || "dist")
const dist = existsSync(output) ? realpathSync(output) : output
const relativeDist = relative(root, dist)
if (!relativeDist || isAbsolute(relativeDist) || relativeDist.split(sep).some((part) => part === ".." || part === "node_modules"))
  throw new Error("The Start output must be a separate directory under the project root")
const server = join(dist, "server")
const client = join(dist, "client")
if (!existsSync(join(server, "server.js")) || !existsSync(client)) throw new Error("Run vite build before packaging Start")
const { commit, builtAt, dirty, e2e } = JSON.parse(readFileSync(join(server, "build-meta.json"), "utf8"))
if (e2e !== true && e2e !== false) throw new Error("Missing Start build type in server/build-meta.json")
if (e2e && process.env.FLOWPLAN_CHANNEL) throw new Error("An image cannot use the E2E build")

function copy(source, name = source) {
  const dest = join(dist, name)
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(source, dest)
}

function filesBelow(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => relative(folder, join(file.parentPath, file.name)).split(sep).join("/"))
    .sort()
}

// Keep server-only resources outside client/. Dot files and Vite metadata
// are intentionally excluded even if a plugin puts them under assets/.
const assets = filesBelow(client).filter(
  (path) =>
    path !== "sitemap.xml" &&
    path !== "robots.txt" &&
    !path.split("/").some((part) => part.startsWith(".")) &&
    !/\.(?:html?|map)$/i.test(path) &&
    (path.startsWith("assets/") || existsSync(join(root, "public", path))),
)
// Keep compressed variants outside the public allowlist. Offline copies
// use the original URL and verify the size of the decoded file.
const gzip = []
rmSync(join(dist, "compressed"), { recursive: true, force: true })
for (const file of assets) {
  if (!/\.(?:css|m?js)$/.test(file)) continue
  const bytes = readFileSync(join(client, file))
  if (bytes.length < 1024) continue
  const compressed = gzipSync(bytes, { level: 9 })
  if (compressed.length >= bytes.length) continue
  const dest = join(dist, "compressed", file + ".gz")
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, compressed)
  gzip.push(file)
}
copy("scripts/start-entry.mjs", "server.js")
copy("scripts/start-server.mjs", "start-server.mjs")
copy("scripts/processes.mjs", "processes.mjs")
writeFileSync(join(dist, "package.json"), JSON.stringify({ private: true, type: "module" }))
writeFileSync(join(dist, "start-build.json"), JSON.stringify({ commit, builtAt, dirty, e2e, assets, gzip }))
writeFileSync(join(dist, "BUILD_ID"), randomUUID() + "\n")

await build({
  entryPoints: ["modules/api/workers/job-worker.ts"],
  outfile: join(server, "job-worker.mjs"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
  plugins: [
    {
      name: "worker-json",
      setup(builder) {
        builder.onResolve({ filter: /^emojibase-data\/.*\.json$/ }, ({ path }) => ({ path: resolve("node_modules", path) }))
      },
    },
  ],
  define: {
    "process.env.FLOWPLAN_E2E_BUILD": JSON.stringify(e2e ? "1" : ""),
    "process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES": JSON.stringify(process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES || ""),
  },
})

// Trace the Vite chunks as individual entries because the lazy routes use
// dynamic imports. Restrict copies to dependencies, never runtime data,
// application source, development credentials or local configuration.
const entries = [
  join(dist, "server.js"),
  ...filesBelow(server)
    .filter((file) => /\.(?:mjs|cjs|js)$/.test(file))
    .map((file) => join(server, file)),
  ...globSync("modules/platform/workers/*.mjs"),
]
// A rebuild may reuse the output directory. Trace from the project's
// dependencies instead of the last package's private copies.
rmSync(join(dist, "node_modules"), { recursive: true, force: true })
const { fileList } = await nodeFileTrace(entries, {
  base: root,
  processCwd: dist,
  ts: false,
  conditions: ["node", "production"],
  analysis: { emitGlobs: false },
  ignore: (name) => !(name.startsWith("node_modules/") || name.startsWith(relativeDist + "/") || name.startsWith("modules/platform/workers/")),
})
for (const name of fileList) {
  if (!name.startsWith("node_modules/") || name.endsWith(".map")) continue
  copy(name)
}

// Dynamic file names that a module trace cannot infer.
const includes = [
  "modules/platform/workers/*.mjs",
  "modules/platform/db-driver/postgres-schema.json",
  "release-notes/*.json",
  // The fonts of the preview images (modules/publishing/share-image.tsx, #1547).
  "assets/share/*",
  "node_modules/emojibase-data/en/{data,shortcodes/iamcal,shortcodes/github}.json",
  "node_modules/emojibase-data/de/{data,messages,shortcodes/cldr}.json",
  "node_modules/pdfjs-dist/legacy/build/{pdf,pdf.worker}.mjs",
  "node_modules/tesseract.js/src/**/*",
  "node_modules/tesseract.js-core/index.js",
  "node_modules/tesseract.js-core/tesseract-core{,-simd,-relaxedsimd}-lstm.{js,wasm}",
  "node_modules/@tesseract.js-data/{deu,eng,fra,chi_sim}/4.0.0/*",
  "node_modules/bmp-js/**/*",
  "node_modules/wasm-feature-detect/**/*",
  "node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}/*",
  "node_modules/occt-import-js/dist/occt-import-js.wasm",
  // The spreadsheet editor's engine (app/ironcalc).
  "node_modules/@ironcalc/wasm/wasm_bg.wasm",
  "node_modules/@mlightcad/libredwg-web/dist/libredwg-web.js",
  "node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.{js,wasm}",
  "node_modules/@myriaddreamin/typst-ts-{web-compiler,renderer}/pkg/*.wasm",
  "node_modules/@typst-wasm/fonts/dist/files/DejaVuSansMono*.ttf",
  "node_modules/@typst-wasm/fonts/dist/files/LibertinusSerif-*.otf",
  "node_modules/@typst-wasm/fonts/dist/files/NewCMMath-Regular.otf",
  // The server-side PDF (#1205, modules/platform/workers/typst-child.mjs): the compiler's
  // JavaScript, loaded by the child process as it is; the WebAssembly and
  // fonts above, Liberation Sans from pdf.js's standard fonts.
  "node_modules/@myriaddreamin/typst.ts/package.json",
  "node_modules/@myriaddreamin/typst.ts/dist/esm/*.mjs",
  "node_modules/@myriaddreamin/typst.ts/dist/esm/fs/*.mjs",
  "node_modules/@myriaddreamin/typst-ts-web-compiler/package.json",
  "node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/*.mjs",
  "node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.{js,wasm}",
  "node_modules/@sapphi-red/web-noise-suppressor/dist/rnnoise/workletProcessor.js",
  "node_modules/@sapphi-red/web-noise-suppressor/dist/rnnoise{,_simd}.wasm",
  "node_modules/@img/{sharp,sharp-libvips}-*/**/*",
]
// …and the next release's fragments, until the release collects them: right after a
// release the folder holds none.
const optionalIncludes = new Set(["release-notes/unreleased/*.json"])
for (const pattern of [...includes, ...optionalIncludes]) {
  const files = globSync(pattern, { withFileTypes: true }).filter((file) => file.isFile())
  if (!files.length && !optionalIncludes.has(pattern)) throw new Error("Missing Start runtime files for " + pattern)
  for (const file of files) copy(join(file.parentPath, file.name))
}
console.log("Packaged Start build", relativeDist, "with", assets.length, "public files")
