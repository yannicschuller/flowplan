import { dirname, resolve } from "node:path"

import type { Context, Definition, ESTree, Variable } from "@oxlint/plugins"

import { canonicalPath } from "./canonical-path.ts"
import { z } from "zod"

export type RemovableEffect = "unmountOnly" | "latestRef" | "asyncWork" | "navigation" | "notifyParent" | "resetOnChange" | "derivedState"

type EffectFunction = ESTree.ArrowFunctionExpression | ESTree.Function
type Binding = { kind: "hook"; name: string } | { kind: "react" } | { kind: "effects" }
type Module = "react" | "effects"
type Violation = { node: ESTree.Node; messageId: string }
export type Identifier = Extract<ESTree.Node, { type: "Identifier" }>

const effectHooks = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"])
const stateHooks = new Set(["useState", "useReducer"])
const namedEffectHooks = new Set(["useSubscription", "useLayoutSync"])
const effectsPath = /\/(?:packages\/ui\/src\/hooks|modules\/ui\/ui)\/effects(\.tsx?)?$/
const effectsModule = "modules/ui/ui/effects"
const navigationCallees = new Set(["navigate", "redirect"])
const notifyCallee = /^on[A-Z]/
const setterCallee = /^set[A-Z]/
const timerSetters = new Set(["setTimeout", "setInterval", "setImmediate"])

export function staticKeyName(key: ESTree.Node, computed: boolean) {
  if (!computed && key.type === "Identifier") return key.name
  if (key.type === "Literal") return z.string().safeParse(key.value).data
  if (key.type === "TemplateLiteral" && key.expressions.length === 0) return key.quasis[0]?.value.cooked ?? undefined
  return undefined
}

export function unwrapType(node: ESTree.Node | null | undefined): ESTree.Node | null | undefined {
  switch (node?.type) {
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
    case "ParenthesizedExpression":
      return unwrapType(node.expression)
    default:
      return node
  }
}

