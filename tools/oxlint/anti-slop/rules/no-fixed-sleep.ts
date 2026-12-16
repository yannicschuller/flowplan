import { defineRule } from "@oxlint/plugins"
import type { Context, ESTree, Scope, SourceCode, Visitor } from "@oxlint/plugins"

import { allowlistSchema, reportAllowed } from "../shared/allowlist.ts"
import { canonicalPath } from "../shared/canonical-path.ts"
import { z } from "zod"

const testCallees = new Set(["test", "it", "beforeEach", "afterEach", "beforeAll", "afterAll"])

const promiseCombinators = new Set(["all", "race", "allSettled", "any"])

const timerModules = new Set(["node:timers/promises", "timers/promises"])

const pollHelperPath = "apps/web/e2e/msw/poll.ts"

export const testCodePaths = /(?:^|\/)(?:__tests?__|tests?|testing)\/|\.(?:test|spec|e2e|fixture|test-utils)\.[cm]?[jt]sx?$|^apps\/web\/e2e\//u

function isMember(node: ESTree.Node, object: string, property: string) {
  return (
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    node.object.name === object &&
    node.property.type === "Identifier" &&
    !node.computed &&
    node.property.name === property
  )
}

function isWaitForTimeout(node: ESTree.Node) {
  return node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier" && node.property.name === "waitForTimeout"
}

function isSetTimeout(node: ESTree.Node) {
  return (
    (node.type === "Identifier" && node.name === "setTimeout") ||
    isMember(node, "global", "setTimeout") ||
    isMember(node, "globalThis", "setTimeout") ||
    isMember(node, "window", "setTimeout")
  )
}

const calleeRoot: (node: ESTree.Node) => string | undefined = (node) => {
  if (node.type === "CallExpression") {
    return calleeRoot(node.callee)
  }

  if (node.type === "MemberExpression") {
    return calleeRoot(node.object)
  }

  if (node.type === "TaggedTemplateExpression") {
    return calleeRoot(node.tag)
  }

  return node.type === "Identifier" ? node.name : undefined
}

const functionTypes = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"])

const loopTypes = new Set(["WhileStatement", "DoWhileStatement", "ForStatement", "ForInStatement", "ForOfStatement"])

function enclosingFunction(node: ESTree.Node) {
  let current: ESTree.Node | null = node.parent

  while (current && !functionTypes.has(current.type)) {
    current = current.parent
  }

  return current
}

const timerScopeCallees = new Set(["test", "it", "describe", "suite"])

function isInlineCallback(fn: ESTree.Node) {
  const call = fn.parent

  if (fn.type === "FunctionDeclaration" || call?.type !== "CallExpression" || call.callee === fn) {
    return false
  }

  const name = calleeRoot(call.callee) ?? ""

  return !testCallees.has(name) && !timerScopeCallees.has(name)
}

function isPromiseCombinatorCall(node: ESTree.Node): node is ESTree.CallExpression {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.object.type === "Identifier" &&
    node.callee.object.name === "Promise" &&
    node.callee.property.type === "Identifier" &&
    promiseCombinators.has(node.callee.property.name)
  )
}

function isConsumed(call: ESTree.Node) {
  let current = call

  for (let parent = current.parent; parent; parent = current.parent) {
    switch (parent.type) {
      case "AwaitExpression":
      case "ReturnStatement":
        return true
      case "ArrowFunctionExpression":
        return parent.body === current
      case "ChainExpression":
      case "ArrayExpression":
        break
      case "MemberExpression":
        if (parent.object !== current) {
          return false
        }

        break
      case "CallExpression":
        if (parent.callee !== current && !isPromiseCombinatorCall(parent)) {
          return false
        }

        break
      default:
        return false
    }

    current = parent
  }

  return false
}

function runsInline(fn: ESTree.Node) {
  const call = fn.parent

  if (fn.type === "FunctionDeclaration" || call?.type !== "CallExpression") {
    return false
  }

  if (call.callee === fn) {
    return isConsumed(call)
  }

  const name = calleeRoot(call.callee) ?? ""

  if (testCallees.has(name) || timerScopeCallees.has(name)) {
    return false
  }

  return inlineRunners.has(calledName(call) ?? "") || isConsumed(call)
}

