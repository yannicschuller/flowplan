import assert from "node:assert/strict"
import { after, test, type TestContext } from "node:test"
import { Window } from "happy-dom"
import { useDebouncedValue, useDocumentListener, useEventListener, useInterval, useTimeout, useWindowListener } from "@/modules/ui/ui/browser-effects"
import { useLayoutSync, useSubscription } from "../modules/ui/ui/effects"

const { act, createElement: h, StrictMode } = await import("react")

const { renderToString } = await import("react-dom/server")

function renderWithoutBrowser() {
  function Probe() {
    useWindowListener("resize", () => assert.fail())
    useDocumentListener("click", () => assert.fail())
    useInterval(assert.fail, 1)
    useTimeout(assert.fail, 1)
    return useDebouncedValue("initial", 10)
  }
  return renderToString(h(Probe))
}

const serverHtml = renderWithoutBrowser()

const win = new Window({ url: "https://flowplan.test/" })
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

const { createRoot } = await import("react-dom/client")
const { usePhone } = await import("../modules/ui/ui/use-phone")

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    host.remove()
  })
  return { host, render: (child: React.ReactElement | null) => act(async () => root.render(h(StrictMode, null, child))) }
}

test("server rendering needs no browser globals", () => {
  assert.equal(serverHtml, "initial")
})

test("layout runs before passive subscriptions and only the current listener receives events", async (t) => {
  const { render } = mount(t)
  const events: string[] = []
  const titles: string[] = []
  const original = document.title
  function Probe({ topic }: { topic: string }) {
    useSubscription(() => {
      titles.push(document.title)
      const receive = () => events.push(topic)
      window.addEventListener("message", receive)
      return () => window.removeEventListener("message", receive)
    }, [topic])
    useLayoutSync(() => {
      const previous = document.title
      document.title = topic
      return () => {
        document.title = previous
      }
    }, [topic])
    return null
  }

  await render(h(Probe, { topic: "first" }))
  const setups = titles.length
  assert.ok(setups > 0 && titles.every((title) => title === "first"))
  await render(h(Probe, { topic: "first" }))
  assert.equal(titles.length, setups)
  window.dispatchEvent(new window.Event("message"))
  await render(h(Probe, { topic: "second" }))
  assert.deepEqual(titles.slice(setups), ["second"])
  window.dispatchEvent(new window.Event("message"))
  await render(null)
  window.dispatchEvent(new window.Event("message"))
  assert.deepEqual(events, ["first", "second"])
  assert.equal(document.title, original)
})

test("usePhone reads the initial sheet width and follows changes across 600px", async (t) => {
  const { host, render } = mount(t)
  function Probe() {
    return usePhone() ? "sheet" : "popover"
  }
  win.happyDOM.setViewport({ width: 599 })
  await render(h(Probe))
  assert.equal(host.textContent, "sheet")
  await act(async () => win.happyDOM.setViewport({ width: 600 }))
  assert.equal(host.textContent, "sheet")
  await act(async () => win.happyDOM.setViewport({ width: 601 }))
  assert.equal(host.textContent, "popover")
  await act(async () => win.happyDOM.setViewport({ width: 600 }))
  assert.equal(host.textContent, "sheet")
})

