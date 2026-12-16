import { fileURLToPath } from "node:url"

import { RuleTester } from "oxlint/plugins-dev"

import { effectHooksOnlyRule } from "../effect-hooks-only.ts"
import { noRemovableEffectRule } from "../no-removable-effect.ts"

const filename = fileURLToPath(new URL("../../../../../src/a.tsx", import.meta.url))
const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } })
const header = 'import { useEffect, useLayoutEffect, useState } from "react";\n'
const removable = (name: string, body: string, messageId: string) => ({ name, code: header + body, errors: [{ messageId }] })
const events = header + 'import { onFileRenamed, onResize } from "./events";\n'
const layoutSyncImport = 'import { useLayoutSync } from "@internal-agents/ui/hooks/effects";\n'

const legitimate = [
  'useEffect(() => { window.addEventListener("resize", onResize); return () => window.removeEventListener("resize", onResize) }, [])',
  "useEffect(() => { const id = setInterval(tick, 1000); return () => clearInterval(id) }, [])",
  "useEffect(() => { const o = new ResizeObserver(cb); o.observe(el); return () => o.disconnect() }, [el])",
  "useLayoutEffect(() => { el.scrollTop = el.scrollHeight }, [count])",
  "useEffect(() => { const timer = setTimeout(() => setOpen(false), 100); return () => clearTimeout(timer) }, [])",
  "useEffect(() => store.register(entry), [entry])",
]

