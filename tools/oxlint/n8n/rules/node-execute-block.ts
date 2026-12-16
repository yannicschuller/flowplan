import { defineRule } from "@oxlint/plugins"
import type { ESTree } from "@oxlint/plugins"

import { nodeErrorTypes } from "../shared/constants.ts"
import { isNodeFile } from "../shared/source.ts"

type Statement = ESTree.Statement | ESTree.Directive | ESTree.ModuleDeclaration

function executeBody(node: ESTree.MethodDefinition) {
  if (node.key.type !== "Identifier" || node.key.name !== "execute") return null
  const body = node.value.body
  return node.value.type === "FunctionExpression" && body?.type === "BlockStatement" ? body : null
}

function isNamedReference(node: ESTree.Node, name: string) {
  return node.type === "Identifier" && node.name === name
}

function doublyAssertedLength(body: ESTree.BlockStatement) {
  for (const statement of body.body) {
    if (statement.type !== "VariableDeclaration") continue
    for (const declaration of statement.declarations) {
      const init = declaration.init
      if (init?.type !== "TSAsExpression" || init.typeAnnotation.type !== "TSNumberKeyword") continue
      const inner = init.expression
      if (inner.type !== "TSAsExpression" || inner.typeAnnotation.type !== "TSUnknownKeyword") continue
      const member = inner.expression
      if (member.type === "MemberExpression" && isNamedReference(member.object, "items") && isNamedReference(member.property, "length")) return init
    }
  }
  return null
}

function returnDataArrayName(body: ESTree.BlockStatement) {
  for (const statement of body.body) {
    if (statement.type !== "VariableDeclaration" || statement.declarations.length !== 1) continue
    const declaration = statement.declarations[0]
    if (!declaration || declaration.id.type !== "Identifier") continue
    if (declaration.init?.type !== "ArrayExpression" || declaration.init.elements.length > 0) continue
    const annotation = declaration.id.typeAnnotation?.typeAnnotation
    if (annotation?.type !== "TSArrayType") continue
    const element = annotation.elementType
    if (element.type !== "TSTypeReference" || element.typeName.type !== "Identifier") continue
    if (element.typeName.name === "IDataObject" || element.typeName.name === "INodeExecutionData") return declaration.id.name
  }
  return null
}

function loopIndexName(loop: ESTree.ForStatement) {
  if (loop.init?.type !== "VariableDeclaration") return null
  const first = loop.init.declarations[0]
  return first?.id.type === "Identifier" ? first.id.name : null
}

function consequentsOf(node: Statement, collection: ESTree.BlockStatement[] = []) {
  if (node.type !== "IfStatement") return collection
  if (node.consequent.type === "BlockStatement") collection.push(node.consequent)
  if (node.alternate?.type === "IfStatement") consequentsOf(node.alternate, collection)
  return collection
}

function isResourceChecksRoot(node: Statement) {
  return node.type === "IfStatement" && node.test.type === "BinaryExpression" && node.test.operator === "===" && isNamedReference(node.test.left, "resource")
}

function operationConsequents(node: ESTree.MethodDefinition) {
  const body = executeBody(node)
  if (!body || !returnDataArrayName(body)) return null
  const loop = body.body.find((statement): statement is ESTree.ForStatement => statement.type === "ForStatement")
  if (!loop) return null
  const indexName = loopIndexName(loop)
  if (!indexName || loop.body.type !== "BlockStatement") return null
  const tryCatch = loop.body.body.find((statement): statement is ESTree.TryStatement => statement.type === "TryStatement")
  const resourcesRoot = tryCatch?.block.body.find(isResourceChecksRoot)
  if (!resourcesRoot) return null
  const consequents = consequentsOf(resourcesRoot).flatMap((resource) => {
    const [operationsRoot] = resource.body
    return resource.body.length === 1 && operationsRoot ? consequentsOf(operationsRoot) : []
  })
  return { consequents, indexName }
}

function throwStatements(consequents: readonly ESTree.BlockStatement[]) {
  const isThrow = (statement: Statement): statement is ESTree.ThrowStatement => statement.type === "ThrowStatement"
  return consequents.flatMap((consequent) => {
    const nested = consequent.body.flatMap((statement) => (statement.type === "IfStatement" ? consequentsOf(statement) : []))
    return [...consequent.body.filter(isThrow), ...nested.flatMap((block) => block.body.filter(isThrow))]
  })
}

function isItemIndexArgument(node: ESTree.Node | undefined) {
  if (node?.type !== "ObjectExpression" || node.properties.length !== 1) return false
  const [property] = node.properties
  return property?.type === "Property" && isNamedReference(property.key, "itemIndex")
}