function inLoop(node: ESTree.Node) {
  let current: ESTree.Node | null = node.parent

  while (current) {
    if (functionTypes.has(current.type) && !runsInline(current)) {
      return false
    }

    if (loopTypes.has(current.type)) {
      return true
    }

    current = current.parent
  }

  return false
}

function namedFunction(node: ESTree.Node) {
  let fn = enclosingFunction(node)

  while (fn !== null && isInlineCallback(fn)) {
    fn = enclosingFunction(fn)
  }

  return fn
}

const hookCallees = new Set(["beforeEach", "beforeAll", "afterEach", "afterAll"])

const testBodyCallees = new Set(["test", "it"])

const afterEachSleepers = new Set(["test", "it", "beforeEach", "afterEach", "afterAll"])

interface FakeTimerScope {
  readonly node: ESTree.Node | null
  readonly viaHook: boolean
  readonly hook: string | null
}

interface HookRestore {
  readonly node: ESTree.Node
  readonly scope: ESTree.Node | null
  readonly hook: string
  readonly fn: ESTree.Node
}

function callbackName(fn: ESTree.Node) {
  const call = fn.parent

  return call?.type === "CallExpression" && call.callee !== fn ? (calleeRoot(call.callee) ?? null) : null
}

function ownerOf(node: ESTree.Node) {
  for (let fn = enclosingFunction(node); fn; fn = enclosingFunction(fn)) {
    if (fn.type === "FunctionDeclaration") {
      return null
    }

    const name = callbackName(fn)

    if (name !== null && testCallees.has(name)) {
      return fn
    }

    if (name !== null && timerScopeCallees.has(name)) {
      return null
    }
  }

  return null
}

function phaseOf(node: ESTree.Node) {
  const owner = ownerOf(node)

  return owner === null ? null : callbackName(owner)
}

function inTestBody(node: ESTree.Node) {
  return ownerOf(node) !== null
}

function callbackKind(fn: ESTree.Node) {
  const call = fn.parent

  if (call?.type !== "CallExpression" || call.callee === fn) {
    return "ordinary"
  }

  const root = calleeRoot(call.callee) ?? ""

  if (timerScopeCallees.has(root)) {
    return "scope"
  }

  return hookCallees.has(root) ? "hook" : "ordinary"
}

function scopeFrom(start: ESTree.Node | null): FakeTimerScope | null {
  let hook: string | null = null

  for (let fn = start; fn; fn = enclosingFunction(fn)) {
    const kind = callbackKind(fn)

    if (kind === "scope") {
      return { node: fn, viaHook: hook !== null, hook }
    }

    if (kind === "ordinary") {
      return null
    }

    hook ??= callbackName(fn)
  }

  return { node: null, viaHook: hook !== null, hook }
}

function fakeTimerScope(node: ESTree.Node) {
  return scopeFrom(enclosingFunction(node))
}

function stringValues(node: ESTree.ArrayExpression) {
  return node.elements.flatMap((element) => (element?.type === "Literal" ? (z.string().safeParse(element.value).data ?? []) : []))
}

function optionName(property: ESTree.ObjectProperty | ESTree.ObjectMethodProperty) {
  if (property.computed) {
    return null
  }

  if (property.key.type === "Identifier") {
    return property.key.name
  }

  return property.key.type === "Literal" ? String(property.key.value) : null
}

function optionFakesSleeps(property: ESTree.ObjectProperty | ESTree.ObjectMethodProperty) {
  const name = optionName(property)

  if (name === "shouldAdvanceTime") {
    return property.value.type === "Literal" && property.value.value === false
  }

  if (name === "toFake") {
    return property.value.type === "ArrayExpression" && stringValues(property.value).includes("setTimeout")
  }

  return true
}

function fakesSleeps(call: ESTree.CallExpression) {
  const [options] = call.arguments

  if (options === undefined) {
    return true
  }

  if (options.type !== "ObjectExpression") {
    return false
  }

  return options.properties.every((property) => property.type === "Property" && optionName(property) !== null && optionFakesSleeps(property))
}

