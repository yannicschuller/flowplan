import type { ESTree } from "@oxlint/plugins"
import pluralize from "pluralize"

import type { Options } from "../shared/ast.ts"
import {
  arrayProperty,
  collectionOptions,
  description,
  fixedCollectionValues,
  hasStringValue,
  identifierKey,
  isFixedCollectionSection,
  isNodeParameter,
  isObjectProperty,
  isOption,
  isStringLiteral,
  objectElements,
  objectProperty,
  options,
  paramType,
  propertiesOf,
  stringProperty,
} from "../shared/ast.ts"
import { sentenceCase } from "../shared/casing.ts"
import { minItemsToAlphabetize } from "../shared/constants.ts"
import { compareNames, isSortedAs, staticOptionNames } from "../shared/options.ts"
import { objectRule, removeField, replaceField, replaceValue } from "../shared/rule.ts"
import { indentation, insertionRange, keyValue } from "../shared/source.ts"

const spelledOutMinimum = "five"

function declaredOptions(node: ESTree.ObjectExpression): Options | null {
  const found = options(node)
  return found && !found.pointsToIdentifier ? found : null
}

function optionElements(found: Options) {
  return found.node.value.type === "ArrayExpression" ? objectElements(found.node.value) : []
}

function plainStringProperties(element: ESTree.ObjectExpression, key: string) {
  return propertiesOf(element).filter((property) => !property.computed && identifierKey(property) === key && isStringLiteral(property.value))
}

function stringValue(property: ESTree.ObjectProperty) {
  return isStringLiteral(property.value) ? property.value.value : ""
}

function isGetAllOption(element: ESTree.ObjectExpression) {
  return plainStringProperties(element, "value").some((property) => stringValue(property) === "getAll")
}

function isOperationOrAction(node: ESTree.ObjectExpression) {
  return paramType.isOperation(node) || paramType.isAction(node)
}

function hasActionKey(element: ESTree.ObjectExpression) {
  return propertiesOf(element).some((property) => !property.computed && identifierKey(property) === "action")
}

function isAllUppercase(word: string) {
  return word === word.toUpperCase()
}

function isSentenceCase(sentence: string) {
  const relevant = sentence
    .split(" ")
    .filter((word) => !isAllUppercase(word))
    .filter((word) => !word.includes("\\'"))
    .join(" ")
  return relevant === sentenceCase(relevant)
}

function resourceFromDisplayOptions(node: ESTree.ObjectExpression) {
  const displayOptions = objectProperty(node, "displayOptions")
  const show = displayOptions ? objectProperty(displayOptions.value, "show") : null
  const resource = show ? arrayProperty(show.value, "resource") : null
  const [first] = resource?.value.elements ?? []
  return isStringLiteral(first) ? first.value : null
}

function splitIfCamelCased(value: string) {
  return value.split(/(?=[A-Z])/g).map((part) => part.trim().toLowerCase())
}

function indefiniteArticle(word: string) {
  return /^[aeiou]/i.test(word) ? "an" : "a"
}

function actionText(node: ESTree.ObjectExpression, element: ESTree.ObjectExpression) {
  const resourceName = resourceFromDisplayOptions(node)
  const operationName = stringProperty(element, "name")?.value
  if (resourceName && operationName) {
    const parts = splitIfCamelCased(resourceName)
    if (operationName === "Get All") {
      const [first = "", second] = parts
      return `Get all ${second === undefined ? pluralize.plural(first) : `${first} ${pluralize.plural(second)}`}`
    }
    return `${operationName} ${indefiniteArticle(resourceName)} ${parts.join(" ")}`
  }
  return description(element)?.value ?? null
}

function duplicateOption(found: Options, key: string) {
  const seen = new Set<string>()
  for (const element of optionElements(found)) {
    for (const property of plainStringProperties(element, key)) {
      const value = stringValue(property)
      if (seen.has(value)) return element
      seen.add(value)
    }
  }
  return null
}

function isAddressSection(node: ESTree.ObjectExpression) {
  const own = propertiesOf(node).some((property) => identifierKey(property) === "displayName" && isStringLiteral(property.value) && property.value.value.toLowerCase().includes("address"))
  if (own) return true
  const parameter = node.parent?.parent?.parent
  if (node.properties.length === 0 || parameter?.type !== "ObjectExpression") return false
  return stringProperty(parameter, "displayName")?.value.toLowerCase().includes("address") ?? false
}

function unsortedOptionsRule(description: string, applies: (node: ESTree.ObjectExpression) => boolean, messageStart: string) {
  return objectRule(
    { description, messages: { sortItems: `${messageStart} by 'name'. Order: {{ displayOrder }} [autofixable]` }, fixable: false },
    (node, context) => {
      if (!isNodeParameter(node) || !applies(node)) return
      const found = declaredOptions(node)
      if (!found || found.items.length < minItemsToAlphabetize) return
      if (/^\d+$/.test(String(found.items[0]?.value))) return
      const names = staticOptionNames(found.node.value)
      if (!names) return
      const sorted = [...names].sort(compareNames)
      if (!isSortedAs(names, sorted)) context.report({ messageId: "sortItems", node: found.node, data: { displayOrder: sorted.join(" | ") } })
    },
  )
}

