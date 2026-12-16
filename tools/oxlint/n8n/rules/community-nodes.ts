import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"

import { defineRule } from "@oxlint/plugins"
import type { Context, ESTree, FixFn, RuleMeta } from "@oxlint/plugins"

import { findProperty, isBooleanLiteral, isObjectProperty, isStringLiteral, objectElements, plainKey, propertiesOf, stringElements, stringProperty } from "../shared/ast.ts"
import { isCredentialFile, isNodeFile } from "../shared/source.ts"
import { ancestorsOf, classDescription, classProperty, className, enclosingClass, isCredentialTypeClass, isNodeClass, lineIndent, staticString } from "../shared/walk.ts"

type Check = (node: ESTree.Class, context: Context) => void

function nodeClassRule(meta: RuleMeta, check: Check, nodeFilesOnly = false) {
  return defineRule({
    meta,
    create(context) {
      const visit = (node: ESTree.Class) => {
        if ((!nodeFilesOnly || isNodeFile(context.filename)) && isNodeClass(node)) check(node, context)
      }
      return { ClassDeclaration: visit, ClassExpression: visit }
    },
  })
}

const connectionTypes = new Map([
  ["main", "Main"],
  ["ai_agent", "AiAgent"],
  ["ai_chain", "AiChain"],
  ["ai_document", "AiDocument"],
  ["ai_embedding", "AiEmbedding"],
  ["ai_languageModel", "AiLanguageModel"],
  ["ai_memory", "AiMemory"],
  ["ai_outputParser", "AiOutputParser"],
  ["ai_retriever", "AiRetriever"],
  ["ai_reranker", "AiReranker"],
  ["ai_textSplitter", "AiTextSplitter"],
  ["ai_tool", "AiTool"],
  ["ai_vectorStore", "AiVectorStore"],
])

const aiConnectionPattern = /\bai_(?:agent|chain|document|embedding|languageModel|memory|outputParser|retriever|reranker|textSplitter|tool|vectorStore)\b/g

function isTrigger(node: ESTree.Class, description: ESTree.ObjectExpression) {
  const group = findProperty(description, "group")?.value
  const groups = group?.type === "ArrayExpression" ? stringElements(group) : []
  return groups.includes("trigger") || className(node).endsWith("Trigger")
}

function isMainConnection(element: ESTree.Node | null) {
  if (isStringLiteral(element)) return element.value === "main"
  if (element?.type === "MemberExpression" && !element.computed && element.property.type === "Identifier") return element.property.name === "Main"
  return true
}

function isAiOnly(description: ESTree.ObjectExpression) {
  const inputs = findProperty(description, "inputs")?.value
  const outputs = findProperty(description, "outputs")?.value
  if (inputs?.type !== "ArrayExpression" || inputs.elements.length > 0 || outputs?.type !== "ArrayExpression") return false
  return outputs.elements.some((element) => !isMainConnection(element))
}

function usableAsToolFix(context: Context, description: ESTree.ObjectExpression): FixFn | undefined {
  const last = description.properties.at(-1)
  if (!last) return undefined
  const text = context.sourceCode.text
  const indent = lineIndent(text, last.range[0])
  const end = last.range[1]
  const comma = /^\s*,/.exec(text.slice(end))
  if (comma) return (fixer) => fixer.insertTextAfterRange([end, end + comma[0].length], `\n${indent}usableAsTool: true,`)
  return (fixer) => fixer.insertTextAfterRange([end, end], `,\n${indent}usableAsTool: true`)
}

const nodeUsableAsTool = nodeClassRule(
  {
    type: "problem",
    docs: { description: "Require nodes to declare usableAsTool, and forbid it on trigger and AI-only nodes" },
    fixable: "code",
    messages: {
      missing: "Node class should have usableAsTool property. When in doubt, set it to true.",
      trigger: "Trigger nodes must not set usableAsTool: true. Trigger nodes cannot be invoked as AI tools and doing so pollutes the tool picker. Remove this property.",
      aiOnly:
        "AI-only nodes (non-main output, no inputs) must not set usableAsTool: true. These nodes are only usable through their AI connection type, not as a generic tool, and doing so pollutes the tool picker. Remove this property.",
    },
  },
  (node, context) => {
    const description = classDescription(node)
    if (!description) return
    const usable = findProperty(description, "usableAsTool")
    const exempt = isTrigger(node, description) ? "trigger" : isAiOnly(description) ? "aiOnly" : null
    if (exempt) {
      if (usable && isBooleanLiteral(usable.value) && usable.value.value) context.report({ messageId: exempt, node: usable })
      return
    }
    if (usable) return
    context.report({ messageId: "missing", node, fix: usableAsToolFix(context, description) })
  },
)

