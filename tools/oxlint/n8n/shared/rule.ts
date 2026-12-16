import { defineRule } from "@oxlint/plugins"
import type { Context, DiagnosticData, ESTree } from "@oxlint/plugins"

import type { FieldNode } from "./ast.ts"
import { insertionRange, indentation, keyValue, rangeToRemove } from "./source.ts"

export interface RuleSpec {
  description: string
  messages: Record<string, string>
  fixable?: boolean
}

export function objectRule(spec: RuleSpec, check: (node: ESTree.ObjectExpression, context: Context) => void) {
  return defineRule({
    meta: {
      type: "problem",
      docs: { description: spec.description },
      messages: spec.messages,
      fixable: spec.fixable === false ? undefined : "code",
    },
    create(context) {
      return {
        ObjectExpression(node) {
          check(node, context)
        },
      }
    },
  })
}

export function replaceField(context: Context, messageId: string, field: { node: FieldNode } | FieldNode, text: string, data?: DiagnosticData) {
  const node = "node" in field ? field.node : field
  context.report({ messageId, node, data, fix: (fixer) => fixer.replaceText(node, text) })
}

export function replaceValue(context: Context, messageId: string, field: { node: FieldNode }, key: string, value: string, backticked = false) {
  replaceField(context, messageId, field, keyValue(key, value, backticked))
}

export function removeField(context: Context, messageId: string, node: ESTree.Node) {
  context.report({ messageId, node, fix: (fixer) => fixer.removeRange(rangeToRemove(node)) })
}

export function insertAfter(context: Context, messageId: string, reported: ESTree.Node, anchor: FieldNode, line: string) {
  context.report({
    messageId,
    node: reported,
    fix: (fixer) => fixer.insertTextAfterRange(insertionRange(anchor), `\n${indentation(anchor)}${line}`),
  })
}
