import { defineRule } from "@oxlint/plugins"
import type { ESTree } from "@oxlint/plugins"

import { booleanProperty, isNodeParameter, literalProperty, paramType, stringProperty, typeOption, typeOptions } from "../shared/ast.ts"
import { falsePositiveNodeSensitiveParamNames, nodeSensitiveParamNames } from "../shared/constants.ts"
import { insertAfter, objectRule, removeField, replaceField } from "../shared/rule.ts"
import { indentation, insertionRange, rangeToRemove } from "../shared/source.ts"

function isArrayOfNodeParameters(node: ESTree.TSAsExpression) {
  const array = node.expression
  if (array.type !== "ArrayExpression" || array.elements.length === 0) return false
  return array.elements.every((element) => element?.type === "ObjectExpression" && isNodeParameter(element))
}

function isSensitive(name: string) {
  if (falsePositiveNodeSensitiveParamNames.includes(name)) return false
  return nodeSensitiveParamNames.some((sensitive) => name.toLowerCase().includes(sensitive.toLowerCase()))
}

function noDataExpressionRule(description: string, applies: (node: ESTree.ObjectExpression) => boolean) {
  return objectRule(
    {
      description,
      messages: {
        addNoDataExpression: "Add 'noDataExpression: true' [autofixable]",
        enableNoDataExpression: "Enable 'noDataExpression' [autofixable]",
      },
    },
    (node, context) => {
      if (!isNodeParameter(node) || !applies(node)) return
      const noDataExpression = booleanProperty(node, "noDataExpression")
      if (noDataExpression) {
        if (!noDataExpression.value) replaceField(context, "enableNoDataExpression", noDataExpression, "noDataExpression: true")
        return
      }
      const type = stringProperty(node, "type")
      if (type) insertAfter(context, "addNoDataExpression", node, type.node, "noDataExpression: true,")
    },
  )
}

export const nodeParamMiscRules = {
  "node-param-array-type-assertion": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "Array of node parameters must be typed, not type-asserted." },
      messages: { typeArray: "Use ': INodeProperties[]' [autofixable]" },
    },
    create(context) {
      return {
        TSAsExpression(node) {
          if (!isArrayOfNodeParameters(node)) return
          const declarator = node.parent
          if (declarator.type !== "VariableDeclarator" || declarator.id.type !== "Identifier") return
          const id = declarator.id
          const bracketIndentation = "\t".repeat(Math.max(node.expression.loc.end.column - 1, 0))
          context.report({
            messageId: "typeArray",
            node,
            fix: (fixer) => [fixer.replaceTextRange(rangeToRemove(node.typeAnnotation), bracketIndentation), fixer.insertTextAfterRange(id.range, ": INodeProperties[]")],
          })
        },
      }
    },
  }),

  "node-param-color-type-unused": objectRule(
    { description: "`string`-type color-related node parameter must be `color`-type.", messages: { useColorParam: "Use 'color' for 'type' [autofixable]" } },
    (node, context) => {
      if (!isNodeParameter(node)) return
      const name = stringProperty(node, "name")
      const type = stringProperty(node, "type")
      if (name && type && /colo(u?)r/i.test(name.value) && type.value === "string") replaceField(context, "useColorParam", type, "type: 'color'")
    },
  ),

  "node-param-min-value-wrong-for-limit": objectRule(
    { description: "`minValue` for Limit node parameter must be a positive integer.", messages: { setPositiveMinValue: "Set a positive integer [autofixable]" } },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isLimit(node)) return
      const minValue = typeOption(node, "minValue")
      if (minValue && minValue.value < 1) replaceField(context, "setPositiveMinValue", minValue, "minValue: 1")
    },
  ),

  "node-param-operation-without-no-data-expression": noDataExpressionRule(
    "`noDataExpression` in an Operation node parameter must be present and enabled.",
    paramType.isOperation,
  ),

  "node-param-required-false": objectRule(
    { description: "`required: false` in node parameter must be removed because it is implied.", messages: { remove: "Remove superfluous property [autofixable]" } },
    (node, context) => {
      if (!isNodeParameter(node)) return
      const required = booleanProperty(node, "required")
      if (required?.value === false) removeField(context, "remove", required.node)
    },
  ),

  "node-param-resource-without-no-data-expression": noDataExpressionRule(
    "`noDataExpression` in a Resource node parameter must be present and enabled.",
    paramType.isResource,
  ),

  "node-param-type-options-missing-from-limit": objectRule(
    { description: "`typeOptions` in Limit node parameter must be present.", messages: { addTypeOptions: "Add 'typeOptions' [autofixable]" } },
    (node, context) => {
      if (!isNodeParameter(node) || !paramType.isLimit(node) || typeOptions(node)) return
      const type = stringProperty(node, "type")
      if (!type) return
      const base = indentation(type.node)
      context.report({
        messageId: "addTypeOptions",
        node,
        fix: (fixer) => fixer.insertTextAfterRange(insertionRange(type.node), `\n${base}typeOptions: {\n${base}\tminValue: 1,\n${base}},`),
      })
    },
  ),

  "node-param-type-options-password-missing": objectRule(
    {
      description: `In a sensitive string-type parameter, \`typeOptions.password\` must be set to \`true\` to obscure the input. A node parameter name is sensitive if it contains the strings: ${nodeSensitiveParamNames.map((name) => `\`${name}\``).join(",")}. See exceptions in source.`,
      messages: {
        addPasswordAutofixable: "Add `typeOptions.password` with `true` [autofixable]",
        addPasswordNonAutofixable: "Add `typeOptions.password` with `true` [non-autofixable]",
      },
    },
    (node, context) => {
      const name = stringProperty(node, "name")
      const type = stringProperty(node, "type")
      if (!name || !isSensitive(name.value) || type?.value !== "string") return
      const typed = typeOptions(node)
      if (typed && literalProperty(typed.value, "password") === true) return
      if (typed) {
        context.report({ messageId: "addPasswordNonAutofixable", node: typed.node })
        return
      }
      insertAfter(context, "addPasswordAutofixable", type.node, type.node, "typeOptions: { password: true },")
    },
  ),
}
