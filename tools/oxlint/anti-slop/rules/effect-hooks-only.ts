import { defineRule } from "@oxlint/plugins"
import type { ESTree } from "@oxlint/plugins"

import { baselineSchema, reportOverBaseline } from "../shared/baseline.ts"
import {
  classifyEffect,
  createEffectTracker,
  hasCleanup,
  isRawEffectName,
  staticKeyName,
  touchesRefOrDom,
  unwrapType,
  type Identifier,
} from "../shared/react-effects.ts"

type Violation = { node: ESTree.Node; messageId: string }

function exportedName(node: ESTree.ModuleExportName) {
  return node.type === "Identifier" ? node.name : String(node.value)
}

function outermost(node: ESTree.Node) {
  let current = node
  while (current.parent && unwrapType(current.parent) !== current.parent && "expression" in current.parent && current.parent.expression === current)
    current = current.parent
  return current
}

function isCallee(node: ESTree.Node) {
  const outer = outermost(node)
  return outer.parent?.type === "CallExpression" && outer.parent.callee === outer
}

function isTypeQuery(node: ESTree.Node) {
  return node.parent?.type === "TSTypeQuery" || node.parent?.type === "TSQualifiedName"
}

function isNamespaceUse(node: ESTree.Node): boolean {
  const outer = outermost(node)
  const parent = outer.parent
  if (parent?.type === "MemberExpression" && parent.object === outer) {
    return staticKeyName(parent.property, parent.computed) !== "default" || isNamespaceUse(parent)
  }
  if (parent?.type === "JSXMemberExpression" && parent.object === outer) return true
  return parent?.type === "VariableDeclarator" && parent.init === outer
}

function isStateHook(hook: string) {
  return hook === "useState" || hook === "useReducer"
}

function referenceMessage(hook: string) {
  return isRawEffectName(hook) ? "rawReference" : "aliasedHook"
}

export const effectHooksOnlyRule = defineRule({
  meta: {
    type: "problem",
    schema: baselineSchema,
    docs: {
      description: "Encapsulate React effects in named hooks.",
    },
    messages: {
      rawEffect: "Use a named hook for this subscription or synchronization, or move the work into an event handler.",
      rawReference: "Use a named hook for this behavior. Avoid aliasing, passing or re-exporting raw React effect hooks.",
      aliasedHook: "Import useSubscription and useLayoutSync by name and call them directly so exhaustive-deps can check the callback.",
      inlineCallback:
        "Pass useSubscription and useLayoutSync an inline arrow or function so the effect rules can check it; a callback defined elsewhere hides its body.",
      noCleanup:
        "useSubscription must return the cleanup of a real subscription. This callback has no cleanup (or only `() => undefined`), so it is an effect under another name: move the work to render, a handler or the data layer.",
      layoutSyncScope:
        "useLayoutSync is for DOM or ref work before paint, so its inline callback must itself touch a ref's `.current`, `document` or `window`. Writes to stores, parent callbacks and other work belong in an event handler, the data layer or useSubscription.",
      stale:
        "This file now has {{count}} effect-hooks-only violations; lower its baseline entry for {{path}} in oxlint.strict.mjs to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const tracker = createEffectTracker(context)
    const calls: ESTree.CallExpression[] = []
    const identifiers: Identifier[] = []
    const members: ESTree.MemberExpression[] = []
    const references: Violation[] = []
    const reference = (node: ESTree.Node) => references.push({ node, messageId: "rawReference" })
    return {
      ImportDeclaration: tracker.recordImport,
      VariableDeclarator: tracker.declarator,
      ExportNamedDeclaration(node) {
        const module = tracker.moduleOf(node.source?.value)
        if (module === undefined || node.exportKind === "type") return
        for (const specifier of node.specifiers) {
          if (specifier.exportKind === "type") continue
          const local = exportedName(specifier.local)
          if (module === "react" && (isRawEffectName(local) || local === "default")) reference(specifier)
          if (module === "effects" && (local === "useSubscription" || local === "useLayoutSync" || local === "default")) {
            references.push({ node: specifier, messageId: "aliasedHook" })
          }
        }
      },
      ExportAllDeclaration(node) {
        const module = tracker.moduleOf(node.source.value)
        if (module !== undefined && node.exportKind !== "type")
          references.push({ node, messageId: module === "react" ? "rawReference" : "aliasedHook" })
      },
      Identifier(node) {
        identifiers.push(node)
      },
      MemberExpression(node) {
        members.push(node)
      },
      CallExpression(node) {
        calls.push(node)
      },
      "Program:exit"(program) {
        tracker.finish()
        for (const node of identifiers) {
          const binding = tracker.readBinding(node)
          if (binding === undefined || isTypeQuery(node)) continue
          if (binding.kind === "hook") {
            if (!isCallee(node) && !isStateHook(binding.name)) references.push({ node, messageId: referenceMessage(binding.name) })
          } else if (!isNamespaceUse(node)) {
            references.push({ node, messageId: binding.kind === "react" ? "rawReference" : "aliasedHook" })
          }
        }
        for (const node of members) {
          if (isCallee(node)) continue
          const hook = tracker.hookName(node)
          if (hook !== undefined && !isStateHook(hook)) references.push({ node, messageId: referenceMessage(hook) })
        }
        const violations = calls.flatMap((node): Violation[] => {
          const hook = tracker.hookName(node.callee)
          if (hook === undefined || isStateHook(hook)) return []
          const effect = tracker.effectFunction(node)
          if (hook === "useLayoutSync" || hook === "useSubscription") {
            if (unwrapType(node.callee)?.type === "MemberExpression") references.push({ node: node.callee, messageId: "aliasedHook" })
            if (effect === undefined) return [{ node, messageId: "inlineCallback" }]
            if (hook === "useLayoutSync") return touchesRefOrDom(effect, tracker) ? [] : [{ node, messageId: "layoutSyncScope" }]
            if (classifyEffect(effect, tracker)) return []
            return hasCleanup(effect) ? [] : [{ node, messageId: "noCleanup" }]
          }
          if (effect && classifyEffect(effect, tracker)) return []
          return [{ node, messageId: "rawEffect" }]
        })
        const reported = new Set<number>()
        for (const violation of [...references, ...tracker.aliases]) {
          if (reported.has(violation.node.start)) continue
          reported.add(violation.node.start)
          context.report(violation)
        }
        reportOverBaseline(context, program, violations)
      },
    }
  },
})
