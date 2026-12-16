import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"

import { isJsonObject, isJsonString, parseJson } from "./shared/package.ts"
import type { Json, JsonObject } from "./shared/package.ts"
import { looksLikeSecret } from "./rules/community-runtime.ts"


export interface Problem {
  file: string
  line: number
  column: number
  rule: string
  severity: "error" | "warning"
  message: string
}

interface Source {
  file: string
  text: string
  json: JsonObject
}

type Report = (rule: string, message: string, path?: string[], severity?: "error" | "warning") => void

const officialTag = "n8n-community-node-package"
const defaultName = "n8n-nodes-<...>"
const defaultRepositoryUrl = "https://github.com/<...>/n8n-nodes-<...>.git"
const forbiddenScripts = ["prepare", "preinstall", "install", "postinstall", "prepublish", "preprepare", "postprepare"]
const aiSdkPackages = ["@n8n/ai-node-sdk", "ai-node-sdk"]
const nodeCategories = ["Analytics", "Communication", "Data & Storage", "Development", "Finance & Accounting", "Marketing & Content", "Miscellaneous", "Productivity", "Sales", "Utility"]
const categoryAliases = new Map([["Marketing", "Marketing & Content"]])
const deadFile = /(\.backup|\.bak|Zone\.Identifier)$|(^|\/)test\.(js|ts)$/
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/
const placeholder = /<(?:\.\.\.|[A-Z][A-Z0-9_]*)>|\{\{[^}]*\}\}/
const packageNamePattern = /^(@[^/]+\/)?n8n-nodes-.+$/
const apiVersionString = /^[1-9]\d*(\.\d+)?$/
const secretKeyName = /key|secret|token|passw|auth|cert/i

function position(text: string, path: string[]) {
  let index = 0
  for (const segment of path) {
    const found = text.indexOf(JSON.stringify(segment), index)
    if (found < 0) break
    index = found
  }
  const before = text.slice(0, index)
  const line = before.split("\n").length
  return { line, column: index - before.lastIndexOf("\n") }
}

function isPositiveInteger(value: Json | undefined) {
  return Number.isInteger(value) && Number(value) > 0
}

function objectAt(value: Json | undefined): JsonObject | null {
  return isJsonObject(value) ? value : null
}

function hasKey(object: JsonObject | null, key: string) {
  return object !== null && Object.hasOwn(object, key)
}