const triggerNodeConventions = nodeClassRule(
  {
    type: "problem",
    docs: { description: "Require trigger nodes to be named and wired as triggers" },
    messages: {
      displayName: "Trigger node `description.displayName` '{{value}}' must contain 'Trigger'",
      name: "Trigger node `description.name` '{{value}}' must end with 'Trigger'",
      inputs: "Trigger node `description.inputs` must be an empty array `[]`",
    },
  },
  (node, context) => {
    const description = classDescription(node)
    if (!description || !className(node).endsWith("Trigger")) return
    const displayName = stringProperty(description, "displayName")
    if (displayName && !displayName.value.includes("Trigger")) context.report({ messageId: "displayName", node: displayName.node.value, data: { value: displayName.value } })
    const name = stringProperty(description, "name")
    if (name && !name.value.endsWith("Trigger")) context.report({ messageId: "name", node: name.node.value, data: { value: name.value } })
    const inputs = findProperty(description, "inputs")
    if (inputs && (inputs.value.type !== "ArrayExpression" || inputs.value.elements.length > 0)) context.report({ messageId: "inputs", node: inputs.value })
  },
)

function connectionArrays(description: ESTree.ObjectExpression) {
  return (["inputs", "outputs"] as const).flatMap((key) => {
    const property = findProperty(description, key)
    return property ? [{ key, value: property.value }] : []
  })
}

const nodeConnectionTypeLiteral = nodeClassRule(
  {
    type: "problem",
    docs: { description: "Require NodeConnectionTypes instead of string literals in inputs and outputs" },
    fixable: "code",
    messages: {
      known: 'Use NodeConnectionTypes.{{member}} from "n8n-workflow" instead of the string literal "{{value}}" in "{{key}}".',
      unknown: 'Use the NodeConnectionTypes enum from "n8n-workflow" instead of the string literal "{{value}}" in "{{key}}".',
    },
  },
  (node, context) => {
    const description = classDescription(node)
    if (!description) return
    for (const { key, value } of connectionArrays(description)) {
      if (value.type !== "ArrayExpression") continue
      for (const element of value.elements) {
        if (!isStringLiteral(element)) continue
        const member = connectionTypes.get(element.value)
        if (member) {
          context.report({ messageId: "known", node: element, data: { member, value: element.value, key }, fix: (fixer) => fixer.replaceText(element, `NodeConnectionTypes.${member}`) })
        } else {
          context.report({ messageId: "unknown", node: element, data: { value: element.value, key } })
        }
      }
    }
  },
)

const unsafeCastTypes = new Map([
  ["TSNeverKeyword", "never"],
  ["TSAnyKeyword", "any"],
  ["TSUnknownKeyword", "unknown"],
])

function firstUnsafeCast(node: ESTree.Expression): string | null {
  if (node.type === "TSAsExpression") return unsafeCastTypes.get(node.typeAnnotation.type) ?? firstUnsafeCast(node.expression)
  if (node.type === "TSSatisfiesExpression") return firstUnsafeCast(node.expression)
  return null
}

function withoutUnsafeCasts(node: ESTree.Expression, text: string): string {
  if (node.type !== "TSAsExpression" && node.type !== "TSSatisfiesExpression") return text.slice(node.range[0], node.range[1])
  const inner = withoutUnsafeCasts(node.expression, text)
  if (node.type === "TSAsExpression" && unsafeCastTypes.has(node.typeAnnotation.type)) return inner
  return inner + text.slice(node.expression.range[1], node.range[1])
}

const noUnsafeConnectionTypeCast = nodeClassRule(
  {
    type: "problem",
    docs: { description: "Disallow casts that switch off type checking of inputs and outputs" },
    hasSuggestions: true,
    messages: {
      cast: 'Remove the `as {{type}}` cast on "{{key}}". It disables type checking, so a malformed connection declaration passes both TypeScript and lint.',
      remove: "Remove the cast",
    },
  },
  (node, context) => {
    const description = classDescription(node)
    if (!description) return
    for (const { key, value } of connectionArrays(description)) {
      const type = firstUnsafeCast(value)
      if (!type) continue
      const replacement = withoutUnsafeCasts(value, context.sourceCode.text)
      context.report({ messageId: "cast", node: value, data: { type, key }, suggest: [{ messageId: "remove", fix: (fixer) => fixer.replaceText(value, replacement) }] })
    }
  },
)

