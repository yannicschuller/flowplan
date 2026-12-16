import { defineRule } from "@oxlint/plugins"
import type { Context, ESTree, Fixer } from "@oxlint/plugins"

import { packageName, packageOf } from "../shared/package.ts"
import { isCredentialFile } from "../shared/source.ts"
import { ancestorsOf, isFunction, isUnshadowedGlobal, staticString, walk } from "../shared/walk.ts"

const restrictedGlobals = new Map([
  ["clearInterval", ""],
  ["clearTimeout", ". Use 'sleepWithAbort' from 'n8n-workflow' with an AbortSignal instead."],
  ["global", ""],
  ["globalThis", ""],
  ["process", ""],
  ["setInterval", ""],
  ["setTimeout", ". Use the 'sleep' helper from 'n8n-workflow' instead."],
  ["setImmediate", ""],
  ["clearImmediate", ""],
  ["__dirname", ""],
  ["__filename", ""],
])

function isReference(node: ESTree.Node) {
  const parent = node.parent
  if (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) return false
  if (parent?.type === "ImportSpecifier" || parent?.type === "ExportSpecifier" || parent?.type === "LabeledStatement") return false
  if ((parent?.type === "Property" || parent?.type === "PropertyDefinition" || parent?.type === "MethodDefinition") && parent.key === node && !parent.computed) return false
  return true
}

const noRestrictedGlobals = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow Node.js globals that n8n Cloud does not allow" },
    messages: { restricted: "Use of restricted global '{{name}}' is not allowed{{hint}}" },
  },
  create(context) {
    return {
      Identifier(node) {
        const hint = restrictedGlobals.get(node.name)
        if (hint === undefined || node.type !== "Identifier" || !isReference(node) || !isUnshadowedGlobal(context, node)) return
        context.report({ messageId: "restricted", node, data: { name: node.name, hint } })
      },
    }
  },
})

const allowedModules = new Set(["n8n-workflow", "lodash", "moment", "p-limit", "luxon", "zod", "crypto", "node:crypto"])

function isAllowedImport(specifier: string, devDependencies: string[]) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) return true
  const name = packageName(specifier)
  return allowedModules.has(specifier) || allowedModules.has(name) || devDependencies.includes(name)
}

const noRestrictedImports = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow dependencies that n8n Cloud does not allow" },
    messages: {
      import: "Import of '{{name}}' is not allowed. n8n Cloud does not allow community nodes with dependencies.",
      dynamic: "Dynamic import of '{{name}}' is not allowed. n8n Cloud does not allow community nodes with dependencies.",
      require: "Require of '{{name}}' is not allowed. n8n Cloud does not allow community nodes with dependencies.",
    },
  },
  create(context) {
    const devDependencies = () => packageOf(context.filename)?.devDependencies ?? []
    const check = (messageId: string, node: ESTree.Node, source: ESTree.Node | null | undefined) => {
      const name = staticString(source)
      if (name !== null && !isAllowedImport(name, devDependencies())) context.report({ messageId, node, data: { name } })
    }
    return {
      ImportDeclaration(node) {
        check("import", node, node.source)
      },
      ImportExpression(node) {
        check("dynamic", node, node.source)
      },
      CallExpression(node) {
        const callee = node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" && node.callee.property.name === "resolve" ? node.callee.object : node.callee
        if (callee.type === "Identifier" && callee.name === "require" && isUnshadowedGlobal(context, callee)) check("require", node, node.arguments[0])
      },
    }
  },
})

interface DeprecatedHelper {
  messageId: string
  replacement?: string
}

const deprecatedHelpers = new Map<string, DeprecatedHelper>([
  ["request", { messageId: "request", replacement: "httpRequest" }],
  ["requestWithAuthentication", { messageId: "authenticated", replacement: "httpRequestWithAuthentication" }],
  ["requestOAuth1", { messageId: "authenticated", replacement: "httpRequestWithAuthentication" }],
  ["requestOAuth2", { messageId: "authenticated", replacement: "httpRequestWithAuthentication" }],
  ["copyBinaryFile", { messageId: "removed" }],
])

const deprecatedTypes = new Map([["IRequestOptions", "IHttpRequestOptions"]])

function isHelpersObject(node: ESTree.Node) {
  return node.type === "MemberExpression" && node.object.type === "ThisExpression" && !node.computed && node.property.type === "Identifier" && node.property.name === "helpers"
}