function contains(outer: ESTree.Node | null, inner: ESTree.Node) {
  return outer === null || (outer.range[0] <= inner.range[0] && inner.range[1] <= outer.range[1])
}

function enclosingBlock(node: ESTree.Node) {
  let current: ESTree.Node | null = node.parent

  while (current && current.type !== "BlockStatement" && current.type !== "Program") {
    if (functionTypes.has(current.type)) {
      return null
    }

    current = current.parent
  }

  return current
}

function liftFinalizer(block: ESTree.Node | null) {
  let current = block

  while (current?.type === "BlockStatement" && current.parent?.type === "TryStatement" && current.parent.finalizer === current) {
    const outer: ESTree.Node | null = current.parent.parent

    if (outer?.type !== "BlockStatement" && outer?.type !== "Program") {
      return null
    }

    current = outer
  }

  return current
}

function climbToStatement(node: ESTree.Node) {
  let current = node

  while (
    current.parent &&
    (current.parent.type === "AwaitExpression" ||
      (current.parent.type === "UnaryExpression" && current.parent.operator === "void") ||
      (current.parent.type === "MemberExpression" && current.parent.object === current) ||
      (current.parent.type === "CallExpression" && current.parent.callee === current))
  ) {
    current = current.parent
  }

  return current
}

function isUnconditionalIn(restore: ESTree.Node, block: ESTree.Node) {
  const statement = climbToStatement(restore).parent

  return statement?.type === "ExpressionStatement" && statement.parent === block
}

function restoreFunction(top: ESTree.Node) {
  const holder = top.parent

  if (holder?.type === "ArrowFunctionExpression" && holder.body === top) {
    return holder
  }

  if (holder?.type !== "ExpressionStatement") {
    return null
  }

  const block = liftFinalizer(holder.parent)
  const fn = block?.type === "BlockStatement" ? block.parent : null

  return fn && functionTypes.has(fn.type) ? fn : null
}

const inlineRunners = new Set(["act", "flushSync"])

function calledName(call: ESTree.CallExpression) {
  if (call.callee.type === "Identifier") {
    return call.callee.name
  }

  return call.callee.type === "MemberExpression" && !call.callee.computed && call.callee.property.type === "Identifier"
    ? call.callee.property.name
    : null
}

function inlineRunner(node: ESTree.Node) {
  const fn = restoreFunction(climbToStatement(node))
  const call = fn?.parent

  if (!fn || fn.type === "FunctionDeclaration" || call?.type !== "CallExpression" || call.callee === fn) {
    return null
  }

  const runsNow = call.parent?.type === "AwaitExpression" || inlineRunners.has(calledName(call) ?? "")

  return runsNow && isInlineCallback(fn) ? call : null
}

function restoreAnchor(node: ESTree.Node) {
  let current = node

  for (let host = inlineRunner(current); host !== null; host = inlineRunner(current)) {
    current = host
  }

  return current
}

interface Restore {
  readonly raw: ESTree.Node
  readonly anchor: ESTree.Node
}

function restoredBefore(restoreCall: Restore, fake: ESTree.Node, sleep: ESTree.Node) {
  const restore = contains(restoreCall.anchor, sleep) ? restoreCall.raw : restoreCall.anchor
  const inner = enclosingBlock(restore)

  if (inner === null || !isUnconditionalIn(restore, inner)) {
    return false
  }

  const block = liftFinalizer(inner)

  if (block === null) {
    return false
  }

  const holdsFake = contains(block, fake)
  const holdsSleep = contains(block, sleep)

  if (!holdsFake && !holdsSleep) {
    return false
  }

  return !(holdsFake && restore.range[0] < fake.range[1]) && !(holdsSleep && restore.range[1] > sleep.range[0])
}

