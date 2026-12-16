import { basename } from "node:path"

import type { ESTree } from "@oxlint/plugins"

import type { FieldNode } from "./ast.ts"

type Ranged = { range: [number, number]; loc: { start: { line: number; column: number }; end: { line: number } } }

export const topOfFile = { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } }

export function fileName(path: string) {
  return basename(path.replaceAll("\\", "/"))
}

export const isCredentialFile = (path: string) => fileName(path).endsWith(".credentials.ts")
export const isNodeFile = (path: string) => fileName(path).endsWith(".node.ts")
export const isTriggerNodeFile = (path: string) => fileName(path).endsWith("Trigger.node.ts")

export function keyValue(key: string, value: string, backticked = false) {
  const escaped = value.replace(/(?<!\\)'/g, "\\'")
  return backticked ? `${key}: \`${escaped}\`` : `${key}: '${escaped}'`
}

export function isMultiline(node: Ranged) {
  return node.loc.start.line !== node.loc.end.line
}

export function indentation(node: Ranged) {
  return "\t".repeat(node.loc.start.column)
}

export function insertionRange(node: FieldNode): [number, number] {
  return node.type === "PropertyDefinition" ? [node.range[0], node.range[1]] : [node.range[0], node.range[1] + 1]
}

export function rangeToRemove(node: ESTree.Node): [number, number] {
  const indent = indentation(node).length
  return node.type === "TSArrayType" ? [node.range[0] - indent, node.range[1] - 1] : [node.range[0] - indent, node.range[1] + 2]
}

export function addApiSuffix(name: string, uppercased = false) {
  if (name.endsWith("Ap")) return uppercased ? `${name}I` : `${name}i`
  if (name.endsWith("A")) return uppercased ? `${name}PI` : `${name}pi`
  return uppercased ? `${name} API` : `${name}Api`
}

export function addEndSegment(value: string) {
  if (/\w+\sName(s?)\s*\/\s*ID(s?)/.test(value)) return value.replace(/Name(s?)\s*\/\s*ID(s?)/, "Name or ID")
  if (/\w+\sID(s?)\s*\/\s*Name(s?)/.test(value)) return value.replace(/ID(s?)\s*\/\s*Name(s?)/, "Name or ID")
  if (/\w+\sName(s?)$/.test(value)) return value.replace(/Name(s?)$/, "Name or ID")
  if (/\w+\sID(s?)$/.test(value)) return value.replace(/ID(s?)$/, "Name or ID")
  if (value === "ID" || value === "Name") return "Name or ID"
  if (/Name or/.test(value)) return value.replace("Name or", "Name or ID")
  return `${value} Name or ID`
}

function isKebabCase(value: string) {
  return value === value.toLowerCase() && !/\s/.test(value) && value.includes("-")
}

function isUrl(value: string) {
  if (["com", "org", "net", "io", "edu"].includes(value.slice(-3))) return true
  return URL.canParse(value)
}

export const versionPattern = /^v\d+\.\d+$/

export function isAllowedLowercase(value: string) {
  if (isUrl(value) || isKebabCase(value) || versionPattern.test(value)) return true
  return ["bmp", "tiff", "gif", "jpg", "jpeg", "png", "webp"].includes(value)
}