const noDeprecatedWorkflowFunctions = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow deprecated n8n-workflow helpers and types" },
    hasSuggestions: true,
    messages: {
      request: "'{{name}}' is deprecated. Use '{{replacement}}' instead for better authentication support and consistency.",
      authenticated: "'{{name}}' is deprecated. Use '{{replacement}}' instead for better authentication support and consistency.",
      removed: "'{{name}}' is deprecated and should be removed or replaced with alternative implementation.",
      type: "'{{name}}' is deprecated. Use '{{replacement}}' instead.",
      replace: "Replace '{{name}}' with '{{replacement}}'",
    },
  },
  create(context) {
    const report = (node: ESTree.Node, messageId: string, name: string, replacement?: string) => {
      const suggest = replacement ? [{ messageId: "replace", data: { name, replacement }, fix: (fixer: Fixer) => fixer.replaceText(node, replacement) }] : []
      context.report({ messageId, node, data: { name, replacement: replacement ?? "" }, suggest })
    }
    let workflowTypeNames = new Set<string>()
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "n8n-workflow") return
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier" || specifier.imported.type !== "Identifier") continue
          const replacement = deprecatedTypes.get(specifier.imported.name)
          if (!replacement) continue
          workflowTypeNames = new Set([...workflowTypeNames, specifier.local.name])
          report(specifier.imported, "type", specifier.imported.name, replacement)
        }
      },
      TSTypeReference(node) {
        if (node.typeName.type !== "Identifier" || !workflowTypeNames.has(node.typeName.name)) return
        report(node.typeName, "type", node.typeName.name, deprecatedTypes.get(node.typeName.name))
      },
      MemberExpression(node) {
        if (node.computed || node.property.type !== "Identifier" || !isHelpersObject(node.object)) return
        const deprecated = deprecatedHelpers.get(node.property.name)
        if (deprecated) report(node.property, deprecated.messageId, node.property.name, deprecated.replacement)
      },
    }
  },
})

const processSpawners = new Set(["exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync", "fork"])
const childProcessModules = new Set(["child_process", "node:child_process"])

function isChildProcessRequire(node: ESTree.Node | null | undefined) {
  if (node?.type !== "CallExpression" || node.callee.type !== "Identifier" || node.callee.name !== "require") return false
  const name = staticString(node.arguments[0])
  return name !== null && childProcessModules.has(name)
}

function collectChildProcessBindings(program: ESTree.Program) {
  const functions = new Map<string, string>()
  const modules = new Set<string>()
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration" && childProcessModules.has(statement.source.value)) {
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportSpecifier") {
          const imported = specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value
          if (processSpawners.has(imported)) functions.set(specifier.local.name, imported)
        } else {
          modules.add(specifier.local.name)
        }
      }
    }
  }
  walk(program, (node) => {
    if (node.type !== "VariableDeclarator" || !isChildProcessRequire(node.init)) return
    if (node.id.type === "Identifier") modules.add(node.id.name)
    if (node.id.type !== "ObjectPattern") return
    for (const property of node.id.properties) {
      if (property.type !== "Property" || property.key.type !== "Identifier" || property.value.type !== "Identifier") continue
      if (processSpawners.has(property.key.name)) functions.set(property.value.name, property.key.name)
    }
  })
  return { functions, modules }
}

function spawnedName(callee: ESTree.Node, bindings: ReturnType<typeof collectChildProcessBindings>) {
  if (callee.type === "Identifier") return bindings.functions.get(callee.name) ?? null
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier" || !processSpawners.has(callee.property.name)) return null
  const object = callee.object
  if (object.type === "Identifier" && bindings.modules.has(object.name)) return callee.property.name
  return isChildProcessRequire(object) ? callee.property.name : null
}

const noDangerousFunctions = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow eval, the Function constructor and child_process spawners" },
    messages: {
      eval: "Use of `eval` is not allowed. It executes arbitrary code and is a common source of remote code execution vulnerabilities.",
      function: "Use of the `Function` constructor is not allowed. Like `eval`, it executes arbitrary code from strings.",
      spawn: "Use of `{{name}}` from `child_process` is not allowed. Spawning OS processes is not permitted in community nodes and can lead to command injection.",
    },
  },
  create(context) {
    let bindings: ReturnType<typeof collectChildProcessBindings> = { functions: new Map(), modules: new Set() }
    const check = (node: ESTree.CallExpression | ESTree.NewExpression) => {
      const callee = node.callee
      if (callee.type === "Identifier" && isUnshadowedGlobal(context, callee)) {
        if (callee.name === "eval") context.report({ messageId: "eval", node })
        if (callee.name === "Function") context.report({ messageId: "function", node })
        return
      }
      const name = spawnedName(callee, bindings)
      if (name) context.report({ messageId: "spawn", node, data: { name } })
    }
    return {
      Program(node) {
        bindings = collectChildProcessBindings(node)
      },
      CallExpression: check,
      NewExpression: check,
    }
  },
})

const secretName = /key|secret|token|passw|auth|cert/i
const secretCharacters = /^[\w+/=.-]+$/
const placeholder = /your[-_]|example|changeme|xxxx|^<.*>$|\{\{.*\}\}/i