const requiredDescriptionFields = ["icon", "subtitle"]

const requireNodeDescriptionFields = nodeClassRule(
  {
    type: "problem",
    docs: { description: "Require the description fields that community node review expects" },
    messages: {
      one: "Node class description is missing required `{{field}}` property",
      many: "Node class description is missing required properties: {{fields}}",
    },
  },
  (node, context) => {
    const property = classProperty(node, "description")
    if (property?.value?.type !== "ObjectExpression") return
    const description = property.value
    const missing = requiredDescriptionFields.filter((field) => !findProperty(description, field))
    if (missing.length === 1) context.report({ messageId: "one", node: property, data: { field: missing[0] } })
    if (missing.length > 1) context.report({ messageId: "many", node: property, data: { fields: missing.map((field) => `\`${field}\``).join(", ") } })
  },
  true,
)

function parameter(description: ESTree.ObjectExpression, name: string) {
  const properties = findProperty(description, "properties")?.value
  if (properties?.type !== "ArrayExpression") return []
  return objectElements(properties).filter((element) => stringProperty(element, "name")?.value === name)
}

const resourceOperationPattern = nodeClassRule(
  {
    type: "suggestion",
    docs: { description: "Suggest resources when a node has more than five operations" },
    messages: { tooMany: "Node has {{count}} operations without resources. Use resources to organize operations when there are more than 5 operations." },
  },
  (node, context) => {
    const description = classDescription(node)
    if (!description || parameter(description, "resource").length > 0) return
    for (const operation of parameter(description, "operation")) {
      const options = findProperty(operation, "options")?.value
      const count = options?.type === "ArrayExpression" ? options.elements.length : 0
      if (count > 5) context.report({ messageId: "tooMany", node: operation, data: { count } })
    }
  },
)

const lifecycleMethods = ["checkExists", "create", "delete"]

function isFunctionValue(property: ESTree.ObjectPropertyKind) {
  if (property.type !== "Property") return false
  return property.method || property.value.type === "FunctionExpression" || property.value.type === "ArrowFunctionExpression"
}

const webhookLifecycleComplete = nodeClassRule(
  {
    type: "problem",
    docs: { description: "Require webhook triggers to implement checkExists, create and delete" },
    messages: {
      noMethods:
        "Webhook trigger node is missing the `webhookMethods` property. Implement `checkExists`, `create`, and `delete` to register, verify, and clean up the webhook on the third-party service.",
      incomplete: "Webhook trigger lifecycle is incomplete. `webhookMethods.{{group}}` is missing: {{missing}}. All of `checkExists`, `create`, and `delete` must be implemented.",
    },
  },
  (node, context) => {
    const description = classDescription(node)
    const webhooks = description ? findProperty(description, "webhooks")?.value : undefined
    const methods = classProperty(node, "webhookMethods")
    const declaresWebhooks = webhooks?.type === "ArrayExpression" && webhooks.elements.length > 0
    if (!methods) {
      if (declaresWebhooks) context.report({ messageId: "noMethods", node: node.id ?? node })
      return
    }
    if (methods.value?.type !== "ObjectExpression") return
    for (const group of propertiesOf(methods.value)) {
      if (group.value.type !== "ObjectExpression") continue
      const implemented = new Set(group.value.properties.filter(isFunctionValue).map((property) => (property.type === "Property" ? plainKey(property) : undefined)))
      const missing = lifecycleMethods.filter((method) => !implemented.has(method))
      if (missing.length === 0) continue
      context.report({ messageId: "incomplete", node: group, data: { group: plainKey(group) ?? "", missing: missing.map((method) => `\`${method}\``).join(", ") } })
    }
  },
)

function lifecycleMethodOf(node: ESTree.Node) {
  const chain = ancestorsOf(node)
  for (const [index, ancestor] of chain.entries()) {
    if (ancestor.type !== "Property" || ancestor.computed || ancestor.key.type !== "Identifier" || !lifecycleMethods.includes(ancestor.key.name)) continue
    const group = chain[index + 2]
    const holder = chain[index + 4]
    if (group?.type !== "Property" || !holder) continue
    if ((holder.type === "PropertyDefinition" || holder.type === "Property") && holder.key.type === "Identifier" && holder.key.name === "webhookMethods") return ancestor.key.name
  }
  return null
}

