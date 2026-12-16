import { defineRule } from "@oxlint/plugins"
import type { ESTree } from "@oxlint/plugins"

import { classField, classFieldNode, isCredentialClass, stringElements } from "../shared/ast.ts"
import { titleCase } from "../shared/casing.ts"
import { credentialsExemptedFromApiSuffix } from "../shared/constants.ts"
import { addApiSuffix, fileName, indentation, insertionRange, isCredentialFile, topOfFile } from "../shared/source.ts"

const displayNameExceptions = ["n8n API", "E-goi API"]

function isExemptedFromApiSuffix(path: string) {
  return credentialsExemptedFromApiSuffix.some((credential) => path.includes(credential))
}

function extendsValue(body: ESTree.ClassBody) {
  const field = classFieldNode(body, "extends")
  return field?.value?.type === "ArrayExpression" ? stringElements(field.value) : null
}

function assertionRange(typeName: ESTree.Node): [number, number] {
  return [typeName.range[0] - 4, typeName.range[1]]
}

function isTypedArrayOf(node: ESTree.PropertyDefinition, typeName: string) {
  const annotation = node.typeAnnotation?.typeAnnotation
  if (annotation?.type !== "TSArrayType") return false
  const element = annotation.elementType
  return element.type === "TSTypeReference" && element.typeName.type === "Identifier" && element.typeName.name === typeName
}

function isTypedAs(node: ESTree.PropertyDefinition, typeName: string) {
  const annotation = node.typeAnnotation?.typeAnnotation
  return annotation?.type === "TSTypeReference" && annotation.typeName.type === "Identifier" && annotation.typeName.name === typeName
}

function namedReference(node: ESTree.TSType, name: string): node is ESTree.TSTypeReference {
  return node.type === "TSTypeReference" && node.typeName.type === "Identifier" && node.typeName.name === name
}