export function createEffectTracker(context: Context) {
  const sourceCode = context.sourceCode
  const reads = new Map<number, Binding>()
  const bound = new Set<Variable>()
  const declarators: ESTree.VariableDeclarator[] = []
  const aliases: Violation[] = []
  const stateSetters = new Set<Variable>()

  function moduleOf(value: string | number | bigint | boolean | RegExp | null | undefined): Module | undefined {
    if (value === "react") return "react"
    const parsed = z.string().safeParse(value)
    if (!parsed.success) return undefined
    const source = parsed.data
    if (source === "@internal-agents/ui/hooks/effects" || source === `@/${effectsModule}` || source === `@/${effectsModule}.ts`) return "effects"
    if (!source.startsWith(".")) return undefined
    return effectsPath.test(resolve(dirname(context.physicalFilename), source).replaceAll("\\", "/")) ? "effects" : undefined
  }

  function loadedModule(node: ESTree.Node | null | undefined) {
    const unwrapped = unwrapType(node)
    const target = unwrapped?.type === "AwaitExpression" ? unwrapType(unwrapped.argument) : unwrapped
    const source =
      target?.type === "ImportExpression"
        ? target.source
        : target?.type === "CallExpression" && target.callee.type === "Identifier" && target.callee.name === "require" && isGlobal(target.callee)
          ? target.arguments[0]
          : undefined
    if (source?.type === "Literal") return moduleOf(source.value)
    if (source?.type === "TemplateLiteral" && source.expressions.length === 0) return moduleOf(source.quasis[0]?.value.cooked)
    return undefined
  }

  function isGlobal(node: Identifier) {
    let scope: ReturnType<typeof sourceCode.getScope> | null = sourceCode.getScope(node)
    while (scope !== null) {
      const variable = scope.set.get(node.name)
      if (variable !== undefined) return variable.defs.length === 0
      scope = scope.upper
    }
    return true
  }

  function bind(owner: ESTree.Node, name: string, binding: Binding, aliased: boolean) {
    const variable = sourceCode.getDeclaredVariables(owner).find((candidate) => candidate.name === name)
    if (variable === undefined || bound.has(variable)) return false
    if (aliased && variable.references.some((reference) => reference.isWrite() && !reference.init)) return false
    bound.add(variable)
    const declarations = new Set(variable.identifiers.map((identifier) => identifier.start))
    for (const reference of variable.references) {
      if (reference.isRead() && !declarations.has(reference.identifier.start)) reads.set(reference.identifier.start, binding)
    }
    return true
  }

  function trackedHook(module: Module, name: string) {
    if (module === "react") return effectHooks.has(name) || stateHooks.has(name)
    return namedEffectHooks.has(name)
  }

  function recordAlias(node: ESTree.Node, owner: Module) {
    aliases.push({ node, messageId: owner === "react" ? "rawReference" : "aliasedHook" })
  }

  function recordImport(node: ESTree.ImportDeclaration) {
    const module = moduleOf(node.source.value)
    if (module === undefined || node.importKind === "type") return
    for (const specifier of node.specifiers) {
      if (specifier.type !== "ImportSpecifier") {
        bind(specifier, specifier.local.name, { kind: module }, false)
        continue
      }
      if (specifier.importKind === "type") continue
      const imported = specifier.imported.type === "Identifier" ? specifier.imported.name : String(specifier.imported.value)
      if (imported === "default") bind(specifier, specifier.local.name, { kind: module }, false)
      else if (trackedHook(module, imported)) {
        if (specifier.local.name !== imported && !stateHooks.has(imported)) recordAlias(specifier, module)
        bind(specifier, specifier.local.name, { kind: "hook", name: imported }, false)
      }
    }
  }

  function bindingOf(node: ESTree.Node | null | undefined): Binding | undefined {
    const target = unwrapType(node)
    if (!target) return undefined
    const loaded = loadedModule(target)
    if (loaded !== undefined) return { kind: loaded }
    if (target.type === "Identifier") return reads.get(target.start)
    if (target.type !== "MemberExpression") return undefined
    const name = staticKeyName(target.property, target.computed)
    const owner = bindingOf(target.object)
    if (name === undefined || owner === undefined || owner.kind === "hook") return undefined
    if (name === "default") return owner
    return trackedHook(owner.kind, name) ? { kind: "hook", name } : undefined
  }

  function hookName(node: ESTree.Node | null | undefined) {
    const binding = bindingOf(node)
    return binding?.kind === "hook" ? binding.name : undefined
  }

  function recordDestructure(declarator: ESTree.VariableDeclarator, pattern: ESTree.ObjectPattern, owner: Module) {
    for (const property of pattern.properties) {
      if (property.type === "RestElement") {
        recordAlias(property, owner)
        continue
      }
      const name = staticKeyName(property.key, property.computed)
      if (name === undefined) continue
      const value = property.value.type === "AssignmentPattern" ? property.value.left : property.value
      if (name === "default" && value.type === "ObjectPattern") recordDestructure(declarator, value, owner)
      if (name === "default" && value.type === "Identifier") bind(declarator, value.name, { kind: owner }, true)
      if (!trackedHook(owner, name)) continue
      if (value.type === "Identifier") bind(declarator, value.name, { kind: "hook", name }, true)
      if (!stateHooks.has(name)) recordAlias(property, owner)
    }
  }

  function recordDeclarator(node: ESTree.VariableDeclarator) {
    if (node.id.type === "ArrayPattern" && node.init?.type === "CallExpression" && stateHooks.has(hookName(node.init.callee) ?? "")) {
      const setter = node.id.elements[1]
      const variable = setter?.type === "Identifier" ? sourceCode.getDeclaredVariables(node).find((candidate) => candidate.name === setter.name) : undefined
      if (variable !== undefined) stateSetters.add(variable)
      return true
    }
    const binding = bindingOf(node.init)
    if (binding === undefined) return false
    if (node.id.type === "Identifier") bind(node, node.id.name, binding, true)
    else if (node.id.type === "ObjectPattern" && binding.kind !== "hook") recordDestructure(node, node.id, binding.kind)
    return true
  }

  function finish() {
    let pending = declarators
    while (pending.length > 0) {
      const next = pending.filter((node) => !recordDeclarator(node))
      if (next.length === pending.length) return
      pending = next
    }
  }

  function variableOf(node: Identifier) {
    let scope: ReturnType<typeof sourceCode.getScope> | null = sourceCode.getScope(node)
    while (scope !== null) {
      const variable = scope.set.get(node.name)
      if (variable !== undefined) return variable
      scope = scope.upper
    }
    return undefined
  }

  function isStateSetter(node: Identifier) {
    const variable = variableOf(node)
    return variable !== undefined && stateSetters.has(variable)
  }

  function sourceName(node: Identifier) {
    const definition = variableOf(node)?.defs[0]
    if (definition === undefined || definition.type === "ImportBinding") return node.name
    let binding: ESTree.Node = definition.name
    if (binding.parent?.type === "AssignmentPattern" && binding.parent.left === binding) binding = binding.parent
    const property = binding.parent
    if (property?.type === "Property" && property.value === binding && property.parent?.type === "ObjectPattern") {
      return staticKeyName(property.key, property.computed) ?? node.name
    }
    const declarator = definition.node
    if (definition.type === "Variable" && declarator.type === "VariableDeclarator" && declarator.id === definition.name) {
      const init = unwrapType(declarator.init)
      if (init?.type === "MemberExpression") return staticKeyName(init.property, init.computed) ?? node.name
    }
    return node.name
  }

  function isModuleFunction(node: Identifier) {
    let scope: ReturnType<typeof sourceCode.getScope> | null = sourceCode.getScope(node)
    while (scope !== null) {
      const variable = scope.set.get(node.name)
      if (variable !== undefined) return (scope.type === "module" || scope.type === "global") && variable.defs.some(isFunctionDefinition)
      scope = scope.upper
    }
    return false
  }

  // An imported function, or one declared at the top of the file that returns
  // something (no return type of void): what a subscription API looks like.
  // A prop, a local or an unknown name is a parent callback.
  function isSubscriptionApi(node: Identifier) {
    let scope: ReturnType<typeof sourceCode.getScope> | null = sourceCode.getScope(node)
    while (scope !== null) {
      const variable = scope.set.get(node.name)
      if (variable !== undefined) {
        if (variable.defs.some((definition) => definition.type === "ImportBinding")) return true
        return (scope.type === "module" || scope.type === "global") && variable.defs.some((definition) => isFunctionDefinition(definition) && returnsValue(definition))
      }
      scope = scope.upper
    }
    return false
  }

  function readBinding(node: Identifier) {
    const binding = reads.get(node.start)
    if (binding?.kind === "hook" && isHookImplementation(node, binding.name)) return undefined
    return binding
  }

  function isHookImplementation(node: Identifier, hook: string) {
    const declaration = node.parent
    if (declaration?.type !== "VariableDeclarator" || declaration.init !== node || declaration.id.type !== "Identifier") return false
    const signature = declaration.id.typeAnnotation?.typeAnnotation
    const statement = declaration.parent
    return (
      signature?.type === "TSFunctionType" &&
      signature.params.length === 2 &&
      statement?.type === "VariableDeclaration" &&
      statement.kind === "const" &&
      statement.parent?.type === "ExportNamedDeclaration" &&
      ((hook === "useEffect" && declaration.id.name === "useSubscription") ||
        (hook === "useLayoutEffect" && declaration.id.name === "useLayoutSync")) &&
      canonicalPath(context.physicalFilename) === `${effectsModule}.ts`
    )
  }

  function effectFunction(node: ESTree.CallExpression): EffectFunction | undefined {
    if (!isEffectCall(node) && !isNamedEffectCall(node)) return undefined
    const callback = unwrapType(node.arguments[0])
    if (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression") return callback
    return undefined
  }

  function isEffectCall(node: ESTree.CallExpression) {
    return effectHooks.has(hookName(node.callee) ?? "")
  }

  function isNamedEffectCall(node: ESTree.CallExpression) {
    return namedEffectHooks.has(hookName(node.callee) ?? "")
  }

  return {
    recordImport,
    declarator: (node: ESTree.VariableDeclarator) => declarators.push(node),
    finish,
    moduleOf,
    hookName,
    readBinding,
    isGlobal,
    isModuleFunction,
    isStateSetter,
    sourceName,
    isSubscriptionApi,
    effectFunction,
    isEffectCall,
    isNamedEffectCall,
    aliases,
  }
}

export type EffectTracker = ReturnType<typeof createEffectTracker>
type EffectNames = Pick<EffectTracker, "isStateSetter" | "isModuleFunction" | "isSubscriptionApi" | "sourceName">

function isFunctionDefinition(definition: Definition) {
  if (definition.type === "FunctionName") return true
  const declaration = definition.parent
  return (
    definition.type === "Variable" &&
    declaration?.type === "VariableDeclaration" &&
    declaration.kind === "const" &&
    definition.node.type === "VariableDeclarator" &&
    !!definition.node.init &&
    isFunction(definition.node.init)
  )
}

function returnsValue(definition: Definition) {
  const fn = definition.type === "FunctionName" ? definition.node : definition.node.type === "VariableDeclarator" ? definition.node.init : null
  if (!fn || !isFunction(fn)) return false
  const returnType = fn.returnType?.typeAnnotation.type
  if (returnType === "TSVoidKeyword" || returnType === "TSUndefinedKeyword") return false
  if (fn.body === null) return false
  if (fn.body.type !== "BlockStatement") return true
  return ownNodes(fn.body).some((node) => node.type === "ReturnStatement" && node.argument !== null)
}

export function isRawEffectName(name: string) {
  return effectHooks.has(name)
}

const domGlobals = new Set(["document", "window"])

function isQueried(node: ESTree.Node) {
  let current = node
  while (current.parent && unwrapType(current.parent) !== current.parent) current = current.parent
  const parent = current.parent
  if (parent?.type === "UnaryExpression" && parent.operator === "typeof") return true
  return parent?.type === "TSTypeQuery" || parent?.type === "TSQualifiedName"
}

function isDomGlobal(node: ESTree.Node, tracker: EffectTracker) {
  if (node.type === "MemberExpression") {
    const name = staticKeyName(node.property, node.computed)
    if (name === undefined || !domGlobals.has(name) || isQueried(node)) return false
    return node.object.type === "Identifier" && node.object.name === "globalThis" && tracker.isGlobal(node.object)
  }
  if (node.type !== "Identifier" || !domGlobals.has(node.name) || isQueried(node)) return false
  const parent = node.parent
  if (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) return false
  if (parent?.type === "Property" && parent.key === node && !parent.computed && !parent.shorthand) return false
  return tracker.isGlobal(node)
}

export function touchesRefOrDom(effect: EffectFunction, tracker: EffectTracker) {
  if (effect.body === null) return false
  return [effect.body, ...ownNodes(effect.body)].some(
    (node) => (node.type === "MemberExpression" && staticKeyName(node.property, node.computed) === "current") || isDomGlobal(node, tracker),
  )
}

function isFunction(node: ESTree.Node): node is EffectFunction {
  return node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" || node.type === "FunctionDeclaration"
}

function isEmptyValue(node: ESTree.Node) {
  const value = unwrapType(node) ?? node
  if (value.type === "Identifier") return value.name === "undefined"
  if (value.type === "Literal") return value.value === null
  return value.type === "UnaryExpression" && value.operator === "void" && value.argument.type === "Literal"
}

function isNoop(node: ESTree.Node | null | undefined) {
  if (!node || (node.type !== "ArrowFunctionExpression" && node.type !== "FunctionExpression")) return false
  const body = node.body
  if (body === null) return false
  if (body.type === "BlockStatement")
    return body.body.every((statement) => statement.type === "ReturnStatement" && (statement.argument === null || isEmptyValue(statement.argument)))
  return isEmptyValue(body)
}

function isNoCleanup(node: ESTree.Node | null | undefined) {
  const value = unwrapType(node)
  if (!value) return false
  return isNoop(value) || isEmptyValue(value) || (value.type === "UnaryExpression" && value.operator === "void")
}

const astNode = z.object({ type: z.string() })
function childNodes(node: ESTree.Node) {
  const children: ESTree.Node[] = []
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue
    for (const item of Array.isArray(value) ? value : [value]) {
      if (astNode.safeParse(item).success) children.push(item)
    }
  }
  return children
}

