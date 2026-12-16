import { defineRule } from "@oxlint/plugins"
import type { Context, ESTree, Fixer } from "@oxlint/plugins"

import { findProperty, isBooleanLiteral, isStringLiteral, objectElements, propertiesOf, stringProperty } from "../shared/ast.ts"
import { packageOf } from "../shared/package.ts"
import { classProperty, className, isCredentialTypeClass, lineIndent, staticString } from "../shared/walk.ts"

const sensitiveName = /password|secret|token|passphrase|apikey|authkey|privatekey|cert/i
const urlName = /(url|validation)$/i

export function isSensitiveName(name: string) {
  return sensitiveName.test(name) && !urlName.test(name)
}

function credentialRule(description: string, messages: Record<string, string>, check: (node: ESTree.Class, context: Context) => void, fixable = false) {
  return defineRule({
    meta: { type: "problem", docs: { description }, messages, fixable: fixable ? "code" : undefined },
    create(context) {
      const visit = (node: ESTree.Class) => {
        if (isCredentialTypeClass(node)) check(node, context)
      }
      return { ClassDeclaration: visit, ClassExpression: visit }
    },
  })
}

function credentialFields(node: ESTree.Class) {
  const value = classProperty(node, "properties")?.value
  return value?.type === "ArrayExpression" ? objectElements(value) : []
}

function passwordOption(field: ESTree.ObjectExpression) {
  const typeOptions = findProperty(field, "typeOptions")
  if (typeOptions?.value.type !== "ObjectExpression") return { typeOptions, password: undefined }
  return { typeOptions, password: findProperty(typeOptions.value, "password") }
}

function isEmptyHiddenPlaceholder(field: ESTree.ObjectExpression, typeOptions: ESTree.ObjectProperty | undefined) {
  return !typeOptions && stringProperty(field, "type")?.value === "hidden" && stringProperty(field, "default")?.value === ""
}

function fieldName(field: ESTree.ObjectExpression) {
  return stringProperty(field, "name")?.value
}

function addPassword(context: Context, field: ESTree.ObjectExpression) {
  const text = context.sourceCode.text
  const { typeOptions, password } = passwordOption(field)
  if (password) return (fixer: Fixer) => fixer.replaceText(password.value, "true")
  if (typeOptions?.value.type === "ObjectExpression") {
    const inner = typeOptions.value
    const last = inner.properties.at(-1)
    return (fixer: Fixer) =>
      last ? fixer.insertTextAfter(last, ", password: true") : fixer.replaceText(inner, "{ password: true }")
  }
  const last = field.properties.at(-1)
  if (!last) return undefined
  const indent = `${lineIndent(text, field.range[0])}\t`
  const comma = /^\s*,/.exec(text.slice(last.range[1]))
  return (fixer: Fixer) =>
    comma
      ? fixer.insertTextAfterRange([last.range[1], last.range[1] + comma[0].length], `\n${indent}typeOptions: { password: true },`)
      : fixer.insertTextAfter(last, `,\n${indent}typeOptions: { password: true }`)
}

const credentialPasswordField = credentialRule(
  "Ensure fields with sensitive names have typeOptions.password = true",
  { missing: "Field '{{name}}' appears to be a sensitive field but is missing 'typeOptions: { password: true }'" },
  (node, context) => {
    for (const field of credentialFields(node)) {
      const name = fieldName(field)
      const { typeOptions, password } = passwordOption(field)
      if (!name || !isSensitiveName(name) || isEmptyHiddenPlaceholder(field, typeOptions)) continue
      if (password && isBooleanLiteral(password.value) && password.value.value) continue
      const fix = addPassword(context, field)
      context.report({ messageId: "missing", node: field, data: { name }, fix })
    }
  },
  true,
)

const credentialUnnecessaryPassword = credentialRule(
  "Disallow typeOptions.password on credential fields that do not hold a secret",
  { unnecessary: "Field '{{name}}' does not appear to be sensitive but uses 'typeOptions: { password: true }'. Remove it unless the field holds a secret" },
  (node, context) => {
    for (const field of credentialFields(node)) {
      const name = fieldName(field)
      const { password } = passwordOption(field)
      if (!name || isSensitiveName(name) || !password || !isBooleanLiteral(password.value) || !password.value.value) continue
      context.report({ messageId: "unnecessary", node: field, data: { name } })
    }
  },
)

function extendsOAuth2(node: ESTree.Class) {
  const value = classProperty(node, "extends")?.value
  if (value?.type !== "ArrayExpression") return false
  return value.elements.some((element) => isStringLiteral(element) && element.value === "oAuth2Api")
}

