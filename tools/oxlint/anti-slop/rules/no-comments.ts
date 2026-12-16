import { defineRule } from "@oxlint/plugins"
import type { ESTree } from "@oxlint/plugins"

import { allowlistSchema, reportAllowed } from "../shared/allowlist.ts"
import { pacedDirective } from "./no-fixed-sleep.ts"

const RULE_NAME = String.raw`[\w@/.-]+`

const directives = [
  new RegExp(String.raw`^oxlint-(?:disable|enable)(?:-next-line|-line)?(?:\s+${RULE_NAME}(?:\s*,\s*${RULE_NAME})*)?$`, "u"),
  /^@ts-(?:expect-error|ignore|nocheck|check)$/u,
  /^\/\s*<reference\s+(?:path|types|lib|no-default-lib)="[^"]*"\s*\/>$/u,
  /^[@#]__PURE__$/u,
  /^@vite-ignore$/u,
  /^@jsxImportSource\s+\S+$/u,
  /^@vitest-environment\s+[\w-]+$/u,
]

function commentText(comment: ESTree.Comment) {
  if (comment.type === "Line") {
    return comment.value.trim()
  }

  return comment.value
    .split("\n")
    .map((line) => line.replace(/^\s*\*+/u, "").trim())
    .filter(Boolean)
    .join(" ")
}

function isLicence(comment: ESTree.Comment) {
  return comment.type === "Block" && (comment.value.startsWith("!") || /@license|@preserve/u.test(comment.value))
}

function isAllowed(comment: ESTree.Comment) {
  if (comment.type === "Shebang" || isLicence(comment)) {
    return true
  }

  if (comment.type === "Line" && pacedDirective.test(comment.value)) {
    return true
  }

  const text = commentText(comment)

  return directives.some((directive) => directive.test(text))
}

export const noCommentsRule = defineRule({
  meta: {
    type: "suggestion",
    schema: allowlistSchema,
    docs: {
      description: "Disallow comments other than tool directives with no prose; make the code self-explanatory instead.",
    },
    messages: {
      comment: "Use descriptive names for this code. Document constraints that the code cannot express in the feature documentation.",
      stale:
        "This file now has {{count}} comments; lower its no-comments baseline entry for {{path}} in oxlint.strict.mjs to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    return {
      "Program:exit"(program) {
        reportAllowed(
          context,
          program,
          context.sourceCode.getAllComments().filter((comment) => !isAllowed(comment)),
          "comment",
        )
      },
    }
  },
})