function ownNodes(root: ESTree.Node) {
  const nodes: ESTree.Node[] = []
  const pending = childNodes(root)
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined) break
    nodes.push(node)
    if (!isFunction(node)) pending.push(...childNodes(node))
  }
  return nodes
}

function unwrapCall(node: ESTree.Node | null | undefined): ESTree.CallExpression | undefined {
  if (!node) return undefined
  if (node.type === "ChainExpression" || (node.type === "UnaryExpression" && node.operator === "void")) {
    return unwrapCall(node.type === "ChainExpression" ? node.expression : node.argument)
  }
  return node.type === "CallExpression" ? node : undefined
}

function callsNotifier(call: ESTree.CallExpression, names: EffectNames) {
  const callee = unwrapType(call.callee)
  if (notifyCallee.test(calleeName(call) ?? "")) return true
  return callee?.type === "Identifier" && notifyCallee.test(names.sourceName(callee))
}

function calleeName(call: ESTree.CallExpression) {
  const callee = call.callee
  if (callee.type === "Identifier") return callee.name
  if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") return callee.property.name
  return undefined
}

function splitBody(effect: EffectFunction) {
  const body = effect.body
  if (body === null) return { setup: [], cleanup: undefined }
  if (body.type !== "BlockStatement") {
    return isFunction(body) ? { setup: [], cleanup: body } : { setup: [body], cleanup: undefined }
  }
  const statements = [...body.body]
  const last = statements.at(-1)
  if (last?.type === "ReturnStatement" && last.argument && isFunction(last.argument)) {
    return { setup: statements.slice(0, -1), cleanup: isNoop(last.argument) ? undefined : last.argument }
  }
  return { setup: statements, cleanup: undefined }
}

