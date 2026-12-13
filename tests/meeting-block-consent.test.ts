import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { defaultScheduler, notifyManager } from "@tanstack/react-query"
import { Window } from "happy-dom"

async function setup(t: TestContext, consentRequired: boolean) {
  const win = new Window({ url: "https://flowplan.test/" })
  const globals = {
    window: win,
    document: win.document,
    localStorage: win.localStorage,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLButtonElement: win.HTMLButtonElement,
    Element: win.Element,
    Node: win.Node,
    NodeFilter: win.NodeFilter,
    ShadowRoot: win.ShadowRoot,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    KeyboardEvent: win.KeyboardEvent,
    MutationObserver: win.MutationObserver,
    ResizeObserver: win.ResizeObserver,
    getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  const { act, createElement: h } = await import("react")
  const { createRoot } = await import("react-dom/client")
  const { Editor, EditorContent } = await import("@tiptap/react")
  const { StarterKit } = await import("@tiptap/starter-kit")
  const { MeetingAgenda, MeetingSummary, MeetingTranscript, MeetingSegmentNode } = await import("../modules/document-model/meeting-schema")
  const { LocaleProvider } = await import("../modules/i18n/ui/i18n")
  const { QueryBoundary } = await import("../modules/ui/ui/query-boundary")
  const { meetingNode } = await import("../modules/meetings/ui/meeting-block")
  const { MeetingRecorder } = await import("../modules/meetings/meeting-recorder")
  const meetingId = crypto.randomUUID()
  const settings = { consentRequired, transcription: true, defaultConsentText: "Test notice" }
  // Flush Query notifications inside act, including the rollback after a failed save.
  notifyManager.setScheduler(queueMicrotask)
  t.after(() => notifyManager.setScheduler(defaultScheduler))
  const enable = Promise.withResolvers<void>()
  const disable = Promise.withResolvers<void>()
  const saves: boolean[] = []
  const errors: string[] = []
  const attempts: string[] = []
  t.mock.method(MeetingRecorder.prototype, "start", async () => {
    attempts.push("record")
    throw new Error("mock recorder")
  })
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    if (url === `/api/meetings/${meetingId}`) return Response.json({ status: "new", sessions: [], audio: [] })
    if (url === `/api/meetings/${meetingId}/start`) {
      attempts.push("upload")
      throw new Error("mock upload")
    }
    assert.ok(url.startsWith("/api/meetings/settings"))
    if (init.method !== "POST") return Response.json(settings)
    const required = JSON.parse(String(init.body)).settings.consentRequired
    saves.push(required)
    await (required ? enable.promise : disable.promise)
    return Response.json({ ...settings, consentRequired: required })
  })
  const editor = new Editor({
    extensions: [
      StarterKit,
      MeetingAgenda,
      MeetingSummary,
      MeetingTranscript,
      MeetingSegmentNode,
      meetingNode(() => ({
        userId: "owner",
        workspaceId: "work",
        pageId: "page",
        editable: true,
        onError: (message) => errors.push(message),
        members: [{ id: "owner", role: "owner", name: "Owner", email: "owner@example.test", disabled: 0 }],
      })),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "meeting",
          attrs: { meetingId },
          content: [
            { type: "meetingSummary", content: [{ type: "paragraph" }] },
            { type: "meetingAgenda", content: [{ type: "paragraph" }] },
            { type: "meetingTranscript" },
          ],
        },
      ],
    },
  })
  const root = createRoot(document.body.appendChild(document.createElement("div")))
  t.after(async () => {
    enable.resolve()
    disable.resolve()
    await act(async () => root.unmount())
    editor.destroy()
    await win.happyDOM.close()
    for (const name of Object.keys(globals)) {
      const descriptor = previous[name]
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  })
  const children = h(QueryBoundary, { accountId: "owner", children: h(EditorContent, { editor }) })
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children })))
  const click = (el: HTMLElement) => act(async () => el.click())
  const gear = document.querySelector<HTMLElement>('.meeting-head [aria-haspopup="menu"]')!
  const toggle = async (expected: boolean) => {
    await click(gear)
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes("Consent"))!)
    const checkbox = document.querySelector<HTMLElement>('[role="menuitemcheckbox"]')!
    await click(checkbox)
    assert.equal(checkbox.getAttribute("aria-checked"), String(expected))
    await click(gear)
  }
  const record = () => click(document.querySelector<HTMLElement>(".meeting-head button.primary")!)
  const input = document.querySelector<HTMLInputElement>('.meeting-block input[type="file"]')!
  const upload = () =>
    act(async () => {
      const data = new win.DataTransfer()
      data.items.add(new win.File(["test"], "test.wav", { type: "audio/wav" }))
      Object.assign(input, { files: data.files })
      input.dispatchEvent(new Event("change", { bubbles: true }))
    })
  const checkBoth = async () => {
    for (const start of [record, upload]) {
      await start()
      assert.deepEqual(attempts, [])
      const dialog = document.querySelector('[role="dialog"][data-state="open"]')
      assert.ok(dialog)
      assert.ok(dialog.textContent?.includes("Test notice"))
      assert.ok(dialog.querySelector<HTMLButtonElement>("button.primary")!.disabled)
      await click(dialog.querySelector<HTMLElement>('[aria-label="Close"]')!)
    }
  }

  return { act, click, toggle, checkBoth, record, upload, enable, disable, saves, attempts, errors }
}

test("recording and uploads require consent during a pending enable and until the following disable is confirmed", async (t) => {
  const { act, click, toggle, checkBoth, record, upload, enable, disable, saves, attempts } = await setup(t, false)
  await toggle(true)
  await checkBoth()
  await toggle(false)
  assert.deepEqual(saves, [true])
  await checkBoth()
  await act(async () => enable.resolve())
  assert.deepEqual(saves, [true, false])
  await checkBoth()
  await act(async () => disable.resolve())
  await record()
  await upload()
  assert.deepEqual(attempts, ["record", "upload"])

  // With mandatory consent restored, an explicit confirmation allows both actions.
  await toggle(true)
  await record()
  const dialog = document.querySelector('[role="dialog"][data-state="open"]')!
  await click(dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
  await click(dialog.querySelector<HTMLButtonElement>("button.primary")!)
  await upload()
  assert.deepEqual(attempts, ["record", "upload", "record", "upload"])
})

test("a failed disable keeps recording and uploads behind consent", async (t) => {
  const { act, toggle, checkBoth, disable, saves, errors } = await setup(t, true)
  await toggle(false)
  assert.deepEqual(saves, [false])
  await checkBoth()
  await act(async () => disable.reject(new Error("Disable failed")))
  assert.deepEqual(errors, ["Disable failed"])
  await checkBoth()
})

test("a pending enable blocks recording and uploads until rejection restores optional consent", async (t) => {
  const { act, toggle, checkBoth, record, upload, enable, saves, errors, attempts } = await setup(t, false)
  await toggle(true)
  assert.deepEqual(saves, [true])
  await checkBoth()
  await act(async () => enable.reject(new Error("Enable failed")))
  assert.deepEqual(errors, ["Enable failed"])
  await record()
  await upload()
  assert.deepEqual(attempts, ["record", "upload"])
})