function isContinueOnFail(node: Statement) {
  if (node.type !== "IfStatement" || node.test.type !== "CallExpression") return false
  const callee = node.test.callee
  return callee.type === "MemberExpression" && callee.object.type === "ThisExpression" && isNamedReference(callee.property, "continueOnFail")
}

function executeLoopBody(node: ESTree.MethodDefinition) {
  const body = executeBody(node)
  const [loop] = body?.body ?? []
  if (body?.body.length !== 1 || loop?.type !== "ForStatement" || loop.body.type !== "BlockStatement") return null
  return loop.body
}

export const nodeExecuteBlockRules = {
  "node-execute-block-double-assertion-for-items": defineRule({
    meta: {
      type: "problem",
      fixable: "code",
      docs: { description: "In the `execute()` method there is no need to double assert the type of `items.length`." },
      messages: { removeDoubleAssertion: "Remove double assertion [autofixable]" },
    },
    create(context) {
      return {
        MethodDefinition(node) {
          if (!isNodeFile(context.filename)) return
          const body = executeBody(node)
          const init = body ? doublyAssertedLength(body) : null
          if (init) context.report({ messageId: "removeDoubleAssertion", node: init, fix: (fixer) => fixer.replaceText(init, "items.length") })
        },
      }
    },
  }),

  "node-execute-block-error-missing-item-index": defineRule({
    meta: {
      type: "problem",
      docs: {
        description:
          "In the operations in the `execute()` method in a node, `NodeApiError` and `NodeOperationError` must specify `itemIndex` as the third argument.",
      },
      messages: {
        addItemIndexSameName: "Add `{ itemIndex }` as third argument [non-autofixable]",
        addItemIndexDifferentName: "Add `{ itemIndex: {{ indexName }} }` as third argument [non-autofixable]",
        changeThirdArgSameName: "Change third argument to `{ itemIndex }` [non-autofixable]",
        changeThirdArgDifferentName: "Change third argument to `{ itemIndex: {{ indexName }} }` [non-autofixable]",
      },
    },
    create(context) {
      return {
        MethodDefinition(node) {
          if (!isNodeFile(context.filename)) return
          const found = operationConsequents(node)
          if (!found) return
          const sameName = found.indexName === "itemIndex"
          for (const statement of throwStatements(found.consequents)) {
            const error = statement.argument
            if (error.type !== "NewExpression" || error.callee.type !== "Identifier" || !nodeErrorTypes.includes(error.callee.name)) continue
            const data = { indexName: found.indexName }
            if (error.arguments.length !== 3) {
              context.report({ messageId: sameName ? "addItemIndexSameName" : "addItemIndexDifferentName", node: statement, data })
              continue
            }
            if (!isItemIndexArgument(error.arguments.at(-1))) {
              context.report({ messageId: sameName ? "changeThirdArgSameName" : "changeThirdArgDifferentName", node: statement, data })
            }
          }
        },
      }
    },
  }),

  "node-execute-block-missing-continue-on-fail": defineRule({
    meta: {
      type: "problem",
      docs: { description: "The `execute()` method in a node must implement `continueOnFail` in a try-catch block." },
      messages: { addContinueOnFail: "Implement 'continueOnFail' [non-autofixable]" },
    },
    create(context) {
      return {
        MethodDefinition(node) {
          if (!isNodeFile(context.filename)) return
          const loopBody = executeLoopBody(node)
          if (!loopBody) return
          const hasContinueOnFail = loopBody.body.some(
            (statement) => statement.type === "TryStatement" && statement.handler !== null && statement.handler.body.body.some(isContinueOnFail),
          )
          if (!hasContinueOnFail) context.report({ messageId: "addContinueOnFail", node })
        },
      }
    },
  }),

  "node-execute-block-wrong-error-thrown": defineRule({
    meta: {
      type: "problem",
      docs: {
        description:
          "The `execute()` method in a node may only throw `NodeOperationError`, `NodeApiError`, `TriggerCloseError`, `UserError`, `OperationalError`, `UnexpectedError`, or the deprecated `ApplicationError`.",
      },
      messages: {
        useProperError: "Use `NodeOperationError`, `NodeApiError`, `TriggerCloseError`, `UserError`, `OperationalError`, or `UnexpectedError` [non-autofixable]",
      },
    },
    create(context) {
      return {
        ThrowStatement(node) {
          if (!isNodeFile(context.filename)) return
          const error = node.argument
          if (error.type !== "NewExpression" || error.callee.type !== "Identifier") return
          if (!nodeErrorTypes.includes(error.callee.name)) context.report({ messageId: "useProperError", node: error })
        },
      }
    },
  }),
}
