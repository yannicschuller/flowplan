import { defineRule } from "@oxlint/plugins"
import type { ESTree } from "@oxlint/plugins"

import {
  arrayProperty,
  description,
  identifierKey,
  isNodeClassDescription,
  numberProperty,
  objectElements,
  objectProperty,
  propertiesOf,
  stringProperty,
} from "../shared/ast.ts"
import { camelCase } from "../shared/casing.ts"
import { nodeClassDescriptionSubtitle, nodesExemptedFromCredentialApiSuffix, svgIconSources } from "../shared/constants.ts"
import { addApiSuffix, insertionRange, indentation, isNodeFile, isTriggerNodeFile, keyValue, rangeToRemove } from "../shared/source.ts"

function unsuffixedCredentialName(credentials: ESTree.ArrayExpression) {
  for (const credential of objectElements(credentials)) {
    const name = stringProperty(credential, "name")
    if (name && !name.value.endsWith("Api")) return name
  }
  return null
}

function allDisplayNames(object: ESTree.ObjectExpression) {
  const properties = arrayProperty(object, "properties")
  if (!properties) return null
  const names = objectElements(properties.value).flatMap((element) => {
    const displayName = stringProperty(element, "displayName")
    return displayName ? [displayName.value] : []
  })
  return names.length > 0 ? names : null
}

export const nodeClassDescriptionRules = {
  "node-class-description-credentials-name-unsuffixed": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`name` under `credentials` in node class description must be suffixed with `-Api`." },
      messages: { fixSuffix: "Suffix with `-Api` [autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node)) return
          if (nodesExemptedFromCredentialApiSuffix.some((exempted) => context.filename.includes(exempted))) return
          const credentials = arrayProperty(node, "credentials")
          if (!credentials) return
          const unsuffixed = unsuffixedCredentialName(credentials.value)
          if (!unsuffixed) return
          context.report({
            messageId: "fixSuffix",
            node: unsuffixed.node,
            fix: (fixer) => fixer.replaceText(unsuffixed.node, keyValue("name", addApiSuffix(unsuffixed.value))),
          })
        },
      }
    },
  }),

  "node-class-description-display-name-unsuffixed-trigger-node": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`displayName` in node class description for trigger node must be suffixed with `-Trigger`." },
      messages: { fixInputs: "Suffix with '-Trigger' [autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isTriggerNodeFile(context.filename) || !isNodeClassDescription(node)) return
          const displayName = stringProperty(node, "displayName")
          if (!displayName || displayName.value.replace(/\s*\(Beta\)$/, "").endsWith("Trigger")) return
          context.report({
            messageId: "fixInputs",
            node: displayName.node,
            fix: (fixer) => fixer.replaceText(displayName.node, keyValue("displayName", `${displayName.value} Trigger`)),
          })
        },
      }
    },
  }),

  "node-class-description-empty-string": defineRule({
    meta: {
      type: "problem",
      docs: { description: "`description` in node class description must be filled out." },
      messages: { fillOutDescription: "Fill out description [non-autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node)) return
          const found = description(node)
          if (found?.value === "") context.report({ messageId: "fillOutDescription", node: found.node })
        },
      }
    },
  }),

  "node-class-description-icon-not-svg": defineRule({
    meta: {
      type: "problem",
      docs: { description: "`icon` in node class description should be an SVG icon." },
      messages: { useSvg: `Try to use an SVG icon. Icon sources: ${svgIconSources.join(" | ")} [non-autofixable]` },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node)) return
          const icon = stringProperty(node, "icon")
          if (!icon || icon.value.startsWith("fa:") || icon.value.endsWith(".svg")) return
          context.report({ messageId: "useSvg", node: icon.node })
        },
      }
    },
  }),

  "node-class-description-inputs-wrong-trigger-node": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "The number of `inputs` in node class description for trigger node should be zero." },
      messages: { fixInputs: "Replace with '[]' [autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isTriggerNodeFile(context.filename) || !isNodeClassDescription(node)) return
          const inputs = arrayProperty(node, "inputs")
          if (!inputs) return
          const restored = inputs.value.elements.filter((element) => element?.type === "Literal" && Boolean(element.value))
          if (restored.length === 0) return
          context.report({ messageId: "fixInputs", node: inputs.node, fix: (fixer) => fixer.replaceText(inputs.node, "inputs: []") })
        },
      }
    },
  }),

  "node-class-description-missing-subtitle": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`subtitle` in node class description must be present." },
      messages: { addSubtitle: `Add subtitle: '${nodeClassDescriptionSubtitle}' [autofixable]` },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node)) return
          const displayNames = allDisplayNames(node)
          if (!displayNames || !displayNames.every((name) => name === "Resource" || name === "Operation")) return
          if (stringProperty(node, "subtitle")) return
          const version = numberProperty(node, "version") ?? numberProperty(node, "defaultVersion")
          if (!version) return
          context.report({
            messageId: "addSubtitle",
            node,
            fix: (fixer) =>
              fixer.insertTextAfterRange(insertionRange(version.node), `\n${indentation(version.node)}subtitle: '${nodeClassDescriptionSubtitle}',`),
          })
        },
      }
    },
  }),

  "node-class-description-name-miscased": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`name` in node class description must be camel cased." },
      messages: { useCamelCase: "Change to camel case [autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node) || !isNodeFile(context.filename)) return
          const name = stringProperty(node, "name")
          if (!name) return
          const camelCased = camelCase(name.value)
          if (name.value === camelCased) return
          context.report({ messageId: "useCamelCase", node: name.node, fix: (fixer) => fixer.replaceText(name.node, keyValue("name", camelCased)) })
        },
      }
    },
  }),

  "node-class-description-name-unsuffixed-trigger-node": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`name` in node class description for trigger node must be suffixed with `-Trigger`." },
      messages: { fixInputs: "Suffix with '-Trigger' [autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node) || !isTriggerNodeFile(context.filename)) return
          const name = stringProperty(node, "name")
          if (!name || name.value.endsWith("Trigger")) return
          context.report({ messageId: "fixInputs", node: name.node, fix: (fixer) => fixer.replaceText(name.node, keyValue("name", `${name.value}Trigger`)) })
        },
      }
    },
  }),

  "node-class-description-non-core-color-present": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: {
        description:
          "`color` in node class description is deprecated and must not be present, except for nodes whose icon is a Font Awesome icon - usually core nodes.",
      },
      messages: { removeColor: "Remove `color` property [autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node)) return
          if (stringProperty(node, "icon")?.value.startsWith("fa:")) return
          const defaults = objectProperty(node, "defaults")
          if (!defaults) return
          const color = propertiesOf(defaults.value).find((property) => identifierKey(property) === "color")
          if (!color) return
          context.report({ messageId: "removeColor", node: color, fix: (fixer) => fixer.removeRange(rangeToRemove(color)) })
        },
      }
    },
  }),
}
