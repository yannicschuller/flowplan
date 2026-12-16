import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { RuleTester } from "oxlint/plugins-dev"

import { noCommentsRule } from "../no-comments.ts"

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } })
const root = fileURLToPath(new URL("../../../../../", import.meta.url))
const filename = join(root, "packages/a/src/thing.ts")
const error = { messageId: "comment" }

tester.run("anti-slop/no-comments", noCommentsRule, {
  valid: [
    "const a = 1",
    "// oxlint-disable-next-line anti-slop/no-void\nvoid a",
    "/* oxlint-disable anti-slop/no-unknown-parameters, anti-slop/no-runtime-typeof */\nconst a = 1",
    "// oxlint-enable\nconst a = 1",
    "// @ts-expect-error\nconst a: string = 1",
    "// @ts-ignore\nconst a = 1",
    "// @ts-nocheck\nconst a = 1",
    "// @ts-check\nconst a = 1",
    '/// <reference types="node" />\nconst a = 1',
    "const a = /* @__PURE__ */ make()",
    "const a = /* #__PURE__ */ make()",
    "const a = await import(/* @vite-ignore */ specifier)",
    "/** @jsxImportSource preact */\nconst a = 1",
    "// @vitest-environment jsdom\nconst a = 1",
    "/** @vitest-environment node */\nconst a = 1",
    "// paced: cursor glide frame interval\nawait wait(16)",
    "/*! Copyright Acme, MIT */\nconst a = 1",
    "/** @license MIT */\nconst a = 1",
    "/* @preserve keep */\nconst a = 1",
    { code: "// explains\nconst a = 1", filename, options: [{ allow: { "packages/a/src/thing.ts": 1 } }] },
  ],
  invalid: [
    { name: "eslint directive", code: "// eslint-disable-next-line @typescript-eslint/no-explicit-any\nconst a = 1", errors: [error] },
    { name: "eslint block directive", code: "/* eslint-disable no-var */\nvar a = 1", errors: [error] },
    { name: "prose line", code: "// explains why\nconst a = 1", errors: [error] },
    { name: "prose block", code: "/* explains why */\nconst a = 1", errors: [error] },
    { name: "jsdoc", code: "/**\n * Returns one.\n */\nfunction one() { return 1 }", errors: [error] },
    { name: "jsx comment", code: "const view = <div>{/* header */}</div>", errors: [error] },
    { name: "trailing", code: "const a = 1 // one", errors: [error] },
    { name: "safety marker", code: "// SAFETY: checked above\nconst a = b as C", errors: [error] },
    { name: "todo marker", code: "// TODO: remove\nconst a = 1", errors: [error] },
    { name: "disable with reason", code: "// oxlint-disable-next-line no-var -- legacy global\nvar a = 1", errors: [error] },
    { name: "ts-expect-error with reason", code: "// @ts-expect-error wrong type on purpose\nconst a: string = 1", errors: [error] },
    { name: "directive inside prose", code: "// keep @vite-ignore here\nconst a = 1", errors: [error] },
    { name: "paced in a block", code: "/* paced: frame */\nawait wait(16)", errors: [error] },
    {
      name: "stale baseline",
      code: "// explains\nconst a = 1",
      filename,
      options: [{ allow: { "packages/a/src/thing.ts": 2 } }],
      errors: [{ messageId: "stale" }],
    },
    {
      name: "over baseline",
      code: "// explains\nconst a = 1 // one",
      filename,
      options: [{ allow: { "packages/a/src/thing.ts": 1 } }],
      errors: [error, error],
    },
  ],
})
