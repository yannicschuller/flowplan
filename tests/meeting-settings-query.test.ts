import assert from "node:assert/strict"
import test from "node:test"
import { QueryClient, QueryObserver, isCancelledError } from "@tanstack/react-query"
import { meetingSettingsQuery, saveMeetingSettingsMutation } from "../modules/meetings/meeting-settings-query"

function setup() {
  const controller = new AbortController()
  const session = { accountId: "member", signal: controller.signal }
  const client = new QueryClient()
  const read = meetingSettingsQuery(session, "workspace1", "en")
  const save = () => client.getMutationCache().build(client, saveMeetingSettingsMutation(client, session, "workspace1", "en"))
  return { client, session, controller, save, read }
}

function pendingResponse() {
  let resolve!: (response: Response) => void
  const response = new Promise<Response>((done) => {
    resolve = done
  })
  return { resolve, response }
}

test("settings reads dedupe within an account, workspace and locale only", async (t) => {
  const { client, session, read } = setup()
  const a = pendingResponse()
  const fetch = t.mock.method(globalThis, "fetch", async (url: string) =>
    url.includes("workspace1") ? a.response : Response.json({ prompt: "second" }),
  )
  const first = client.fetchQuery(read)
  const again = client.fetchQuery(read)
  const second = meetingSettingsQuery(session, "workspace2", "en")
  assert.equal((await client.fetchQuery(second)).prompt, "second")
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(client.getQueryData(read.queryKey), undefined)
  a.resolve(Response.json({ prompt: "first" }))
  assert.equal((await first).prompt, "first")
  assert.equal((await again).prompt, "first")
  assert.equal(client.getQueryData(second.queryKey)?.prompt, "second")
  assert.equal(client.getQueryData(meetingSettingsQuery({ ...session, accountId: "other" }, "workspace1", "en").queryKey), undefined)
  assert.equal(client.getQueryData(meetingSettingsQuery(session, "workspace1", "de").queryKey), undefined)
  client.clear()
})

test("a save cancels a stale settings read even when the transport delivers a late result", async (t) => {
  const { client, read, save } = setup()
  const late = pendingResponse()
  let signal: AbortSignal | null | undefined
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "POST") return Response.json({ prompt: "confirmed" })
    signal = init.signal
    return late.response
  })
  const stale = assert.rejects(client.fetchQuery(read), isCancelledError)
  await save().execute({ prompt: "new" })
  assert.ok(signal?.aborted)
  late.resolve(Response.json({ prompt: "old" }))
  await stale
  assert.equal(client.getQueryData(read.queryKey)?.prompt, "confirmed")
  client.clear()
})

test("a rejected setting cannot roll back the next queued change", async (t) => {
  const { client, read, save } = setup()
  const first = pendingResponse()
  const posted: unknown[] = []
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({ prompt: "original", consentRequired: true })
    posted.push(JSON.parse(String(init.body)).settings)
    return posted.length === 1 ? first.response : Response.json({ prompt: "original", consentRequired: false })
  })
  const stop = new QueryObserver(client, { ...read, enabled: false }).subscribe(() => {})
  await client.fetchQuery(read)
  const failed = assert.rejects(save().execute({ prompt: "rejected" }), { status: 403 })
  const kept = save().execute({ consentRequired: false })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(posted, [{ prompt: "rejected" }])
  first.resolve(Response.json({ error: "Permission denied" }, { status: 403 }))
  await Promise.all([failed, kept])
  assert.deepEqual(posted, [{ prompt: "rejected" }, { consentRequired: false }])
  assert.deepEqual(client.getQueryData(read.queryKey), { prompt: "original", consentRequired: false })
  stop()
  client.clear()
})

test("logout prevents late or queued mutations from writing a new session", async (t) => {
  const { client, controller, read, save } = setup()
  const first = pendingResponse()
  const fetch = t.mock.method(globalThis, "fetch", async () => first.response)
  const pending = save().execute({ prompt: "old account" })
  const queued = assert.rejects(save().execute({ prompt: "never send" }), { name: "AbortError" })
  await new Promise<void>((resolve) => setImmediate(resolve))
  controller.abort()
  // A new session may re-open the same panel before the old response.
  client.setQueryData<unknown>([...read.queryKey], { prompt: "new session" })
  first.resolve(Response.json({ prompt: "old account" }))
  await Promise.all([pending, queued])
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(client.getQueryData(read.queryKey)?.prompt, "new session")
  client.clear()
})
