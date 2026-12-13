import assert from "node:assert/strict"
import { after, test, type TestContext } from "node:test"
import { registerHooks } from "node:module"
import { Window } from "happy-dom"

const win = new Window({ url: "https://flowplan.test/" })
win.document.documentElement.lang = "en"
const browser = {
  window: win, document: win.document, localStorage: win.localStorage,
  Event: win.Event, HTMLElement: win.HTMLElement, Node: win.Node,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
}
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else Reflect.deleteProperty(globalThis, name)
  })
}
after(() => win.happyDOM.close())

const { act, createElement: h, StrictMode } = await import("react")

const { createRoot } = await import("react-dom/client")
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context)
  },
})
const { ViewUnavailable } = await import("../modules/ui/ui/view-fallback")
const { WhiteboardTitleCard } = await import("../modules/whiteboards/ui/title-card")
const { writeTitleCard } = await import("../modules/whiteboards/whiteboard-title-card")
hooks.deregister()

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    host.remove()
  })
  return { host, render: (child: React.ReactElement | null) => act(async () => root.render(h(StrictMode, null, child))) }
}

test("reconnecting retries only the latest view and stops after unmount", async (t) => {
  const { render } = mount(t)
  const calls: string[] = []
  await render(h(ViewUnavailable, { onRetry: () => calls.push("first") }))
  await render(h(ViewUnavailable, { onRetry: () => calls.push("second") }))
  await act(async () => {
    window.dispatchEvent(new Event("offline"))
    window.dispatchEvent(new Event("online"))
  })
  assert.deepEqual(calls, ["second"])
  await render(null)
  window.dispatchEvent(new Event("online"))
  assert.deepEqual(calls, ["second"])
})

test("a whiteboard follows the title card preference from another pane", async (t) => {
  const { render, host } = mount(t)
  writeTitleCard("open")
  await render(h(WhiteboardTitleCard, { head: "Board", more: "Details" }))
  assert.match(host.textContent, /Details/)
  writeTitleCard("collapsed")
  await act(async () => {
    window.dispatchEvent(new Event("flowplan:whiteboard-title-card"))
  })
  assert.doesNotMatch(host.textContent, /Details/)
})