function isCurrentAssignment(node: ESTree.Node, value?: boolean) {
  const expression = node.type === "ExpressionStatement" ? node.expression : node
  if (expression.type !== "AssignmentExpression" || expression.left.type !== "MemberExpression") return false
  if (staticKeyName(expression.left.property, expression.left.computed) !== "current") return false
  return value === undefined || (expression.right.type === "Literal" && expression.right.value === value)
}

function leafStatements(statements: readonly ESTree.Node[]) {
  const leaves: ESTree.Node[] = []
  const pending = [...statements]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined) break
    if (node.type === "BlockStatement") {
      pending.push(...node.body)
    } else if (node.type === "IfStatement") {
      pending.push(node.consequent)
      if (node.alternate) pending.push(node.alternate)
    } else if (node.type !== "ReturnStatement" || (node.argument !== null && !isNoCleanup(node.argument))) {
      leaves.push(node)
    }
  }
  return leaves
}

// A set* function declared at the top of the file writes a module store, not
// React state, unless it is handed a state setter.
function isSetterStatement(node: ESTree.Node, names: EffectNames) {
  if (node.type !== "ExpressionStatement") return false
  const call = unwrapCall(node.expression)
  if (call?.callee.type !== "Identifier") return false
  const name = call.callee.name
  if (names.isStateSetter(call.callee)) return true
  if (!setterCallee.test(name) || timerSetters.has(name)) return false
  if (!names.isModuleFunction(call.callee)) return true
  return call.arguments.some((argument) => argument.type === "Identifier" && names.isStateSetter(argument))
}

