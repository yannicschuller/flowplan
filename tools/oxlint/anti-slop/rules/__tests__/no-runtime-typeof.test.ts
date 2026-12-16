import { RuleTester } from "oxlint/plugins-dev"

import { noRuntimeTypeofRule } from "../no-runtime-typeof.ts"

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } })
const error = { messageId: "runtimeTypeof" }
const allowInTypeGuards = [{ allowInTypeGuards: true }]

tester.run("anti-slop/no-runtime-typeof", noRuntimeTypeofRule, {
  valid: [
    "const value = input;",
    {
      code: 'function isString(value: unknown): value is string { return typeof value === "string"; }',
      options: allowInTypeGuards,
    },
    {
      code: 'const isString = (value: unknown): value is string => typeof value === "string";',
      options: allowInTypeGuards,
    },
    {
      code: 'function assertString(value: unknown): asserts value is string { if (typeof value !== "string") throw new Error(); }',
      options: allowInTypeGuards,
    },
    'if (typeof window === "undefined") render();',
    'if (typeof document !== "undefined") render();',
    'const server = typeof navigator == "undefined";',
    'const node = "undefined" !== typeof process;',
    'const bun = typeof Bun !== `undefined`;',
    'function f() { return typeof window === "undefined" ? null : window; }',
    'if (typeof navigator.share === "function") navigator.share(data);',
    'if (typeof app?.openProfiles === "function") app.openProfiles();',
    'const canTransition = "function" === typeof document.startViewTransition;',
    'if (typeof element["requestFullscreen"] !== "function") return;',
  ],
  invalid: [
    { code: 'if (typeof input === "string") use(input);', errors: [error] },
    { code: 'function f() { return typeof arguments === "undefined"; }', errors: [error] },
    { code: 'if (typeof input[key] === "function") input[key]();', errors: [error] },
    { code: 'if (typeof input?.[key] === "function") use(input);', errors: [error] },
    {
      code: 'function isString(value: unknown): value is string { return typeof value === "string"; }',
      errors: [error],
    },
    {
      code: 'function parse(value: unknown): string { if (typeof value !== "string") throw new Error(); return value; }',
      options: allowInTypeGuards,
      errors: [error],
    },
    {
      code: 'function isString(value: unknown): value is string { const check = () => typeof value === "string"; return check(); }',
      options: allowInTypeGuards,
      errors: [error],
    },
    { code: 'function f(value?: string) { return typeof value === "undefined"; }', errors: [error] },
    { code: 'const window = getWindow(); if (typeof window === "undefined") render();', errors: [error] },
    { code: 'let local; if (typeof local !== "undefined") use(local);', errors: [error] },
    { code: 'if (typeof window.foo === "undefined") render();', errors: [error] },
    { code: 'if (typeof window === "object") render();', errors: [error] },
    { code: 'if (typeof callback === "function") callback();', errors: [error] },
    { code: 'if (typeof options.limit === "number") use(options.limit);', errors: [error] },
    { code: 'const kind = typeof value;', errors: [error] },
    { code: 'if (typeof value.then === kind) use(value);', errors: [error] },
    { code: 'if (typeof getCallback() === "function") use();', errors: [error] },
  ],
})
