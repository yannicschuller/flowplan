import { defineRule } from "@oxlint/plugins"
import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins"

import { allowlistSchema, reportAllowed } from "../shared/allowlist.ts"
import { z } from "zod"

const starters = new Map([
  ["setupServer", "listen"],
  ["setupWorker", "start"],
])

function variableOf(source: SourceCode, node: ESTree.Node, name: string) {
  for (let scope: Scope | null = source.getScope(node); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(name)

    if (variable) {
      return variable
    }
  }

  return null
}

const mswSource = /^msw(?:\/|$)/u

function memberName(node: ESTree.MemberExpression) {
  if (!node.computed) {
    return node.property.type === "Identifier" ? node.property.name : null
  }

  return node.property.type === "Literal" ? (z.string().safeParse(node.property.value).data ?? null) : null
}

function namespaceFactory(source: SourceCode, callee: ESTree.MemberExpression) {
  const name = memberName(callee)

  if (callee.object.type !== "Identifier" || name === null || !starters.has(name)) {
    return null
  }

  const imported = variableOf(source, callee.object, callee.object.name)?.defs.some(
    ({ node: definition, parent }) =>
      definition.type === "ImportNamespaceSpecifier" && parent?.type === "ImportDeclaration" && mswSource.test(parent.source.value),
  )

  return imported ? name : null
}

function namedFactory(source: SourceCode, callee: ESTree.IdentifierReference) {
  for (const { node: definition, parent } of variableOf(source, callee, callee.name)?.defs ?? []) {
    if (definition.type === "ImportSpecifier" && parent?.type === "ImportDeclaration" && mswSource.test(parent.source.value)) {
      const name = definition.imported.type === "Identifier" ? definition.imported.name : definition.imported.value

      return starters.has(name) ? name : null
    }
  }

  return null
}

function mswFactory(source: SourceCode, node: ESTree.Node | null | undefined) {
  if (node?.type !== "CallExpression") {
    return null
  }

  if (node.callee.type === "Identifier") {
    return namedFactory(source, node.callee)
  }

  return node.callee.type === "MemberExpression" ? namespaceFactory(source, node.callee) : null
}

function assignedValues(variable: Variable) {
  return variable.references.flatMap((reference) => (reference.isWrite() && reference.writeExpr ? [reference.writeExpr] : []))
}

function unwrapped(node: ESTree.Node): ESTree.Node {
  let current = node

  while (
    current.type === "TSNonNullExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSTypeAssertion"
  ) {
    current = current.expression
  }

  return current
}

function serverFactory(source: SourceCode, rawNode: ESTree.Node, seen: ReadonlySet<Variable> = new Set()): string | null {
  const node = unwrapped(rawNode)

  if (node.type !== "Identifier") {
    return mswFactory(source, node)
  }

  const variable = variableOf(source, node, node.name)

  if (!variable || seen.has(variable)) {
    return null
  }

  const visited = new Set([...seen, variable])

  const factories = new Set(
    assignedValues(variable).flatMap((rawValue) => {
      const value = unwrapped(rawValue)
      const factory = value.type === "Identifier" ? serverFactory(source, value, visited) : mswFactory(source, value)

      return factory === null ? [] : [factory]
    }),
  )

  const [factory] = factories

  return factories.size === 1 && factory !== undefined ? factory : null
}

function destructuredStarter(source: SourceCode, callee: ESTree.IdentifierReference) {
  for (const { node: definition, name } of variableOf(source, callee, callee.name)?.defs ?? []) {
    if (definition.type !== "VariableDeclarator" || definition.id.type !== "ObjectPattern" || !definition.init) {
      continue
    }

    const property = definition.id.properties.find(
      (candidate) =>
        candidate.type === "Property" &&
        (candidate.value === name || (candidate.value.type === "AssignmentPattern" && candidate.value.left === name)),
    )

    const method = property?.type === "Property" ? propertyKey(property) : null
    const factory = method === null ? null : serverFactory(source, definition.init)

    if (method !== null && factory !== null && starters.get(factory) === method) {
      return method
    }
  }

  return null
}

function neverRuns(test: ESTree.Node) {
  return test.type === "Literal" && (test.value === false || test.value === 0 || test.value === null)
}

function alwaysRuns(test: ESTree.Node) {
  return test.type === "Literal" && Boolean(test.value)
}