export const nodeParamOptionRules = {
  "node-param-collection-type-item-required": objectRule(
    {
      description: "Items in collection-type node parameter must not have a `required` property.",
      messages: { removeRequired: "Remove `required: true` [autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isCollection(node)) return
      const found = collectionOptions(node)
      if (!found || found.items.every((item) => item.required === undefined)) return
      const [first] = found.elements
      if (found.node.value.type !== "ArrayExpression" || !first || found.node.value.elements[0] !== first) return
      const required = propertiesOf(first).filter((property) => identifierKey(property) === "required" && property.value.type === "Literal" && property.value.value === true)
      for (const property of required) removeField(context, "removeRequired", property)
    },
  ),

  "node-param-collection-type-unsorted-items": objectRule(
    {
      description: `Items in collection-type node parameter must be alphabetized by \`name\` if ${spelledOutMinimum} or more than ${spelledOutMinimum}.`,
      messages: { sortItems: "Alphabetize by 'name'. Order: {{ displayOrder }} [non-autofixable]" },
      fixable: false,
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isCollection(node)) return
      const found = collectionOptions(node)
      if (!found || found.items.length < minItemsToAlphabetize) return
      const names = found.items.map((item) => String(item.displayName))
      const sorted = [...names].sort(compareNames)
      if (!isSortedAs(names, sorted)) context.report({ messageId: "sortItems", node: found.node, data: { displayOrder: sorted.join(" | ") } })
    },
  ),

  "node-param-fixed-collection-type-unsorted-items": objectRule(
    {
      description: `Items in a fixed-collection-type node parameter section must be alphabetized by \`displayName\` if ${spelledOutMinimum} or more than ${spelledOutMinimum}, unless the items are address fields.`,
      messages: { sortItems: "Alphabetize by 'displayName'. Order: {{ displayOrder }} [non-autofixable]" },
      fixable: false,
    },
    (node, context) => {
      if (!isFixedCollectionSection(node) || isAddressSection(node)) return
      const found = fixedCollectionValues(node)
      if (!found || found.items.length < minItemsToAlphabetize) return
      const names = found.items.map((item) => String(item.displayName))
      const sorted = [...names].sort((a, b) => a.localeCompare(b))
      if (!isSortedAs(names, sorted)) context.report({ messageId: "sortItems", node: found.node, data: { displayOrder: sorted.join(" | ") } })
    },
  ),

  "node-param-multi-options-type-unsorted-items": unsortedOptionsRule(
    `Items in a multi-options-type node parameter must be alphabetized by \`name\` if ${spelledOutMinimum} or more than ${spelledOutMinimum}.`,
    paramType.isMultiOptions,
    "Alphabetized",
  ),

  "node-param-options-type-unsorted-items": unsortedOptionsRule(
    `Items in options-type node parameter must be alphabetized by \`name\` if ${spelledOutMinimum} or more than ${spelledOutMinimum}.`,
    paramType.isOptions,
    "Alphabetize",
  ),

  "node-param-operation-option-action-miscased": objectRule(
    {
      description: "The property `action` in an option in an Operation node parameter must be sentence-cased.",
      messages: { useSentenceCase: "Change to sentence case [autofixable]" },
    },
    (node, context) => {
      if (!isOperationOrAction(node)) return
      const found = declaredOptions(node)
      if (!found) return
      for (const element of optionElements(found)) {
        const [action] = plainStringProperties(element, "action")
        if (!action || isSentenceCase(stringValue(action))) continue
        replaceField(context, "useSentenceCase", action, keyValue("action", sentenceCase(stringValue(action))))
      }
    },
  ),

  "node-param-operation-option-action-wrong-for-get-many": objectRule(
    {
      description: "The property `action` in a Get Many option in an Operation node parameter must start with `Get many`.",
      messages: { changeToGetMany: "Change to 'Get many {{ resourceName }}' [autofixable]" },
    },
    (node, context) => {
      if (!isOperationOrAction(node)) return
      const found = declaredOptions(node)
      const getAll = found ? optionElements(found).find(isGetAllOption) : undefined
      const [action] = getAll ? plainStringProperties(getAll, "action") : []
      if (!action) return
      const value = stringValue(action)
      const deprecatedStart = "Get all "
      if (!value.startsWith(deprecatedStart)) return
      const [, resourceName = ""] = value.split(deprecatedStart)
      replaceField(context, "changeToGetMany", action, keyValue("action", value.replace(deprecatedStart, "Get many ")), { resourceName })
    },
  ),

  "node-param-operation-option-description-wrong-for-get-many": objectRule(
    {
      description: "The property `description` in a Get Many option in an Operation node parameter must mention `many` instead of `all`.",
      messages: { changeToGetMany: "Change to '{{ newDescription }}' [autofixable]" },
    },
    (node, context) => {
      if (!paramType.isOperation(node)) return
      const found = declaredOptions(node)
      const getAll = found ? optionElements(found).find(isGetAllOption) : undefined
      const [descriptionNode] = getAll ? plainStringProperties(getAll, "description") : []
      if (!descriptionNode) return
      const value = stringValue(descriptionNode)
      if (!value.includes(" all ")) return
      const [start = "", end = ""] = value.split(" all ")
      const newDescription = [start, "many", end].join(" ")
      replaceField(context, "changeToGetMany", descriptionNode, keyValue("description", newDescription), { newDescription })
    },
  ),

  "node-param-operation-option-without-action": objectRule(
    {
      description:
        "An option in an Operation node parameter must have an `action` property. The `action` property may or may not be identical to the `description` property.",
      messages: { addAction: "Add `action: '{{ actionText }}'` [autofixable]" },
    },
    (node, context) => {
      if (!isOperationOrAction(node)) return
      const found = declaredOptions(node)
      if (!found || found.items.every((item) => item.action !== undefined)) return
      for (const element of optionElements(found)) {
        if (hasActionKey(element)) continue
        const text = actionText(node, element)
        const last = element.properties.at(-1)
        if (text === null || !isObjectProperty(last)) continue
        context.report({
          messageId: "addAction",
          node: element,
          data: { actionText: text },
          fix: (fixer) => fixer.insertTextAfterRange(insertionRange(last), `\n${indentation(last)}${keyValue("action", text)},`),
        })
      }
    },
  ),

  "node-param-option-description-identical-to-name": objectRule(
    {
      description: "`description` in option in options-type node parameter must not be identical to `name`.",
      messages: { removeDescription: "Remove omittable description [autofixable]" },
    },
    (node, context) => {
      if (!isOption(node)) return
      const found = description(node)
      const name = stringProperty(node, "name")
      if (!found || !name) return
      if (found.value.replace(/^The\s/g, "").replace(/\.$/, "").toLowerCase() === name.value.toLowerCase()) removeField(context, "removeDescription", found.node)
    },
  ),

  "node-param-option-name-containing-star": objectRule(
    {
      description: "Option `name` in options-type node parameter must not contain `*`. Use `[All]` instead.",
      messages: { replaceWithAll: "Replace with '[All]' [autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isOptions(node)) return
      const found = declaredOptions(node)
      if (!found) return
      for (const element of optionElements(found)) {
        const star = plainStringProperties(element, "name").find((property) => stringValue(property).includes("*"))
        if (star) {
          replaceField(context, "replaceWithAll", star, "name: '[All]'")
          return
        }
      }
    },
  ),

  "node-param-option-name-duplicate": objectRule(
    {
      description: "Option `name` in options-type node parameter must not be a duplicate.",
      messages: { removeDuplicate: "Remove duplicate option [autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isOptions(node)) return
      const found = declaredOptions(node)
      const duplicate = found ? duplicateOption(found, "name") : null
      if (duplicate) removeField(context, "removeDuplicate", duplicate)
    },
  ),

  "node-param-option-name-wrong-for-get-many": objectRule(
    { description: "Option `name` for Get Many node parameter must be `Get Many`", messages: { useGetMany: "Replace with 'Get Many' [autofixable]" } },
    (node, context) => {
      if (!isOption(node) || !hasStringValue(node, "getAll")) return
      const name = stringProperty(node, "name")
      if (name && name.value !== "Get Many") replaceField(context, "useGetMany", name, "name: 'Get Many'")
    },
  ),

  "node-param-option-name-wrong-for-upsert": objectRule(
    {
      description: "Option `name` for Upsert node parameter must be `Create or Update`.",
      messages: { useCreateOrUpdate: "Replace with 'Create or Update' [autofixable]" },
    },
    (node, context) => {
      if (!isOption(node) || !hasStringValue(node, "upsert")) return
      const name = stringProperty(node, "name")
      if (name && name.value !== "Create or Update") replaceField(context, "useCreateOrUpdate", name, "name: 'Create or Update'")
    },
  ),

  "node-param-option-value-duplicate": objectRule(
    {
      description: "Option `value` in options-type node parameter must not be a duplicate.",
      messages: { removeDuplicate: "Remove duplicate option [autofixable]" },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isOptions(node)) return
      const found = declaredOptions(node)
      const duplicate = found ? duplicateOption(found, "value") : null
      if (duplicate) removeField(context, "removeDuplicate", duplicate)
    },
  ),

  "node-param-resource-with-plural-option": objectRule(
    { description: "Option `name` for a Resource node parameter must be singular.", messages: { useSingular: "Use singular [autofixable]" } },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isResource(node)) return
      const found = declaredOptions(node)
      if (!found) return
      const plural = optionElements(found)
        .flatMap((element) => plainStringProperties(element, "name"))
        .find((property) => {
          const value = stringValue(property)
          return pluralize.isPlural(value) && pluralize.singular(value) !== pluralize.plural(value) && value !== "SMS"
        })
      if (!plural || stringValue(plural).toLowerCase().endsWith("data")) return
      replaceValue(context, "useSingular", { node: plural }, "name", pluralize.singular(stringValue(plural)))
    },
  ),
}
