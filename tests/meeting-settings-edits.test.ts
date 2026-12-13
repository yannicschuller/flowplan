import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { Window } from "happy-dom"
import type { Bootstrap } from "../modules/shared/types"

async function mount(t: TestContext) {
  const win = new Window({ url: "https://flowplan.test/" })
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    HTMLSelectElement: win.HTMLSelectElement,
    HTMLOptGroupElement: win.HTMLOptGroupElement,
    Element: win.Element,
    Node: win.Node,
    MutationObserver: win.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  const { act, createElement: h } = await import("react")
  const { createRoot } = await import("react-dom/client")
  const { QueryBoundary } = await import("../modules/ui/ui/query-boundary")
  const { UserSettingsProvider } = await import("../modules/settings/ui/user-context")
  const { default: MeetingsSection } = await import("../modules/settings/ui/user/meetings")

  const settings = {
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
  })
  const props: Parameters<typeof UserSettingsProvider>[0] = {
    boot: { workspace: { id: "work", role: "owner" } } as Bootstrap,
    mutate: async () => {},
    onRefresh: async () => {},
    onWorkspaceExit: () => {},
    theme: "system",
    setTheme: () => {},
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
      input.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event)
    })
  const blur = (input: HTMLTextAreaElement) =>
    act(async () => {
      input.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true }) as unknown as Event)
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