type Exits = ReadonlySet<string>

const completes: Exits = new Set(["next"])

function union(...sets: readonly Exits[]) {
  return new Set(sets.flatMap((set) => [...set]))
}

function escaping(exits: Exits) {
  return [...exits].filter((exit) => exit !== "next")
}

function listExits(statements: readonly ESTree.Node[]) {
  const exits = new Set<string>()

  for (const statement of statements) {
    const own = statementExits(statement)

    escaping(own).forEach((exit) => exits.add(exit))

    if (!own.has("next")) {
      return exits
    }
  }

  return exits.add("next")
}

function loopExits(body: Exits, infinite: boolean) {
  const exits = new Set(escaping(body).filter((exit) => exit !== "break" && exit !== "continue"))

  if (!infinite) {
    return exits.add("next")
  }

  if (body.has("break")) {
    exits.add("next")
  }

  return body.has("next") || body.has("continue") ? exits.add("loop") : exits
}

function doWhileExits(node: ESTree.DoWhileStatement) {
  const body = statementExits(node.body)
  const again = body.has("next") || body.has("continue")
  const exits = new Set(escaping(body).filter((exit) => exit !== "break" && exit !== "continue"))

  if (body.has("break") || (again && !alwaysRuns(node.test))) {
    exits.add("next")
  }

  return again && alwaysRuns(node.test) ? exits.add("loop") : exits
}

function literalSwitch(node: ESTree.SwitchStatement) {
  return node.discriminant.type === "Literal" && node.cases.every((switchCase) => switchCase.test === null || switchCase.test.type === "Literal")
}

function switchEntries(node: ESTree.SwitchStatement) {
  if (node.discriminant.type !== "Literal" || !literalSwitch(node)) {
    return node.cases.map((_, index) => index)
  }

  const discriminant = node.discriminant.value
  const matched = node.cases.findIndex((switchCase) => switchCase.test?.type === "Literal" && switchCase.test.value === discriminant)
  const start = matched === -1 ? node.cases.findIndex((switchCase) => switchCase.test === null) : matched

  return start === -1 ? [] : [start]
}

function switchExits(node: ESTree.SwitchStatement) {
  const entries = switchEntries(node)
  const exits = new Set<string>()

  for (const entry of entries) {
    for (const exit of listExits(node.cases.slice(entry).flatMap((switchCase) => switchCase.consequent))) {
      exits.add(exit === "break" ? "next" : exit)
    }
  }

  const exhaustive = literalSwitch(node) || node.cases.some((switchCase) => switchCase.test === null)

  return entries.length === 0 || !exhaustive ? exits.add("next") : exits
}

function tryExits(node: ESTree.TryStatement) {
  const block = statementExits(node.block)
  const tried = node.handler === null ? block : union(block, statementExits(node.handler.body))

  if (node.finalizer === null) {
    return tried
  }

  const final = statementExits(node.finalizer)

  return final.has("next") ? union(tried, new Set(escaping(final))) : new Set(escaping(final))
}

function labeledExits(node: ESTree.LabeledStatement) {
  const body = statementExits(node.body)
  const targets = [`break:${node.label.name}`, `continue:${node.label.name}`]
  const exits = new Set([...body].filter((exit) => !targets.includes(exit)))

  return targets.some((target) => body.has(target)) ? exits.add("next") : exits
}

function ifExits(node: ESTree.IfStatement) {
  const taken = statementExits(node.consequent)
  const other = node.alternate === null ? completes : statementExits(node.alternate)

  if (neverRuns(node.test)) {
    return other
  }

  return alwaysRuns(node.test) ? taken : union(taken, other)
}

function statementExits(node: ESTree.Node): Exits {
  switch (node.type) {
    case "ThrowStatement":
      return new Set()
    case "ReturnStatement":
      return new Set(["return"])
    case "BreakStatement":
      return new Set([node.label === null ? "break" : `break:${node.label.name}`])
    case "ContinueStatement":
      return new Set([node.label === null ? "continue" : `continue:${node.label.name}`])
    case "BlockStatement":
      return listExits(node.body)
    case "IfStatement":
      return ifExits(node)
    case "LabeledStatement":
      return labeledExits(node)
    case "SwitchStatement":
      return switchExits(node)
    case "TryStatement":
      return tryExits(node)
    case "WhileStatement":
      return loopExits(statementExits(node.body), alwaysRuns(node.test))
    case "ForStatement":
      return loopExits(statementExits(node.body), node.test === null || alwaysRuns(node.test))
    case "ForInStatement":
    case "ForOfStatement":
      return loopExits(statementExits(node.body), false)
    case "DoWhileStatement":
      return doWhileExits(node)
    default:
      return completes
  }
}