export const credentialClassRules = {
  "cred-class-field-authenticate-type-assertion": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "In a credential class, the field `authenticate` must be typed `IAuthenticateGeneric`" },
      messages: {
        removeAssertionAndType: "Remove assertion and type field `authenticate` with `IAuthenticateGeneric` [autofixable]",
        removeAssertion: "Remove assertion [autofixable]",
      },
    },
    create(context) {
      return {
        TSAsExpression(node) {
          if (!isCredentialFile(context.filename)) return
          if (!namedReference(node.typeAnnotation, "IAuthenticateGeneric")) return
          const field = node.parent
          if (field.type !== "PropertyDefinition" || field.key.type !== "Identifier" || field.key.name !== "authenticate") return
          const removal = assertionRange(node.typeAnnotation.typeName)
          if (isTypedAs(field, "IAuthenticateGeneric")) {
            context.report({ messageId: "removeAssertion", node, fix: (fixer) => fixer.removeRange(removal) })
            return
          }
          const key = field.key
          context.report({
            messageId: "removeAssertionAndType",
            node,
            fix: (fixer) => [fixer.removeRange(removal), fixer.insertTextAfterRange(key.range, ": IAuthenticateGeneric")],
          })
        },
      }
    },
  }),

  "cred-class-field-display-name-miscased": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`displayName` field in credential class must be title cased, except for `n8n API` and `E-goi API`" },
      messages: { useTitleCase: "Change to title case [autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node)) return
          const displayName = classField(node.body, "displayName")
          if (!displayName || displayNameExceptions.includes(displayName.value)) return
          const fixed = titleCase(displayName.value)
          if (displayName.value === fixed) return
          context.report({ messageId: "useTitleCase", node: displayName.node, fix: (fixer) => fixer.replaceText(displayName.node, `displayName = '${fixed}';`) })
        },
      }
    },
  }),

  "cred-class-field-display-name-missing-api": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`displayName` field in credential class must be end with `API`." },
      messages: { fixSuffix: "Append 'API' [autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node) || isExemptedFromApiSuffix(context.filename)) return
          const displayName = classField(node.body, "displayName")
          if (!displayName || displayName.value.endsWith(" API")) return
          const fixed = addApiSuffix(displayName.value, true)
          context.report({ messageId: "fixSuffix", node: displayName.node, fix: (fixer) => fixer.replaceText(displayName.node, `displayName = '${fixed}';`) })
        },
      }
    },
  }),

  "cred-class-field-display-name-missing-oauth2": defineRule({
    meta: {
      type: "problem",
      docs: { description: "`displayName` field in credential class must mention `OAuth2` if the credential is OAuth2." },
      messages: { addOAuth2: "Add 'OAuth2' [non-autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node)) return
          const extended = extendsValue(node.body)
          const displayName = classField(node.body, "displayName")
          if (!extended || !displayName) return
          if (extended.includes("oAuth2Api") && !displayName.value.endsWith("OAuth2 API")) context.report({ messageId: "addOAuth2", node: displayName.node })
        },
      }
    },
  }),

  "cred-class-field-documentation-url-missing": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`documentationUrl` field in credential class must be present." },
      messages: { addDocumentationUrl: "Add `documentationUrl` [autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node) || classField(node.body, "documentationUrl")) return
          const displayName = classField(node.body, "displayName")
          const name = classField(node.body, "name")
          if (!displayName || !name) return
          const fixed = name.value.replace(/(OAuth2)?Api/g, "")
          context.report({
            messageId: "addDocumentationUrl",
            node: node.body,
            fix: (fixer) => fixer.insertTextAfterRange(insertionRange(displayName.node), `\n${indentation(displayName.node)}documentationUrl = '${fixed}';`),
          })
        },
      }
    },
  }),

  "cred-class-field-documentation-url-not-http-url": defineRule({
    meta: {
      type: "problem",
      docs: { description: "`documentationUrl` field in credential class must be an HTTP URL. Only applicable to community credentials." },
      messages: { useHttpUrl: "Use an HTTP URL, e.g. `https://example.com/docs/auth` [non-autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node)) return
          const documentationUrl = classField(node.body, "documentationUrl")
          if (!documentationUrl) return
          const url = URL.parse(documentationUrl.value)
          if (url?.protocol === "http:" || url?.protocol === "https:") return
          context.report({ messageId: "useHttpUrl", node: documentationUrl.node })
        },
      }
    },
  }),

  "cred-class-field-name-missing-oauth2": defineRule({
    meta: {
      type: "problem",
      docs: { description: "`name` field in credential class must mention `OAuth2` if the credential is OAuth2." },
      messages: { addOAuth2: "Insert 'OAuth2' [non-autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node)) return
          const extended = extendsValue(node.body)
          const name = classField(node.body, "name")
          if (!extended || !name) return
          if (extended.includes("oAuth2Api") && !name.value.endsWith("OAuth2Api")) context.report({ messageId: "addOAuth2", node: name.node })
        },
      }
    },
  }),

  "cred-class-field-name-unsuffixed": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`name` field in credential class must be suffixed with `-Api`." },
      messages: { fixSuffix: "Suffix with '-Api' [autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node) || isExemptedFromApiSuffix(context.filename)) return
          const name = classField(node.body, "name")
          if (!name || name.value.endsWith("Api")) return
          const fixed = addApiSuffix(name.value)
          context.report({ messageId: "fixSuffix", node: name.node, fix: (fixer) => fixer.replaceText(name.node, `name = '${fixed}';`) })
        },
      }
    },
  }),

  "cred-class-field-name-uppercase-first-char": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "First char in `name` in credential class must be lowercase." },
      messages: { uppercaseFirstChar: "Change first char to lowercase [autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node)) return
          const name = classField(node.body, "name")
          if (!name || !/[A-Z]/.test(name.value.charAt(0))) return
          const fixed = name.value.charAt(0).toLowerCase() + name.value.slice(1)
          context.report({ messageId: "uppercaseFirstChar", node: name.node, fix: (fixer) => fixer.replaceText(name.node, `name = '${fixed}';`) })
        },
      }
    },
  }),

  "cred-class-field-placeholder-url-missing-eg": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "`placeholder` for a URL in credential class must be prepended with `e.g.`." },
      messages: { prependEg: "Prepend 'e.g.' [autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node)) return
          const placeholder = classField(node.body, "placeholder")
          if (!placeholder?.value.startsWith("http")) return
          context.report({
            messageId: "prependEg",
            node: placeholder.node,
            fix: (fixer) => fixer.replaceText(placeholder.node, `placeholder = 'e.g. ${placeholder.value}';`),
          })
        },
      }
    },
  }),

  "cred-class-field-properties-assertion": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "In a credential class, the field `properties` must be typed `INodeProperties` and individual properties must have no assertions." },
      messages: {
        removeAssertionAndType: "Remove assertion and type field 'properties' with 'INodeProperties[]' [autofixable]",
        removeAssertion: "Remove assertion [autofixable]",
      },
    },
    create(context) {
      return {
        TSAsExpression(node) {
          if (!isCredentialFile(context.filename) || !namedReference(node.typeAnnotation, "NodePropertyTypes")) return
          const property = node.parent
          if (property.type !== "Property" || property.key.type !== "Identifier" || property.key.name !== "type") return
          const field = property.parent.parent?.parent
          if (field?.type !== "PropertyDefinition" || field.key.type !== "Identifier" || field.key.name !== "properties") return
          const removal = assertionRange(node.typeAnnotation.typeName)
          if (isTypedArrayOf(field, "INodeProperties")) {
            context.report({ messageId: "removeAssertion", node, fix: (fixer) => fixer.removeRange(removal) })
            return
          }
          const key = field.key
          context.report({
            messageId: "removeAssertionAndType",
            node,
            fix: (fixer) => [fixer.removeRange(removal), fixer.insertTextAfterRange(key.range, ": INodeProperties[]")],
          })
        },
      }
    },
  }),

  "cred-class-name-missing-oauth2-suffix": defineRule({
    meta: {
      type: "problem",
      docs: { description: "Credential class name must mention `OAuth2` if the credential is OAuth2." },
      messages: { addOAuth2: "Insert 'OAuth2' [non-autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node) || !node.id) return
          const extended = extendsValue(node.body)
          if (extended?.includes("oAuth2Api") && !node.id.name.endsWith("OAuth2Api")) context.report({ messageId: "addOAuth2", node: node.id })
        },
      }
    },
  }),

  "cred-class-name-unsuffixed": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "Credential class name must be suffixed with `-Api`." },
      messages: { fixSuffix: "Suffix with '-Api' [autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node) || isExemptedFromApiSuffix(context.filename) || !node.id) return
          const id = node.id
          if (id.name.endsWith("Api")) return
          context.report({ messageId: "fixSuffix", node: id, fix: (fixer) => fixer.replaceText(id, addApiSuffix(id.name)) })
        },
      }
    },
  }),

  "cred-filename-against-convention": defineRule({
    meta: {
      type: "problem",
      docs: {
        description:
          "Credentials filename must match credentials class name, excluding the filename suffix. Example: `TestApi.credentials.ts` matches `TestApi` in `class TestApi implements ICredentialType`.",
      },
      messages: { renameFile: "Rename file to {{ expected }} [non-autofixable]" },
    },
    create(context) {
      return {
        ClassDeclaration(node) {
          if (!isCredentialClass(node) || !node.id) return
          const expected = `${node.id.name}.credentials.ts`
          if (fileName(context.filename) !== expected) context.report({ messageId: "renameFile", loc: topOfFile, data: { expected } })
        },
      }
    },
  }),
}
