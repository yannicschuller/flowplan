import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

test("upstream merges keep page routes and release commands on Start", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"))
  assert.ok(!pkg.dependencies.next && !pkg.devDependencies.next)
  for (const script of ["dev", "build", "start", "build:e2e"]) assert.doesNotMatch(pkg.scripts[script], /\bnext\s+(dev|build|start)\b/)
  assert.equal(existsSync("app/layout.tsx"), false)
  assert.deepEqual(globSync("app/**/page.tsx"), [])
})

test("release packaging rejects unsafe destinations and non-production output before replacing files", (t) => {
  const root = mkdtempSync(join(tmpdir(), "flowplan-package-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, "checkout")
  const dist = join(cwd, "dist")
  for (const dir of ["server", "client", "compressed"]) mkdirSync(join(dist, dir), { recursive: true })
  writeFileSync(join(dist, "server/server.js"), "")
  writeFileSync(join(dist, "compressed/previous.gz"), "previous")
  symlinkSync(root, join(cwd, "linked"), "junction")
  function refused(output: string, reason: RegExp) {
    const result = spawnSync(process.execPath, [resolve("scripts/package-start.mjs")], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, FLOWPLAN_START_DIST: output, FLOWPLAN_CHANNEL: "release" },
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, reason)
    assert.equal(readFileSync(join(dist, "compressed/previous.gz"), "utf8"), "previous")
  }
  refused("linked", /separate directory under the project root/)
  writeFileSync(join(dist, "server/build-meta.json"), "{}")
  refused("dist", /Missing Start build type/)
  writeFileSync(join(dist, "server/build-meta.json"), JSON.stringify({ e2e: true }))
  refused("dist", /cannot use the E2E build/)
})