function failingHandler(value: ESTree.Node) {
  if (value.type === "Literal") {
    return value.value === "error"
  }

  if (value.type !== "ArrowFunctionExpression" && value.type !== "FunctionExpression") {
    return false
  }

  return !value.generator && value.body?.type === "BlockStatement" && listExits(value.body.body).size === 0
}

function propertyKey(property: Extract<ESTree.Node, { type: "Property" }>) {
  if (property.computed) {
    return null
  }

  if (property.key.type === "Identifier") {
    return property.key.name
  }

  return property.key.type === "Literal" ? String(property.key.value) : null
}

function calledMethod(callee: ESTree.MemberExpression) {
  if (!callee.computed) {
    return callee.property.type === "Identifier" ? callee.property.name : null
  }

  return callee.property.type === "Literal" ? (z.string().safeParse(callee.property.value).data ?? null) : null
}

const serverNamed = /server/iu

const globalOwner = {}

type Owner = ESTree.Class | Variable | typeof globalOwner

function enclosingClass(node: ESTree.Node) {
  let current: ESTree.Node | null = node.parent

  while (current && current.type !== "ClassDeclaration" && current.type !== "ClassExpression") {
    current = current.parent
  }

  return current
}

function ownerOf(source: SourceCode, chain: string, node: ESTree.Node): Owner {
  const [root = ""] = chain.split(".")

  if (root === "this") {
    return enclosingClass(node) ?? globalOwner
  }

  return variableOf(source, node, root) ?? globalOwner
}

function definitionName(key: ESTree.Node) {
  if (key.type === "Identifier") {
    return key.name
  }

  if (key.type === "PrivateIdentifier") {
    return `#${key.name}`
  }

  return key.type === "Literal" ? (z.string().safeParse(key.value).data ?? null) : null
}

function receiverName(node: ESTree.MemberExpression) {
  return node.computed ? calledMethod(node) : definitionName(node.property)
}

function chainText(rawNode: ESTree.Node): string | null {
  const node = unwrapped(rawNode)

  switch (node.type) {
    case "Identifier":
      return node.name
    case "ThisExpression":
      return "this"
    case "ChainExpression":
      return chainText(node.expression)
    case "MemberExpression": {
      const object = chainText(node.object)
      const name = receiverName(node)

      return object === null || name === null ? null : `${object}.${name}`
    }
    default:
      return null
  }
}

function propertyPath(property: Extract<ESTree.Node, { type: "Property" }>) {
  const segments: string[] = []
  let current: ESTree.Node = property

  while (current.type === "Property") {
    const key = propertyKey(current)
    const object: ESTree.Node | null = current.parent

    if (key === null || object?.type !== "ObjectExpression") {
      return null
    }

    segments.unshift(key)

    const holder: ESTree.Node | null = object.parent

    if (holder?.type === "Property" && holder.value === object) {
      current = holder
      continue
    }

    let root: string | null = null

    if (holder?.type === "VariableDeclarator" && holder.init === object && holder.id.type === "Identifier") {
      root = holder.id.name
    } else if (holder?.type === "AssignmentExpression" && holder.right === object) {
      root = chainText(holder.left)
    } else if (holder?.type === "PropertyDefinition" && holder.value === object && !holder.computed) {
      const name = definitionName(holder.key)

      root = name === null ? null : `this.${name}`
    }

    return root === null ? null : [root, ...segments].join(".")
  }

  return null
}

function strict(options: ESTree.Node | undefined) {
  const node = options && unwrapped(options)
  if (node?.type !== "ObjectExpression") {
    return false
  }

  if (!node.properties.every((property) => property.type === "Property" && propertyKey(property) !== null)) {
    return false
  }

  const frames = node.properties.filter((property) => property.type === "Property" && propertyKey(property) === "onUnhandledFrame")
  const last = frames.at(-1)

  return last?.type === "Property" && last.kind === "init" && failingHandler(unwrapped(last.value))
}

