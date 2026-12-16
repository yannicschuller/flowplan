import type { ESTree } from "@oxlint/plugins"

export type LiteralValue = string | number | boolean | null

export type FieldNode = ESTree.ObjectProperty | ESTree.PropertyDefinition

export interface Found<Value, Field extends FieldNode = ESTree.ObjectProperty> {
  node: Field
  value: Value
}

export interface Description extends Found<string> {
  unneededBackticks: boolean
}

export type DefaultValue =
  | { kind: "unparseable"; node: ESTree.ObjectProperty }
  | { kind: "literal"; node: ESTree.ObjectProperty; value: LiteralValue }
  | { kind: "object"; node: ESTree.ObjectProperty }
  | { kind: "array"; node: ESTree.ObjectProperty }
  | { kind: "other"; node: ESTree.ObjectProperty }

export interface RestoredOption {
  node: ESTree.ObjectExpression
  name: LiteralValue | undefined
  value: LiteralValue | undefined
  description: LiteralValue | undefined
  action: LiteralValue | undefined
  displayName: LiteralValue | undefined
  required: LiteralValue | undefined
}

export interface Options {
  node: ESTree.ObjectProperty
  items: RestoredOption[]
  pointsToIdentifier: boolean
  pointsToMemberExpression: boolean
  elements: ESTree.ObjectExpression[]
}

export function isStringLiteral(node: ESTree.Node | null | undefined): node is ESTree.StringLiteral {
  return node?.type === "Literal" && typeof node.value === "string"
}

export function isNumberLiteral(node: ESTree.Node | null | undefined): node is ESTree.NumericLiteral {
  return node?.type === "Literal" && typeof node.value === "number"
}

export function isBooleanLiteral(node: ESTree.Node | null | undefined): node is ESTree.BooleanLiteral {
  return node?.type === "Literal" && typeof node.value === "boolean"
}

export function isNullLiteral(node: ESTree.Node | null | undefined): node is ESTree.NullLiteral {
  return node?.type === "Literal" && node.value === null && node.raw === "null"
}

export function isObjectProperty(node: ESTree.Node | null | undefined): node is ESTree.ObjectProperty {
  return node?.type === "Property" && node.kind === "init" && !node.method
}

export function identifierKey(node: ESTree.ObjectPropertyKind | ESTree.ClassElement): string | undefined {
  if (!("key" in node)) return undefined
  return node.key.type === "Identifier" ? node.key.name : undefined
}

export function plainKey(node: ESTree.ObjectPropertyKind): string | undefined {
  if (node.type !== "Property" || node.computed) return undefined
  return identifierKey(node)
}

export function propertiesOf(object: ESTree.ObjectExpression): ESTree.ObjectProperty[] {
  return object.properties.filter(isObjectProperty)
}

export function findProperty(object: ESTree.ObjectExpression, key: string, accepts: (value: ESTree.Expression) => boolean = () => true) {
  return propertiesOf(object).find((property) => plainKey(property) === key && accepts(property.value))
}

export function stringProperty(object: ESTree.ObjectExpression, key: string): Found<string> | null {
  const node = findProperty(object, key, isStringLiteral)
  return node && isStringLiteral(node.value) ? { node, value: node.value.value } : null
}

export function numberProperty(object: ESTree.ObjectExpression, key: string): Found<number> | null {
  const node = findProperty(object, key, isNumberLiteral)
  return node && isNumberLiteral(node.value) ? { node, value: node.value.value } : null
}

export function booleanProperty(object: ESTree.ObjectExpression, key: string): Found<boolean> | null {
  const node = findProperty(object, key, isBooleanLiteral)
  return node && isBooleanLiteral(node.value) ? { node, value: node.value.value } : null
}

export function objectProperty(object: ESTree.ObjectExpression, key: string): Found<ESTree.ObjectExpression> | null {
  const node = findProperty(object, key, (value) => value.type === "ObjectExpression")
  return node?.value.type === "ObjectExpression" ? { node, value: node.value } : null
}

export function arrayProperty(object: ESTree.ObjectExpression, key: string): Found<ESTree.ArrayExpression> | null {
  const node = findProperty(object, key, (value) => value.type === "ArrayExpression")
  return node?.value.type === "ArrayExpression" ? { node, value: node.value } : null
}

function unaryNumber(node: ESTree.UnaryExpression) {
  const raw = node.argument.type === "Literal" ? (node.argument.raw ?? "") : ""
  return Number.parseInt(node.operator + raw, 10)
}

export function literalOf(value: ESTree.Expression): LiteralValue | undefined {
  if (isStringLiteral(value) || isNumberLiteral(value) || isBooleanLiteral(value) || isNullLiteral(value)) return value.value
  if (value.type === "UnaryExpression") return unaryNumber(value)
  return undefined
}