function authorParts(author: Json | undefined) {
  if (isJsonString(author)) {
    const match = /^([^<(]*)(?:<([^>]*)>)?/.exec(author)
    return { name: (match?.[1] ?? "").trim(), email: (match?.[2] ?? "").trim() }
  }
  const object = objectAt(author)
  const text = (value: Json | undefined) => (isJsonString(value) ? value.trim() : "")
  return { name: text(object?.name), email: text(object?.email) }
}

function nodeBaseRules(json: JsonObject, report: Report) {
  const rule = (name: string) => `n8n-nodes-base/community-package-json-${name}`
  const author = objectAt(json.author)
  const n8n = objectAt(json.n8n)
  if (!hasKey(json, "name")) report(rule("name-missing"), "Add a `name` key to package.json")
  if (json.name === defaultName) report(rule("name-still-default"), "Update the `name` key in package.json")
  if (!hasKey(json, "version")) report(rule("version-missing"), "Add a `version` key to package.json")
  if (!hasKey(json, "description")) report(rule("description-missing"), "Add a `description` key to package.json")
  if (json.description === "") report(rule("description-still-default"), "Update the `description` key in package.json")
  if (!hasKey(json, "license")) report(rule("license-missing"), "Add a `license` key to package.json")
  else if (json.license !== "MIT") report(rule("license-not-default"), "Update the `license` key to MIT in package.json")
  if (!hasKey(json, "keywords")) report(rule("keywords-missing"), "Add a `keywords` key to package.json")
  else if (!Array.isArray(json.keywords) || !json.keywords.includes(officialTag)) report(rule("keywords-without-official-tag"), `Add \`${officialTag}\` to \`keywords\` in package.json`)
  if (!hasKey(json, "author")) report(rule("author-missing"), "Add an `author` key to package.json")
  else if (!hasKey(author, "name")) report(rule("author-name-missing"), "Add an `author.name` key to package.json")
  if (author?.name === "") report(rule("author-name-still-default"), "Update the `author.name` key in package.json")
  if (author?.email === "") report(rule("author-email-still-default"), "Update the `author.email` key in package.json")
  if (objectAt(json.repository)?.url === defaultRepositoryUrl) report(rule("repository-url-still-default"), "Update the `repository.url` key in package.json")
  if (!n8n) {
    if (!hasKey(json, "n8n")) report(rule("n8n-missing"), "Add an `n8n` key to package.json")
    return
  }
  if (!hasKey(n8n, "n8nNodesApiVersion")) report(rule("n8n-api-version-missing"), "Add an `n8n.n8nNodesApiVersion` key to package.json")
  else if (!Number.isFinite(n8n.n8nNodesApiVersion)) report(rule("n8n-api-version-not-number"), "Change the `n8n.n8nNodesApiVersion` value to number in package.json")
  if (!hasKey(n8n, "nodes")) report(rule("n8n-nodes-missing"), "Add an `n8n.nodes` key to package.json")
  else if (!Array.isArray(n8n.nodes) || !n8n.nodes.some((entry) => entry === null || (!Array.isArray(entry) && !isJsonObject(entry)))) report(rule("n8n-nodes-empty"), "Enter at least one filepath in `n8n.nodes` in package.json")
}

function distPaths(n8n: JsonObject, key: "nodes" | "credentials", report: Report, required: boolean) {
  const rule = "n8n-object-validation"
  const value = n8n[key]
  if (value === undefined) {
    if (required) report(rule, `"n8n.${key}" must contain at least one path.`, ["n8n"])
    return
  }
  if (!Array.isArray(value)) {
    report(rule, `"n8n.${key}" must be an array of "dist/" paths.`, ["n8n", key])
    return
  }
  if (required && value.length === 0) report(rule, `"n8n.${key}" must contain at least one path.`, ["n8n", key])
  for (const entry of value) {
    if (!isJsonString(entry)) report(rule, `Each entry in "n8n.${key}" must be a string starting with "dist/".`, ["n8n", key])
    else if (!entry.startsWith("dist/")) report(rule, `Path "${entry}" in "n8n.${key}" must start with "dist/" (compiled output).`, ["n8n", key, entry])
  }
}

function objectValidation(json: JsonObject, report: Report) {
  const rule = "n8n-object-validation"
  if (hasKey(json, "n8nNodesApiVersion")) report(rule, '"n8nNodesApiVersion" must be inside the "n8n" section, not at the root level of package.json.', ["n8nNodesApiVersion"])
  const n8n = objectAt(json.n8n)
  if (!n8n) {
    report(rule, 'Community node package.json must contain an "n8n" object describing the package.')
    return
  }
  const version = n8n.n8nNodesApiVersion
  if (!isPositiveInteger(version) && !(isJsonString(version) && apiVersionString.test(version))) {
    report(rule, `"n8n.n8nNodesApiVersion" must be a positive integer, or a "<major>" or "<major>.<minor>" string, got ${String(version)}.`, ["n8n", "n8nNodesApiVersion"])
  }
  distPaths(n8n, "nodes", report, true)
  distPaths(n8n, "credentials", report, false)
}

function aiNodePackage(json: JsonObject, report: Report) {
  const rule = "ai-node-package-json"
  const n8n = objectAt(json.n8n)
  const peers = objectAt(json.peerDependencies)
  if (hasKey(json, "aiNodeSdkVersion")) report(rule, '"aiNodeSdkVersion" must be inside the "n8n" section, not at the root level of package.json.', ["aiNodeSdkVersion"])
  const declared = hasKey(n8n, "aiNodeSdkVersion")
  const peer = aiSdkPackages.some((name) => hasKey(peers, name))
  const path = ["n8n", "aiNodeSdkVersion"]
  if (declared && !isPositiveInteger(n8n?.aiNodeSdkVersion)) report(rule, `"n8n.aiNodeSdkVersion" must be a positive integer, got ${String(n8n?.aiNodeSdkVersion)}.`, path)
  if (declared && !peer) report(rule, 'Package declares "n8n.aiNodeSdkVersion" but is missing "@n8n/ai-node-sdk" in peerDependencies. Add "@n8n/ai-node-sdk": "*" to peerDependencies.', path)
  if (peer && !declared) report(rule, 'Package has "@n8n/ai-node-sdk" in peerDependencies but is missing "aiNodeSdkVersion" in the "n8n" section of package.json.', ["peerDependencies"])
}

function packageName(json: JsonObject, report: Report) {
  const rule = "package-name-convention"
  const name = json.name
  if (!isJsonString(name)) {
    report(rule, 'Package name is missing. Add a "name" field following the convention "n8n-nodes-[PACKAGE-NAME]" or "@[AUTHOR]/n8n-nodes-[PACKAGE-NAME]"')
  } else if (name.includes("<...>")) {
    report(rule, `Package name "${name}" still contains the default placeholder. Replace "<...>" with your package name`, ["name"])
  } else if (!packageNamePattern.test(name)) {
    report(rule, `Package name "${name}" must follow the convention "n8n-nodes-[PACKAGE-NAME]" or "@[AUTHOR]/n8n-nodes-[PACKAGE-NAME]"`, ["name"])
  }
}

function metadata(json: JsonObject, report: Report) {
  const version = json.version
  if (version === undefined) report("require-version", 'The package.json must have a "version" field. npm requires a valid semantic version (e.g. "1.0.0") to publish the package.')
  else if (!isJsonString(version) || !semver.test(version)) report("require-version", `The "version" field must be a valid semantic version string (e.g. "1.0.0"), got "${String(version)}".`, ["version"])
  const description = json.description
  if (description === undefined) report("valid-description", 'The package.json must have a "description" field describing what the community node package does.')
  else if (!isJsonString(description) || description === "") {
    report("valid-description", 'The "description" field must be a non-empty string. Replace the placeholder with a real description of your community node package.', ["description"])
  }
  if (json.author === undefined) report("valid-author", 'package.json must have an "author" field with a non-empty name and email.')
  else {
    const { name, email } = authorParts(json.author)
    if (!name) report("valid-author", 'The "author" field must include a non-empty name.', ["author"])
    if (!email) report("valid-author", 'The "author" field must include a non-empty email.', ["author"])
  }
  const homepage = json.homepage
  if (homepage === undefined) report("require-homepage", 'package.json must have a "homepage" field.', [], "warning")
  else if (!isJsonString(homepage) || !URL.canParse(homepage)) report("require-homepage", 'The "homepage" field must be a valid URL (e.g. "https://example.com").', ["homepage"], "warning")
  const files = json.files
  if (files === undefined) report("require-files-array", 'package.json must have a "files" field with a non-empty array of files to publish.', [], "warning")
  else if (!Array.isArray(files) || files.length === 0) report("require-files-array", 'The "files" field must be a non-empty array.', ["files"], "warning")
}

function dependencies(json: JsonObject, report: Report) {
  const scripts = objectAt(json.scripts)
  for (const script of forbiddenScripts) {
    if (hasKey(scripts, script)) {
      report("no-forbidden-lifecycle-scripts", `Lifecycle script "${script}" is not allowed in community node packages. These scripts execute arbitrary code during installation.`, ["scripts", script])
    }
  }
  for (const field of ["overrides", "resolutions"]) {
    if (!hasKey(json, field)) continue
    report(
      "no-overrides-field",
      'The "overrides"/"resolutions" fields are not allowed in community node packages. Each community package installs into an isolated dependency tree, so overrides do not affect other nodes or n8n core — in practice they are copy-pasted boilerplate with no useful effect, and can silently force a transitive dependency to an arbitrary version or tarball. Use the helpers on the execute context (this.helpers.httpRequest, etc.) instead; most community nodes do not need third-party runtime libraries.',
      [field],
    )
  }
  const runtime = objectAt(json.dependencies)
  if (runtime && Object.keys(runtime).length > 0) {
    report(
      "no-runtime-dependencies",
      'The "dependencies" field must be empty or absent in community node packages. Runtime dependencies get bundled into the n8n instance and can conflict with other nodes or the n8n runtime itself. Move shared libraries to "peerDependencies" or bundle them into your build artifact.',
      ["dependencies"],
    )
  }
  const peers = objectAt(json.peerDependencies)
  if (!peers) {
    report("valid-peer-dependencies", 'The package.json must have a "peerDependencies" section containing "n8n-workflow": "*".')
    return
  }
  if (!hasKey(peers, "n8n-workflow")) report("valid-peer-dependencies", '"peerDependencies" must include "n8n-workflow": "*".', ["peerDependencies"])
  else if (peers["n8n-workflow"] !== "*") report("valid-peer-dependencies", `"peerDependencies.n8n-workflow" must be "*", got "${String(peers["n8n-workflow"])}".`, ["peerDependencies", "n8n-workflow"])
  for (const name of Object.keys(peers)) {
    if (name === "n8n-workflow" || aiSdkPackages.includes(name)) continue
    report("valid-peer-dependencies", `"${name}" is not allowed in "peerDependencies". Only "n8n-workflow" and "@n8n/ai-node-sdk" are permitted.`, ["peerDependencies", name])
  }
}

function strings(value: Json, path: string[], visit: (text: string, path: string[], inArray: boolean) => void, inArray = false) {
  if (isJsonString(value)) visit(value, path, inArray)
  else if (Array.isArray(value)) for (const item of value) strings(item, path, visit, true)
  else if (isJsonObject(value)) for (const [key, child] of Object.entries(value)) strings(child, [...path, key], visit)
}

function stringValues(json: JsonObject, report: Report) {
  strings(json, [], (text, path, inArray) => {
    const found = placeholder.exec(text)
    if (found) report("no-template-placeholders", `String value contains an unresolved template placeholder "${found[0]}". Replace it with a real value before publishing.`, path)
    const key = path.at(-1) ?? ""
    if (!inArray && secretKeyName.test(key) && looksLikeSecret(text)) {
      report(
        "no-hardcoded-secrets",
        `Possible hardcoded secret assigned to \`${key}\`. Store secrets in credentials or environment variables instead of embedding them in source. If this is not a real secret, rename the variable or move the value out of source to silence this rule.`,
        path,
      )
    }
  })
}

function filesUnder(root: string, directory: string): string[] {
  const absolute = join(root, directory)
  if (!existsSync(absolute)) return []
  return readdirSync(absolute, { recursive: true, encoding: "utf8" })
    .map((entry) => join(directory, entry).split(sep).join("/"))
    .filter((entry) => statSync(join(root, entry)).isFile())
    .sort()
}

function packageFiles(root: string, json: JsonObject, report: Report) {
  for (const file of [...filesUnder(root, "nodes"), ...filesUnder(root, "credentials")]) {
    if (deadFile.test(file)) report("no-dead-files", `Remove the leftover file "${file}". Backup, editor, and test-artifact files should not be published with a community node.`, [], "warning")
  }
  const n8n = objectAt(json.n8n)
  const entries = n8n && Array.isArray(n8n.nodes) ? n8n.nodes.filter(isJsonString) : []
  const registered = entries.filter((entry) => entry.startsWith("dist/")).map((entry) => entry.slice("dist/".length).replace(/\.js$/, ".ts"))
  const entryDirectories = registered.map((entry) => dirname(entry))
  const isVersionFile = (file: string) => entryDirectories.some((directory) => file.startsWith(`${directory}/`) && dirname(file) !== directory)
  for (const file of filesUnder(root, "nodes").filter((entry) => entry.endsWith(".node.ts"))) {
    if (registered.includes(file) || isVersionFile(file)) continue
    report("node-registration-complete", `The node file "${file}" is not registered in the "n8n.nodes" array of package.json. Add it so n8n can discover the node.`, ["n8n", "nodes"], "warning")
  }
}

function categories(source: Source, problems: Problem[]) {
  const report = (message: string, path: string[]) => problems.push({ file: source.file, ...position(source.text, path), rule: "valid-node-categories", severity: "error", message })
  const value = source.json.categories
  if (value === undefined) return
  if (!Array.isArray(value) || value.length === 0) {
    report('"categories" must be a non-empty array of community node categories.', ["categories"])
    return
  }
  for (const category of value) {
    if (!isJsonString(category)) report("Each category must be a string from the community node category list.", ["categories"])
    else if (categoryAliases.has(category)) report(`"${category}" is not a supported category. Use "${categoryAliases.get(category)}".`, ["categories", category])
    else if (!nodeCategories.includes(category)) {
      report(
        `"${category}" is not a supported community node category. See https://docs.n8n.io/connect/create-nodes/build-your-node/reference/codex-files/#node-categories for the allowed values.`,
        ["categories", category],
      )
    }
  }
}

function readSource(file: string): Source | null {
  const text = readFileSync(file, "utf8")
  const json = parseJson(text)
  return isJsonObject(json) ? { file, text, json } : null
}

export function lintPackage(root: string): Problem[] {
  const problems: Problem[] = []
  const manifest = readSource(join(root, "package.json"))
  if (!manifest) return [{ file: join(root, "package.json"), line: 1, column: 1, rule: "package-json", severity: "error", message: "package.json must contain a JSON object" }]
  const report: Report = (rule, message, path = [], severity = "error") =>
    problems.push({ file: manifest.file, ...position(manifest.text, path), rule, severity, message })
  for (const check of [nodeBaseRules, objectValidation, aiNodePackage, packageName, metadata, dependencies, stringValues]) check(manifest.json, report)
  packageFiles(root, manifest.json, report)
  for (const file of filesUnder(root, "nodes").filter((entry) => entry.endsWith(".node.json"))) {
    const source = readSource(join(root, file))
    if (source) categories(source, problems)
  }
  return problems
}

export function formatProblem(problem: Problem, cwd: string) {
  return `${relative(cwd, problem.file)}:${problem.line}:${problem.column}: ${problem.message} [${problem.severity === "error" ? "Error" : "Warning"}/n8n(${problem.rule})]`
}

if (import.meta.main) {
  const roots = process.argv.slice(2)
  const problems = roots.flatMap((root) => lintPackage(resolve(root)))
  for (const problem of problems) console.log(formatProblem(problem, process.cwd()))
  process.exitCode = problems.some((problem) => problem.severity === "error") ? 1 : 0
}
