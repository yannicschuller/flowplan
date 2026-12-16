import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { test } from "node:test"

import { z } from "zod"

import plugin from "../index.ts"

const fixtures = resolve("tools/oxlint/n8n/__tests__/fixtures")
const packages = ["nodes-base", "community", "community-edge"]
const updating = process.env.UPDATE_N8N_FIXTURES === "1"
const diagnostic = /^(.+?):(\d+):(\d+): (.*) \[(?:Error|Warning)\/n8n\(([a-z0-9-]+)\)\]$/

function sourcesOf(name: string): string[] {
  return readdirSync(join(fixtures, name), { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".txt") && !entry.endsWith(".fixed.txt"))
    .sort()
}

function withoutTxt(entry: string) {
  return entry.slice(0, -".txt".length)
}

function lintConfig(directory: string) {
  const path = join(directory, "oxlintrc.json")
  const rules = Object.fromEntries(Object.keys(plugin.rules).map((rule) => [`n8n/${rule}`, "error"]))
  const jsPlugins = [{ name: "n8n", specifier: resolve("tools/oxlint/n8n/index.ts") }]
  writeFileSync(path, JSON.stringify({ plugins: [], categories: { correctness: "off" }, jsPlugins, rules }))
  return path
}

function lint(config: string, target: string, fix: boolean) {
  const args = ["node_modules/oxlint/bin/oxlint", "-c", config, "-f", "unix", target]
  if (fix) args.push("--fix")
  const result = spawnSync(process.execPath, args, { encoding: "utf8" })
  const found: { line: string; rule: string }[] = []
  for (const output of result.stdout.split("\n")) {
    const match = diagnostic.exec(output)
    if (match === null) continue
    const [, file = "", line, column, message, rule = ""] = match
    found.push({ line: `${relative(target, file)}:${line}:${column} ${rule}: ${message}`, rule })
  }
  return found.sort((left, right) => left.line.localeCompare(right.line))
}

function matchesSnapshot(path: string, actual: string) {
  if (updating) writeFileSync(path, actual)
  assert.equal(actual, readFileSync(path, "utf8"), path)
}

await test("every n8n rule reports its broken fixture, with the recorded diagnostics and fixes", () => {
  const work = mkdtempSync(join(tmpdir(), "n8n-oxlint-"))
  try {
    const config = lintConfig(work)
    const fired = new Set<string>()
    for (const name of packages) {
      const target = join(work, name)
      for (const entry of sourcesOf(name)) cpSync(join(fixtures, name, entry), join(target, withoutTxt(entry)))
      const found = lint(config, target, false)
      for (const { rule } of found) fired.add(rule)
      matchesSnapshot(join(fixtures, `${name}.expected.txt`), `${found.map(({ line }) => line).join("\n")}\n`)
      lint(config, target, true)
      for (const entry of sourcesOf(name)) {
        const fixed = readFileSync(join(target, withoutTxt(entry)), "utf8")
        const snapshot = join(fixtures, name, `${withoutTxt(entry)}.fixed.txt`)
        if (fixed !== readFileSync(join(fixtures, name, entry), "utf8")) matchesSnapshot(snapshot, fixed)
        else assert.equal(existsSync(snapshot), false, `${snapshot} is stale: the fix no longer changes ${entry}`)
      }
    }
    assert.deepEqual([...fired].sort(), Object.keys(plugin.rules).sort())
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

await test("the repository config switches every n8n rule on for integrations/n8n", () => {
  const printed = spawnSync(process.execPath, ["node_modules/oxlint/bin/oxlint", "-c", ".oxlintrc.json", "--print-config"], { encoding: "utf8" })
  const config = z.object({ overrides: z.array(z.object({ files: z.array(z.string()), rules: z.record(z.string(), z.unknown()).optional() })) }).parse(JSON.parse(printed.stdout))
  const on = new Set<string>()
  for (const { files, rules = {} } of config.overrides) {
    if (!files.every((glob) => glob.startsWith("integrations/n8n/"))) continue
    for (const [rule, level] of Object.entries(rules)) if (rule.startsWith("n8n/") && [level].flat()[0] !== "off") on.add(rule.slice("n8n/".length))
  }
  assert.deepEqual([...on].sort(), Object.keys(plugin.rules).sort())
})

await test("the repository config reports no n8n rule on integrations/n8n", () => {
  assert.deepEqual(lint(resolve(".oxlintrc.json"), resolve("integrations/n8n"), false), [])
})
