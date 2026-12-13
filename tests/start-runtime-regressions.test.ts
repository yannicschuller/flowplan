import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { once } from "node:events"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { test, type TestContext } from "node:test"
import { pathToFileURL } from "node:url"
import { countedPath } from "../modules/admin/request-metrics"
import { clientAddress } from "../modules/platform/client-address"
import { createStartServer, drainServer } from "../scripts/start-server.mjs"

function scratch(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "flowplan-runtime-")))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const { start } = JSON.parse(readFileSync("package.json", "utf8")).scripts

// Run the shipped launcher with a tiny entry in place of the application.
// No existing instance, credentials, build output or database is opened.
function runLauncher(t: TestContext, mode: "archive" | "project" | "processes", data?: string, failure?: "notify" | "fatal" | "exception") {
  const cwd = scratch(t)
  const app = join(cwd, mode === "project" ? "dist" : "archive")
  mkdirSync(join(app, "server"), { recursive: true })
  writeFileSync(join(app, "package.json"), '{"type":"module"}')
  copyFileSync("scripts/start-entry.mjs", join(app, "server.js"))
  copyFileSync("scripts/processes.mjs", join(app, "processes.mjs"))
  const adapter = pathToFileURL(resolve("scripts/start-server.mjs")).href
  writeFileSync(join(app, "start-server.mjs"), `export * from ${JSON.stringify(adapter)}`)
  writeFileSync(join(app, "start-build.json"), '{"assets":[],"gzip":[]}')
  writeFileSync(join(app, "server/server.js"), `
    import "../probe.mjs"
    export async function bootstrapNode() {
      if (process.env.FAILURE === "fatal") setImmediate(() => void Promise.reject(new Error("fatal process task")))
    }
    export default {
      async fetch(request) {
        if (new URL(request.url).pathname === "/notify") {
          if (process.env.FAILURE === "exception") setImmediate(() => { throw new Error("uncaught request exception") })
          else void Promise.reject(new Error("failed background notification"))
          await new Promise(resolve => setImmediate(resolve))
        }
        return new Response(process.env.FLOWPLAN_DATA_DIR)
      }
    }
  `)
  // Observe the actual socket without reserving a port or parsing a log line.
  writeFileSync(join(app, "probe.mjs"), `
    import { Server } from "node:http"
    const listen = Server.prototype.listen
    Server.prototype.listen = function (...args) {
      this.once("listening", async () => {
        const origin = "http://127.0.0.1:" + this.address().port
        try {
          if (process.env.FAILURE === "notify" || process.env.FAILURE === "exception") {
            const first = await fetch(origin + "/notify")
            if (!first.ok) throw new Error("interrupted request")
            await first.text()
          }
          const next = await fetch(origin)
          if (!next.ok) throw new Error("interrupted next request")
          console.log("data=" + await next.text())
        } finally {
          this.close()
        }
      })
      return listen.apply(this, args)
    }
  `)
  const options = {
    cwd,
    env: { PATH: process.env.PATH, HOSTNAME: "127.0.0.1", PORT: "0", FLOWPLAN_DATA_DIR: data, FAILURE: failure },
    encoding: "utf8" as const,
    timeout: 10_000,
  }
  const child = mode === "project"
    ? spawnSync(start, { ...options, shell: true })
    : spawnSync(process.execPath, [join(app, mode === "processes" ? "processes.mjs" : "server.js")], options)
  return { cwd, app, child }
}

function launch(...args: Parameters<typeof runLauncher>) {
  const { cwd, app, child } = runLauncher(...args)
  assert.equal(child.status, 0, child.error?.message ?? child.stderr)
  return { cwd, app, data: child.stdout.match(/^data=(.*)$/m)?.[1], stderr: child.stderr }
}

