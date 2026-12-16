import type { Context, ESTree } from "@oxlint/plugins"
import pluralize from "pluralize"

import type { Found } from "../shared/ast.ts"
import { identifierKey, isArgument, isFixedCollectionSection, isNodeParameter, isOption, isStringLiteral, loadOptionsMethod, paramType, stringProperty } from "../shared/ast.ts"
import { titleCase } from "../shared/casing.ts"
import { dynamicMultiOptions, dynamicOptions, emailPlaceholder, miscasedId, simplifyParameter, updateFieldsDisplayName } from "../shared/constants.ts"
import { insertAfter, objectRule, replaceValue } from "../shared/rule.ts"
import { addEndSegment, fileName, isAllowedLowercase } from "../shared/source.ts"

const byExtensionToName = "Applicable by extension to `name` in options-type or multi-options-type node parameter."

type LabelCheck = (found: Found<string>, key: "displayName" | "name", context: Context) => void

function labelOf(node: ESTree.ObjectExpression, withFixedCollection: boolean): { key: "displayName" | "name"; found: Found<string> } | null {
  const isParam = isNodeParameter(node)
  const isSection = withFixedCollection && isFixedCollectionSection(node)
  if (isParam || isSection) {
    const found = stringProperty(node, "displayName")
    return found ? { key: "displayName", found } : null
  }
  if (!isOption(node)) return null
  const found = stringProperty(node, "name")
  return found ? { key: "name", found } : null
}

function labelRule(description: string, messages: Record<string, string>, withFixedCollection: boolean, check: LabelCheck) {
  return objectRule({ description, messages }, (node, context) => {
    const label = labelOf(node, withFixedCollection)
    if (label) check(label.found, label.key, context)
  })
}

function ensureSingular(noun: string) {
  return pluralize.plural(noun) === noun ? pluralize.singular(noun) : noun
}

function namesOrIdsFix(value: string) {
  if (value.endsWith("Name or ID")) {
    const [noun = ""] = value.split(" Name or ID")
    return `${ensureSingular(noun)} Names or IDs`
  }
  const parts = value.split(" ")
  if (parts.length === 1) return `${ensureSingular(value)} Names or IDs`
  if (parts.length === 2) return `${parts[0]} ${ensureSingular(parts[1] ?? "")} Names or IDs`
  return null
}

function exactDisplayNameRule(description: string, messageId: string, message: string, expected: string, applies: (node: ESTree.ObjectExpression) => boolean) {
  return objectRule({ description, messages: { [messageId]: message } }, (node, context) => {
    if (!isNodeParameter(node) || !applies(node)) return
    const displayName = stringProperty(node, "displayName")
    if (displayName && displayName.value !== expected) replaceValue(context, messageId, displayName, "displayName", expected)
  })
}

function hasLoadOptionsMethod(node: ESTree.ObjectExpression) {
  return loadOptionsMethod(node) !== null
}

function isPlaceholderException(value: string) {
  return value.includes("SELECT") || value.includes("id,name")
}