function hasAsyncWork(nodes: readonly ESTree.Node[], effect: EffectFunction) {
  if (effect.async) return true
  const asyncLocals = new Set<string>()
  for (const node of nodes) {
    if (node.type === "FunctionDeclaration" && node.async && node.id) asyncLocals.add(node.id.name)
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init && isFunction(node.init) && node.init.async) {
      asyncLocals.add(node.id.name)
    }
  }
  return nodes.some((node) => {
    if (node.type === "AwaitExpression") return true
    if (node.type === "UnaryExpression" && node.operator === "void" && unwrapCall(node.argument)) return true
    if (node.type !== "CallExpression") return false
    const name = calleeName(node)
    if (name === "then" || name === "catch" || name === "finally" || name === "fetch" || name === "runInBackground") return true
    if (node.callee.type === "Identifier" && asyncLocals.has(node.callee.name)) return true
    return isFunction(node.callee) && node.callee.async
  })
}

function returnsCleanup(node: ESTree.Node | null | undefined): boolean {
  if (!node) return false
  if (node.type === "ReturnStatement") return node.argument !== null && !isNoCleanup(node.argument)
  if (node.type === "BlockStatement") return node.body.some((statement) => returnsCleanup(statement))
  if (node.type === "IfStatement") return returnsCleanup(node.consequent) || returnsCleanup(node.alternate)
  if (node.type === "TryStatement") return returnsCleanup(node.block) || returnsCleanup(node.handler?.body) || returnsCleanup(node.finalizer)
  if (node.type === "SwitchStatement") return node.cases.some((branch) => returnsCleanup(branch.consequent.at(-1)))
  return false
}

export function hasCleanup(effect: EffectFunction) {
  const body = effect.body
  if (body === null) return false
  if (body.type !== "BlockStatement") return !isNoCleanup(body)
  return returnsCleanup(body)
}

