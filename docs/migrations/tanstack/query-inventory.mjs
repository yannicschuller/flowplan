// Run from the checkout root with node docs/migrations/tanstack/query-inventory.mjs
import { parse } from "@babel/parser"
import { readFileSync, writeFileSync, readdirSync } from "node:fs"
import { dirname, join, normalize } from "node:path"
import { z } from "zod"
const root = "docs/migrations/tanstack"
const sources = new Set(
  ["src", "modules", "app"].flatMap((dir) =>
    readdirSync(dir, { recursive: true })
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts") && !f.endsWith(".gen.ts"))
      .map((f) => join(dir, f)),
  ),
)
function resolve(file, spec) {
  const base = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? normalize(join(dirname(file), spec)) : null
  if (!base) return ""
  return [base, base + ".ts", base + ".tsx", base + "/index.ts", base + "/index.tsx"].find((s) => sources.has(s))
}
const functions = new Map(),
  callers = new Map(),
  calls = [],
  reads = []
const transports = new Set([
  "fetch",
  "api",
  "apiIfChanged",
  "getJson",
  "postJson",
  "useSettingsResource",
  "usePanelQuery",
  "useQuery",
  "useMutation",
  "useInfiniteQuery",
  "useSuspenseQuery",
])
const nameOf = (n) => n?.name ?? n?.property?.name ?? n?.value
const fnKinds = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod"])
const trigger = (name) => {
  if (/^use(Layout)?Effect$/.test(name)) return "effect"
  if (/^(usePanelQuery|useQuery|useInfiniteQuery|useSuspenseQuery|queryFn|queryOptions)$/.test(name)) return "query"
  if (/^(useMutation|mutationFn|mutationOptions|onMutate)$/.test(name)) return "mutation"
  if (/^(setInterval|setTimeout|requestAnimationFrame|schedule|poll)$/.test(name)) return "timer"
  if (/^(subscribe|addEventListener|onmessage|onMessage|onChangeEvent|listen|observe|onUpdate|watch)$/.test(name)) return "subscription"
  if (/^(loader|beforeLoad|createServerOnlyFn|GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(name)) return "server"
  if (/^on[A-Z]/.test(name)) return "interaction"
}
function edge(target, caller, kind) {
  if (!target) return
  if (!callers.has(target)) callers.set(target, [])
  callers.get(target).push({ caller, kind })
}
for (const file of sources) {
  const source = readFileSync(file, "utf8")
  const ast = parse(source, { sourceType: "module", plugins: ["typescript", ...(file.endsWith(".tsx") ? ["jsx"] : [])] })
  const text = (n) => (n ? source.slice(n.start, n.end).replace(/\s+/g, " ").slice(0, 220) : "")
  const imports = new Map(),
    aliases = new Map()
  const id = (name) => file + "#" + name
  for (const n of ast.program.body)
    if (n.type === "ImportDeclaration") {
      const target = resolve(file, n.source.value)
      for (const spec of n.specifiers) {
        const name = nameOf(spec.imported) ?? spec.local.name
        if (target) imports.set(spec.local.name, target + "#" + name)
        if (transports.has(name)) aliases.set(spec.local.name, name)
      }
    }
  const lookup = (name) => imports.get(name) ?? id(name)
  const context = (parent, grandparent) => {
    if (parent?.type === "CallExpression") return nameOf(parent.callee)
    if (parent?.type === "ObjectProperty") return nameOf(parent.key)
    if (parent?.type === "JSXExpressionContainer") return nameOf(grandparent?.name)
  }
  function walk(node, fn = null, p = null, g = null) {
    if (!node || !node.type) return
    const own =
      nameOf(node.id) ??
      nameOf(node.key) ??
      (p?.type === "VariableDeclarator" ? nameOf(p.id) : p?.type === "CallExpression" && g?.type === "VariableDeclarator" ? nameOf(g.id) : undefined)
    if (fnKinds.has(node.type)) {
      const key = id(own ?? node.start)
      const kind = trigger(context(p, g)) ?? trigger(own)
      functions.set(key, { name: own, kind, file, line: node.loc.start.line })
      if (fn && fn !== key && !node.id) edge(key, fn, kind)
      if (p?.type === "ExportDefaultDeclaration") edge(key, id("default"))
      fn = key
    }
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && node.init?.type === "Identifier") {
      const alias = aliases.get(node.init.name) ?? node.init.name
      if (transports.has(alias)) aliases.set(node.id.name, alias)
      edge(lookup(node.init.name), lookup(node.id.name))
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const invoked = nameOf(node.callee)
      const name = aliases.get(invoked) ?? invoked
      if (z.string().safeParse(name).success) {
        if (fn && node.callee.type === "Identifier") edge(lookup(invoked), fn)
        for (const arg of node.arguments) if (arg.type === "Identifier" && trigger(name)) edge(lookup(arg.name), fn, trigger(name))
        const first = text(node.arguments[0])
        const body = text(node.arguments[1])
        const method =
          name === "fetch"
            ? (body.match(/method:\s*["'`]([A-Z]+)/)?.[1] ?? (body && !body.startsWith("{") ? "dynamic" : "GET"))
            : name === "api"
              ? body && body !== "undefined"
                ? "POST"
                : "GET"
              : name === "postJson"
                ? "POST"
                : name === "useMutation"
                  ? "mutation"
                  : "GET"
        if (transports.has(name) && !(name === "api" && node.callee.type !== "Identifier")) {
          reads.push({
            file,
            line: node.loc.start.line,
            fn,
            name,
            transport: invoked,
            method,
            endpoint: first,
            body,
            signal: /\bsignal\b/.test(text(node)),
            owner: own,
          })
        } else if (
          first.includes("/api/") &&
          [
            "useLive",
            "streamAiFrom",
            "ask",
            "run",
            "post",
            "tracked",
            "load",
            "request",
            "sendWithProgress",
            "call",
            "fetchJson",
            "answer",
            "sendBeacon",
            "source",
            "inParts",
            "aiFetch",
            "fetchOne",
            "transcriptResponse",
          ].includes(name)
        )
          calls.push({ file, line: node.loc.start.line, fn, name, transport: invoked, method: "wrapper", endpoint: first, body })
      }
    }
    if (node.type === "JSXExpressionContainer" && node.expression?.type === "Identifier" && p?.type === "JSXAttribute")
      edge(lookup(node.expression.name), fn, trigger(nameOf(p.name)))
    for (const [k, v] of Object.entries(node))
      if (!["loc", "leadingComments", "trailingComments", "extra"].includes(k)) {
        if (Array.isArray(v)) {
          for (const child of v) walk(child, fn, node, p)
        } else if (z.object({ type: z.unknown() }).safeParse(v).success && v.type) walk(v, fn, node, p)
      }
  }
  walk(ast.program)
}
function contexts(fn) {
  const seen = new Set(),
    queue = [fn],
    found = new Set()
  while (queue.length && seen.size < 500) {
    const key = queue.shift()
    if (!key || seen.has(key)) continue
    seen.add(key)
    if (functions.get(key)?.kind) {
      found.add(functions.get(key).kind)
      continue
    }
    for (const { caller, kind } of callers.get(key) ?? []) {
      if (kind) found.add(kind)
      else queue.push(caller)
    }
  }
  return [...found].sort()
}
// Reviewed feature ownership of reads which static traversal reaches from effects.
// Keep this list explicit so a new filename cannot be silently marked reviewed.
function effectOwner(file, endpoint) {
  const name = file
    .split("/")
    .pop()
    .replace(/\.tsx?$/, "")
  if (/^\x60?\/?api\/pages\/\$/i.test(endpoint) && /calendar-wizard|tasks-to-database|ai-panel|facilitation|timeline-item/.test(name))
    return "page-snapshot"
  const groups = {
    "auth-or-grant": [
      "dead-man-switch",
      "integration-settings",
      "my-sessions",
      "caldav-profile",
      "calendar-subscribe",
      "share-password-form",
      "page-people",
      "sso-wizard",
      "publication-domain",
      "webhook-settings",
      "inbound-mail-settings",
      "freebusy-setting",
    ],
    "subscription-or-realtime": [
      "instance-notices",
      "call-panel",
      "waiting-room",
      "chat-conversation",
      "chat-dialogs",
      "typing",
      "comment-hub",
      "inline-comments",
      "board-comment",
      "row-timer",
      "push-settings",
      "notebook-audio",
    ],
    "page-snapshot": ["page-embed-view", "read-only-document", "publication-copy", "document-list"],
    "stateful-feature": [
      "ai-settings",
      "calendar-sync-dialog",
      "calendar-wizard",
      "capture-target",
      "inbox-sort",
      "channel-settings",
      "contacts",
      "page-to-record",
      "record-to-page",
      "record-transfer",
      "content-manager",
      "cover-library",
      "cover-picker",
      "library-home",
      "page-graph",
      "query-block-view",
      "tag-view",
      "trash-view",
      "unlinked-mentions",
      "marketplace",
      "feature-assistant",
      "home-editor",
      "git-settings",
      "issue-sync-database",
      "issue-sync-settings",
      "journal-parts",
      "plugin-settings",
      "notebook-dialogs",
      "tape-cards",
      "editor",
      "time-report",
      "collection-view",
      "admin-context",
      "sftp-backup",
      "user-context",
      "workspace-features",
      "ai-cards",
      "screen",
      "my-tasks-data",
      "tasks-to-database",
      "saved-templates",
      "ai-panel",
      "facilitation",
      "relation-graph",
      "timeline-item",
      "config-form",
      "dialogs",
      "versions",
    ],
    "panel-or-list": [
      "media-target-dialog",
      "database-kind-picker",
      "version-changes",
      "citation-dialog",
      "subspace-overview",
      "journal-completed",
      "journal-day-bar",
      "onboarding-admin",
      "settings",
      "monitoring-restarts",
      "stats",
      "my-tasks-add",
      "transcribe-client",
      "media-search",
      "rack-panels",
      "template-gallery",
    ],
  }
  return Object.entries(groups).find(([, files]) => files.includes(name))?.[0] ?? "inspect"
}
function disposition(file, owner, endpoint) {
  if (owner === "effect-read") return effectOwner(file, endpoint)
  if (owner === "helper") {
    if (/workflow-button|ai-writer/.test(file)) return "event-command"
    if (/workspace-app|row-window|editor/.test(file)) return "page-snapshot"
    if (/form-suggest-input|public-practice|guest-meeting|invitation-answer/.test(file)) return "public-session"
    if (/tape-cards|pdf-annotations/.test(file)) return "media-or-ink"
    return "inspect"
  }
  return owner
}
const table = []
for (const r of [...reads, ...calls]) {
  const { file, line, name, method, transport, body } = r
  const fn = r.fn?.split("#")[1] ?? "module"
  const loc = functions.get(r.fn)
  const declaration = fn.match(/^\d+$/) ? "line " + loc?.line : fn
  const feature = file.startsWith("modules/") ? file.split("/")[1] : file.split("/")[0]
  const client = file.includes("/ui/") || file.startsWith("src/routes/") || (file.startsWith("app/") && file.endsWith(".tsx"))
  const scope = contexts(r.fn)
  const endpoint = r.endpoint
  const action = body.match(/action:\s*["'`]([^"'`]+)/)?.[1] ?? ""
  let owner =
    scope.includes("query") || /^use(PanelQuery|SettingsResource|Query|InfiniteQuery|SuspenseQuery)$/.test(name)
      ? "query"
      : scope.includes("mutation") || name === "useMutation"
        ? "mutation"
        : !client && scope.includes("server")
          ? "server"
          : /offline|presence|realtime|collab|yjs|\/live|upload|download|export|stream/.test(file + " " + endpoint)
            ? "specialized"
            : scope.includes("timer") || scope.includes("subscription")
              ? "subscription"
              : method === "POST" || ["DELETE", "PATCH", "PUT"].includes(method)
                ? "write-or-command"
                : scope.includes("effect")
                  ? "effect-read"
                  : scope.includes("interaction")
                    ? "interaction"
                    : !client
                      ? "service"
                      : "helper"
  if (["useLive", "streamAiFrom", "sendWithProgress", "sendBeacon"].includes(name)) owner = "specialized"
  if (
    owner === "effect-read" &&
    /row-window|use-databases|e2ee-store|emergency-access|notebook-peers|plugin-block|form-draft|synced-block|draw-block-editor|pdf-annotations|inkUrl|share-target|import-client|share-password|model-load|viewer-dialog|pdf-board-page|open-in-app|activity-ping|public-record-peek|use-notification-sound-alerts/.test(
      file,
    )
  )
    owner = "specialized"
  if (
    owner === "effect-read" &&
    /page-embed|templates|\/api\/pages\/|\/api\/bootstrap/.test(endpoint) &&
    /database-view|library-view|move-page-dialog|workspace-app|dashboard-view|page-embed|automation-task/.test(file)
  )
    owner = "snapshot-or-embed"
  if (file.includes("meetings/meeting-settings-query")) owner = method === "GET" ? "query" : "mutation"
  if (method === "wrapper" && owner === "effect-read") owner = "helper"
  if (file.endsWith("/record-context-client.ts")) owner = "specialized"
  if (file.endsWith("/ui/ui.tsx") && endpoint === "url") owner = "transport-helper"
  if (file.endsWith("/meetings/meeting-fetch.ts") && endpoint === "url") owner = "transport-helper"
  const isQuery = owner === "query" || owner === "mutation"
  const cache = !isQuery ? "" : file.endsWith("/journal-completed.tsx") && owner === "mutation"
    ? "scope:journal.completedMine,accountId,journalId"
    : file.includes("meetings") ? "account,id,meeting-settings,workspace,locale" : "account,id,workspace,locale,resource"
  const triage = disposition(file, owner, endpoint)
  const stale = isQuery ? (file.endsWith("/ai-quota.tsx") ? "60000" : file.endsWith("/media-search.tsx") ? "Infinity" : "0") : ""
  const gc = isQuery ? stale : ""
  const source = method === "wrapper" ? "wrapper" : name.startsWith("use") ? "hook" : "transport"
  table.push({
    feature,
    file,
    line,
    fn: declaration,
    name: transport,
    source,
    method,
    endpoint,
    action,
    trigger: scope.join("+"),
    owner,
    triage,
    cache,
    staleMs: stale,
    gcMs: gc,
    signal: r.signal ? "signal" : "",
    retry: isQuery ? "0" : "",
    persistence: isQuery ? "none" : "",
  })
}
table.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
const cols = Object.keys(table[0])
writeFileSync(
  root + "/query-inventory.tsv",
  [cols.join("\t"), ...table.map((row) => cols.map((c) => String(row[c]).replace(/[\t\r\n]/g, " ")).join("\t"))].join("\n") + "\n",
)
const grouped = Object.groupBy(table, (row) => row.owner)
console.log(
  "Scanned",
  sources.size,
  "files",
  table.length,
  "call sites",
  Object.fromEntries(Object.entries(grouped).map(([owner, rows]) => [owner, rows.length])),
)
const summary = Object.entries(Object.groupBy(table, (row) => row.feature)).map(([name, rows]) => [
  name,
  rows.filter((x) => x.source === "transport").length,
  rows.filter((x) => x.source === "wrapper").length,
  rows.filter((x) => x.source === "hook").length,
  rows.filter((x) => x.owner === "effect-read").length,
])
writeFileSync(
  root + "/query-counts.tsv",
  ["feature\ttransports\twrappers\thooks\teffect-read", ...summary.map((x) => x.join("\t"))].join("\n") + "\n",
)
console.log(
  "Effect reads",
  Object.fromEntries(Object.entries(Object.groupBy(grouped["effect-read"], (row) => row.triage)).map(([key, rows]) => [key, rows.length])),
)
console.log(
  table
    .filter((x) => x.triage === "inspect")
    .map((x) => x.file + ":" + x.line + " " + x.endpoint)
    .join("\n"),
)
