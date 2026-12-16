import { defineRule } from "@oxlint/plugins"
import type { ESTree } from "@oxlint/plugins"

import { baselineSchema, reportOverBaseline } from "../shared/baseline.ts"
import { classifyEffect, createEffectTracker } from "../shared/react-effects.ts"

export const noRemovableEffectRule = defineRule({
  meta: {
    type: "problem",
    schema: baselineSchema,
    docs: {
      description: "Disallow React effects whose work belongs in render, an event handler, the data layer or a key remount.",
    },
    messages: {
      unmountOnly:
        "This effect only cleans up on unmount. Cancel the work in the handler that started it, or use a ref callback that returns its cleanup. Drop mounted flags.",
      latestRef: "This effect only copies a value into ref.current. Wrap the callback that reads it in useEffectEvent instead.",
      asyncWork:
        "This effect starts async work (await, .then, fetch, async call). Load data through the feature's data layer or route loader, and start writes from the event handler.",
      navigation:
        "This effect navigates when state changes. Redirect in the route guard, render a redirect element, or navigate in the handler that changed the state.",
      notifyParent:
        "This effect calls a parent callback (on*) after state changes. Call it in the event handler that made the change, or let the parent compute the value.",
      resetOnChange: "This effect resets state when an input changes. Remount the owner with key={input}, or pass the values to the form directly.",
      derivedState: "This effect only sets local state from other values. Compute the value during render, or remount with key to reset it.",
      stale:
        "This file now has {{count}} removable effects; lower its no-removable-effect baseline entry for {{path}} in oxlint.strict.mjs to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const tracker = createEffectTracker(context)
    const calls: ESTree.CallExpression[] = []
    return {
      ImportDeclaration: tracker.recordImport,
      VariableDeclarator: tracker.declarator,
      CallExpression(node) {
        calls.push(node)
      },
      "Program:exit"(program) {
        tracker.finish()
        const violations = calls.flatMap((node) => {
          const effect = tracker.effectFunction(node)
          const messageId = effect && classifyEffect(effect, tracker)
          return messageId ? [{ node, messageId }] : []
        })
        reportOverBaseline(context, program, violations)
      },
    }
  },
})
