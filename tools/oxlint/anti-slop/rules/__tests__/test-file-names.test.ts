import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { RuleTester } from "oxlint/plugins-dev"

import { testFileNames } from "../test-file-names.ts"

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } })
const browser = fileURLToPath(new URL("../../../../../tests/browser/example.spec.ts", import.meta.url))

function misnamed(code: string, filename = browser) {
  return { code, filename, errors: [{ messageId: "test" }] }
}

const playwright = 'import { test } from "@playwright/test"; '
const registration = 'test("example", async () => {})'
const unit = 'import { test } from "node:test"; ' + registration

await test("only Playwright test registrations qualify for .spec filenames", (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "test-file-names-"))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const spec = join(scratch, "example.spec.ts")
  writeFileSync(join(scratch, "runner.ts"), 'export { test as base } from "@playwright/test"')
  writeFileSync(join(scratch, "custom.ts"), 'import { base } from "./runner"; const run = base.extend({}); export { run as test }')
  writeFileSync(join(scratch, "other.ts"), 'export { test } from "node:test"; export { expect } from "@playwright/test"')
  writeFileSync(join(scratch, "cycle.ts"), 'export { test } from "./cycle"')

  tester.run("anti-slop/test-file-names", testFileNames, {
    valid: [
      { filename: browser, code: playwright + registration },
      { filename: "tests/visual/example.spec.ts", code: 'import { test as run } from "@playwright/test"; run.only("example", async () => {})' },
      { filename: "docs/example.spec.mjs", code: 'import test from "playwright/test"; ' + registration },
      { filename: browser, code: 'import * as pw from "@playwright/test"; pw.test("example", async () => {})' },
      { filename: browser, code: 'import { test as base } from "@playwright/test"; const test = base.extend({}); ' + registration },
      { filename: browser, code: 'import { fixedToolbarTest } from "./fixed-toolbar"; fixedToolbarTest("example", async () => {})' },
      { filename: browser, code: 'import { fixedToolbarTest as test } from "./fixed-toolbar"; ' + registration },
      { filename: spec, code: 'import { test } from "./custom"; ' + registration },
    ],
    invalid: [
      misnamed(unit),
      misnamed(unit, "tests/visual/example.spec.ts"),
      misnamed(unit, "docs/example.spec.mjs"),
      misnamed('import { expect, type Page } from "@playwright/test"; ' + unit),
      misnamed('import { test as unused } from "@playwright/test"; ' + unit),
      misnamed('import { test as pw } from "@playwright/test"; pw.use({}); ' + unit),
      misnamed('import { test as pw } from "@playwright/test"; pw.skip(true, "unavailable"); ' + unit),
      misnamed('import { test as pw } from "@playwright/test"; pw.skip(condition, reason); ' + unit),
      misnamed('import { fixedToolbarTest } from "./fixed-toolbar"; ' + unit),
      misnamed('import { test } from "vitest"; ' + registration),
      misnamed(playwright + "function suite(test) { " + registration + " }"),
      misnamed(playwright + "test.extend({})"),
      misnamed('import type { test } from "@playwright/test"; ' + registration),
      misnamed('import { test } from "./other"; ' + registration, spec),
      misnamed('import { test } from "./cycle"; ' + registration, spec),
      misnamed('import { fixedToolbarTest as test } from "./fixed-toolbar"; ' + registration, spec),
      misnamed("export const schema = {}", "src/example.spec.ts"),
      misnamed(playwright + registration, "tests/browser/example.specs.ts"),
      misnamed(playwright + registration, "tests/browser/example.tests.ts"),
      { filename: "tests/browser/example.fixtures.ts", code: playwright + registration, errors: [{ messageId: "fixture" }] },
      { filename: "tests/browser/example.helpers.ts", code: playwright + registration, errors: [{ messageId: "helper" }] },
    ],
  })
})