export function literalProperty(object: ESTree.ObjectExpression, key: string): LiteralValue | undefined {
  for (const property of propertiesOf(object)) {
    if (plainKey(property) !== key) continue
    const value = literalOf(property.value)
    if (value !== undefined) return value
  }
  return undefined
}

export function objectElements(array: ESTree.ArrayExpression): ESTree.ObjectExpression[] {
  return array.elements.filter((element): element is ESTree.ObjectExpression => element?.type === "ObjectExpression")
}

const lintableKeys = {
  nodeParam: ["displayName", "name", "type", "default"],
  option: ["name", "value"],
  fixedCollectionSection: ["displayName", "name", "values"],
  nodeClassDescription: ["displayName", "name", "group"],
}

function isLintable(keys: readonly string[], object: ESTree.ObjectExpression) {
  let found = 0
  for (const property of object.properties) {
    if (property.type !== "Property") continue
    const key = identifierKey(property)
    if (key !== undefined && keys.includes(key)) found++
  }
  return found === keys.length
}

export function isNodeParameter(object: ESTree.ObjectExpression, skipKeys: readonly string[] = []) {
  return isLintable(lintableKeys.nodeParam.filter((key) => !skipKeys.includes(key)), object)
}

export function isOption(object: ESTree.ObjectExpression) {
  return isLintable(lintableKeys.option, object)
}

export function isFixedCollectionSection(object: ESTree.ObjectExpression) {
  return isLintable(lintableKeys.fixedCollectionSection, object)
}

export function isNodeClassDescription(object: ESTree.ObjectExpression) {
  return isLintable(lintableKeys.nodeClassDescription, object)
}

export function hasStringValue(object: ESTree.ObjectExpression, value: string) {
  return propertiesOf(object).some((property) => plainKey(property) !== undefined && isStringLiteral(property.value) && property.value.value === value)
}

function hasName(object: ESTree.ObjectExpression, name: string) {
  return propertiesOf(object).some((property) => {
    if (identifierKey(property) !== "name" || !isStringLiteral(property.value)) return false
    return name === "update" ? property.value.value.includes("update") : property.value.value === name
  })
}

function isParamOfType(object: ESTree.ObjectExpression, type: string) {
  return stringProperty(object, "type")?.value === type
}

export const paramType = {
  isString: (object: ESTree.ObjectExpression) => isParamOfType(object, "string"),
  isNumber: (object: ESTree.ObjectExpression) => isParamOfType(object, "number"),
  isBoolean: (object: ESTree.ObjectExpression) => isParamOfType(object, "boolean"),
  isOptions: (object: ESTree.ObjectExpression) => isParamOfType(object, "options"),
  isMultiOptions: (object: ESTree.ObjectExpression) => isParamOfType(object, "multiOptions"),
  isCollection: (object: ESTree.ObjectExpression) => isParamOfType(object, "collection"),
  isFixedCollection: (object: ESTree.ObjectExpression) => isParamOfType(object, "fixedCollection"),
  isEmail: (object: ESTree.ObjectExpression) => isParamOfType(object, "string") && hasName(object, "email"),
  isSimplify: (object: ESTree.ObjectExpression) => isParamOfType(object, "boolean") && hasName(object, "simple"),
  isLimit: (object: ESTree.ObjectExpression) => isParamOfType(object, "number") && hasName(object, "limit"),
  isReturnAll: (object: ESTree.ObjectExpression) => isParamOfType(object, "boolean") && hasName(object, "returnAll"),
  isIgnoreSslIssues: (object: ESTree.ObjectExpression) => isParamOfType(object, "boolean") && hasName(object, "allowUnauthorizedCerts"),
  isUpdateFields: (object: ESTree.ObjectExpression) => isParamOfType(object, "collection") && hasName(object, "update"),
  isResource: (object: ESTree.ObjectExpression) => isParamOfType(object, "options") && hasName(object, "resource"),
  isOperation: (object: ESTree.ObjectExpression) => isParamOfType(object, "options") && hasName(object, "operation"),
  isAction: (object: ESTree.ObjectExpression) => isParamOfType(object, "options") && hasName(object, "action"),
}

export function description(object: ESTree.ObjectExpression): Description | null {
  for (const property of propertiesOf(object)) {
    if (identifierKey(property) !== "description") continue
    if (!property.computed && isStringLiteral(property.value)) return { node: property, value: property.value.value, unneededBackticks: false }
    if (property.value.type !== "TemplateLiteral" || property.value.quasis.length === 0) continue
    const quasis = property.value.quasis
    if (quasis.length > 1) return { node: property, value: quasis.map((quasi) => quasi.value.cooked ?? "").join(","), unneededBackticks: false }
    const raw = quasis[0]?.value.raw ?? ""
    return { node: property, value: raw, unneededBackticks: raw.replaceAll("\\", "") === quasis[0]?.value.cooked }
  }
  return null
}

