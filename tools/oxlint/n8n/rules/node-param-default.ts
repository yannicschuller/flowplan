import type { ESTree } from "@oxlint/plugins"

import type { DefaultValue, LiteralValue } from "../shared/ast.ts"
import { defaultValue, isNodeParameter, literalProperty, loadOptions, loadOptionsMethod, options, paramType, stringProperty, typeOptions } from "../shared/ast.ts"
import { limitParameter } from "../shared/constants.ts"
import { insertAfter, objectRule, replaceField } from "../shared/rule.ts"

function isText(value: LiteralValue): value is string {
  return typeof value === "string"
}

function isNumber(value: LiteralValue): value is number {
  return typeof value === "number"
}

type DefaultType = "unparseable" | "string" | "number" | "boolean" | "null" | "object" | "array"

function defaultType(found: DefaultValue): DefaultType {
  if (found.kind === "unparseable") return "unparseable"
  if (found.kind === "array") return "array"
  if (found.kind !== "literal") return "object"
  if (found.value === null) return "null"
  if (isText(found.value)) return "string"
  return isNumber(found.value) ? "number" : "boolean"
}

function literalDefault(found: DefaultValue): LiteralValue | undefined {
  return found.kind === "literal" ? found.value : undefined
}

function sourceLiteral(value: LiteralValue) {
  return isText(value) ? `'${value}'` : String(value)
}

function zerothOptionValue(node: ESTree.ObjectExpression) {
  if (!paramType.isOptions(node)) return ""
  const found = options(node)
  if (!found || found.pointsToIdentifier) return ""
  return found.items[0]?.value ?? ""
}

const missingDefaults = new Map([
  ["string", "''"],
  ["number", "0"],
  ["boolean", "false"],
  ["multiOptions", "[]"],
  ["collection", "{}"],
  ["fixedCollection", "{}"],
])

function typedDefault(node: ESTree.ObjectExpression, type: string) {
  if (type === "options") return sourceLiteral(zerothOptionValue(node))
  return missingDefaults.get(type) ?? "''"
}

function isUnderModes(node: ESTree.ObjectExpression) {
  const grandparent = node.parent?.parent
  return grandparent?.type === "Property" && grandparent.key.type === "Identifier" && grandparent.key.name === "modes"
}

function wrongDefaultRule(
  description: string,
  messageId: string,
  message: string,
  applies: (node: ESTree.ObjectExpression) => boolean,
  isWrong: (found: DefaultValue, node: ESTree.ObjectExpression) => boolean,
  replacement: string,
) {
  return objectRule({ description, messages: { [messageId]: message } }, (node, context) => {
    if (!isNodeParameter(node) || !applies(node)) return
    const found = defaultValue(node)
    if (found && isWrong(found, node)) replaceField(context, messageId, found, replacement)
  })
}

function isObjectLike(found: DefaultValue) {
  const type = defaultType(found)
  return type === "object" || type === "array" || type === "null"
}

export const nodeParamDefaultRules = {
  "node-param-default-missing": objectRule(
    {
      description: "`default` must be present in a node parameter, except in node parameters under `modes`.",
      messages: { addDefault: "Add a default [autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node, ["default"]) || isUnderModes(node)) return
      const type = stringProperty(node, "type")
      if (!type || defaultValue(node)) return
      insertAfter(context, "addDefault", node, type.node, `default: ${typedDefault(node, type.value)},`)
    },
  ),

  "node-param-default-wrong-for-boolean": wrongDefaultRule(
    "`default` for boolean-type node parameter must be a boolean.",
    "setBooleanDefault",
    "Set a boolean default [autofixable]",
    paramType.isBoolean,
    (found) => defaultType(found) !== "boolean",
    "default: false",
  ),

  "node-param-default-wrong-for-collection": wrongDefaultRule(
    "`default` for collection-type node parameter must be an object.",
    "setObjectDefault",
    "Set an object default [autofixable]",
    paramType.isCollection,
    (found) => !isObjectLike(found),
    "default: {}",
  ),

  "node-param-default-wrong-for-fixed-collection": wrongDefaultRule(
    "`default` for fixed-collection-type node parameter must be an object.",
    "setObjectDefault",
    "Set an object default [autofixable]",
    paramType.isFixedCollection,
    (found) => !isObjectLike(found),
    "default: {}",
  ),

  "node-param-default-wrong-for-limit": wrongDefaultRule(
    `\`default\` for a Limit node parameter must be \`${limitParameter.defaultValue}\`.`,
    "setLimitDefault",
    `Set ${limitParameter.defaultValue} as default [autofixable]`,
    paramType.isLimit,
    (found) => literalDefault(found) !== limitParameter.defaultValue,
    `default: ${limitParameter.defaultValue}`,
  ),

  "node-param-default-wrong-for-multi-options": wrongDefaultRule(
    "`default` for a multi-options-type node parameter must be an array.",
    "setArrayDefault",
    "Set an array as default [autofixable]",
    paramType.isMultiOptions,
    (found) => defaultType(found) !== "array",
    "default: []",
  ),

  "node-param-default-wrong-for-number": wrongDefaultRule(
    "`default` for a number-type node parameter must be a number, except for a number-type ID parameter.",
    "setNumberDefault",
    "Set a number default [autofixable]",
    paramType.isNumber,
    (found) => {
      const type = defaultType(found)
      if (type === "object" || type === "array") return true
      const value = literalDefault(found)
      return Boolean(value) && type !== "number"
    },
    "default: 0",
  ),

  "node-param-default-wrong-for-options": objectRule(
    {
      description: "`default` for an options-type node parameter must be one of the options.",
      messages: {
        chooseOption: "Set one of {{ eligibleOptions }} as default [autofixable]",
        setEmptyString: "Set an empty string as default [autofixable]",
      },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isOptions(node)) return
      const found = defaultValue(node)
      if (!found || loadOptionsMethod(node) || loadOptions(node) || found.kind === "unparseable") return
      const value = literalDefault(found)
      const isLiteral = found.kind === "literal"
      const declared = options(node)
      if (!declared) {
        if (!isLiteral || value !== "") replaceField(context, "setEmptyString", found, "default: ''")
        return
      }
      if (declared.pointsToIdentifier || declared.pointsToMemberExpression) return
      const eligible = declared.items.map((option) => option.value)
      if (isLiteral && eligible.includes(value)) return
      const [zeroth] = eligible
      const data = { eligibleOptions: eligible.join(" or ") }
      if (zeroth === undefined) {
        context.report({ messageId: "chooseOption", node: found.node, data })
        return
      }
      replaceField(context, "chooseOption", found, `default: ${sourceLiteral(zeroth)}`, data)
    },
  ),

  "node-param-default-wrong-for-simplify": wrongDefaultRule(
    "`default` for a Simplify node parameter must be `true`.",
    "setTrueDefault",
    "Set 'true' as default [autofixable]",
    paramType.isSimplify,
    (found) => literalDefault(found) === false,
    "default: true",
  ),

  "node-param-default-wrong-for-string": wrongDefaultRule(
    "`default` for a string-type node parameter must be a string, unless `typeOptions.multipleValues` is set to `true`.",
    "setStringDefault",
    "Set a string default [autofixable]",
    paramType.isString,
    (found, node) => {
      const type = defaultType(found)
      if (type === "unparseable") return false
      const typed = typeOptions(node)
      if (typed && Boolean(literalProperty(typed.value, "multipleValues")) && type === "array") return false
      return type !== "string"
    },
    "default: ''",
  ),
}
