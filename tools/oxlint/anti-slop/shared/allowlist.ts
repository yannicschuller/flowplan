import type { Context, ESTree } from "@oxlint/plugins"
import { z } from "zod"

import { canonicalPath } from "./canonical-path.ts"

export const allowlistSchema = [
  {
    type: "object" as const,
    properties: {
      allow: {
        type: "object" as const,
        additionalProperties: { type: "integer" as const, minimum: 1 },
      },
    },
    additionalProperties: false,
  },
]

const allowlistOptions = z.tuple([z.object({ allow: z.record(z.string(), z.int().min(1)).optional() })])

export function allowance(context: Context) {
  if (context.options.length === 0) return undefined
  const [options] = allowlistOptions.parse(context.options)
  const filename = canonicalPath(context.physicalFilename)

  return Object.entries(options?.allow ?? {}).find(([path]) => filename === path)
}

export function reportAllowed<Violation extends ESTree.Span>(
  context: Context,
  program: ESTree.Program,
  violations: readonly Violation[],
  messageId: string | ((node: Violation) => string),
) {
  const [path, count] = allowance(context) ?? ["", 0]

  if (violations.length < count) {
    context.report({
      node: program,
      messageId: "stale",
      data: { path, count: String(violations.length) },
    })

    return
  }

  if (violations.length === count) {
    return
  }

  for (const node of violations) {
    context.report({ node, messageId: messageId instanceof Function ? messageId(node) : messageId })
  }
}