export function defaultValue(object: ESTree.ObjectExpression): DefaultValue | null {
  for (const property of propertiesOf(object)) {
    if (identifierKey(property) !== "default") continue
    const value = property.value
    if (value.type === "CallExpression" || value.type === "Identifier") return { kind: "unparseable", node: property }
    if (property.computed) continue
    if (value.type === "TemplateLiteral" && value.quasis.length > 0) {
      return { kind: "literal", node: property, value: value.quasis.map((quasi) => quasi.value.cooked ?? "").join(",") }
    }
    if (value.type === "UnaryExpression") return { kind: "literal", node: property, value: unaryNumber(value) }
    if (value.type === "Literal") {
      const literal = literalOf(value)
      return literal === undefined ? { kind: "other", node: property } : { kind: "literal", node: property, value: literal }
    }
    if (value.type === "ObjectExpression") return { kind: "object", node: property }
    if (value.type === "ArrayExpression") return { kind: "array", node: property }
  }
  return null
}

function restore(object: ESTree.ObjectExpression): RestoredOption {
  return {
    node: object,
    name: literalProperty(object, "name"),
    value: literalProperty(object, "value"),
    description: literalProperty(object, "description"),
    action: literalProperty(object, "action"),
    displayName: literalProperty(object, "displayName"),
    required: literalProperty(object, "required"),
  }
}

function pointsToMemberExpression(elements: readonly ESTree.ObjectExpression[]) {
  return elements.some((element) => propertiesOf(element).some((property) => plainKey(property) !== undefined && property.value.type === "MemberExpression"))
}

export function options(object: ESTree.ObjectExpression): Options | null {
  const node = findProperty(object, "options")
  if (!node) return null
  const elements = node.value.type === "ArrayExpression" ? objectElements(node.value) : []
  if (elements.length === 0) return { node, items: [], pointsToIdentifier: true, pointsToMemberExpression: false, elements }
  const items = elements.map(restore).filter((option) => option.name !== undefined && option.value !== undefined)
  return { node, items, pointsToIdentifier: false, pointsToMemberExpression: pointsToMemberExpression(elements), elements }
}

export function collectionOptions(object: ESTree.ObjectExpression): Options | null {
  const node = findProperty(object, "options")
  if (!node) return null
  if (node.value.type !== "ArrayExpression") return { node, items: [], pointsToIdentifier: true, pointsToMemberExpression: false, elements: [] }
  const elements = objectElements(node.value)
  if (elements.length === 0) return null
  const items = elements.map(restore).filter((option) => option.displayName !== undefined)
  return { node, items, pointsToIdentifier: false, pointsToMemberExpression: pointsToMemberExpression(elements), elements }
}

export function fixedCollectionValues(object: ESTree.ObjectExpression): Options | null {
  const found = arrayProperty(object, "values")
  if (!found) return null
  const elements = objectElements(found.value)
  if (elements.length === 0) return null
  const items = elements.map(restore).filter((option) => option.displayName !== undefined)
  return { node: found.node, items, pointsToIdentifier: false, pointsToMemberExpression: false, elements }
}

export function typeOptions(object: ESTree.ObjectExpression) {
  return objectProperty(object, "typeOptions")
}

export function loadOptionsMethod(object: ESTree.ObjectExpression) {
  const found = typeOptions(object)
  return found ? stringProperty(found.value, "loadOptionsMethod") : null
}

export function loadOptions(object: ESTree.ObjectExpression) {
  const found = typeOptions(object)
  return found ? objectProperty(found.value, "loadOptions") : null
}

export function typeOption(object: ESTree.ObjectExpression, key: string): Found<number> | null {
  const found = typeOptions(object)
  return found ? numberProperty(found.value, key) : null
}

export function isReturnValue(node: ESTree.Node) {
  return node.parent?.type === "ReturnStatement"
}

export function isArgument(node: ESTree.Node) {
  return node.parent?.type === "TSAsExpression" || node.parent?.type === "CallExpression"
}

export function classField(body: ESTree.ClassBody, key: string): Found<string, ESTree.PropertyDefinition> | null {
  for (const element of body.body) {
    if (element.type !== "PropertyDefinition" || identifierKey(element) !== key) continue
    if (!isStringLiteral(element.value)) continue
    return { node: element, value: element.value.value }
  }
  return null
}

export function classFieldNode(body: ESTree.ClassBody, key: string): ESTree.PropertyDefinition | undefined {
  return body.body.find((element): element is ESTree.PropertyDefinition => element.type === "PropertyDefinition" && identifierKey(element) === key)
}

export function implementsInterface(node: ESTree.Class, name: string) {
  const implemented = node.implements ?? []
  return implemented.length === 1 && implemented[0]?.expression.type === "Identifier" && implemented[0].expression.name === name
}

export function isCredentialClass(node: ESTree.Class) {
  return implementsInterface(node, "ICredentialType")
}

export function stringElements(array: ESTree.ArrayExpression): string[] {
  return array.elements.filter(isStringLiteral).map((element) => element.value)
}