for (const dir of [undefined, "relative-data"]) {
  test(`standalone launch from another directory resolves ${dir ?? "default data"} inside the archive`, (t) => {
    const result = launch(t, "archive", dir)
    assert.equal(result.data, join(result.app, dir ?? "data"))
  })
  test(`the project start command resolves ${dir ?? "default data"} under the project root`, (t) => {
    const result = launch(t, "project", dir)
    assert.equal(result.data, join(result.cwd, dir ?? "data"))
  })
}

test("the project start command preserves an absolute data path", (t) => {
  const absolute = scratch(t)
  assert.equal(launch(t, "project", absolute).data, absolute)
})

test("processes.mjs launched from another directory uses the archive data folder", (t) => {
  const result = launch(t, "processes")
  assert.equal(result.data, join(result.app, "data"))
})

test("a rejected background notification leaves the current and next request serviceable", (t) => {
  const absolute = scratch(t)
  const result = launch(t, "archive", absolute, "notify")
  assert.equal(result.data, absolute)
  assert.match(result.stderr, /failed background notification/)
})

for (const [failure, message] of [["fatal", /fatal process task/], ["exception", /uncaught request exception/]] as const) {
  test(`the launcher exits on ${message.source} so the supervisor can restart it`, (t) => {
    const { child } = runLauncher(t, "archive", undefined, failure)
    assert.equal(child.status, 1, child.error?.message ?? child.stderr)
    assert.match(child.stderr, message)
  })
}

test("the project start command reads production env files with shell overrides first", (t) => {
  const cwd = scratch(t)
  mkdirSync(join(cwd, "dist"))
  writeFileSync(join(cwd, ".env"), "BASE=base\nPRODUCTION=base\nLEVEL=base\n")
  writeFileSync(join(cwd, ".env.production"), "PRODUCTION=production\nLEVEL=production\n")
  writeFileSync(join(cwd, ".env.local"), "LEVEL=local\nTOP=local\n")
  writeFileSync(join(cwd, ".env.production.local"), "TOP=production-local\nEXTERNAL=file\n")
  writeFileSync(join(cwd, "dist/server.js"), 'console.log(["BASE","PRODUCTION","LEVEL","TOP","EXTERNAL"].map(k => process.env[k]).join("|"))')
  const probe = spawnSync(start, { shell: true, cwd, env: { PATH: process.env.PATH, EXTERNAL: "shell" }, encoding: "utf8", timeout: 10_000 })
  assert.equal(probe.status, 0, probe.stderr)
  assert.equal(probe.stdout.trim(), "base|production|local|production-local|shell")
})

test("direct requests retain the TCP address without replacing proxy addresses", async (t) => {
  const old = process.env.FLOWPLAN_TRUSTED_PROXIES
  process.env.FLOWPLAN_TRUSTED_PROXIES = "1"
  t.after(() => {
    if (old === undefined) delete process.env.FLOWPLAN_TRUSTED_PROXIES
    else process.env.FLOWPLAN_TRUSTED_PROXIES = old
  })
  const server = createStartServer({ fetch: (request: Request) => new Response(clientAddress(request.headers)) }, "", [])
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(async () => { await drainServer(server, Date.now() + 1000) })
  const address = server.address()
  assert.ok(address && typeof address === "object")
  const url = `http://127.0.0.1:${address.port}`
  const read = async (headers: Record<string, string>) => (await fetch(url, { headers })).text()
  assert.equal(await read({ "x-forwarded-for": "192.0.2.1, 192.0.2.2" }), "192.0.2.2")
  assert.equal(await read({ "x-real-ip": "192.0.2.3" }), "192.0.2.3")
  assert.equal(await read({}), "127.0.0.1")
})

test("request metrics exclude Vite assets while retaining page and API traffic", () => {
  assert.equal(countedPath("/assets-report"), true)
  assert.equal(countedPath("/api/assets"), true)
  assert.equal(countedPath("/assets/main-a.js"), false)
  assert.equal(countedPath("/assets/app-b.css?v=2"), false)
})
