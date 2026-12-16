import { defineRule } from "@oxlint/plugins"
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins"
import { z } from "zod"

const ruleOptions = z.array(z.object({ allowInTypeGuards: z.boolean().optional() })).max(1)

type RuntimeFunction = ESTree.ArrowFunctionExpression | ESTree.Function

function isRuntimeFunction(node: ESTree.Node): node is RuntimeFunction {
  return node.type === "ArrowFunctionExpression" || node.type === "FunctionDeclaration" || node.type === "FunctionExpression"
}

function isInsideTypeGuard(node: ESTree.Node): boolean {
  let current: ESTree.Node | null = node.parent
  while (current !== null && current.type !== "Program") {
    if (isRuntimeFunction(current)) {
      return current.returnType?.typeAnnotation.type === "TSTypePredicate"
    }
    current = current.parent
  }
  return false
}

function isComparedTo(node: ESTree.UnaryExpression, typeName: string): boolean {
  const parent = node.parent
  if (parent?.type !== "BinaryExpression") return false
  if (!["===", "!==", "==", "!="].includes(parent.operator)) return false
  const other = parent.left === node ? parent.right : parent.left
  if (other.type === "Literal") return other.value === typeName
  return other.type === "TemplateLiteral" && other.expressions.length === 0 && other.quasis[0]?.value.cooked === typeName
}

function isUndeclaredGlobal(sourceCode: SourceCode, identifier: ESTree.IdentifierReference): boolean {
  if (sourceCode.isGlobalReference(identifier)) return true
  let scope: Scope | null = sourceCode.getScope(identifier)
  while (scope !== null) {
    const variable = scope.set.get(identifier.name)
    if (variable !== undefined) return variable.defs.length === 0 && scope.type === "global"
    scope = scope.upper
  }
  return true
}

const isStringValue = (value: Extract<ESTree.Node, { type: "Literal" }>["value"]): value is string => typeof value === "string"

function isNamedMember(node: ESTree.Node): boolean {
  if (node.type !== "MemberExpression") return false
  if (!node.computed) return true
  return node.property.type === "Literal" && isStringValue(node.property.value)
}

function isMember(node: ESTree.Expression): boolean {
  if (node.type === "ChainExpression") return isNamedMember(node.expression)
  return isNamedMember(node)
}

function isEnvironmentOrFeatureCheck(sourceCode: SourceCode, node: ESTree.UnaryExpression): boolean {
  if (isComparedTo(node, "undefined")) return node.argument.type === "Identifier" && isUndeclaredGlobal(sourceCode, node.argument)
  if (isComparedTo(node, "function")) return isMember(node.argument)
  return false
}

/** Disallow runtime typeof checks that narrow unparsed values instead of decoding them. */
export const noRuntimeTypeofRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow runtime typeof checks; external values must be decoded into meaningful types at their I/O boundary.",
    },
    messages: {
      runtimeTypeof:
        "A `typeof` check narrows a representation without establishing its contract. Parse input at its I/O boundary, then branch on the domain value.",
    },
    schema: [
      {
        type: "object",
        properties: {
          allowInTypeGuards: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ allowInTypeGuards: false }],
  },
  createOnce(context) {
    let allowInTypeGuards = false
    return {
      before() {
        allowInTypeGuards = ruleOptions.parse(context.options)[0]?.allowInTypeGuards === true
      },
      UnaryExpression(node) {
        if (node.operator !== "typeof") return
        if (allowInTypeGuards && isInsideTypeGuard(node)) return
        if (isEnvironmentOrFeatureCheck(context.sourceCode, node)) return
        context.report({ node, messageId: "runtimeTypeof" })
      },
    }
  },
})