tester.run("anti-slop/no-removable-effect", noRemovableEffectRule, {
  valid: [
    ...legitimate.map((code) => header + code),
    'import { useEffect } from "./local";\nuseEffect(() => { onChange(value) }, [value])',
    header + "const [a, setA] = useState(0);\nuseEffect(() => { setA(1); external.write(a) }, [a])",
    header + "useEffect(() => { setMounted(true); return () => setMounted(false) }, [])",
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { if (!el) return () => undefined; const o = new ResizeObserver(cb); o.observe(el); return () => o.disconnect() }, [el])',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => store.register(entry), [entry])',
    header + "function useDrag() { const current = useRef(null); useEffect(() => () => current.current?.(), []) }",
    header + "export function useFollow() { useLayoutEffect(() => () => stopFollowing(last.current), []) }",
    header + "const useTimer = () => { useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, []) }",
    events + "useEffect(() => onFileRenamed(cb), [])",
    events + "useEffect(() => { const stop = onFileRenamed(cb); return () => { stop() } }, [url])",
    events + "useEffect(() => { if (!el) return; return onResize(el, cb) }, [el])",
    header + "let current = null;\nfunction setStore(value) { current = value }\nuseEffect(() => { setStore(config) }, [config])",
    header + "const setStore = (value) => { current = value };\nfunction C() { useEffect(() => { if (ready) setStore(config) }, [ready, config]) }",
    {
      code: header + "useEffect(() => { onChange(value) }, [value])",
      filename,
      options: [{ allow: { "src/a.tsx": 1 } }],
    },
  ],
  invalid: [
    removable("unmount cleanup arrow", "useEffect(() => () => controller.abort(), [])", "unmountOnly"),
    removable("component unmount cleanup through a ref", "function Panel() { useEffect(() => () => current.current?.(), []) }", "unmountOnly"),
    removable("hook unmount cleanup without a ref", "function useLoad() { useEffect(() => () => controller.abort(), []) }", "unmountOnly"),
    removable("hook mounted flag cleanup", "function useMounted() { useEffect(() => () => { mounted.current = false }, []) }", "unmountOnly"),
    removable("hook unmount cleanup after setup", "function useDrag() { useEffect(() => { started.current = true; return () => stop(drag.current) }, []) }", "unmountOnly"),
    removable("parent callback beside a subscription", "useEffect(() => { onChange(value); return onResize(cb) }, [value])", "notifyParent"),
    removable("parent callback result kept", "useEffect(() => { const handled = onChange(value); log(handled) }, [value])", "notifyParent"),
    removable("typed parent callback as the arrow body", "function C({ onChange }: { onChange: () => void }) { useEffect(() => onChange(value), [value]) }", "notifyParent"),
    removable("module callback returning nothing as the arrow body", "function onChange(value: string): void { log(value) }\nfunction C() { useEffect(() => onChange(value), [value]) }", "notifyParent"),
    removable("unbound callback as the arrow body", "useEffect(() => onChange(value), [value])", "notifyParent"),
    removable(
      "callback result only logged in the cleanup",
      'import { onChange } from "./events";\nuseEffect(() => { const handled = onChange(value); return () => log(handled) }, [value])',
      "notifyParent",
    ),
    removable("hook mounted flag cleanup that also reads it", "function useMounted() { useEffect(() => () => { log(mounted.current); mounted.current = false }, []) }", "unmountOnly"),
    removable(
      "state setter passed to a module helper",
      "function setDerived(set, value) { set(value) }\nfunction C({ n }) { const [v, setV] = useState(0); useEffect(() => { setDerived(setV, n * 2) }, [n]) }",
      "derivedState",
    ),
    removable("imported store setter", 'import { setStore } from "./store";\nuseEffect(() => { setStore(config) }, [config])', "derivedState"),
    removable("setter declared in the component", "function C() { const setFull = (v) => v; useEffect(() => { setFull(a) }, [a]) }", "derivedState"),
    removable("module setter shadowed by a prop", "function setStore() {}\nfunction C({ setStore }) { useEffect(() => { setStore(config) }, [config]) }", "derivedState"),
    removable("mounted flag", "useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])", "unmountOnly"),
    removable("latest ref", "useLayoutEffect(() => { latest.current = props })", "latestRef"),
    removable("await", "useEffect(() => { (async () => { await load() })() }, [])", "asyncWork"),
    removable("then", "useEffect(() => { load().then(setData) }, [id])", "asyncWork"),
    removable("fetch", "useEffect(() => { fetch(url) }, [url])", "asyncWork"),
    removable("async local", "useEffect(() => { async function run() { await x() } run() }, [])", "asyncWork"),
    removable("void promise", "useEffect(() => { if (kind === 'connected') void refresh() }, [kind])", "asyncWork"),
    removable("conditional ref", "useEffect(() => { if (ready) snapshot.current = version }, [ready, version])", "latestRef"),
    removable("store setter", "useEffect(() => { if (!open) setExpanded(false) }, [open])", "derivedState"),
    removable("navigate", 'useEffect(() => { if (bad) navigate({ to: "/login" }) }, [bad])', "navigation"),
    removable("router navigate", 'useEffect(() => { if (bad) router.navigate({ to: "/" }) }, [bad])', "navigation"),
    removable("parent callback", "useEffect(() => { onApprovableChange?.(valid) }, [valid])", "notifyParent"),
    removable("props callback", "useEffect(() => { props.onChange(value) }, [value])", "notifyParent"),
    removable("form reset", "useEffect(() => { form.reset(values) }, [values])", "resetOnChange"),
    removable(
      "derived state",
      "const [full, setFull] = useState('');\nuseEffect(() => { if (first) setFull(first + last) }, [first, last])",
      "derivedState",
    ),
    {
      name: "call before import",
      code: 'function C() { useEffect(() => { onChange(value) }, [value]) }\nimport { useEffect } from "react"',
      errors: [{ messageId: "notifyParent" }],
    },
    removable(
      "early return undefined",
      "const [a, setA] = useState(0);\nuseEffect(() => { if (!open) return undefined; setA(1) }, [open])",
      "derivedState",
    ),
    removable("namespace import", 'import * as React from "react";\nReact.useEffect(() => { onChange(value) }, [value])', "notifyParent"),
    {
      name: "named hook with noop cleanup",
      code: 'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { onApprovableChange(valid); return () => undefined }, [valid])',
      errors: [{ messageId: "notifyParent" }],
    },
    {
      name: "relative named hook with early noop return",
      code: 'import { useSubscription } from "../../hooks/effects";\nuseSubscription(() => { if (!ready) return () => undefined; runInBackground(refresh(), "x"); return () => {} }, [ready])',
      filename: "/repo/packages/ui/src/components/a/index.tsx",
      errors: [{ messageId: "asyncWork" }],
    },
    {
      name: "catch inside subscription",
      code: 'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { refresh().catch(report); return () => undefined }, [id])',
      errors: [{ messageId: "asyncWork" }],
    },
    {
      name: "stale baseline",
      code: header + "useEffect(() => { onChange(value) }, [value])",
      filename,
      options: [{ allow: { "src/a.tsx": 2 } }],
      errors: [{ messageId: "stale" }],
    },
  ],
})