export const nodeParamDisplayNameRules = {
  "node-param-display-name-excess-inner-whitespace": labelRule(
    `\`displayName\` in node parameter or in fixed collection section must not contain excess inner whitespace. ${byExtensionToName}`,
    { removeInnerWhitespace: "Remove excess inner whitespace [autofixable]" },
    true,
    (found, key, context) => {
      if (/\s{2,}/.test(found.value)) replaceValue(context, "removeInnerWhitespace", found, key, found.value.replace(/\s{2,}/g, " "))
    },
  ),

  "node-param-display-name-miscased-id": labelRule(
    `\`ID\` in \`displayName\` in node parameter must be fully uppercased. ${byExtensionToName}`,
    { uppercaseId: "Use 'ID' [autofixable]" },
    false,
    (found, key, context) => {
      if (!miscasedId.test(found.value) || (key === "name" && found.value.startsWith("="))) return
      replaceValue(context, "uppercaseId", found, key, found.value.replace(/\bid\b/i, "ID").replace(/\bids\b/i, "IDs"))
    },
  ),

  "node-param-display-name-miscased": objectRule(
    {
      description: `\`displayName\` in node parameter or in fixed collection section must title cased. ${byExtensionToName}`,
      messages: { useTitleCase: "Change to title case [autofixable]" },
    },
    (node, context) => {
      if (fileName(context.filename) === "GenericFunctions.ts" || isArgument(node)) return
      const label = labelOf(node, true)
      if (!label) return
      const { found, key } = label
      if (found.value.toLowerCase().endsWith("or")) return
      if (key === "displayName" && stringProperty(node, "type")?.value === "notice") return
      if (isAllowedLowercase(found.value)) return
      const titleCased = titleCase(found.value)
      if (found.value !== titleCased) replaceValue(context, "useTitleCase", found, key, titleCased)
    },
  ),

  "node-param-display-name-not-first-position": objectRule(
    {
      description: "By convention, `displayName` in node parameter must be placed first.",
      messages: { setDisplayNameFirst: "Place `displayName` as first property [non-autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node)) return
      const displayName = stringProperty(node, "displayName")
      if (!displayName) return
      const [first] = node.properties
      const isDisplayNameFirst = first?.type === "Property" && !first.computed && identifierKey(first) === "displayName" && isStringLiteral(first.value)
      if (!isDisplayNameFirst) context.report({ messageId: "setDisplayNameFirst", node: displayName.node })
    },
  ),

  "node-param-display-name-untrimmed": labelRule(
    `\`displayName\` in node parameter or in fixed collection section must be trimmed. ${byExtensionToName}`,
    { trimWhitespace: "Trim whitespace [autofixable]" },
    true,
    (found, key, context) => {
      const trimmed = found.value.trim()
      if (found.value !== trimmed) replaceValue(context, "trimWhitespace", found, key, trimmed)
    },
  ),

  "node-param-display-name-wrong-for-dynamic-multi-options": objectRule(
    {
      description: `\`displayName\` for dynamic-multi-options-type node parameter must end with \`${dynamicMultiOptions.displayNameSuffix}\``,
      messages: { endWithNamesOrIds: `End with '{Entity} ${dynamicMultiOptions.displayNameSuffix}' [autofixable]` },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isMultiOptions(node) || !hasLoadOptionsMethod(node)) return
      const displayName = stringProperty(node, "displayName")
      if (!displayName || displayName.value.endsWith(dynamicMultiOptions.displayNameSuffix)) return
      const fixed = namesOrIdsFix(displayName.value)
      if (fixed !== null) replaceValue(context, "endWithNamesOrIds", displayName, "displayName", fixed)
    },
  ),

  "node-param-display-name-wrong-for-dynamic-options": objectRule(
    {
      description: `\`displayName\` for dynamic-options-type node parameter must end with \`${dynamicOptions.displayNameSuffix}\``,
      messages: { endWithNameOrId: `End with '{Entity} ${dynamicOptions.displayNameSuffix}' [autofixable]` },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isOptions(node) || !hasLoadOptionsMethod(node)) return
      const displayName = stringProperty(node, "displayName")
      if (!displayName || displayName.value.endsWith(dynamicOptions.displayNameSuffix)) return
      replaceValue(context, "endWithNameOrId", displayName, "displayName", addEndSegment(displayName.value))
    },
  ),

  "node-param-display-name-wrong-for-simplify": exactDisplayNameRule(
    `\`displayName\` for Simplify node parameter must be ${simplifyParameter.displayName}`,
    "useSimplify",
    `Replace with '${simplifyParameter.displayName}' [autofixable]`,
    simplifyParameter.displayName,
    paramType.isSimplify,
  ),

  "node-param-display-name-wrong-for-update-fields": exactDisplayNameRule(
    `\`displayName\` for Update operation node parameter must be \`${updateFieldsDisplayName}\``,
    "useUpdateFields",
    `Use '${updateFieldsDisplayName}' [autofixable]`,
    updateFieldsDisplayName,
    paramType.isUpdateFields,
  ),

  "node-param-name-untrimmed": objectRule(
    {
      description: "`name` in node parameter or in fixed collection section must be trimmed.",
      messages: { trimWhitespace: "Trim whitespace [autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node) && !isFixedCollectionSection(node)) return
      const name = stringProperty(node, "name")
      if (name && name.value !== name.value.trim()) replaceValue(context, "trimWhitespace", name, "name", name.value.trim())
    },
  ),

  "node-param-hint-untrimmed": objectRule(
    { description: "`hint` in node parameter must be trimmed.", messages: { trimWhitespace: "Trim whitespace [autofixable]" } },
    (node, context) => {
      if (!isNodeParameter(node)) return
      const hint = stringProperty(node, "hint")
      if (hint && hint.value !== hint.value.trim()) replaceValue(context, "trimWhitespace", hint, "hint", hint.value.trim())
    },
  ),

  "node-param-hint-url-missing-protocol": objectRule(
    {
      description: "`hint` in node parameter must include protocol e.g. `https://` when containing a URL.",
      messages: { addProtocol: "Prepend 'https://' [autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node)) return
      const hint = stringProperty(node, "hint")
      if (!hint || !/<a href=/.test(hint.value) || /href=["']https:\/\//.test(hint.value)) return
      replaceValue(context, "addProtocol", hint, "hint", hint.value.replace(/href=(['"])/g, "href=$1https://"))
    },
  ),

  "node-param-placeholder-miscased-id": objectRule(
    { description: "`ID` in `placeholder` in node parameter must be fully uppercased.", messages: { uppercaseId: "Use 'ID' [autofixable]" } },
    (node, context) => {
      if (!isNodeParameter(node) && !isOption(node)) return
      const placeholder = stringProperty(node, "placeholder")
      if (!placeholder || isPlaceholderException(placeholder.value) || !miscasedId.test(placeholder.value)) return
      replaceValue(context, "uppercaseId", placeholder, "placeholder", placeholder.value.replace(/\bid\b/i, "ID").replace(/\bids\b/i, "IDs"))
    },
  ),

  "node-param-placeholder-missing-email": objectRule(
    {
      description: "`placeholder` for Email node parameter must exist.",
      messages: { missingEmail: `Add "placeholder: '${emailPlaceholder}'" [autofixable]` },
    },
    (node, context) => {
      if ((!isNodeParameter(node) && !isOption(node)) || !paramType.isEmail(node) || stringProperty(node, "placeholder")) return
      const type = stringProperty(node, "type")
      if (type) insertAfter(context, "missingEmail", node, type.node, `placeholder: '${emailPlaceholder}',`)
    },
  ),
}
