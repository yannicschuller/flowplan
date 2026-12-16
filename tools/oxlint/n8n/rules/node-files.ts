import { defineRule } from "@oxlint/plugins"
import pluralize from "pluralize"

import { isNodeClassDescription, isNodeParameter, stringProperty } from "../shared/ast.ts"
import { pascalCase } from "../shared/casing.ts"
import { resourceDescriptionSuffix } from "../shared/constants.ts"
import { fileName, topOfFile } from "../shared/source.ts"

const pluralExceptions = ["Media", "Sms", "Mms", "Software", "Sm", "Mail"]

function isPluralException(resourceName: string) {
  return resourceName === pascalCase(resourceName) || pluralExceptions.includes(resourceName)
}

export const nodeFileRules = {
  "node-dirname-against-convention": defineRule({
    meta: {
      type: "problem",
      docs: {
        description:
          "Node dirname must match node filename, excluding the filename suffix. Example: `Test` node dirname matches `Test` section of `Test.node.ts` node filename.",
      },
      messages: { renameDir: "Rename node dir to {{ expected }} [non-autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration() {
          const path = context.filename.replaceAll("\\", "/")
          if (!path.endsWith(".node.ts")) return
          const [file = "", parentDir = ""] = path
            .split("/")
            .reverse()
            .map((segment) => segment.replace("trigger", ""))
          const expected = file.replace(".node.ts", "")
          if (!expected.toLowerCase().includes(parentDir.toLowerCase())) {
            context.report({ messageId: "renameDir", loc: topOfFile, data: { expected } })
          }
        },
      }
    },
  }),

  "node-filename-against-convention": defineRule({
    meta: {
      type: "problem",
      docs: {
        description:
          "`name` in node class description must match the node filename without the `.node.ts` suffix. Example: If `description.name` is `Test`, then filename must be `Test.node.ts`. Version suffix in filename (e.g. `-V2`) is disregarded.",
      },
      messages: { renameFile: "Rename file to {{ expected }} [non-autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeClassDescription(node)) return
          const name = stringProperty(node, "name")
          if (!name) return
          const actual = fileName(context.filename).replace(/V\d+\.node\.ts$/, ".node.ts")
          const expected = `${name.value.charAt(0).toUpperCase()}${name.value.slice(1)}.node.ts`
          if (actual !== expected) context.report({ messageId: "renameFile", loc: topOfFile, data: { expected } })
        },
      }
    },
  }),

  "node-resource-description-filename-against-convention": defineRule({
    meta: {
      type: "problem",
      docs: { description: "Resource description file must use singular form. Example: `UserDescription.ts`, not `UsersDescription.ts`." },
      messages: { renameFile: "Rename file to {{ expected }} [non-autofixable]" },
    },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeParameter(node)) return
          const parts = fileName(context.filename).split(resourceDescriptionSuffix)
          if (parts.length !== 2) return
          const [resourceName] = parts
          if (!resourceName || !pluralize.isPlural(resourceName) || isPluralException(resourceName)) return
          context.report({ messageId: "renameFile", loc: topOfFile, data: { expected: pluralize.singular(resourceName) + resourceDescriptionSuffix } })
        },
      }
    },
  }),
}
