import { defineRule } from "@oxlint/plugins"
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins"

import { allowlistSchema, reportAllowed } from "../shared/allowlist.ts"

const testFunctions = new Set(["test", "it", "describe", "suite"])
const configTimeouts = new Set(["testTimeout", "hookTimeout"])
const testTimeouts = new Set(["timeout"])
const nodeTestModules = new Set(["node:test"])

function keyName(property: ESTree.Node) {
  if (property.type !== "Property" || property.computed) {
    return null
  }

  if (property.key.type === "Identifier") {
    return property.key.name
  }

  return property.key.type === "Literal" ? String(property.key.value) : null
}

function rootIdentifier(initial: ESTree.CallExpression["callee"]) {
  let node = initial

  while (node.type === "MemberExpression" || node.type === "CallExpression") {
    node = node.type === "MemberExpression" ? node.object : node.callee
  }

  return node.type === "Identifier" ? node : null
}

function runnerBinding(source: SourceCode, identifier: ESTree.IdentifierReference) {
  for (let scope: Scope | null = source.getScope(identifier); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(identifier.name)

    if (variable) return variable
  }

  return null
}

function memberName(node: ESTree.Node) {
  return node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier" ? node.property.name : null
}

function testRoot(node: ESTree.CallExpression) {
  const root = rootIdentifier(node.callee)
  const member = memberName(node.callee)

  if (!root || !testFunctions.has(root.name)) return null
  if (member === "each" || member === "for" || member === "extend" || member === "scoped" || member === "override") return null
  return root
}

function configCall(node: ESTree.CallExpression) {
  return (
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "Identifier" &&
    node.callee.object.name === "vi" &&
    memberName(node.callee) === "setConfig"
  )
}

export const noFlakeMasking = defineRule({
  meta: {
    type: "problem",
    schema: allowlistSchema,
    docs: {
      description: "Fix flaky tests at their cause instead of retrying them or raising their timeouts.",
    },
    messages: {
      retry:
        "Do not retry tests. A test that passes on rerun is a flake: wait on the event it depends on and file the failure under the flaky-test tracker.",
      timeout: "Do not raise a test's timeout. Wait on the event the test depends on, or move slow shared setup into a beforeAll hook.",
      stale:
        "This file now has {{count}} test timeout bumps; lower its no-flake-masking allowlist entry for {{path}} in oxlint.strict.mjs to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const source = context.sourceCode
    const timeouts: { node: ESTree.Node; nodeTest: boolean }[] = []

    function inspect(node: ESTree.Node | undefined, keys: ReadonlySet<string>, nodeTest: boolean) {
      if (node?.type !== "ObjectExpression") {
        return
      }

      for (const property of node.properties) {
        const key = keyName(property)

        if (key === "retry") {
          context.report({ node: property, messageId: "retry" })
        } else if (key !== null && keys.has(key)) {
          timeouts.push({ node: property, nodeTest })
        }
      }
    }

    return {
      CallExpression(node) {
        if (configCall(node)) {
          inspect(node.arguments[0], configTimeouts, false)

          return
        }

        const root = testRoot(node)
        if (!root) return

        const binding = runnerBinding(source, root)
        if (
          node.callee === root &&
          binding?.defs.length === 1 &&
          binding.defs[0].type === "FunctionName" &&
          binding.defs[0].node.type === "FunctionDeclaration" &&
          !binding.references.some((reference) => reference.isWrite())
        ) {
          return
        }

        const nodeTest =
          binding?.defs.some(
            ({ node, parent }) =>
              (node.type === "ImportSpecifier" || node.type === "ImportDefaultSpecifier") &&
              parent?.type === "ImportDeclaration" &&
              nodeTestModules.has(parent.source.value),
          ) ?? false
        if (node.callee.type === "MemberExpression" && node.callee.object === root && root.name === "test") {
          const method = memberName(node.callee)
          const [condition] = node.arguments
          if (method === "setTimeout" || (method === "slow" && !(condition?.type === "Literal" && condition.value === false))) {
            timeouts.push({ node, nodeTest })
            return
          }
        }
        const [, second, third] = node.arguments

        inspect(second, testTimeouts, nodeTest)

        inspect(third, testTimeouts, nodeTest)

        if (
          third !== undefined &&
          second?.type !== "ObjectExpression" &&
          third.type !== "ObjectExpression" &&
          third.type !== "ArrowFunctionExpression" &&
          third.type !== "FunctionExpression"
        ) {
          timeouts.push({ node: third, nodeTest })
        }
      },
      "Program:exit"(program) {
        const vitestTimeouts = timeouts.filter(({ nodeTest }) => !nodeTest)

        reportAllowed(
          context,
          program,
          vitestTimeouts.map(({ node }) => node),
          "timeout",
        )
      },
      Property(node) {
        if (keyName(node) === "test" && node.value.type === "ObjectExpression") {
          for (const property of node.value.properties) {
            if (keyName(property) === "retry") {
              context.report({ node: property, messageId: "retry" })
            }
          }
        }
      },
    }
  },
})