test("listeners follow targets and options without rearming once on callback changes", async (t) => {
  const { render } = mount(t)
  const first = new EventTarget()
  const second = new EventTarget()
  const calls: string[] = []
  const add = t.mock.method(first, "addEventListener")
  const controller = new AbortController()
  function Probe({ target, label, once = true, signal }: { target: EventTarget | null; label: string; once?: boolean; signal?: AbortSignal }) {
    useEventListener(target, "notice", (event) => calls.push(label + event.type), { once, passive: true, signal })
    return null
  }
  const send = (target: EventTarget) => target.dispatchEvent(new Event("notice"))
  await render(h(Probe, { target: null, label: "-" }))
  await render(h(Probe, { target: first, label: "a" }))
  const count = add.mock.callCount()
  await render(h(Probe, { target: first, label: "b" }))
  assert.equal(add.mock.callCount(), count)
  send(first)
  await render(h(Probe, { target: first, label: "c" }))
  send(first)
  await render(h(Probe, { target: first, label: "d", once: false }))
  send(first)
  await render(h(Probe, { target: second, label: "e", once: false }))
  send(first)
  send(second)
  await render(h(Probe, { target: second, label: "f", once: false, signal: controller.signal }))
  send(second)
  controller.abort()
  send(second)
  await render(h(Probe, { target: second, label: "g", once: false }))
  send(second)
  await render(null)
  send(second)
  assert.deepEqual(calls, ["bnotice", "dnotice", "enotice", "fnotice", "gnotice"])
})

test("window, document and element listeners infer native events and remove capture handlers", async (t) => {
  const { render } = mount(t)
  const button = document.createElement("button")
  const calls: string[] = []
  function Probe({ capture }: { capture: boolean }) {
    useWindowListener("keydown", (event) => calls.push(event.key), capture)
    useDocumentListener("keyup", (event) => calls.push(event.code), { capture })
    useEventListener(button, "click", (event) => calls.push(String(event.clientX)), { capture })
    return null
  }
  function fire() {
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "a" }))
    document.dispatchEvent(new window.KeyboardEvent("keyup", { code: "KeyA" }))
    button.dispatchEvent(new window.MouseEvent("click", { clientX: 2 }))
  }
  await render(h(Probe, { capture: true }))
  fire()
  await render(h(Probe, { capture: false }))
  fire()
  await render(null)
  fire()
  assert.deepEqual(calls, ["a", "KeyA", "2", "a", "KeyA", "2"])
})

test("timers retain deadlines across callbacks, restart on delay changes and stop on null or unmount", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] })
  const { render } = mount(t)
  const calls: string[] = []
  function Probe({ label, delay }: { label: string; delay: number | null }) {
    useInterval(() => calls.push(label + " tick"), delay)
    useTimeout(() => calls.push(label + " once"), delay)
    return null
  }
  await render(h(Probe, { label: "old", delay: 10 }))
  t.mock.timers.tick(6)
  await render(h(Probe, { label: "new", delay: 10 }))
  t.mock.timers.tick(4)
  t.mock.timers.tick(10)
  assert.deepEqual(calls, ["new tick", "new once", "new tick"])
  await render(h(Probe, { label: "pending", delay: 5 }))
  t.mock.timers.tick(4)
  await render(h(Probe, { label: "reset", delay: 8 }))
  t.mock.timers.tick(7)
  assert.equal(calls.length, 3)
  t.mock.timers.tick(1)
  await render(h(Probe, { label: "cancel", delay: 5 }))
  await render(h(Probe, { label: "disabled", delay: null }))
  t.mock.timers.tick(30)
  await render(h(Probe, { label: "unmount", delay: 5 }))
  await render(null)
  t.mock.timers.tick(30)
  assert.deepEqual(calls.slice(3), ["reset tick", "reset once"])
})

test("debounce publishes only after the latest value and delay settle", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { host, render } = mount(t)
  function Probe({ value, delay }: { value: string; delay: number }) {
    return useDebouncedValue(value, delay)
  }
  await render(h(Probe, { value: "initial", delay: 10 }))
  await render(h(Probe, { value: "discard", delay: 10 }))
  await act(async () => t.mock.timers.tick(6))
  await render(h(Probe, { value: "latest", delay: 10 }))
  await act(async () => t.mock.timers.tick(6))
  await render(h(Probe, { value: "latest", delay: 8 }))
  await act(async () => t.mock.timers.tick(7))
  assert.equal(host.textContent, "initial")
  await act(async () => t.mock.timers.tick(1))
  assert.equal(host.textContent, "latest")
})