function onlyReturnsFlag(body: ESTree.BlockStatement) {
  const [statement] = body.body
  if (body.body.length !== 1 || statement?.type !== "ReturnStatement") return false
  return statement.argument === null || isBooleanLiteral(statement.argument)
}

const noSilentErrorSwallowing = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow catch blocks in webhook lifecycle methods that hide the error" },
    messages: {
      empty: "Empty catch block in webhook lifecycle method `{{method}}` silently swallows the error. Log the error or rethrow it so failures surface instead of being hidden.",
      returnOnly: "Catch block in webhook lifecycle method `{{method}}` swallows the error and only returns without logging. Log the error (or rethrow) so failures surface instead of being hidden.",
    },
  },
  create(context) {
    return {
      CatchClause(node) {
        const method = lifecycleMethodOf(node)
        if (!method) return
        if (node.body.body.length === 0) context.report({ messageId: "empty", node: node.body, data: { method } })
        else if (onlyReturnsFlag(node.body)) context.report({ messageId: "returnOnly", node: node.body.body[0] ?? node.body, data: { method } })
      },
    }
  },
})

function isExecuteOfNodeClass(node: ESTree.Node) {
  return ancestorsOf(node).some((ancestor) => {
    if (ancestor.type !== "MethodDefinition" || ancestor.key.type !== "Identifier" || ancestor.key.name !== "execute") return false
    const owner = enclosingClass(ancestor)
    return owner !== undefined && isNodeClass(owner)
  })
}

const executionDataKeys = new Set(["json", "binary", "error", "pairedItem", "pairedItems", "metadata", "evaluationData", "index", "sendMessage", "redaction"])

function isExecutionDataLiteral(object: ESTree.ObjectExpression) {
  return object.properties.every((property) => property.type === "Property" && property.key.type === "Identifier" && executionDataKeys.has(property.key.name))
}

function isExecutionMetaDataArgument(node: ESTree.Node) {
  return ancestorsOf(node).some((ancestor) => {
    if (ancestor.type !== "CallExpression" || ancestor.callee.type !== "MemberExpression" || ancestor.callee.property.type !== "Identifier") return false
    return ancestor.callee.property.name === "constructExecutionMetaData"
  })
}

function hasKey(object: ESTree.ObjectExpression, key: string) {
  return object.properties.some((property) => property.type === "Property" && ((property.key.type === "Identifier" && property.key.name === key) || (isStringLiteral(property.key) && property.key.value === key)))
}

const missingPairedItem = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Require pairedItem on items returned from execute()" },
    messages: {
      missing:
        "Missing pairedItem on INodeExecutionData object. Add `pairedItem: { item: index }` to preserve item linking. See https://docs.n8n.io/integrations/creating-nodes/build/reference/paired-items/",
    },
  },
  create(context) {
    return {
      ObjectExpression(node) {
        const json = node.properties.find((property) => property.type === "Property" && !property.computed && plainKey(property) === "json")
        if (!json || hasKey(node, "pairedItem") || hasKey(node, "pairedItems") || node.properties.some((property) => property.type === "SpreadElement")) return
        if (!isNodeFile(context.filename) || !isExecutionDataLiteral(node)) return
        if (!isExecutionMetaDataArgument(node) && isExecuteOfNodeClass(node)) context.report({ messageId: "missing", node })
      },
    }
  },
})

const emojiPattern = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/gu

function insideNodeDescription(node: ESTree.Node) {
  return ancestorsOf(node).some((ancestor) => {
    if (ancestor.type !== "PropertyDefinition" || ancestor.key.type !== "Identifier" || ancestor.key.name !== "description") return false
    const owner = enclosingClass(ancestor)
    return owner !== undefined && isNodeClass(owner)
  })
}

const noEmojiInOptions = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow emoji in node labels" },
    messages: { emoji: 'Emoji characters are not allowed in "{{key}}" values. Found: {{found}}.' },
  },
  create(context) {
    return {
      Property(node) {
        if (!isObjectProperty(node)) return
        const key = plainKey(node)
        if (key !== "name" && key !== "displayName") return
        const value = staticString(node.value)
        if (value === null) return
        const found = [...new Set(value.match(emojiPattern) ?? [])]
        if (found.length > 0 && insideNodeDescription(node)) context.report({ messageId: "emoji", node: node.value, data: { key, found: found.join(" ") } })
      },
    }
  },
})