function fakesAt(fake: { node: ESTree.Node; scope: FakeTimerScope }, sleep: ESTree.Node) {
  const phase = phaseOf(sleep)

  if (fake.scope.hook === "beforeEach" && (phase === "beforeAll" || phase === "afterAll")) {
    return false
  }

  const coversAll = fake.scope.node === null && !fake.scope.viaHook

  return contains(fake.scope.node, sleep) && (coversAll || fake.node.range[1] <= sleep.range[0])
}

function isScopeBlock(block: ESTree.Node | null | undefined) {
  if (block?.type === "Program") {
    return true
  }

  return block?.type === "BlockStatement" && block.parent !== null && functionTypes.has(block.parent.type)
}

function isBodyStatement(call: ESTree.Node) {
  const current = climbToStatement(call)
  const holder = current.parent

  if (holder?.type === "ArrowFunctionExpression") {
    return holder.body === current
  }

  return holder?.type === "ExpressionStatement" && isScopeBlock(liftFinalizer(holder.parent))
}

function within(inner: ESTree.Node | null, outer: ESTree.Node | null) {
  return outer === null || (inner !== null && contains(outer, inner))
}

function persistentFake(fake: { scope: FakeTimerScope }) {
  const inTest = fake.scope.node !== null && testBodyCallees.has(callbackName(fake.scope.node) ?? "")

  return fake.scope.hook !== "beforeEach" && !inTest
}

function suiteOf(owner: ESTree.Node) {
  return fakeTimerScope(owner)?.node ?? null
}

function afterRegion(region: ESTree.Node, sleep: ESTree.Node, tests: readonly ESTree.Node[]) {
  const owner = ownerOf(sleep)

  if (owner === null) {
    return false
  }

  const suite = suiteOf(owner)
  const later = region.range[1] <= sleep.range[0]
  const around = suite !== region && contains(suite, region)

  switch (callbackName(owner)) {
    case "test":
    case "it":
      return later
    case "beforeAll":
      return later && !around
    case "afterAll":
      return later || around
    case "beforeEach":
    case "afterEach":
      return later || (around && tests.some((test) => test.range[0] >= region.range[1] && contains(suite, test)))
    default:
      return false
  }
}

function ranFirst(restore: HookRestore, owner: ESTree.Node, sleep: ESTree.Node) {
  if (owner === restore.fn) {
    return restore.node.range[1] <= sleep.range[0]
  }

  const suite = suiteOf(owner)

  if (suite === restore.scope) {
    return restore.fn.range[0] > owner.range[0]
  }

  return restore.scope !== null && contains(suite, restore.scope)
}

function afterHookRestoreEnds(restore: HookRestore, fake: { node: ESTree.Node; scope: FakeTimerScope }, sleep: ESTree.Node) {
  const owner = ownerOf(sleep)
  const phase = owner === null ? null : callbackName(owner)
  const sameHook = owner === restore.fn && restore.node.range[1] > sleep.range[0]

  if (owner === null || phase === null) {
    return false
  }

  if (restore.hook === "afterAll") {
    return phase === "afterAll" && contains(restore.scope, sleep) && ranFirst(restore, owner, sleep)
  }

  if (!persistentFake(fake)) {
    return phase === "afterEach" && ranFirst(restore, owner, sleep)
  }

  return contains(restore.scope, sleep) && afterEachSleepers.has(phase) && !sameHook
}

function hookRestoreEnds(
  restore: HookRestore,
  fake: { node: ESTree.Node; scope: FakeTimerScope },
  sleep: ESTree.Node,
  tests: readonly ESTree.Node[],
) {
  if (restore.hook === "afterEach" || restore.hook === "afterAll") {
    const regional =
      persistentFake(fake) && restore.scope !== null && within(restore.scope, fake.scope.node) && afterRegion(restore.scope, sleep, tests)

    return afterHookRestoreEnds(restore, fake, sleep) || regional
  }

  if (!contains(restore.scope, sleep)) {
    return false
  }

  const owner = ownerOf(sleep)

  if (!within(restore.scope, fake.scope.node)) {
    return false
  }

  if (restore.scope === fake.scope.node && restore.node.range[0] < fake.node.range[1]) {
    return false
  }

  const sleepScope = owner === null ? null : scopeFrom(owner)
  const sameHookScope = sleepScope?.viaHook === true && sleepScope.node === restore.scope

  return !(sameHookScope && restore.node.range[1] > sleep.range[0])
}

