import { readFileSync, realpathSync, statSync } from "node:fs"
import { basename, dirname, resolve } from "node:path"

import { parse } from "@babel/parser"
import { defineRule } from "@oxlint/plugins"
import type { ESTree, SourceCode, Variable } from "@oxlint/plugins"

import { staticKeyName } from "../shared/react-effects.ts"

const extension = String.raw`\.[cm]?[jt]sx?$`

const misnamedTest = new RegExp(String.raw`\.(?:spec|specs|tests)${extension}`, "u")
const playwrightSpec = new RegExp(String.raw`\.spec${extension}`, "u")
const fixtureWord = new RegExp(String.raw`(?:^|[-_.])fixtures?${extension}`, "u")
const namedFixture = new RegExp(String.raw`.\.fixture${extension}`, "u")
const misnamedHelper = new RegExp(String.raw`\.(?:test-helpers?|test-util|testutils?|test-utilities|helpers?|mocks?|stubs?|harness)${extension}`, "u")

const testDirectory = /(?:^|\/)(?:__tests?__|tests?|testing)\//u
const bareHelper = new RegExp(
  String.raw`(?:^|[-_])(?:test[-_]helpers?|test[-_]utils?|testutils?|test[-_]utilities|helpers?|mocks?|stubs?|harness)${extension}`,
  "u",
)

export function nameKind(name: string, inTestDirectory: boolean) {
  if (misnamedTest.test(name)) return "test"
  if (fixtureWord.test(name) && !namedFixture.test(name)) return "fixture"
  if (!inTestDirectory) return undefined
  return misnamedHelper.test(name) || bareHelper.test(name) ? "helper" : undefined
}

const runners = new Set(["@playwright/test", "playwright/test"])
const modifiers = new Set(["only", "skip", "fixme", "fail"])

function fixtureModule(from: string, specifier: string) {
  const base = resolve(dirname(from), specifier)
  const candidates = /\.[cm]?[jt]sx?$/u.test(base) ? [base] : [base + ".ts", base + ".js", base + "/index.ts", base + "/index.js"]
  try {
    const file = candidates.find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile())
    if (!file) return
    return { file: realpathSync(file), body: parse(readFileSync(file, "utf8"), { sourceType: "module", plugins: ["typescript"] }).program.body }
  } catch {
    return undefined
  }
}

function runnerExport(from: string, specifier: string, name: string, seen = new Set<string>()): boolean {
  if (runners.has(specifier)) return name === "test" || name === "default"
  if (!specifier.startsWith(".")) return false
  const module = fixtureModule(from, specifier)
  if (!module || seen.has(module.file)) return false
  seen.add(module.file)

  const bindings = new Map<string, { source: string; imported: string }>()
  let local: string | undefined
  for (const statement of module.body) {
    if (statement.type === "ImportDeclaration" && statement.importKind !== "type") {
      for (const item of statement.specifiers) {
        if (item.type === "ImportDefaultSpecifier") {
          bindings.set(item.local.name, { source: statement.source.value, imported: "default" })
        } else if (item.type === "ImportSpecifier" && item.importKind !== "type") {
          const imported = item.imported.type === "Identifier" ? item.imported.name : item.imported.value
          bindings.set(item.local.name, { source: statement.source.value, imported })
        }
      }
    }
    const exported = statement.type === "ExportNamedDeclaration" && statement.exportKind !== "type"
    if (exported) {
      const source = statement.source?.value
      for (const item of statement.specifiers) {
        if (item.type !== "ExportSpecifier" || item.exportKind === "type") continue
        const key = item.exported.type === "Identifier" ? item.exported.name : item.exported.value
        if (key !== name) continue
        local = item.local.type === "Identifier" ? item.local.name : item.local.value
        if (source) return runnerExport(module.file, source, local, seen)
      }
    }
    const declaration = exported ? statement.declaration : statement
    if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") continue
    for (const { id, init } of declaration.declarations) {
      if (id.type !== "Identifier" || init?.type !== "CallExpression") continue
      const { callee } = init
      if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier" || callee.property.name !== "extend")
        continue
      if (callee.object.type !== "Identifier") continue
      const base = bindings.get(callee.object.name)
      if (!base) continue
      bindings.set(id.name, base)
      if (exported && id.name === name) local = name
    }
  }
  const binding = local && bindings.get(local)
  return binding ? runnerExport(module.file, binding.source, binding.imported, seen) : false
}

function testArguments(call: ESTree.CallExpression, conditional = false) {
  if (call.arguments.length < 2) return false
  const callback = call.arguments.at(-1)
  if (callback?.type !== "Identifier") return callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression"
  const title = call.arguments[0]
  return !conditional || title.type === "TemplateLiteral" || staticKeyName(title, true) !== undefined
}

function registersTest(source: SourceCode, variable: Variable, namespace: boolean): boolean {
  return variable.references.some(({ identifier }) => {
    let runner: ESTree.Node = identifier
    if (namespace) {
      const member = identifier.parent
      if (member.type !== "MemberExpression" || member.object !== identifier || staticKeyName(member.property, member.computed) !== "test")
        return false
      runner = member
    }
    const parent = runner.parent
    if (parent?.type === "CallExpression" && parent.callee === runner) return testArguments(parent)
    if (parent?.type !== "MemberExpression" || parent.object !== runner) return false
    const call = parent.parent
    if (call.type !== "CallExpression" || call.callee !== parent) return false
    const method = staticKeyName(parent.property, parent.computed)
    if (method !== "extend") return modifiers.has(method ?? "") && testArguments(call, method !== "only")
    const declaration = call.parent
    return (
      declaration.type === "VariableDeclarator" &&
      declaration.init === call &&
      declaration.id.type === "Identifier" &&
      declaration.parent.type === "VariableDeclaration" &&
      declaration.parent.kind === "const" &&
      source.getDeclaredVariables(declaration).some((binding) => registersTest(source, binding, false))
    )
  })
}

function playwrightTest(source: SourceCode, filename: string) {
  const imports = source.ast.body.filter((node) => node.type === "ImportDeclaration")
  imports.sort((a, b) => Number(runners.has(b.source.value)) - Number(runners.has(a.source.value)))
  return imports.some((node) => {
    if (node.importKind === "type") return false
    return node.specifiers.some((item) => {
      if (item.type === "ImportSpecifier" && item.importKind === "type") return false
      const namespace = item.type === "ImportNamespaceSpecifier"
      const binding = source.getDeclaredVariables(node).find((variable) => variable.name === item.local.name)
      if (!binding || !registersTest(source, binding, namespace)) return false
      const imported = item.type === "ImportSpecifier" ? staticKeyName(item.imported, false) : "default"
      return runnerExport(filename, node.source.value, namespace ? "test" : (imported ?? ""))
    })
  })
}

export const testFileNames = defineRule({
  meta: {
    type: "suggestion",
    schema: [],
    docs: { description: "Name tests, fixtures and test helpers with the repository's suffixes." },
    messages: {
      test: "Name unit tests <subject>.test.ts.",
      fixture: "Name test data <subject>.fixture.ts.",
      helper: "Name test helpers, harnesses and mocks <subject>.test-utils.ts.",
    },
  },
  create(context) {
    return {
      Program(node) {
        const name = basename(context.physicalFilename)
        const messageId = nameKind(name, testDirectory.test(context.physicalFilename.replaceAll("\\", "/")))
        if (messageId === "test" && playwrightSpec.test(name) && playwrightTest(context.sourceCode, context.physicalFilename)) return
        if (messageId) context.report({ node, messageId })
      },
    }
  },
})
