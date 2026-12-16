import type { Context, ESTree } from "@oxlint/plugins"
import { z } from "zod"

import { identifierKey } from "./ast.ts"

const skippedKeys = new Set(["parent", "range", "loc", "start", "end"])

const functionTypes = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"])

const astNode = z.object({ type: z.string() })

export function isFunction(node: ESTree.Node): node is ESTree.Function | ESTree.ArrowFunctionExpression {
  return functionTypes.has(node.type)
}

export function childrenOf(node: ESTree.Node): ESTree.Node[] {
  const found: ESTree.Node[] = []
  for (const [key, value] of Object.entries(node)) {
    if (skippedKeys.has(key)) continue
    for (const item of Array.isArray(value) ? value : [value]) {
      if (astNode.safeParse(item).success) found.push(item)
    }
  }
  return found
}

export function walk(node: ESTree.Node, visit: (node: ESTree.Node) => void, intoFunctions = true) {
  visit(node)
  for (const child of childrenOf(node)) {
    if (!intoFunctions && isFunction(child)) continue
    walk(child, visit, intoFunctions)
  }
}

export function ancestorsOf(node: ESTree.Node): ESTree.Node[] {
  const found: ESTree.Node[] = []
  for (let current = node.parent; current; current = current.parent) found.push(current)
  return found
}

export function implementsAny(node: ESTree.Class, name: string) {
  return (node.implements ?? []).some((clause) => clause.expression.type === "Identifier" && clause.expression.name === name)
}

export function isNodeClass(node: ESTree.Class) {
  if (implementsAny(node, "INodeType")) return true
  return node.superClass?.type === "Identifier" && node.superClass.name === "Node"
}
export const isCredentialTypeClass = (node: ESTree.Class) => implementsAny(node, "ICredentialType")

export function classProperty(node: ESTree.Class, key: string) {
  return node.body.body.find((element): element is ESTree.PropertyDefinition => element.type === "PropertyDefinition" && !element.static && identifierKey(element) === key)
}

export function classDescription(node: ESTree.Class) {
  const value = classProperty(node, "description")?.value
  return value?.type === "ObjectExpression" ? value : null
}

export function enclosingClass(node: ESTree.Node) {
  return ancestorsOf(node).find((ancestor): ancestor is ESTree.Class => ancestor.type === "ClassDeclaration" || ancestor.type === "ClassExpression")
}

export function className(node: ESTree.Class) {
  return node.id?.name ?? ""
}

export function lineIndent(text: string, offset: number) {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1
  return /^[\t ]*/.exec(text.slice(lineStart))?.[0] ?? ""
}

export function staticString(node: ESTree.Node | null | undefined): string | null {
  if (node?.type === "Literal" && Object.prototype.toString.call(node.value) === "[object String]") return String(node.value)
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0]?.value.cooked ?? null
  return null
}

export function isUnshadowedGlobal(context: Context, node: ESTree.Node & { name: string }) {
  for (let scope: ReturnType<Context["sourceCode"]["getScope"]> | null = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(node.name)
    if (variable) return scope.type === "global" && variable.defs.length === 0
  }
  return true
}