function testRestore(node: ESTree.Node): ESTree.Node | null {
  const fn = restoreFunction(climbToStatement(node))
  const call = fn?.parent

  if (!fn) {
    return null
  }

  if (testBodyCallees.has(callbackName(fn) ?? "")) {
    return fn
  }

  if (fn.type === "FunctionDeclaration" || call?.type !== "CallExpression" || call.callee === fn) {
    return null
  }

  return callbackName(fn) === "onTestFinished" || inlineRunner(node) === call ? testRestore(call) : null
}

function unfaked(sleep: ESTree.Node) {
  return sleep.type === "CallExpression" && isMember(sleep.callee, "scheduler", "wait")
}

const settleMethods = new Set(["then", "catch", "finally"])

function peelSettle(node: ESTree.Node) {
  let current = node

  while (
    current.type === "CallExpression" &&
    current.callee.type === "MemberExpression" &&
    !current.callee.computed &&
    current.callee.property.type === "Identifier" &&
    settleMethods.has(current.callee.property.name)
  ) {
    current = current.callee.object
  }

  return current
}

function sharesRun(from: ESTree.Node, declared: ESTree.Node) {
  const target = enclosingFunction(declared)
  let fn = enclosingFunction(from)

  while (fn !== null && fn !== target && isInlineCallback(fn)) {
    fn = enclosingFunction(fn)
  }

  return fn === target
}

export interface Sleep {
  readonly report: ESTree.Node
  readonly timer: ESTree.Node
  readonly message: "sleep" | "timeout"
}

function hookRestore(node: ESTree.Node): HookRestore | null {
  const fn = enclosingFunction(node)

  if (fn === null) {
    return null
  }

  if (callbackKind(fn) !== "hook") {
    const host = inlineRunner(node)

    return host === null ? null : hookRestore(host)
  }

  if (!isBodyStatement(node)) {
    return null
  }

  const scope = fakeTimerScope(node)

  return scope === null || scope.hook === null ? null : { node, scope: scope.node, hook: scope.hook, fn }
}

function isViChain(node: ESTree.Node): boolean {
  if (node.type === "Identifier") {
    return node.name === "vi"
  }

  return node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && isViChain(node.callee.object)
}

function isRestoreCall(callee: ESTree.Node) {
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "useRealTimers" &&
    isViChain(callee.object)
  )
}

function functionName(fn: ESTree.Node) {
  if (fn.type === "FunctionDeclaration" || fn.type === "FunctionExpression") {
    if (fn.id) {
      return fn.id.name
    }
  }

  const holder = fn.parent

  return holder?.type === "VariableDeclarator" && holder.id.type === "Identifier" ? holder.id.name : undefined
}

function isZeroDelay(delay: ESTree.Node | undefined) {
  return delay === undefined || (delay.type === "Literal" && delay.value === 0)
}

const timerMethods = new Set(["ref", "unref", "refresh"])

function unwrapTimer(node: ESTree.Node | null | undefined) {
  let current = node

  while (
    current?.type === "CallExpression" &&
    current.callee.type === "MemberExpression" &&
    !current.callee.computed &&
    current.callee.property.type === "Identifier" &&
    timerMethods.has(current.callee.property.name)
  ) {
    current = current.callee.object
  }

  return current
}

function timerCalls(body: ESTree.Node | null) {
  const nodes: (ESTree.Node | null | undefined)[] = []

  if (body?.type !== "BlockStatement") {
    nodes.push(body)
  } else {
    for (const statement of body.body) {
      if (statement.type === "ExpressionStatement") {
        nodes.push(statement.expression)
      } else if (statement.type === "ReturnStatement") {
        nodes.push(statement.argument)
      } else if (statement.type === "VariableDeclaration") {
        nodes.push(...statement.declarations.map((declarator) => declarator.init))
      }
    }
  }

  return nodes.flatMap((node) => {
    const call = unwrapTimer(node?.type === "UnaryExpression" && node.operator === "void" ? node.argument : node)

    return call?.type === "CallExpression" && isSetTimeout(call.callee) ? [call] : []
  })
}

