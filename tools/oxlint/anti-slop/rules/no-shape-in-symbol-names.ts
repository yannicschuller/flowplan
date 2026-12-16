import { defineRule } from "@oxlint/plugins"
import type { ESTree, SourceCode } from "@oxlint/plugins"

const FORBIDDEN_SYMBOL_NAME = "shape"

function containsForbiddenSymbolName(name: string): boolean {
  return name.toLowerCase().includes(FORBIDDEN_SYMBOL_NAME)
}

function isPackageSource(source: string): boolean {
  return !source.startsWith(".") && !source.startsWith("@/")
}

function isPackageNameImport(specifier: ESTree.ImportDeclarationSpecifier, declaration: ESTree.ImportDeclaration): boolean {
  if (specifier.type !== "ImportSpecifier" || !isPackageSource(declaration.source.value)) return false
  const imported = specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value
  return imported === specifier.local.name
}

function packageNameReferenceStarts(sourceCode: SourceCode, program: ESTree.Program): Set<number> {
  const starts = new Set<number>()
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") continue
    for (const specifier of statement.specifiers) {
      if (!isPackageNameImport(specifier, statement) || !containsForbiddenSymbolName(specifier.local.name)) continue
      starts.add(specifier.local.start)
      if (specifier.type === "ImportSpecifier") starts.add(specifier.imported.start)
      for (const variable of sourceCode.getDeclaredVariables(specifier)) {
        for (const reference of variable.references) starts.add(reference.identifier.start)
      }
    }
  }
  return starts
}

function isMemberProperty(node: ESTree.Node): boolean {
  const parent = node.parent
  return parent?.type === "MemberExpression" && !parent.computed && parent.property === node
}

function isIntrinsicAttributeName(node: ESTree.Node): boolean {
  const attribute = node.parent
  if (attribute?.type !== "JSXAttribute" || attribute.name !== node) return false
  const element = attribute.parent
  return element?.type === "JSXOpeningElement" && element.name.type === "JSXIdentifier" && /^[a-z]/.test(element.name.name)
}

/** Ban the case-insensitive substring "shape" in every JavaScript and TypeScript symbol name. */
export const noForbiddenTermInSymbolNamesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: 'Disallow the case-insensitive substring "shape" in JavaScript, TypeScript, private, and JSX symbol names.',
    },
    messages: {
      forbiddenSymbolName: 'Rename symbol "{{name}}" for its domain role; "shape" describes structure rather than ownership.',
    },
  },
  create(context) {
    const reported = new Set<number>()
    let libraryNames = new Set<number>()
    const reportForbiddenSymbolName = (node: ESTree.Node & { name: string }) => {
      if (!containsForbiddenSymbolName(node.name) || reported.has(node.start) || libraryNames.has(node.start)) return
      reported.add(node.start)
      context.report({
        node,
        messageId: "forbiddenSymbolName",
        data: { name: node.name },
      })
    }

    return {
      Program(program) {
        libraryNames = packageNameReferenceStarts(context.sourceCode, program)
      },
      Identifier(node) {
        if (isMemberProperty(node)) return
        reportForbiddenSymbolName(node)
      },
      PrivateIdentifier: reportForbiddenSymbolName,
      JSXIdentifier(node) {
        if (isIntrinsicAttributeName(node)) return
        reportForbiddenSymbolName(node)
      },
    }
  },
})
