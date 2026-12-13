import assert from "node:assert/strict"
import { after, test, type TestContext } from "node:test"
import { Window } from "happy-dom"
import { act, createElement as h, StrictMode } from "react"
import { renderToString } from "react-dom/server"
import { useMediaQuery } from "@/modules/ui/ui/use-media-query"

const small = "(max-width: 600px)"
const large = "(min-width: 901px)"
const renders: string[] = []

function Probe({ query }: { query: string | null }) {
  const deferred = useMediaQuery(query)
  const immediate = useMediaQuery(query, "immediate")
  const value = [deferred, immediate].join("/")
  renders.push(value)
  return value
}

const html = renderToString(h(Probe, { query: small }))
const win = new Window()
const browser = { window: win, document: win.document, HTMLElement: win.HTMLElement, Node: win.Node, IS_REACT_ACT_ENVIRONMENT: true }
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else Reflect.deleteProperty(globalThis, name)
  })
}
after(() => win.happyDOM.close())

const { createRoot, hydrateRoot } = await import("react-dom/client")
const { useOutlineNarrow } = await import("@/modules/documents/ui/document-outline")

function track(t: TestContext, query: string) {
  const list = win.matchMedia(query)
  const add = t.mock.method(list, "addEventListener")
  const remove = t.mock.method(list, "removeEventListener")
  return { list, count: () => add.mock.callCount() - remove.mock.callCount(), starts: () => add.mock.callCount() }
}

test("server markup hydrates with both modes false before reading the viewport", async () => {
  assert.equal(html, "false/false")
  win.happyDOM.setViewport({ width: 599 })
  const host = document.createElement("div")
  host.innerHTML = html
  renders.length = 0
  const root = await act(async () => hydrateRoot(host, h(Probe, { query: small }), { onRecoverableError: error => { throw error } }))
  assert.equal(renders[0], "false/false")
  assert.equal(host.textContent, "true/true")
  await act(async () => root.unmount())
})

test("Strict Mode keeps one listener per hook, replaces queries and stops on null and unmount", async (t) => {
  win.happyDOM.setViewport({ width: 600 })
  const first = track(t, small)
  const second = track(t, large)
  t.mock.method(win, "matchMedia", (query: string) => {
    assert.ok(query === small || query === large)
    return query === small ? first.list : second.list
  })
  const host = document.createElement("div")
  const root = createRoot(host)
  const render = (query: string | null) => act(async () => root.render(h(StrictMode, null, h(Probe, { query }))))
  renders.length = 0
  await render(small)
  assert.equal(renders[0], "false/true")
  assert.equal(host.textContent, "true/true")
  assert.equal(first.count(), 2)
  const starts = first.starts()
  await render(small)
  assert.equal(first.starts(), starts)
  await render(large)
  assert.equal(first.count(), 0)
  assert.equal(second.count(), 2)
  assert.equal(host.textContent, "false/false")
  await act(async () => win.happyDOM.setViewport({ width: 901 }))
  assert.equal(host.textContent, "true/true")
  await render(null)
  assert.equal(host.textContent, "false/false")
  assert.equal(second.count(), 0)
  renders.length = 0
  await render(large)
  assert.equal(renders[0], "false/true")
  assert.equal(host.textContent, "true/true")
  await act(async () => root.unmount())
  assert.equal(second.count(), 0)
})

test("outline watches the window only without an observable main column", async (t) => {
  win.happyDOM.setViewport({ width: 899 })
  const fallback = track(t, "(max-width: 900px)")
  t.mock.method(win, "matchMedia", () => fallback.list)
  const host = document.createElement("div")
  const root = createRoot(host)
  function Outline({ anchor }: { anchor: HTMLElement | null }) {
    return useOutlineNarrow(anchor) ? "narrow" : "wide"
  }
  const render = (anchor: HTMLElement | null) => act(async () => root.render(h(Outline, { anchor })))
  await render(null)
  assert.equal(fallback.starts(), 0)
  await render(host)
  assert.equal(host.textContent, "narrow")
  assert.equal(fallback.count(), 1)
  await act(async () => win.happyDOM.setViewport({ width: 900 }))
  assert.equal(host.textContent, "narrow")
  await act(async () => win.happyDOM.setViewport({ width: 901 }))
  assert.equal(host.textContent, "wide")
  const column = document.createElement("div")
  column.className = "main page-content"
  await render(column)
  assert.equal(fallback.count(), 0)
  assert.equal(host.textContent, "narrow")
  await act(async () => root.unmount())
})