function callsResolver(node: ESTree.Node | null | undefined, name: string) {
  const call = node?.type === "UnaryExpression" && node.operator === "void" ? node.argument : node
  return call?.type === "CallExpression" && call.callee.type === "Identifier" && call.callee.name === name
}

function resolverCall(statement: ESTree.Node) {
  if (statement.type === "ExpressionStatement") {
    return statement.expression
  }

  return statement.type === "ReturnStatement" ? statement.argument : null
}

function callsOnly(body: ESTree.Node | null, name: string) {
  if (body?.type !== "BlockStatement") {
    return callsResolver(body, name)
  }

  for (const statement of body.body) {
    if (callsResolver(resolverCall(statement), name)) {
      return true
    }

    if (statement.type === "ReturnStatement" || statement.type === "ThrowStatement") {
      return false
    }
  }

  return false
}

function resolvesWith(call: ESTree.CallExpression, resolver: string) {
  const [handler] = call.arguments

  if (handler?.type === "Identifier") {
    return handler.name === resolver
  }

  return (handler?.type === "ArrowFunctionExpression" || handler?.type === "FunctionExpression") && callsOnly(handler.body, resolver)
}

function resolvingTimer(node: ESTree.NewExpression) {
  const [executor] = node.arguments

  if (!executor || (executor.type !== "ArrowFunctionExpression" && executor.type !== "FunctionExpression")) {
    return null
  }

  const settlers = executor.params.slice(0, 2).flatMap((param) => (param.type === "Identifier" ? [param.name] : []))

  return timerCalls(executor.body).find((call) => settlers.some((settler) => resolvesWith(call, settler))) ?? null
}

function timerDelay(node: ESTree.Node) {
  if (node.type === "NewExpression") {
    return resolvingTimer(node)?.arguments[1]
  }

  return node.type === "CallExpression" ? node.arguments[0] : undefined
}

export const pacedDirective = /^[ \t]*paced:[ \t]*\S/u

const statementParents = new Set(["BlockStatement", "Program", "SwitchCase", "StaticBlock"])

function owningStatement(node: ESTree.Node) {
  let current = node

  while (current.parent && !statementParents.has(current.parent.type)) {
    current = current.parent
  }

  return current
}

export function isPaced(sourceCode: SourceCode, node: ESTree.Node) {
  const statement = owningStatement(node)
  const comment = sourceCode.getCommentsBefore(statement).at(-1)

  return (
    comment !== undefined &&
    comment.type === "Line" &&
    pacedDirective.test(comment.value) &&
    /^[ \t]*\/\//u.test(sourceCode.getText(comment, comment.loc.start.column)) &&
    /^[ \t]*\r?\n[ \t]*$/u.test(sourceCode.text.slice(comment.range[1], statement.range[0]))
  )
}

type SleepHandler = (program: ESTree.Program, real: readonly Sleep[], pollHelper: boolean) => void

export const noFixedSleep = defineRule({
  meta: {
    type: "problem",
    schema: allowlistSchema,
    docs: {
      description: "Disallow awaiting a fixed real-time sleep in a test or hook body, or inside a loop or self-recursive poll helper in test code.",
    },
    messages: {
      timeout:
        "Racing a timer against the operation guesses how long it takes. Await the operation with its own timeout or an AbortSignal (AbortSignal.timeout) instead of Promise.race with a sleep.",
      sleep:
        "Replace this fixed sleep with a signal: await the operation itself or a promise its handler resolves. To move time, use vi.useFakeTimers() and advance it. A sleep guesses how long real work takes and fails under CPU load.",
      stale:
        "This file now has {{count}} fixed sleeps; lower its no-fixed-sleep allowlist entry for {{path}} in oxlint.strict.mjs to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    return sleepVisitor(context, (program, real, pollHelper) => {
      const unpaced = real.filter(({ report }) => !isPaced(context.sourceCode, report))
      const messages = new Map(unpaced.map(({ report, message }) => [report, message]))

      reportAllowed(context, program, pollHelper ? [] : unpaced.map(({ report }) => report), (node) => messages.get(node) ?? "sleep")
    })
  },
})

