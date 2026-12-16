import type { ESTree } from "@oxlint/plugins"

import type { LiteralValue } from "./ast.ts"
import { literalOf } from "./ast.ts"
import { versionPattern } from "./source.ts"

const staticIdentifiers = ["undefined", "NaN", "Infinity"]

function isStaticKey(property: ESTree.ObjectProperty | ESTree.ObjectMethodProperty) {
  if (!property.computed) return true
  return isStatic(property.key)
}

function isStatic(node: ESTree.Node | null): boolean {
  if (node === null) return true
  switch (node.type) {
    case "Literal":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return true
    case "TemplateLiteral":
      return node.expressions.length === 0
    case "Identifier":
      return staticIdentifiers.includes(node.name)
    case "UnaryExpression":
      return isStatic(node.argument)
    case "BinaryExpression":
      return node.left.type !== "PrivateIdentifier" && isStatic(node.left) && isStatic(node.right)
    case "SpreadElement":
      return isStatic(node.argument)
    case "ArrayExpression":
      return node.elements.every(isStatic)
    case "ObjectExpression":
      return node.properties.every((property) => property.type === "SpreadElement" ? isStatic(property.argument) : isStaticKey(property) && isStatic(property.value))
    default:
      return false
  }
}

function propertyName(property: ESTree.ObjectPropertyKind) {
  if (property.type !== "Property" || property.computed) return undefined
  if (property.key.type === "Identifier") return property.key.name
  return property.key.type === "Literal" ? String(property.key.value) : undefined
}

function nameOf(element: ESTree.ArrayExpression["elements"][number]): string {
  if (element?.type !== "ObjectExpression") return ""
  let name: LiteralValue | undefined
  for (const property of element.properties) {
    if (propertyName(property) !== "name" || property.type !== "Property") continue
    const value = property.value
    name = value.type === "TemplateLiteral" ? value.quasis.map((quasi) => quasi.value.cooked ?? "").join("") : literalOf(value)
  }
  return name === undefined || name === null ? "" : String(name)
}

export function staticOptionNames(array: ESTree.Expression): string[] | null {
  if (array.type !== "ArrayExpression" || !isStatic(array)) return null
  return array.elements.map(nameOf)
}

export function compareNames(a: string, b: string) {
  if (versionPattern.test(a)) {
    if (a === b) return 0
    return Number.parseFloat(a.slice(1)) > Number.parseFloat(b.slice(1)) ? -1 : 1
  }
  return a.localeCompare(b)
}

export function isSortedAs(actual: readonly string[], sorted: readonly string[]) {
  return actual.every((name, index) => name === sorted[index])
}