function hintStrings(node: ESTree.Node, found: ESTree.Node[] = []) {
  if (staticString(node) !== null || node.type === "TemplateLiteral") found.push(node)
  else if (node.type === "ObjectExpression") for (const property of propertiesOf(node)) hintStrings(property.value, found)
  else if (node.type === "ArrayExpression") for (const element of node.elements) if (element) hintStrings(element, found)
  return found
}

function textOf(node: ESTree.Node) {
  if (node.type === "TemplateLiteral") return node.quasis.map((quasi) => quasi.value.cooked ?? "").join("")
  return staticString(node) ?? ""
}

const noBuilderHintLeakage = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow wire-format syntax in builderHint texts" },
    messages: {
      expression: "Wire-format expression syntax leaks into builderHint. Use the expr() SDK helper instead.",
      connection: 'NodeConnectionType literal "{{literal}}" leaks wire format into builderHint. Refer to the SDK helper instead (e.g. languageModel(), tool(), memory()).',
    },
  },
  create(context) {
    return {
      Property(node) {
        if (!isObjectProperty(node) || plainKey(node) !== "builderHint") return
        for (const text of hintStrings(node.value)) {
          const value = textOf(text)
          if (value.includes("={{")) context.report({ messageId: "expression", node: text })
          for (const literal of new Set(value.match(aiConnectionPattern) ?? [])) context.report({ messageId: "connection", node: text, data: { literal } })
        }
      },
    }
  },
})

function iconOf(node: ESTree.Class) {
  if (isCredentialTypeClass(node)) return classProperty(node, "icon")?.value ?? null
  const description = classDescription(node)
  return description ? (findProperty(description, "icon")?.value ?? null) : null
}

function iconPaths(icon: ESTree.Expression) {
  if (icon.type === "ObjectExpression") return ["light", "dark"].flatMap((key) => findProperty(icon, key)?.value ?? [])
  return icon.type === "Literal" ? [icon] : []
}

function iconClassRule(meta: RuleMeta, check: (node: ESTree.Class, icon: ESTree.Expression | null, context: Context) => void) {
  return defineRule({
    meta,
    create(context) {
      const visit = (node: ESTree.Class) => {
        const file = context.filename
        if ((isNodeFile(file) && isNodeClass(node)) || (isCredentialFile(file) && isCredentialTypeClass(node))) check(node, iconOf(node), context)
      }
      return { ClassDeclaration: visit, ClassExpression: visit }
    },
  })
}

const iconValidation = iconClassRule(
  {
    type: "problem",
    docs: { description: "Require icons to use the file: protocol and point at an existing file" },
    messages: {
      protocol: 'Icon path "{{path}}" must use file: protocol and be a string',
      missingFile: 'Icon file "{{path}}" does not exist',
      missing: "Node/Credential class must have an icon property defined",
    },
  },
  (node, icon, context) => {
    if (!icon) {
      context.report({ messageId: "missing", node })
      return
    }
    for (const path of iconPaths(icon)) {
      const value = staticString(path)
      if (value === null || !value.startsWith("file:")) {
        context.report({ messageId: "protocol", node: path, data: { path: value ?? context.sourceCode.getText(path) } })
        continue
      }
      const file = value.slice("file:".length)
      if (!existsSync(resolve(dirname(context.filename), file))) context.report({ messageId: "missingFile", node: path, data: { path: file } })
    }
  },
)

const iconPreferThemedVariants = iconClassRule(
  {
    type: "suggestion",
    docs: { description: "Suggest light and dark icon variants" },
    messages: {
      single: "Icon is defined as a single file. Provide both light and dark variants using the `{ light, dark }` form so the icon renders well on both themes.",
    },
  },
  (_node, icon, context) => {
    if (icon && isStringLiteral(icon)) context.report({ messageId: "single", node: icon })
  },
)

export const communityNodeRules = {
  "node-usable-as-tool": nodeUsableAsTool,
  "trigger-node-conventions": triggerNodeConventions,
  "node-connection-type-literal": nodeConnectionTypeLiteral,
  "no-unsafe-connection-type-cast": noUnsafeConnectionTypeCast,
  "require-node-description-fields": requireNodeDescriptionFields,
  "resource-operation-pattern": resourceOperationPattern,
  "webhook-lifecycle-complete": webhookLifecycleComplete,
  "no-silent-error-swallowing": noSilentErrorSwallowing,
  "missing-paired-item": missingPairedItem,
  "no-emoji-in-options": noEmojiInOptions,
  "no-builder-hint-leakage": noBuilderHintLeakage,
  "icon-validation": iconValidation,
  "icon-prefer-themed-variants": iconPreferThemedVariants,
}
