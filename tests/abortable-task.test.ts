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
const { MediaDuplicates } = await import("../modules/files/ui/media-duplicates")
const { MediaPickerList } = await import("../modules/files/ui/media-picker")
const { useAbortableTask } = await import("../modules/ui/ui/use-abortable-task")
const { default: OfficeViewerDialog } = await import("../modules/viewers/ui/office-viewer-dialog")
hooks.deregister()

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    host.remove()
  })
  const requests: { url: string, signal: AbortSignal, response: ReturnType<typeof Promise.withResolvers<Response>> }[] = []
  t.mock.method(globalThis, "fetch", (url: string, options: { signal: AbortSignal }) => {
    const response = Promise.withResolvers<Response>()
    requests.push({ url, signal: options.signal, response })
    return response.promise
  })
  return { host, requests, render: (child: React.ReactElement | null) => act(async () => root.render(h(StrictMode, null, child))) }
}

test("StrictMode aborts the first task and ignores a late failure", async t => {
  const { requests, render } = mount(t)
  const events: string[] = []
  const task = (signal: AbortSignal) => fetch("/preview", { signal })
  function Probe() {
    useAbortableTask(task, {
      onSuccess: () => events.push("ready"),
      onError: () => events.push("failed"),
    })
    return null
  }
  await render(h(Probe))
  assert.equal(requests.length, 2)
  assert.ok(requests[0].signal.aborted)
  await act(async () => {
    requests[1].response.resolve(Response.json({}))
    requests[0].response.reject(new Error("stale"))
  })
  assert.deepEqual(events, ["ready"])
  await render(null)
  assert.ok(requests[1].signal.aborted)
})

test("duplicate search cancels delayed starts and stale results", async t => {
  const { requests, host, render } = mount(t)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const search = (query: string) => render(h(MediaDuplicates, {
    workspaceId: "w", kind: "all", query, act: async () => true, onOpen() {}, onMerged() {},
  }))
  await search("a")
  t.mock.timers.tick(199)
  await search("b")
  t.mock.timers.tick(199)
  assert.equal(requests.length, 0)
  t.mock.timers.tick(1)
  assert.match(requests[0].url, /q=b/)
  await search("c")
  assert.ok(requests[0].signal.aborted)
  t.mock.timers.tick(200)
  await act(async () => requests[1].response.reject(new Error("current")))
  await act(async () => requests[0].response.resolve(Response.json({ exact: [], maybe: [] })))
  assert.equal(host.querySelector('[role="alert"]')?.textContent, "current")
  await search("d")
  await render(null)
  t.mock.timers.tick(200)
  assert.equal(requests.length, 2)
})

test("picker pagination is cancelled when the workspace changes", async t => {
  const { requests, host, render } = mount(t)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const picker = (workspaceId: string) => render(h(MediaPickerList, { workspaceId, pageId: "p", onPick() {} }))
  await picker("one")
  await act(async () => { t.mock.timers.tick(200) })
  const page = (name: string) => Response.json({ items: [{ id: name, name, kind: "other", pageTitle: "Page", bytes: 1 }], total: 2 })
  await act(async () => requests[0].response.resolve(page("first")))
  const more = host.querySelector<HTMLButtonElement>("button.compact")
  assert.ok(more)
  await act(async () => more.click())
  assert.match(requests[1].url, /offset=1/)
  await picker("two")
  assert.ok(requests[1].signal.aborted)
  await act(async () => { t.mock.timers.tick(200) })
  await act(async () => requests[2].response.resolve(page("second")))
  await act(async () => requests[1].response.resolve(page("old")))
  assert.match(host.textContent, /second/)
  assert.doesNotMatch(host.textContent, /old|first/)
})

test("office preview keeps the active server message when an old response arrives", async t => {
  const { requests, render } = mount(t)
  const open = (src: string) => render(h(OfficeViewerDialog, { src, title: "Report.docx", onClose() {} }))
  await open("/first")
  await open("/second")
  assert.ok(requests[1].signal.aborted)
  const problem = (error: string) => Response.json({ error }, { status: 415 })
  await act(async () => requests[2].response.resolve(problem("current preview")))
  await act(async () => requests[1].response.resolve(problem("old preview")))
  assert.match(document.body.textContent, /current preview/)
  assert.doesNotMatch(document.body.textContent, /old preview/)
  await render(null)
  assert.ok(requests[2].signal.aborted)
})
