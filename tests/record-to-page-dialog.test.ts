import assert from "node:assert/strict"
import { test } from "node:test"
import { Window } from "happy-dom"
import { registerDocumentFlush } from "../modules/document-model/document-flush"
import { setPending } from "../modules/ui/offline-pending"

const win = new Window({ url: "https://flowplan.test/" })
win.document.documentElement.lang = "de"
Object.assign(globalThis, {
  window: win, document: win.document, localStorage: win.localStorage, HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement, HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Node: win.Node, NodeFilter: win.NodeFilter, Element: win.Element, ShadowRoot: win.ShadowRoot,
  Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { act, createElement } = await import("react")
const { createRoot } = await import("react-dom/client")
const { RecordToPage } = await import("../modules/databases/ui/record-to-page")

test("record conversion blocks offline moves, pending uploads and failed saves, then accepts a single retry", async (t) => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    setPending([], [])
    Reflect.deleteProperty(navigator, "onLine")
    await win.happyDOM.close()
  })
  const target = { spaceId: "space", parentId: null, title: "Team" }
  const moves: string[] = []
  const errors: string[] = []
  const commands: string[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/pages/db/rows/row/to-page") return Response.json({ target, targets: [target], properties: [] })
    commands.push(JSON.parse(String(init.body)).action)
    return Response.json({ id: "new-page" })
  })
  const gate = Promise.withResolvers<void>()
  let saves = 0
  t.after(registerDocumentFlush("db", async () => { throw new Error("unrelated record") }, "other"))
  t.after(registerDocumentFlush("db", async () => gate.promise, "row"))
  t.after(registerDocumentFlush("db", async (movingRecord) => {
    assert.ok(movingRecord)
    if (++saves === 1) throw new Error("save refused")
  }, "row"))
  await act(async () => root.render(createElement(RecordToPage, {
    pageId: "db", rowId: "row", onClose: () => assert.fail("unexpected close"),
    onMoved: (id) => moves.push(id), onError: (message) => errors.push(message),
  })))
  const form = document.querySelector("form")!
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  const button = form.querySelector<HTMLButtonElement>(".primary")!
  Object.defineProperty(navigator, "onLine", { value: false, configurable: true })
  await act(async () => button.click())
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true })
  setPending([], [], [{ pageId: "db", rowId: "row" }])
  await act(async () => button.click())
  setPending([], [{ pageId: "db", fileId: "attachment" }])
  await act(async () => button.click())
  assert.equal(saves, 0)
  assert.equal(errors.length, 3)
  setPending([], [])
  await act(async () => button.click())
  assert.equal(errors.at(-1), "save refused")
  assert.equal(button.disabled, false)
  await act(async () => {
    submit()
    submit()
  })
  assert.equal(saves, 2)
  assert.equal(button.disabled, true)
  assert.deepEqual(commands, [])
  assert.deepEqual(moves, [])
  await act(async () => gate.resolve())
  assert.deepEqual(commands, ["record.toPage"])
  assert.deepEqual(moves, ["new-page"])
})
