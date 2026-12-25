import { DEFAULT_RESULT_SETTINGS } from "../modules/ai/results-core"
import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { Window } from "happy-dom"
import type { Bootstrap } from "../modules/shared/types"

async function mount(t: TestContext) {
  const win = new Window({ url: "https://flowplan.test/" })
  const globals = {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    HTMLSelectElement: win.HTMLSelectElement,
    HTMLOptGroupElement: win.HTMLOptGroupElement,
    Element: win.Element,
    Node: win.Node,
    MutationObserver: win.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  const { act, createElement: h } = await import("react")
  const { createRoot } = await import("react-dom/client")
  const { QueryBoundary } = await import("../modules/ui/ui/query-boundary")
  const { UserSettingsProvider } = await import("../modules/settings/ui/user-context")
  const { default: MeetingsSection } = await import("../modules/settings/ui/user/meetings")

  const settings = {
    results: DEFAULT_RESULT_SETTINGS,
    instructions: "custom",
    prompt: "",
    glossary: "",
    consentText: "",
    transcription: true,
    languages: [],
    retention: "keep",
    consentRequired: false,
  }
  const writes: unknown[] = []
  const errors: string[] = []
  const first = Promise.withResolvers<Response>()
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    if (url.startsWith("/api/settings?")) return Response.json({})
    assert.ok(url.startsWith("/api/meetings/settings"))
    if (init.method !== "POST") return Response.json(settings)
    const patch = JSON.parse(String(init.body)).settings
    writes.push(patch)
    if (writes.length === 1) return first.promise
    if (writes.length === 2) throw new Error("offline")
    return Response.json(Object.assign(settings, patch))
  })
  const root = createRoot(document.body.appendChild(document.createElement("div")))
  t.after(async () => {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    await win.happyDOM.close()
    for (const name of Object.keys(globals)) {
      const descriptor = previous[name]
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  })
  const workspace: Bootstrap["workspace"] = { id: "work", name: "Team", icon: "", role: "owner" }
  const props: Parameters<typeof UserSettingsProvider>[0] = {
    boot: {
      user: { id: "member", name: "Member", email: "member@example.test", disabled: 0, created_at: "", groups: [], isAdmin: false },
      workspace, workspaces: [workspace], pages: [], spaces: [], favorites: [], members: [], notifications: [],
    },
    mutate: async () => {},
    onRefresh: async () => {},
    onWorkspaceExit: () => {},
    theme: "system",
    setTheme: () => {}, describePlace: () => ({ title: "" }),
    onError: (message: string) => errors.push(message),
    children: h(MeetingsSection),
  }
  await act(async () => root.render(h(QueryBoundary, { accountId: "member", children: h(UserSettingsProvider, props) })))
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
  await settle()
  const field = (id: string) => document.querySelector<HTMLTextAreaElement>("#meeting-" + id)!
  const edit = (input: HTMLTextAreaElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(input, value)
      input.dispatchEvent(new window.Event("input", { bubbles: true }))
    })
  const blur = (input: HTMLTextAreaElement) =>
    act(async () => {
      input.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }))
    })
  const confirm = (patch: Partial<typeof settings>) => act(async () => first.resolve(Response.json(Object.assign(settings, patch))))
  return { act, writes, errors, confirm, settle, field, edit, blur }
}

test("a delayed meeting save preserves edits in other fields and newer text in the same field", async (t) => {
  const { writes, errors, confirm, settle, field, edit, blur } = await mount(t)
  const prompt = field("prompt")
  const glossary = field("glossary")
  await edit(prompt, "first")
  await blur(prompt)
  await edit(glossary, "new term")
  await blur(glossary)
  await edit(prompt, "")
  assert.deepEqual(writes, [{ prompt: "first" }])
  await confirm({ prompt: "first" })
  await settle()
  assert.deepEqual(errors, ["offline"])
  assert.equal(prompt.value, "")
  assert.equal(glossary.value, "new term")
  await blur(prompt)
  await blur(glossary)
  await settle()
  assert.deepEqual(writes, [{ prompt: "first" }, { glossary: "new term" }, { prompt: "" }, { glossary: "new term" }])
})

test("two consent clicks toggle twice and a network error rolls back only the second click", async (t) => {
  const { act, writes, errors, confirm, settle } = await mount(t)
  const toggle = document.querySelector<HTMLElement>('[role="switch"]')!
  await act(async () => toggle.click())
  assert.equal(toggle.getAttribute("aria-checked"), "true")
  await act(async () => toggle.click())
  assert.equal(toggle.getAttribute("aria-checked"), "false")
  assert.deepEqual(writes, [{ consentRequired: true }])
  await confirm({ consentRequired: true })
  await settle()
  assert.deepEqual(writes, [{ consentRequired: true }, { consentRequired: false }])
  assert.deepEqual(errors, ["offline"])
  assert.equal(toggle.getAttribute("aria-checked"), "true")
})
