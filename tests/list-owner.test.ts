// Lists next to the caret that leave the focus in the editor
// (modules/ui/ui/use-list-owner.ts, used by the "/", "#" and ":" menus): the
// editor names the list and its highlighted option while the list shows and
// gets its own attributes back when it closes. The tag picker's listbox
// (modules/document-model/ui/tag-picker.tsx) picks with the arrow keys and
// Enter, and with a click.
import assert from "node:assert/strict"
import { after, test, type TestContext } from "node:test"
import { registerHooks } from "node:module"
import { Window } from "happy-dom"

const win = new Window({ url: "https://flowplan.test/" })
win.document.documentElement.lang = "en"
const browser = {
  window: win, document: win.document, localStorage: win.localStorage, navigator: win.navigator,
  Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, FocusEvent: win.FocusEvent,
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, Element: win.Element, Node: win.Node,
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

const { act, createElement: h, useRef } = await import("react")
const { createRoot } = await import("react-dom/client")
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context)
  },
})
const { useListOwner } = await import("../modules/ui/ui/use-list-owner")
const { TagPicker } = await import("../modules/document-model/ui/tag-picker")
const { LocaleProvider } = await import("../modules/i18n/ui/i18n")
hooks.deregister()

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    host.remove()
  })
  return { host, render: (child: React.ReactElement | null) => act(async () => root.render(child)) }
}

function Menu({ owner, active }: { owner: Element | null, active: number | null }) {
  const list = useRef<HTMLDivElement>(null)
  useListOwner(owner, list, active === null ? undefined : `option-${active}`)
  return h("div", { ref: list, id: "menu-list", role: "listbox" },
    h("div", { id: "option-0", role: "option", "aria-selected": active === 0 }, "Eins"),
    h("div", { id: "option-1", role: "option", "aria-selected": active === 1 }, "Zwei"))
}

test("the editor names the list and its highlighted option while the menu shows", async t => {
  const editor = document.body.appendChild(document.createElement("div"))
  t.after(() => editor.remove())
  editor.setAttribute("aria-controls", "mentions")
  const { render } = mount(t)

  await render(h(Menu, { owner: editor, active: 0 }))
  assert.equal(editor.getAttribute("aria-controls"), "menu-list")
  assert.equal(editor.getAttribute("aria-activedescendant"), "option-0")
  assert.equal(document.getElementById("menu-list")?.hasAttribute("aria-activedescendant"), false)

  await render(h(Menu, { owner: editor, active: 1 }))
  assert.equal(editor.getAttribute("aria-activedescendant"), "option-1")

  await render(h(Menu, { owner: editor, active: null }))
  assert.equal(editor.getAttribute("aria-controls"), "menu-list")
  assert.equal(editor.hasAttribute("aria-activedescendant"), false)

  await render(null)
  assert.equal(editor.getAttribute("aria-controls"), "mentions")
  assert.equal(editor.hasAttribute("aria-activedescendant"), false)
})

test("a closing menu leaves a value the editor set meanwhile, and without an owner nothing is named", async t => {
  const editor = document.body.appendChild(document.createElement("div"))
  t.after(() => editor.remove())
  const { render } = mount(t)

  await render(h(Menu, { owner: editor, active: 0 }))
  editor.setAttribute("aria-activedescendant", "mention-3")
  await render(null)
  assert.equal(editor.getAttribute("aria-activedescendant"), "mention-3")
  assert.equal(editor.hasAttribute("aria-controls"), false)

  editor.removeAttribute("aria-activedescendant")
  await render(h(Menu, { owner: null, active: 0 }))
  assert.equal(editor.hasAttribute("aria-controls"), false)
  assert.equal(editor.hasAttribute("aria-activedescendant"), false)
})

const tags = [
  { id: "a", name: "Alfa", color: "blue" as const, position: 0 },
  { id: "b", name: "Beta", color: "green" as const, position: 1 },
]

function picker(onPick: (ref: string) => void) {
  return h(LocaleProvider, { locale: "en", children: h(TagPicker, { taxonomy: { tags, createTags: false }, exclude: [], onPick, onClose: () => {} }) })
}

async function press(target: Element, key: string) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
  })
}

test("the tag picker's listbox: ↓ and Enter pick the highlighted tag, a click picks its tag", async t => {
  const { host, render } = mount(t)
  const picked: string[] = []
  await render(picker((ref) => picked.push(ref)))
  const input = host.querySelector("input")!
  const list = host.querySelector('[role="listbox"]')!
  assert.equal(list.tagName, "DIV")
  const options = [...list.querySelectorAll('[role="option"]')]
  assert.deepEqual(options.map((o) => o.tagName), ["DIV", "DIV"])
  assert.equal(input.getAttribute("aria-activedescendant"), options[0].id)

  await press(input, "ArrowDown")
  assert.equal(input.getAttribute("aria-activedescendant"), options[1].id)
  assert.equal(options[1].getAttribute("aria-selected"), "true")
  await press(input, "Enter")
  assert.deepEqual(picked, ["b"])

  await act(async () => {
    host.querySelector<HTMLElement>('[role="option"]')!.click()
  })
  assert.deepEqual(picked, ["b", "a"])
})

function Named({ owner, name, active }: { owner: Element | null, name: string, active: number }) {
  const list = useRef<HTMLDivElement>(null)
  useListOwner(owner, list, `${name}-${active}`)
  return h("div", { ref: list, id: `${name}-list`, role: "listbox" },
    h("div", { id: `${name}-0`, role: "option" }, "Eins"),
    h("div", { id: `${name}-1`, role: "option" }, "Zwei"))
}

test("two lists on one editor: closing them never leaves the editor naming a removed list", async t => {
  const editor = document.body.appendChild(document.createElement("div"))
  t.after(() => editor.remove())
  const { render } = mount(t)

  await render(h("div", null, h(Named, { owner: editor, name: "tags", active: 0 })))
  await render(h("div", null, h(Named, { owner: editor, name: "tags", active: 0 }), h(Named, { owner: editor, name: "emoji", active: 0 })))
  assert.equal(editor.getAttribute("aria-controls"), "emoji-list")

  await render(h("div", null, h(Named, { owner: editor, name: "tags", active: 1 }), h(Named, { owner: editor, name: "emoji", active: 0 })))
  assert.equal(editor.getAttribute("aria-activedescendant"), "tags-1")

  await render(h("div", null, h(Named, { owner: editor, name: "tags", active: 1 })))
  assert.equal(editor.getAttribute("aria-controls"), "tags-list")
  assert.equal(editor.getAttribute("aria-activedescendant"), "tags-1")

  await render(h("div", null, h(Named, { owner: editor, name: "tags", active: 1 }), h(Named, { owner: editor, name: "emoji", active: 0 })))
  await render(null)
  assert.equal(editor.hasAttribute("aria-controls"), false)
  assert.equal(editor.hasAttribute("aria-activedescendant"), false)
})