export const strictMsw = defineRule({
  meta: {
    type: "problem",
    schema: allowlistSchema,
    docs: {
      description: "Fail tests on requests that no MSW handler covers instead of letting them reach the network.",
    },
    messages: {
      lenient:
        'Start MSW with { onUnhandledFrame: "error" }. Add a handler for every request the test makes, with passthrough() for local origins the test owns.',
      stale:
        "This file now has {{count}} lenient MSW starts; lower its strict-msw allowlist entry for {{path}} in oxlint.strict.mjs to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const source = context.sourceCode

    const lenientStarts: ESTree.Node[] = []
    const memberStarts: { node: ESTree.CallExpression; chain: string | null; owner: Owner | null; name: string; method: string }[] = []
    const heldFactories = new Map<Owner, Map<string, Set<string>>>()
    const importedFactories = new Set<string>()

    function hold(name: string | null, value: ESTree.Node | null | undefined) {
      const factory = name === null || !value ? null : serverFactory(source, value)

      if (name !== null && value && factory !== null) {
        const owner = ownerOf(source, name, value)
        const chains = heldFactories.get(owner) ?? new Map<string, Set<string>>()

        chains.set(name, new Set([...(chains.get(name) ?? []), factory]))
        heldFactories.set(owner, chains)
      }
    }

    function importedServer(node: Extract<ESTree.Node, { type: "Identifier" }>) {
      return (variableOf(source, node, node.name)?.defs ?? []).some(({ node: definition, parent }) => {
        if (parent?.type !== "ImportDeclaration" || !/msw/iu.test(parent.source.value)) {
          return false
        }

        if (definition.type === "ImportSpecifier") {
          return serverNamed.test(definition.imported.type === "Identifier" ? definition.imported.name : definition.imported.value)
        }

        return definition.type === "ImportDefaultSpecifier" && serverNamed.test(node.name)
      })
    }

    function startsLenient(node: ESTree.CallExpression) {
      return !strict(node.arguments[0])
    }

    function heldStarts(chain: string | null, owner: Owner | null, name: string, method: string) {
      const held = chain === null || owner === null ? undefined : heldFactories.get(owner)?.get(chain)

      if (held) {
        return [...held].some((factory) => starters.get(factory) === method)
      }

      return serverNamed.test(name) && method === "listen" && importedFactories.has("setupServer")
    }

    return {
      ImportDeclaration(node) {
        if (!mswSource.test(node.source.value)) {
          return
        }

        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier") {
            importedFactories.add(specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value)
          }
        }
      },
      AssignmentExpression(node) {
        if (node.left.type === "MemberExpression") {
          hold(chainText(node.left), node.right)
        }
      },
      PropertyDefinition(node) {
        const name = node.computed ? null : definitionName(node.key)

        hold(name === null ? null : `this.${name}`, node.value)
      },
      Property(node) {
        if (node.parent?.type === "ObjectExpression") {
          hold(propertyPath(node), node.value)
        }
      },
      CallExpression(node) {
        const { callee } = node

        if (callee.type === "Identifier") {
          if (destructuredStarter(source, callee) !== null && startsLenient(node)) {
            lenientStarts.push(node)
          }

          return
        }

        if (callee.type !== "MemberExpression") {
          return
        }

        const method = calledMethod(callee)

        if (method === null) {
          return
        }

        const receiver = unwrapped(callee.object)

        if (receiver.type === "MemberExpression") {
          const name = receiverName(receiver)

          if (name !== null) {
            const chain = chainText(receiver)

            memberStarts.push({ node, chain, owner: chain === null ? null : ownerOf(source, chain, node), name, method })
          }

          return
        }

        const factory = serverFactory(source, receiver)

        if (factory !== null && starters.get(factory) === method && startsLenient(node)) {
          lenientStarts.push(node)
        }

        if (factory === null && method === "listen" && receiver.type === "Identifier" && importedServer(receiver) && startsLenient(node)) {
          lenientStarts.push(node)
        }
      },
      "Program:exit"(program) {
        for (const { node, chain, owner, name, method } of memberStarts) {
          if (heldStarts(chain, owner, name, method) && startsLenient(node)) {
            lenientStarts.push(node)
          }
        }

        reportAllowed(context, program, lenientStarts, "lenient")
      },
    }
  },
})