const credentialTestRequired = credentialRule(
  "Require credentials to define a test or be tested by a node",
  { missing: 'Credential class "{{name}}" must have a test property or be tested by a node via testedBy' },
  (node, context) => {
    if (classProperty(node, "test") || extendsOAuth2(node)) return
    const name = staticString(classProperty(node, "name")?.value)
    if (name && packageOf(context.filename)?.testedCredentials.has(name)) return
    context.report({ messageId: "missing", node, data: { name: className(node) } })
  },
)

const credentialDocumentationUrl = credentialRule(
  "Require credential documentationUrl to be a valid URL",
  { invalid: "documentationUrl '{{value}}' must be a valid URL" },
  (node, context) => {
    const value = classProperty(node, "documentationUrl")?.value
    const url = staticString(value)
    if (value && url !== null && !URL.canParse(url)) context.report({ messageId: "invalid", node: value, data: { value: url } })
  },
)

const credClassFieldIconMissing = credentialRule(
  "Require credential classes to define an icon",
  { missing: "Credential class is missing required `icon` property" },
  (node, context) => {
    if (!classProperty(node, "icon")) context.report({ messageId: "missing", node })
  },
)

function isOAuth2Credential(node: ESTree.Class, name: string | null, displayName: string | null) {
  const superName = node.superClass?.type === "Identifier" ? node.superClass.name : ""
  return [className(node), superName, name ?? "", displayName ?? ""].some((text) => text.includes("OAuth2")) || extendsOAuth2(node)
}

const credClassOAuth2Naming = credentialRule(
  "Require OAuth2 credentials to say OAuth2 in their class name, name and displayName",
  {
    className: "OAuth2 credential class name '{{name}}' must end with 'OAuth2Api'",
    field: "OAuth2 credential `{{field}}` field '{{value}}' must contain 'OAuth2'",
  },
  (node, context) => {
    const nameNode = classProperty(node, "name")?.value
    const displayNode = classProperty(node, "displayName")?.value
    const name = staticString(nameNode)
    const displayName = staticString(displayNode)
    if (!isOAuth2Credential(node, name, displayName)) return
    const id = node.id
    if (id && !id.name.endsWith("OAuth2Api")) {
      const renamed = `${id.name.replace(/(OAuth2)?(Api)?$/, "")}OAuth2Api`
      context.report({ messageId: "className", node: id, data: { name: id.name }, fix: (fixer) => fixer.replaceText(id, renamed) })
    }
    for (const [field, value, valueNode] of [["name", name, nameNode], ["displayName", displayName, displayNode]] as const) {
      if (value === null || !valueNode || /oauth2/i.test(value)) continue
      context.report({ messageId: "field", node: valueNode, data: { field, value } })
    }
  },
  true,
)

function isNodeDescriptionObject(object: ESTree.ObjectExpression) {
  const keys = new Set(propertiesOf(object).map((property) => (property.key.type === "Identifier" ? property.key.name : "")))
  return keys.has("displayName") && keys.has("name") && ["properties", "inputs", "outputs", "version", "group"].some((key) => keys.has(key))
}

function credentialReferenceRule(description: string, message: string) {
  return defineRule({
    meta: { type: "problem", docs: { description }, messages: { unknown: message } },
    create(context) {
      return {
        ObjectExpression(node) {
          if (!isNodeDescriptionObject(node)) return
          const credentials = findProperty(node, "credentials")?.value
          if (credentials?.type !== "ArrayExpression") return
          const info = packageOf(context.filename)
          if (!info?.isN8nPackage) return
          for (const entry of objectElements(credentials)) {
            const reference = stringProperty(entry, "name")
            if (reference && !info.credentialNames.has(reference.value)) context.report({ messageId: "unknown", node: reference.node.value, data: { name: reference.value } })
          }
        },
      }
    },
  })
}

const noCredentialReuse = credentialReferenceRule(
  "Disallow nodes from using credentials that the package does not declare",
  'SECURITY: Node references credential "{{name}}" which is not defined in this package. This creates a security risk as it attempts to reuse credentials from other packages. Nodes can only use credentials from the same package as listed in package.json n8n.credentials field.',
)

const validCredentialReferences = credentialReferenceRule(
  "Require node credential references to name a credential class of the package",
  'Credential "{{name}}" does not exist in this package. Check for typos or ensure the credential class is declared and listed in package.json.',
)

export const communityCredentialRules = {
  "credential-password-field": credentialPasswordField,
  "credential-unnecessary-password": credentialUnnecessaryPassword,
  "credential-test-required": credentialTestRequired,
  "credential-documentation-url": credentialDocumentationUrl,
  "cred-class-field-icon-missing": credClassFieldIconMissing,
  "cred-class-oauth2-naming": credClassOAuth2Naming,
  "no-credential-reuse": noCredentialReuse,
  "valid-credential-references": validCredentialReferences,
}
