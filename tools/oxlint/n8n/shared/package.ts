import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"

export interface PackageInfo {
  root: string
  devDependencies: string[]
  dependencies: string[]
  credentialNames: Set<string>
  testedCredentials: Set<string>
  isN8nPackage: boolean
}

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

const cache = new Map<string, PackageInfo | null>()

export function isJsonObject(value: Json | undefined): value is JsonObject {
  return value !== null && value !== undefined && !Array.isArray(value) && Object(value) === value
}

export function isJsonString(value: Json | undefined): value is string {
  return Object.prototype.toString.call(value) === "[object String]"
}

export function parseJson(text: string): Json | undefined {
  try {
    const parsed: Json = JSON.parse(text)
    return parsed
  } catch {
    return undefined
  }
}

function stringList(value: Json | undefined): string[] {
  return Array.isArray(value) ? value.filter(isJsonString) : []
}

function keysOf(value: Json | undefined): string[] {
  return isJsonObject(value) ? Object.keys(value) : []
}

export function sourceOfDist(root: string, entry: string) {
  return join(root, entry.replace(/^(\.\/)?dist\//, "").replace(/\.js$/, ".ts"))
}

function readSource(path: string) {
  return existsSync(path) ? readFileSync(path, "utf8") : ""
}

const classNameField = /^\s*(?:(?:public|readonly)\s+)*name\s*(?::\s*string\s*)?=\s*['"`]([^'"`]+)['"`]/gm

function credentialNamesIn(source: string) {
  return [...source.matchAll(classNameField)].map((match) => match[1] ?? "")
}

const entryName = /\bname\s*:\s*['"`]([^'"`]+)['"`]/
const testedBy = /\btestedBy\s*:/g

function objectStart(source: string, index: number) {
  let depth = 0
  for (let position = index; position >= 0; position -= 1) {
    if (source[position] === "}") depth += 1
    if (source[position] === "{") {
      if (depth === 0) return position
      depth -= 1
    }
  }
  return -1
}

function objectEnd(source: string, start: number) {
  let depth = 0
  for (let position = start; position < source.length; position += 1) {
    if (source[position] === "{") depth += 1
    if (source[position] === "}") depth -= 1
    if (depth === 0) return position
  }
  return source.length
}

function withoutNestedObjects(text: string): string {
  const flattened = text.replace(/\{[^{}]*\}/g, "")
  return flattened === text ? text : withoutNestedObjects(flattened)
}

function testedCredentialsIn(source: string) {
  return [...source.matchAll(testedBy)].flatMap((match) => {
    const start = objectStart(source, match.index)
    if (start < 0) return []
    const body = withoutNestedObjects(source.slice(start + 1, objectEnd(source, start)))
    const name = entryName.exec(body)?.[1]
    return name ? [name] : []
  })
}

function findPackageRoot(directory: string): string | null {
  const candidate = join(directory, "package.json")
  if (existsSync(candidate)) return directory
  const parent = dirname(directory)
  return parent === directory ? null : findPackageRoot(parent)
}

function load(root: string): PackageInfo | null {
  const json = parseJson(readFileSync(join(root, "package.json"), "utf8"))
  if (!isJsonObject(json)) return null
  const n8n = json.n8n
  const credentialFiles = isJsonObject(n8n) ? stringList(n8n.credentials) : []
  const nodeFiles = isJsonObject(n8n) ? stringList(n8n.nodes) : []
  return {
    root,
    devDependencies: keysOf(json.devDependencies),
    dependencies: keysOf(json.dependencies),
    credentialNames: new Set(credentialFiles.flatMap((entry) => credentialNamesIn(readSource(sourceOfDist(root, entry))))),
    testedCredentials: new Set(nodeFiles.flatMap((entry) => testedCredentialsIn(readSource(sourceOfDist(root, entry))))),
    isN8nPackage: isJsonObject(n8n),
  }
}

export function packageOf(filename: string): PackageInfo | null {
  const root = findPackageRoot(dirname(filename))
  if (root === null) return null
  if (!cache.has(root)) cache.set(root, load(root))
  return cache.get(root) ?? null
}

export function packageName(specifier: string) {
  const parts = specifier.split("/")
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier)
}