export function looksLikeSecret(value: string) {
  if (value.length < 16 || !secretCharacters.test(value) || placeholder.test(value)) return false
  return /^[0-9a-f]+$/i.test(value) || (/[a-z]/i.test(value) && /\d/.test(value)) || /[+=/]/.test(value)
}

function targetName(node: ESTree.Node): string | null {
  if (node.type === "Identifier") return node.name
  if (node.type === "PrivateIdentifier") return node.name
  if (node.type === "Literal") return staticString(node)
  if (node.type === "MemberExpression" && !node.computed) return targetName(node.property)
  return null
}

const noHardcodedSecrets = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow secrets embedded as string literals" },
    messages: {
      secret:
        "Possible hardcoded secret assigned to `{{name}}`. Store secrets in credentials or environment variables instead of embedding them in source. If this is not a real secret, rename the variable or move the value out of source to silence this rule.",
    },
  },
  create(context) {
    const check = (target: ESTree.Node, value: ESTree.Node | null | undefined) => {
      const text = staticString(value)
      const name = targetName(target)
      if (!value || text === null || name === null || !secretName.test(name) || !looksLikeSecret(text)) return
      context.report({ messageId: "secret", node: value, data: { name } })
    }
    return {
      VariableDeclarator(node) {
        check(node.id, node.init)
      },
      Property(node) {
        if (!node.computed && node.parent?.type === "ObjectExpression") check(node.key, node.value)
      },
      PropertyDefinition(node) {
        if (!node.computed) check(node.key, node.value)
      },
      AssignmentExpression(node) {
        check(node.left, node.right)
      },
    }
  },
})

function isThisCall(node: ESTree.Node, path: string[]) {
  if (node.type !== "CallExpression") return false
  let current: ESTree.Node = node.callee
  for (const name of [...path].reverse()) {
    if (current.type !== "MemberExpression" || current.computed || current.property.type !== "Identifier" || current.property.name !== name) return false
    current = current.object
  }
  return current.type === "ThisExpression"
}

function enclosingFunction(node: ESTree.Node) {
  return ancestorsOf(node).find(isFunction)
}

function readsCredentials(body: ESTree.Node) {
  let found = false
  walk(
    body,
    (node) => {
      if (isThisCall(node, ["getCredentials"])) found = true
    },
    false,
  )
  return found
}

const noHttpRequestWithManualAuth = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Require httpRequestWithAuthentication when a function reads credentials" },
    messages: {
      manual:
        "Avoid calling 'this.helpers.httpRequest()' in a function that retrieves credentials via 'this.getCredentials()'. Use 'this.helpers.httpRequestWithAuthentication()' instead — it handles authentication internally and benefits from future n8n improvements like token refresh and audit logging.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isThisCall(node, ["helpers", "httpRequest"])) return
        const owner = enclosingFunction(node)
        if (owner?.body && readsCredentials(owner.body)) context.report({ messageId: "manual", node })
      },
    }
  },
})

const allowedErrors = new Set(["NodeApiError", "NodeOperationError"])

function catchClausesAround(node: ESTree.Node) {
  return ancestorsOf(node).filter((ancestor): ancestor is ESTree.CatchClause => ancestor.type === "CatchClause")
}

const requireNodeApiError = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Require NodeApiError or NodeOperationError when rethrowing from a catch block" },
    messages: {
      rethrow: "Use `NodeApiError` or `NodeOperationError` instead of re-throwing raw errors. Example: `throw new NodeApiError(this.getNode(), error as JsonObject)`",
      wrong: "Use `NodeApiError` or `NodeOperationError` instead of `{{name}}`. Example: `throw new NodeApiError(this.getNode(), error as JsonObject)`",
    },
  },
  create(context: Context) {
    return {
      ThrowStatement(node) {
        if (isCredentialFile(context.filename)) return
        const clauses = catchClausesAround(node)
        if (clauses.length === 0) return
        const argument = node.argument
        if (argument.type === "Identifier") {
          if (clauses.some((clause) => clause.param?.type === "Identifier" && clause.param.name === argument.name)) context.report({ messageId: "rethrow", node })
          return
        }
        if (argument.type === "NewExpression" && argument.callee.type === "Identifier" && !allowedErrors.has(argument.callee.name)) {
          context.report({ messageId: "wrong", node, data: { name: argument.callee.name } })
        }
      },
    }
  },
})

export const communityRuntimeRules = {
  "no-restricted-globals": noRestrictedGlobals,
  "no-restricted-imports": noRestrictedImports,
  "no-deprecated-workflow-functions": noDeprecatedWorkflowFunctions,
  "no-dangerous-functions": noDangerousFunctions,
  "no-hardcoded-secrets": noHardcodedSecrets,
  "no-http-request-with-manual-auth": noHttpRequestWithManualAuth,
  "require-node-api-error": requireNodeApiError,
}
