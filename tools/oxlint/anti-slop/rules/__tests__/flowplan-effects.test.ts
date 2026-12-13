import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { test } from "node:test"

import { RuleTester } from "oxlint/plugins-dev"

import { effectHooksOnlyRule } from "../effect-hooks-only.ts"

const implementation = resolve("modules/ui/ui/effects.ts")
const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } })
const raw = 'import { useEffect } from "react";\n'
const typed = "export const useSubscription: (subscribe: () => () => void, deps: DependencyList) => void = useEffect"

tester.run("anti-slop/effect-hooks-only implementation boundary", effectHooksOnlyRule, {
  valid: [{ filename: implementation, code: raw + typed }],
  invalid: [
    { filename: resolve("modules/ui/ui/other.ts"), code: raw + typed, errors: [{ messageId: "rawReference" }] },
    { filename: implementation, code: raw + "export const useSubscription = useEffect", errors: [{ messageId: "rawReference" }] },
    { filename: implementation, code: raw + typed.replace("useSubscription", "useLayoutSync"), errors: [{ messageId: "rawReference" }] },
    { filename: implementation, code: raw + "useEffect(() => document.body.focus(), [])", errors: [{ messageId: "rawEffect" }] },
    {
      filename: resolve("modules/ui/ui/menu.ts"),
      code: 'import { useSubscription } from "./effects"; useSubscription(subscribe, [])',
      errors: [{ messageId: "inlineCallback" }],
    },
  ],
})

await test("strict Oxlint checks both dependency arrays and enforces the shared effect contracts", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-effects-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const local = relative(dir, resolve("modules/ui/ui/effects")).replaceAll("\\", "/")
  const valid = join(dir, "valid.ts")
  const invalid = join(dir, "invalid.ts")
  writeFileSync(
    valid,
    `
    import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects"
    export function Menu({ title, onKey }) {
      useSubscription(() => {
        window.addEventListener("keydown", onKey)
        return () => window.removeEventListener("keydown", onKey)
      }, [onKey])
      useLayoutSync(() => { document.title = title }, [title])
    }
  `,
  )
  writeFileSync(
    invalid,
    `
    import { useSubscription } from "@/modules/ui/ui/effects"
    import { useLayoutSync, useSubscription as useHidden } from "${local}"
    export function Menu({ title, onKey, store }) {
      useSubscription(() => {
        window.addEventListener("keydown", onKey)
        return () => window.removeEventListener("keydown", onKey)
      }, [])
      useLayoutSync(() => { document.title = title }, [])
      useSubscription(() => { store.start(); return () => undefined }, [store])
      useSubscription(() => { store.start() }, [store])
      useLayoutSync(() => { store.refresh() }, [store])
      useLayoutSync(() => { document.title = title; onKey() }, [title, onKey])
      useHidden(() => store.listen(), [store])
    }
  `,
  )
  const lint = spawnSync(
    process.execPath,
    ["node_modules/oxlint/bin/oxlint", "--threads=1", "--config", "oxlint.strict.mjs", "--format=json", implementation, valid, invalid],
    { encoding: "utf8" },
  )
  assert.equal(lint.status, 1, lint.stderr || lint.stdout)
  const { diagnostics }: { diagnostics: { filename: string; code: string; message: string; severity: string }[] } = JSON.parse(lint.stdout)
  const errors = diagnostics.filter((item) => item.severity === "error")
  assert.deepEqual(
    errors.filter((item) => !item.filename.endsWith("invalid.ts")),
    [],
  )
  const messages = (code: string) => errors.filter((item) => item.code === code).map((item) => item.message)
  const deps = messages("react-hooks(exhaustive-deps)")
  assert.equal(deps.length, 2, lint.stdout)
  assert.ok(deps.some((message) => /useSubscription.*missing dependency.*onKey/.test(message)))
  assert.ok(deps.some((message) => /useLayoutSync.*missing dependency.*title/.test(message)))
  const hooks = messages("anti-slop(effect-hooks-only)")
  assert.equal(hooks.filter((message) => message.includes("must return the cleanup")).length, 2, lint.stdout)
  assert.ok(hooks.some((message) => message.includes("DOM or ref work")))
  assert.ok(hooks.some((message) => message.includes("by name")))
  assert.match(messages("anti-slop(no-removable-effect)").join("\n"), /parent callback/)
})