export function sleepVisitor(context: Context, handle: SleepHandler): Visitor {
  const file = canonicalPath(context.physicalFilename)
  const testCode = testCodePaths.test(file)
  const pollHelper = file === pollHelperPath
  const timers = new Set<string>()
  const timerNamespaces = new Set<string>()
  const sleeps: Sleep[] = []
  const candidates: Sleep[] = []
  const callsByFunction = new Map<ESTree.Node, Set<string>>()
  const fakeTimers: { node: ESTree.Node; scope: FakeTimerScope }[] = []
  const restores: Restore[] = []
  const hookRestores: HookRestore[] = []
  const testRestores: { node: ESTree.Node; test: ESTree.Node }[] = []
  const tests: ESTree.Node[] = []

  function record(node: ESTree.Node, sleep: ESTree.Node, message: Sleep["message"] = "sleep") {
    if (!isSleep(sleep) || isZeroDelay(timerDelay(sleep))) {
      return
    }

    const entry = { report: node, timer: sleep, message }

    if (inTestBody(node)) {
      sleeps.push(entry)
    } else if (testCode) {
      candidates.push(entry)
    }
  }

  function recordFunction(node: ESTree.ArrowFunctionExpression | ESTree.Function) {
    if (testBodyCallees.has(callbackName(node) ?? "")) {
      tests.push(node)
    }

    if (node.type === "ArrowFunctionExpression" && node.body.type !== "BlockStatement") {
      record(node.body, peelSettle(node.body))
    }
  }

  function stale(fake: { node: ESTree.Node; scope: FakeTimerScope }, restore: { node: ESTree.Node; test: ESTree.Node }) {
    const refaked = fakeTimers.some((other) => contains(restore.test, other.node) && other.node.range[0] > restore.node.range[0])

    return persistentFake(fake) && within(restore.test, fake.scope.node) && !refaked
  }

  function recordCall(node: ESTree.CallExpression) {
    if (node.callee.type !== "Identifier") {
      return
    }

    for (let fn = enclosingFunction(node); fn; fn = enclosingFunction(fn)) {
      const names = callsByFunction.get(fn) ?? new Set<string>()

      names.add(node.callee.name)
      callsByFunction.set(fn, names)
    }
  }

  function inPollHelper(node: ESTree.Node) {
    if (inLoop(node)) {
      return true
    }

    const fn = namedFunction(node)
    const name = fn ? functionName(fn) : undefined

    return fn !== null && name !== undefined && (callsByFunction.get(fn)?.has(name) ?? false)
  }

  function isNamespaceSetTimeout(callee: ESTree.Node) {
    return (
      callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.object.type === "Identifier" &&
      timerNamespaces.has(callee.object.name) &&
      callee.property.type === "Identifier" &&
      callee.property.name === "setTimeout"
    )
  }

  function isSleep(node: ESTree.Node) {
    if (node.type === "NewExpression") {
      return node.callee.type === "Identifier" && node.callee.name === "Promise" && resolvingTimer(node) !== null
    }

    if (node.type !== "CallExpression") {
      return false
    }

    return (
      (node.callee.type === "Identifier" && timers.has(node.callee.name)) ||
      isNamespaceSetTimeout(node.callee) ||
      isMember(node.callee, "scheduler", "wait") ||
      isMember(node.callee, "Bun", "sleep") ||
      (isWaitForTimeout(node.callee) && inLoop(node))
    )
  }

  function boundSleep(name: string, from: ESTree.Node) {
    const writes = (variableOf(from, name)?.references ?? [])
      .flatMap((reference) => (reference.isWrite() && reference.writeExpr ? [reference.writeExpr] : []))
      .filter((write) => write.range[1] <= from.range[0] && sharesRun(from, write))
      .sort((left, right) => right.range[0] - left.range[0])

    for (const write of writes) {
      const timer = peelSettle(write)

      if (isSleep(timer)) {
        return timer
      }
    }

    return null
  }

  function resolveSleep(node: ESTree.Node | null, from: ESTree.Node) {
    const peeled = node === null ? null : peelSettle(node)

    if (peeled === null) {
      return null
    }

    if (peeled.type === "Identifier") {
      return boundSleep(peeled.name, from)
    }

    return isSleep(peeled) ? peeled : null
  }

  function awaitedSleep(node: ESTree.AwaitExpression): Pick<Sleep, "timer" | "message"> {
    const argument = peelSettle(node.argument)

    if (argument.type === "Identifier") {
      return { timer: boundSleep(argument.name, node) ?? argument, message: "sleep" }
    }

    if (!isPromiseCombinatorCall(argument) || argument.arguments[0]?.type !== "ArrayExpression") {
      return { timer: argument, message: "sleep" }
    }

    const resolved = argument.arguments[0].elements.map((element) => resolveSleep(element, node))
    const timers = resolved.flatMap((timer) => (timer !== null && !isZeroDelay(timerDelay(timer)) ? [timer] : []))
    const [first] = timers
    const racing =
      argument.callee.type === "MemberExpression" && argument.callee.property.type === "Identifier" && argument.callee.property.name === "race"

    if (first === undefined) {
      return { timer: argument, message: "sleep" }
    }

    return { timer: first, message: racing && resolved.includes(null) ? "timeout" : "sleep" }
  }

  function variableOf(from: ESTree.Node, name: string) {
    for (let scope: Scope | null = context.sourceCode.getScope(from); scope !== null; scope = scope.upper) {
      const variable = scope.set.get(name)

      if (variable) {
        return variable
      }
    }

    return null
  }

  return {
    ImportDeclaration(node) {
      if (!timerModules.has(node.source.value)) {
        return
      }

      for (const specifier of node.specifiers) {
        if (specifier.type !== "ImportSpecifier") {
          timerNamespaces.add(specifier.local.name)
        } else if (specifier.imported.type === "Identifier" && specifier.imported.name === "setTimeout") {
          timers.add(specifier.local.name)
        } else if (specifier.imported.type === "Identifier" && specifier.imported.name === "default") {
          timerNamespaces.add(specifier.local.name)
        }
      }
    },
    CallExpression(node) {
      if (isMember(node.callee, "vi", "useFakeTimers") && fakesSleeps(node) && isBodyStatement(node)) {
        const scope = fakeTimerScope(node)

        if (scope !== null && scope.hook !== "afterEach" && scope.hook !== "afterAll") {
          fakeTimers.push({ node, scope })
        }
      }

      if (isRestoreCall(node.callee)) {
        restores.push({ raw: node, anchor: restoreAnchor(node) })

        const hook = hookRestore(node)

        if (hook !== null) {
          hookRestores.push(hook)
        }

        const test = testRestore(node)

        if (test !== null) {
          testRestores.push({ node, test })
        }
      }

      if (testCode) {
        recordCall(node)
      }
    },
    ArrowFunctionExpression: recordFunction,
    FunctionExpression: recordFunction,
    AwaitExpression(node) {
      const { timer, message } = awaitedSleep(node)

      record(node, timer, message)
    },
    ReturnStatement(node) {
      if (node.argument) {
        record(node.argument, peelSettle(node.argument))
      }
    },
    "Program:exit"(program) {
      const polling = candidates.filter((candidate) => inPollHelper(candidate.report))
      const real = [...sleeps, ...polling].filter(
        ({ timer }) =>
          unfaked(timer) ||
          !fakeTimers.some(
            (fake) =>
              fakesAt(fake, timer) &&
              !restores.some((restore) => restoredBefore(restore, fake.node, timer)) &&
              !hookRestores.some((restore) => hookRestoreEnds(restore, fake, timer, tests)) &&
              !testRestores.some((restore) => stale(fake, restore) && afterRegion(restore.test, timer, tests)),
          ),
      )

      handle(program, real, pollHelper)
    },
  }
}