tester.run("anti-slop/effect-hooks-only", effectHooksOnlyRule, {
  valid: [
    header + "useEffect(() => { onChange(value) }, [value])",
    'import { useEffect } from "./local";\nuseEffect(() => {}, [])',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { if (!el) return () => undefined; const o = new ResizeObserver(cb); o.observe(el); return () => o.disconnect() }, [el])',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => store.register(entry), [entry])',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { const off = store.on(cb); return off }, [cb])',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { if (mode === "a") { return storeA.on(cb) } else { return storeB.on(cb) } }, [mode, cb])',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { if (el) return observe(el); return () => undefined }, [el])',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { try { return store.on(cb) } catch (error) { report(error); return () => undefined } }, [cb])',
    `${layoutSyncImport}useLayoutSync(() => syncActiveOption(wrapperRef.current, key), [key])`,
    `${layoutSyncImport}useLayoutSync(() => { if (!busy) submittingRef.current = false }, [busy])`,
    `${layoutSyncImport}useLayoutSync(() => { document.title = title }, [title])`,
    'export { useState } from "react"',
    'import { useState as useLocalState } from "react"; useLocalState(0)',
    'import { type useSubscription as Subscribe } from "@internal-agents/ui/hooks/effects"',
    'import * as React from "react"; export const memo = React.default.memo',
    `${layoutSyncImport}useLayoutSync(() => measure(ref.current), [rows])`,
    'import React from "react";\nconst [value, setValue] = React.useState(0)',
    'import * as React from "react";\nconst { useState } = React',
    'import { useEffect } from "react";\nfunction run(useEffect: () => void) { useEffect() }',
    'import type { useEffect } from "react";\nexport type Hook = typeof useEffect',
    `${layoutSyncImport}useLayoutSync(() => { globalThis.window.scrollTo(0, 0) }, [])`,
    { code: 'import { useSubscription } from "./local/effects";\nuseSubscription(sync, [])', filename: "/repo/apps/web/src/a.tsx" },
    'import { useEffect } from "react";\nclass A { useEffect() {} }\ninterface H { useEffect: number }',
    'import React, { useEffect } from "react";\ntype T = typeof React.useEffect',
    'function f(require) { const R = require("react"); R.useEffect(() => { el.focus() }, []) }',
    'import React from "react";\nlet R = React;\nR = custom;\nR.useEffect(() => { el.focus() }, [])',
    'import React from "react";\nexport const C = () => <React.Fragment />',
    'export type { useSubscription } from "@internal-agents/ui/hooks/effects"',
    'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription((() => store.register()) satisfies () => () => void, [])',
    `${layoutSyncImport}useLayoutSync(() => { globalThis["window"].scrollTo(0, 0) }, [])`,
    {
      code: header + legitimate[0],
      filename,
      options: [{ allow: { "src/a.tsx": 1 } }],
    },
  ],
  invalid: [
    ...legitimate.map((code, index) => ({ name: `raw effect ${index}`, code: header + code, errors: [{ messageId: "rawEffect" }] })),
    {
      name: "subscription without cleanup",
      code: 'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { if (!el) return () => undefined; el.dataset.ready = "1"; return () => undefined }, [el])',
      errors: [{ messageId: "noCleanup" }],
    },
    { name: "re-export from react", code: 'export { useEffect as useMount } from "react"', errors: [{ messageId: "rawReference" }] },
    { name: "export all from react", code: 'export * from "react"', errors: [{ messageId: "rawReference" }] },
    {
      name: "local re-export",
      code: 'import { useLayoutEffect } from "react";\nexport { useLayoutEffect as useBeforePaint }',
      errors: [{ messageId: "rawReference" }],
    },
    { name: "namespace destructure", code: 'import * as React from "react";\nconst { useEffect } = React', errors: [{ messageId: "rawReference" }] },
    { name: "require destructure", code: 'const { useInsertionEffect } = require("react")', errors: [{ messageId: "rawReference" }] },
    { name: "namespace reference", code: 'import React from "react";\nconst run = React.useEffect', errors: [{ messageId: "rawReference" }] },
    {
      name: "layout sync writes a store",
      code: `${layoutSyncImport}useLayoutSync(() => { store.register(entry) }, [entry])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "layout sync notifies a parent",
      code: `${layoutSyncImport}useLayoutSync(() => onRowsChanged(rows), [rows])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "layout sync with a function reference",
      code: `${layoutSyncImport}useLayoutSync(sync, [value])`,
      errors: [{ messageId: "inlineCallback" }],
    },
    {
      name: "import alias escapes exhaustive-deps",
      code: 'import { useSubscription as useHidden } from "@internal-agents/ui/hooks/effects"; useHidden(() => store.subscribe(), [])',
      errors: [{ messageId: "aliasedHook" }],
    },
    {
      name: "renamed React hook with a baselined call",
      code: 'import { useEffect as useMount } from "react"; useMount(() => { el.focus() }, [])',
      filename,
      options: [{ allow: { "src/a.tsx": 1 } }],
      errors: [{ messageId: "rawReference" }],
    },
    {
      name: "namespace rest exposes raw effects",
      code: 'const {useMemo, ...hooks} = require("react"); hooks.useEffect(() => { el.focus() }, [])',
      errors: [{ messageId: "rawReference" }],
    },
    {
      name: "default namespace passed through an object",
      code: 'import * as React from "react"; const bag = { hooks: React.default }',
      errors: [{ messageId: "rawReference" }],
    },
    { name: "const alias", code: 'import { useEffect } from "react";\nconst useMount = useEffect', errors: [{ messageId: "rawReference" }] },
    {
      name: "export before import",
      code: 'export { useEffect as useMount };\nimport { useEffect } from "react"',
      errors: [{ messageId: "rawReference" }],
    },
    { name: "computed member", code: 'import React from "react";\nconst run = React["useEffect"]', errors: [{ messageId: "rawReference" }] },
    { name: "require member", code: 'const run = require("react").useLayoutEffect', errors: [{ messageId: "rawReference" }] },
    { name: "require member call", code: 'require("react").useEffect(() => { el.focus() }, [])', errors: [{ messageId: "rawEffect" }] },
    {
      name: "computed destructure",
      code: 'import * as React from "react";\nconst { ["useEffect"]: run } = React',
      errors: [{ messageId: "rawReference" }],
    },
    { name: "aliased layout sync", code: `${layoutSyncImport}const useSync = useLayoutSync`, errors: [{ messageId: "aliasedHook" }] },
    {
      name: "namespace calls skip dependency checking even when the body syncs the DOM",
      code: 'import * as fx from "@internal-agents/ui/hooks/effects";\nfx.useLayoutSync(() => { el.current?.focus() }, [])',
      errors: [{ messageId: "aliasedHook" }],
    },
    {
      name: "namespace layout sync writes a store",
      code: 'import * as fx from "@internal-agents/ui/hooks/effects";\nfx.useLayoutSync(() => { store.register(entry) }, [entry])',
      errors: [{ messageId: "aliasedHook" }, { messageId: "layoutSyncScope" }],
    },
    {
      name: "namespace layout sync reference",
      code: 'import * as fx from "@internal-agents/ui/hooks/effects";\nconst sync = fx.useLayoutSync',
      errors: [{ messageId: "aliasedHook" }],
    },
    {
      name: "window parameter",
      code: `${layoutSyncImport}useLayoutSync((window) => { store.write(window) }, [])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "store.window property",
      code: `${layoutSyncImport}useLayoutSync(() => { store.window = rows }, [rows])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "unused nested current",
      code: `${layoutSyncImport}useLayoutSync(() => { store.register(() => ref.current) }, [])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "call before import",
      code: 'function C() { useEffect(() => { document.title = "x" }, []) }\nimport { useEffect } from "react"',
      errors: [{ messageId: "rawEffect" }],
    },
    {
      name: "default specifier namespace",
      code: 'import { default as R } from "react";\nR.useEffect(() => { el.focus() }, [])',
      errors: [{ messageId: "rawEffect" }],
    },
    { name: "require namespace", code: 'const R = require("react");\nR.useEffect(() => { el.focus() }, [])', errors: [{ messageId: "rawEffect" }] },
    {
      name: "namespace alias with cast",
      code: 'import React from "react";\nconst R = React as any;\nR.useEffect(() => { el.focus() }, [])',
      errors: [{ messageId: "rawEffect" }],
    },
    { name: "template key", code: 'import React from "react";\nconst run = React[`useEffect`]', errors: [{ messageId: "rawReference" }] },
    {
      name: "dynamic import destructure",
      code: 'async function f() { const { useEffect } = await import("react") }',
      errors: [{ messageId: "rawReference" }],
    },
    {
      name: "named hook destructure",
      code: 'import * as fx from "@internal-agents/ui/hooks/effects";\nconst { useLayoutSync: useSync } = fx',
      errors: [{ messageId: "aliasedHook" }],
    },
    {
      name: "sibling relative import",
      code: 'import { useLayoutSync } from "./effects";\nuseLayoutSync(() => { store.write(value) }, [value])',
      filename: "/repo/packages/ui/src/hooks/use-thing.ts",
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "extracted subscription callback",
      code: 'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nconst sync = () => { store.write(rows); return () => {} };\nuseSubscription(sync, [rows])',
      errors: [{ messageId: "inlineCallback" }],
    },
    {
      name: "subscription returns undefined",
      code: 'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { el.dataset.on = "1"; return undefined }, [el])',
      errors: [{ messageId: "noCleanup" }],
    },
    {
      name: "local window binding",
      code: `${layoutSyncImport}useLayoutSync(() => { const window = rows; store.write(window) }, [rows])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "document prop",
      code: `${layoutSyncImport}function C({ document }) { useLayoutSync(() => { store.write(document) }, [document]) }`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "typeof window guard",
      code: `${layoutSyncImport}useLayoutSync(() => { if (typeof window === "undefined") return; store.write(rows) }, [rows])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "re-export named hook",
      code: 'export { useSubscription as useSub } from "@internal-agents/ui/hooks/effects"',
      errors: [{ messageId: "aliasedHook" }],
    },
    { name: "export all effects", code: 'export * from "@internal-agents/ui/hooks/effects"', errors: [{ messageId: "aliasedHook" }] },
    { name: "namespace assigned", code: 'import React from "react";\nlet R;\nR = React', errors: [{ messageId: "rawReference" }] },
    { name: "namespace default param", code: 'import React from "react";\nfunction C(R = React) {}', errors: [{ messageId: "rawReference" }] },
    { name: "namespace spread", code: 'import React from "react";\nconst R = { ...React }', errors: [{ messageId: "rawReference" }] },
    {
      name: "namespace default member",
      code: 'import * as R from "react";\nR.default.useEffect(() => { el.focus() }, [])',
      errors: [{ messageId: "rawEffect" }],
    },
    {
      name: "type alias does not shadow the value",
      code: 'import { useEffect } from "react";\nfunction C() { type useEffect = string; useEffect(() => { el.focus() }, []) }',
      errors: [{ messageId: "rawEffect" }],
    },
    {
      name: "subscription returns null as any",
      code: 'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { el.dataset.on = "1"; return null as any }, [el])',
      errors: [{ messageId: "noCleanup" }],
    },
    {
      name: "typeof globalThis.window guard",
      code: `${layoutSyncImport}useLayoutSync(() => { if (typeof globalThis.window !== "undefined") store.write(rows) }, [rows])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "typeof window in a type",
      code: `${layoutSyncImport}useLayoutSync(() => { const w = {} as typeof window; store.write(w) }, [])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "shorthand reported once",
      code: 'import { useEffect } from "react";\nconst o = { useEffect }',
      errors: [{ messageId: "rawReference" }],
    },
    {
      name: "cast callee",
      code: 'import { useEffect } from "react";\n(useEffect as any)(() => { el.focus() }, [])',
      errors: [{ messageId: "rawEffect" }],
    },
    {
      name: "cleanup that only returns",
      code: 'import { useSubscription } from "@internal-agents/ui/hooks/effects";\nuseSubscription(() => { document.title = title; return () => { return undefined } }, [title])',
      errors: [{ messageId: "noCleanup" }],
    },
    {
      name: "qualified typeof in a type",
      code: `${layoutSyncImport}useLayoutSync(() => { const w = {} as typeof globalThis.window; store.write(w) }, [])`,
      errors: [{ messageId: "layoutSyncScope" }],
    },
    {
      name: "alias swapped for a baselined raw effect",
      code: 'import { useEffect } from "react";\nconst useMount = useEffect;\nuseMount(() => { el.focus() }, [])',
      filename,
      options: [{ allow: { "src/a.tsx": 1 } }],
      errors: [{ messageId: "rawReference" }],
    },
  ],
})
