import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig, type Plugin } from "vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { zhHantCatalogComplete } from "./modules/i18n/zh-hant-auto"
import pkg from "./package.json" with { type: "json" }

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL(".", import.meta.url))
const catalog = require("./scripts/i18n-parts-loader.cjs")
const routeEntries = new Set<string>()
const icons = require("./scripts/icon-weights-loader.cjs")

function clientTransforms(): Plugin {
  return {
    name: "flowplan-client-assets",
    enforce: "pre",
    apply: "build",
    // Native Temporal avoids shipping the polyfill to supporting browsers.
    // Older clients can load it even offline from the complete asset manifest.
    resolveId(source, importer) {
      if (this.environment.name !== "client" || source !== "@js-temporal/polyfill" || importer === root + "src/temporal.ts") return
      return root + "src/temporal.ts"
    },
    writeBundle(options) {
      if (this.environment.name !== "ssr" || !options.dir) return
      writeFileSync(
        join(options.dir, "build-meta.json"),
        JSON.stringify({
          commit: env.FLOWPLAN_COMMIT,
          builtAt: env.FLOWPLAN_BUILT_AT,
          dirty: env.FLOWPLAN_SOURCE_DIRTY,
          e2e,
        }),
      )
    },
    transform(source, id) {
      if (this.environment.name !== "client") return
      if (id.startsWith(root + "src/routes/")) routeEntries.add(id)
      if (id.includes("/@phosphor-icons/react/dist/defs/") && id.endsWith(".es.js")) return icons(source)
      const relative = id.slice(root.length)
      if (id.startsWith(root) && /^(modules|app|src)\/.*\.tsx?$/.test(relative)) {
        return catalog.call({ rootContext: root, resourcePath: id }, source)
      }
    },
  }
}
function git(...args: string[]) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  } catch {
    return ""
  }
}
const suppliedCommit = process.env.GIT_COMMIT || process.env.SOURCE_COMMIT
const e2e = process.env.FLOWPLAN_E2E_BUILD === "1"
if (e2e && process.env.FLOWPLAN_CHANNEL) throw new Error("FLOWPLAN_E2E_BUILD=1 is for the browser specs' build only")
const env = {
  FLOWPLAN_VERSION: pkg.version,
  FLOWPLAN_COMMIT: suppliedCommit || git("rev-parse", "HEAD"),
  FLOWPLAN_CHANNEL: process.env.FLOWPLAN_CHANNEL || "",
  FLOWPLAN_BUILT_AT: new Date().toISOString(),
  FLOWPLAN_SOURCE_DIRTY: !suppliedCommit && git("status", "--porcelain", "--untracked-files=no") ? "1" : "",
  FLOWPLAN_E2E_BUILD: e2e ? "1" : "",
  FLOWPLAN_ZH_HANT_AUTO: zhHantCatalogComplete(JSON.parse(readFileSync(join(root, "locales/zh-Hant.json"), "utf8"))) ? "1" : "",
  NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES: process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES || "",
}
// Bundle modules used together during workspace startup. Public routes,
// quick capture and lazy error translations must still load independently.
function workspaceChunks() {
  let groups: Map<string, string> | undefined
  return (id: string, graph: { getModuleInfo(id: string): { importedIds: readonly string[] } | null }) => {
    if (!id.startsWith(root + "modules/") || !/\.tsx?$/.test(id)) return
    if (!groups) {
      function reachable(entries: Iterable<string>) {
        const seen = new Set<string>()
        function visit(file: string) {
          if (seen.has(file)) return
          seen.add(file)
          graph.getModuleInfo(file)?.importedIds.forEach(visit)
        }
        for (const entry of entries) visit(entry)
        return seen
      }
      const core = reachable([root + "src/routes/__root.tsx", root + "src/router.tsx", root + "modules/auth/ui/login.tsx"])
      const standalone = reachable([...routeEntries, ...core, root + "modules/i18n/i18n-errors.ts", root + "modules/app-shell/ui/start-gate.tsx"])
      groups = new Map()
      for (const file of reachable([root + "modules/app-shell/ui/workspace-app.tsx"])) {
        if (core.has(file)) groups.set(file, "core")
        else if (!standalone.has(file)) groups.set(file, "workspace")
      }
    }
    return groups.get(id)
  }
}

export default defineConfig({
  plugins: [clientTransforms(), tanstackStart({ router: { routeTreeFileHeader: ["// @ts-nocheck", "// noinspection JSUnusedGlobalSymbols"] } }), react({ compiler: true })],
  resolve: {
    // Live editing of text documents goes over K-Note's own channel.
    alias: { "@": root.slice(0, -1), "@hocuspocus/provider": root + "modules/office/no-hocuspocus.ts" },
    dedupe: ["react", "react-dom", "yjs"],
  },
  define: Object.fromEntries(Object.entries(env).map(([key, value]) => ["process.env." + key, JSON.stringify(value)])),
  optimizeDeps: { exclude: ["ssh2", "cpu-features", "sharp", "pg", "tesseract.js"] },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              includeDependenciesRecursively: false,
              groups: [{ debugName: "workspace", name: workspaceChunks() }],
            },
          },
        },
      },
    },
  },
  // Keep CSS ordering while avoiding duplicate lists of hundreds of JS
  // dependencies in every lazy chunk. The browser follows ESM imports.
  build: {
    modulePreload: { resolveDependencies: (_url, deps) => deps.filter((dep) => dep.endsWith(".css")) },
    target: "es2022",
    outDir: process.env.FLOWPLAN_START_DIST || "dist",
    reportCompressedSize: false,
  },
  ssr: {
    external: [
      "node:sqlite",
      "yjs",
      "pg",
      "pdfjs-dist",
      "tesseract.js",
      "ssh2",
      "sharp",
      // Reads its WebAssembly and font next to its own file.
      "@vercel/og",
      "happy-dom",
      "xlsx",
      "pdf-lib",
      "@simplewebauthn/server",
      "isomorphic-git",
      "emojibase-data",
    ],
  },
})
