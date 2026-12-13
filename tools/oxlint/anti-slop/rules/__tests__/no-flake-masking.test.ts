import { RuleTester } from "oxlint/plugins-dev"

import { noFlakeMasking } from "../no-flake-masking.ts"

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } })

function timeout(code: string) {
  return { code, errors: [{ messageId: "timeout" }] }
}

tester.run("anti-slop/no-flake-masking runner bindings", noFlakeMasking, {
  valid: [
    {
      code: `
        function Row() { return <span>{describe(rule, fields, members, templates, databases, t)}</span> }
        function describe(rule, fields, members, templates, databases, t) { return rule.name }
      `,
    },
    {
      filename: "readiness/login.cjs",
      code: `
        async function test(browser, side, port, lang) {}
        ;(async () => { await test(browser, side, port, lang) })()
      `,
    },
  ],
  invalid: [
    timeout(`
      import { test } from "./fixtures"
      function run() {
        function test(browser, side, port, lang) {}
        test(browser, side, port, lang)
      }
      test.skip("loads", () => {}, 60_000)
    `),
    timeout('function describe() {} function register(describe) { describe("loads", callback, 60_000) }'),
    timeout('function test() {} test = base.extend({}); test("loads", callback, 60_000)'),
    timeout('import { customTest as test } from "./fixtures"; test("loads", { timeout: 60_000 }, callback)'),
    timeout('import { test as base } from "@playwright/test"; const test = base.extend({}); test.slow()'),
    timeout('import { test } from "./fixtures"; test.setTimeout(60_000)'),
    timeout('describe("loads", callback, 60_000)'),
    {
      code: 'const test = runner; test.skip("loads", { retry: 2 }, callback)',
      errors: [{ messageId: "retry" }],
    },
  ],
})