function isInsideHook(effect: EffectFunction) {
  let node: ESTree.Node | null | undefined = effect.parent
  while (node && !isFunction(node)) node = node.parent
  if (!node) return false
  const name = node.type === "FunctionDeclaration" ? node.id?.name : node.parent?.type === "VariableDeclarator" && node.parent.id.type === "Identifier" ? node.parent.id.name : undefined
  return /^use[A-Z0-9]/.test(name ?? "")
}

function isCurrentRead(node: ESTree.Node) {
  if (node.type !== "MemberExpression" || staticKeyName(node.property, node.computed) !== "current") return false
  return !(node.parent?.type === "AssignmentExpression" && node.parent.left === node)
}

// A hook has no element of its own for a ref callback: its unmount cleanup may
// release what a ref holds (a drag, a follower started by a handler or effect).
// A cleanup that sets a ref's .current is a mounted flag, whatever else it reads.
function releasesRefOnUnmount(effect: EffectFunction, cleanup: EffectFunction) {
  if (!isInsideHook(effect) || cleanup.body === null) return false
  const nodes = [cleanup.body, ...ownNodes(cleanup.body)]
  if (nodes.some((node) => isCurrentAssignment(node))) return false
  return nodes.some((node) => node.type === "CallExpression" && [node, ...ownNodes(node)].some(isCurrentRead))
}

// The names the effect's cleanup is: returned as it is, or called in the returned function.
function cleanupNames(effect: EffectFunction) {
  const names = new Set<string>()
  const body = effect.body
  if (body === null || body.type !== "BlockStatement") return names
  const returns = ownNodes(body).flatMap((node) => (node.type === "ReturnStatement" && node.argument ? [unwrapType(node.argument)] : []))
  for (const returned of returns) {
    if (returned?.type === "Identifier") names.add(returned.name)
    if (!returned || !isFunction(returned) || returned.body === null) continue
    for (const node of [returned.body, ...ownNodes(returned.body)]) {
      const call = unwrapCall(node)
      const callee = call && unwrapType(call.callee)
      if (callee?.type === "Identifier") names.add(callee.name)
    }
  }
  return names
}

// onX(listener) from a subscription API whose result is the cleanup subscribes;
// a parent callback's result is no cleanup.
function isSubscribeCall(call: ESTree.CallExpression, effect: EffectFunction, names: EffectNames, cleanup: ReadonlySet<string>) {
  const callee = unwrapType(call.callee)
  if (callee?.type !== "Identifier" || !names.isSubscriptionApi(callee)) return false
  let node: ESTree.Node = call
  while (node.parent && (node.parent.type === "ChainExpression" || unwrapType(node.parent) !== node.parent)) node = node.parent
  const parent = node.parent
  if (parent === effect) return names.isModuleFunction(callee)
  if (parent?.type === "ReturnStatement") return true
  if (parent?.type !== "VariableDeclarator" || parent.init !== node || parent.id.type !== "Identifier") return false
  return parent.parent?.type === "VariableDeclaration" && parent.parent.kind === "const" && cleanup.has(parent.id.name)
}

export function classifyEffect(effect: EffectFunction, names: EffectNames): RemovableEffect | undefined {
  const { setup, cleanup } = splitBody(effect)
  if (cleanup && setup.every((statement) => isCurrentAssignment(statement, true)) && !(setup.length === 0 && releasesRefOnUnmount(effect, cleanup))) {
    return "unmountOnly"
  }
  const leaves = leafStatements(setup)
  if (!cleanup && leaves.length > 0 && leaves.every((statement) => isCurrentAssignment(statement))) return "latestRef"

  const nodes = setup.flatMap((statement) => [statement, ...ownNodes(statement)])
  const calls = nodes.flatMap((node) => (node.type === "CallExpression" ? [node] : []))
  if (calls.some((call) => call.callee.type === "Identifier" && navigationCallees.has(call.callee.name))) return "navigation"
  if (calls.some((call) => calleeName(call) === "navigate")) return "navigation"
  if (hasAsyncWork(nodes, effect)) return "asyncWork"
  const cleanupCalls = cleanupNames(effect)
  if (calls.some((call) => callsNotifier(call, names) && !isSubscribeCall(call, effect, names, cleanupCalls))) return "notifyParent"
  if (calls.some((call) => call.callee.type === "MemberExpression" && calleeName(call) === "reset")) return "resetOnChange"

  if (!cleanup && leaves.length > 0 && leaves.every((statement) => isSetterStatement(statement, names))) return "derivedState"
  return undefined
}
