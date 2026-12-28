import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { act, createElement as h } from "react"
import { createRoot } from "react-dom/client"
import { Window } from "happy-dom"
import { QueryClient, QueryClientProvider, defaultScheduler, notifyManager } from "@tanstack/react-query"
import { clearAppCache } from "../modules/shared/swr-cache"
import { QueryBoundary } from "../modules/ui/ui/query-boundary"
import { LocaleProvider } from "../modules/i18n/ui/i18n"
import { AdminProvider } from "../modules/settings/ui/admin-context"
import { AdminDirectory, useDirectory } from "../modules/settings/ui/admin-directory"
import { ErrorDetailsCard } from "../modules/settings/ui/admin/monitoring-errors"
import { useOps } from "../modules/settings/ui/admin/monitoring-parts"
import { WorkflowLimits } from "../modules/settings/ui/admin/workflow-limits"
import { AiRulePanel } from "../modules/settings/ui/admin/ai-rule"
import ReportsSection from "../modules/settings/ui/admin/reports"
import { api, ApiError } from "../modules/ui/ui/ui"

async function mount(t: TestContext, { extraPanels = false, directoryFailure }: { extraPanels?: boolean; directoryFailure?: Response } = {}) {
  const win = new Window({ url: "https://flowplan.test/" })
  const reportId = "11111111-1111-4111-8111-111111111111"
  if (extraPanels) win.location.hash = `#admin/reports/report/${reportId}`
  const browser = { window: win, document: win.document, location: win.location, MutationObserver: win.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true }
  const restore: Array<() => void> = []
  for (const [key, value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    restore.push(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const doc = window.document
  const errors: string[] = []
  const onError = (message: string) => errors.push(message)
  const client = new QueryClient()
  const directory = {
    scim: { baseUrl: "https://directory.test", users: 0, groups: 0, requests: [], tokens: [] },
    ldap: { configured: false },
    contacts: { server: true, enabled: false, intervalMinutes: 60, attributes: [], envAttributes: [], databases: 0 },
  }
  const details = { groups: [], keep: { days: 14, maxGroups: 500 }, digest: { enabled: false } }
  const token = Promise.withResolvers<Response>()
  const digest = Promise.withResolvers<void>()
  const tests = [
    { status: 503, error: "url with credentials" },
    { status: null, error: "private host" },
    { status: "503 private host", error: "private host" },
    { status: 200, error: null },
  ]
  const reads: string[] = []
  const alertResults: boolean[] = []
  let attempts = 0
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (init.method !== "POST") reads.push(url)
    if (url === "/api/admin/workflows") return Response.json({ limits: {}, defaults: {}, stored: {} })
    if (url === "/api/ai/admin/rule?scope=user&target=test") return Response.json({ provider: { model: "basic" }, model: { options: ["other"] }, quota: {}, usage: [] })
    if (url === "/api/command") {
      const { action } = JSON.parse(String(init.body))
      return action === "admin.aiRule"
        ? Response.json({ error: "Set up an AI provider first." }, { status: 409 })
        : Response.json({ error: "Invalid workflow limit." }, { status: 400 })
    }
    if (url === `/api/admin/reports?report=${reportId}`) return Response.json({ id: reportId, status: "open", reason: "other", target: "publication", createdAt: 1 })
    if (url === "/api/admin/reports") return Response.json({ error: "This report has already been decided." }, { status: 409 })
    if (url === "/api/admin/operations") {
      assert.deepEqual(JSON.parse(String(init.body)), { action: "alerts.test" })
      return Response.json({ test: tests.shift() })
    }
    if (url === "/api/admin/directory") return init.method === "POST" ? token.promise : directoryFailure ?? Response.json(directory)
    if (url === "/api/admin/monitoring?view=errors&range=24h") return Response.json(details)
    assert.equal(url, "/api/admin/monitoring")
    assert.deepEqual(JSON.parse(String(init.body)), { action: "errors.digest", enabled: true })
    if (++attempts === 1) await digest.promise
    return Response.json({ ...details, digest: { enabled: true } })
  })
  function TestAlert() {
    const ops = useOps(false)
    return h("button", { id: "test-alert", disabled: ops.busy, onClick: async () => alertResults.push(await ops.send({ action: "alerts.test" })) }, ops.note)
  }
  function Directory() {
    return h(AdminDirectory, { directory: useDirectory(onError) })
  }
  const root = createRoot(doc.body.appendChild(doc.createElement("div")))
  notifyManager.setScheduler(queueMicrotask)
  t.after(async () => {
    await act(async () => root.unmount())
    notifyManager.setScheduler(defaultScheduler)
    client.clear()
    await win.happyDOM.close()
    for (const reset of restore) reset()
  })
  const admin = h(AdminProvider, {
    userId: crypto.randomUUID(),
    mutate: (body) => api("/api/command", body),
    onError,
    children: extraPanels ? [
      h(WorkflowLimits, { key: "workflow" }),
      h(AiRulePanel, { key: "ai", scope: "user", target: "test", name: "Test" }),
      h(ReportsSection, { key: "reports" }),
    ] : [h(TestAlert, { key: "test" }), h(Directory, { key: "directory" }), h(ErrorDetailsCard, { key: "errors", range: "24h", refreshKey: 0, slot: null, onSlot: () => assert.fail("Unexpected filter reset") })],
  })
  const content = h(QueryBoundary, { accountId: "admin", children: h(LocaleProvider, { locale: "en", children: admin }) })
  await act(async () => root.render(h(QueryClientProvider, { client }, content)))
  const create = () => act(async () => {
    win.document.querySelector("#scim form")!.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }))
  })
  const respond = () => act(async () => token.resolve(Response.json({ ...directory, token: "one-time-secret" })))
  return { act, doc, errors, digest, client, create, respond, reads, token, alertResults }
}

test("report decisions, AI rules and workflow limits keep the reason for a refused change", async (t) => {
  const { act, doc, errors } = await mount(t, { extraPanels: true })
  await act(async () => doc.querySelector<HTMLButtonElement>(".content-report-actions button:last-child")!.click())
  assert.deepEqual(errors, ["This report has already been decided."])
  const model = doc.querySelector<HTMLSelectElement>(".ai-rule select")!
  await act(async () => {
    model.value = "m:other"
    model.dispatchEvent(new window.Event("change", { bubbles: true }))
  })
  assert.equal(doc.querySelector(".ai-rule .save-state")?.textContent, "Set up an AI provider first.")
  await act(async () => doc.querySelector<HTMLButtonElement>('#workflows [role="switch"]')!.click())
  assert.equal(doc.querySelector("#workflows .save-state")?.textContent, "Invalid workflow limit.")
})

test("a refused directory load shows the API reason in the panel", async (t) => {
  const directoryFailure = Response.json({ error: "An administrator account is required." }, { status: 403 })
  const { doc } = await mount(t, { directoryFailure })
  assert.match(doc.querySelector('[role="alert"]')?.textContent ?? "", /An administrator account is required/)
})

test("SCIM explains the 20-token cap without exposing other response fields", async (t) => {
  const { act, doc, errors, client, create, token } = await mount(t)
  await create()
  await act(async () => token.resolve(Response.json({ error: "At most 20 SCIM tokens.", token: "one-time-secret" }, { status: 409 })))
  assert.deepEqual(errors, ["At most 20 SCIM tokens."])
  assert.equal(doc.querySelector<HTMLButtonElement>("#scim form button")!.disabled, false)
  assert.doesNotMatch(doc.body.textContent, /one-time-secret/)
  assert.doesNotMatch(JSON.stringify(client.getQueriesData({})), /one-time-secret/)
})

test("saving LDAP settings keeps the server's validation advice", async (t) => {
  const { act, doc, errors, token } = await mount(t)
  const save = doc.querySelector<HTMLButtonElement>("#ldap-contacts button.primary")!
  await act(async () => save.click())
  await act(async () => token.resolve(Response.json({ error: "The LDAP filter is invalid." }, { status: 400 })))
  assert.deepEqual(errors, ["The LDAP filter is invalid."])
  assert.equal(save.disabled, false)
})

test("directory failures hide local exceptions even when they carry an HTTP status", async (t) => {
  const { act, errors, create, token } = await mount(t)
  await create()
  await act(async () => token.reject(Object.assign(new Error("private host"), { status: 400 })))
  assert.deepEqual(errors, ["That did not work. Try again."])
})

test("a gateway response never displays its private message", async (t) => {
  const { act, errors, create, token } = await mount(t)
  await create()
  await act(async () => token.resolve(Response.json({ error: "private service detail" }, { status: 503 })))
  assert.deepEqual(errors, ["Something went wrong on the server. Try again."])
})

test("a SCIM credential echoed in a refusal is hidden", async (t) => {
  const { act, errors, create, token } = await mount(t)
  await create()
  await act(async () => token.resolve(Response.json({ error: "Invalid token fpscim_private_secret" }, { status: 400 })))
  assert.deepEqual(errors, ["That did not work. Try again."])
})

test("the SCIM token stays out of the query cache and copy failures keep it available for manual copying", async (t) => {
  const { act, doc, errors, client, create, respond } = await mount(t)
  const cancellation = Promise.withResolvers<void>()
  t.mock.method(client, "cancelQueries", () => cancellation.promise)
  await create()
  await respond()
  assert.equal(doc.querySelector("#scim .callout"), null)
  assert.equal(doc.querySelector("#scim form button")!.hasAttribute("disabled"), true)
  await act(async () => cancellation.resolve())
  assert.equal(doc.querySelector("#scim .callout code")?.textContent, "one-time-secret")
  assert.doesNotMatch(JSON.stringify(client.getQueriesData({})), /one-time-secret/)
  await act(async () => doc.querySelector<HTMLButtonElement>("#scim .callout button")!.click())
  assert.deepEqual(errors, ["Copying did not work – the text is selected, copy it yourself."])
  assert.equal(doc.querySelector("#scim .callout code")?.textContent, "one-time-secret")
})

test("cache cancellation failure reports the problem without losing a token already issued", async (t) => {
  const { doc, errors, client, create, respond } = await mount(t)
  t.mock.method(client, "cancelQueries", async () => {
    throw new Error("private cancellation detail")
  })
  await create()
  await respond()
  assert.deepEqual(errors, ["That did not work. Try again."])
  assert.equal(doc.querySelector("#scim .callout code")?.textContent, "one-time-secret")
  assert.equal(doc.querySelector<HTMLButtonElement>("#scim form button")!.disabled, false)
  assert.doesNotMatch(JSON.stringify(client.getQueriesData({})), /one-time-secret/)
})

test("even an ApiError from cache cancellation is not a server refusal", async (t) => {
  const { errors, client, create, respond } = await mount(t)
  t.mock.method(client, "cancelQueries", async () => {
    throw new ApiError("private cancellation detail", 400)
  })
  await create()
  await respond()
  assert.deepEqual(errors, ["That did not work. Try again."])
})

test("signing out before token creation settles discards the late secret", async (t) => {
  const { act, doc, client, create, respond } = await mount(t)
  await create()
  await act(async () => clearAppCache())
  await respond()
  assert.doesNotMatch(doc.body.textContent, /one-time-secret/)
  assert.doesNotMatch(JSON.stringify(client.getQueriesData({})), /one-time-secret/)
})

test("a failed digest save rolls back, hides the exception and allows a retry", async (t) => {
  const { act, doc, digest, client } = await mount(t)
  const toggle = doc.querySelector<HTMLButtonElement>('#errors [role="switch"]')!
  await act(async () => toggle.click())
  assert.equal(toggle.hasAttribute("disabled"), true)
  assert.equal(toggle.getAttribute("aria-checked"), "true")
  await act(async () => digest.reject(new Error("private service detail")))
  assert.equal(toggle.getAttribute("aria-checked"), "false")
  assert.equal(toggle.hasAttribute("disabled"), false)
  assert.equal(doc.querySelector("#errors .save-state")?.textContent, "Not saved")
  const cancellation = Promise.withResolvers<void>()
  t.mock.method(client, "cancelQueries", () => cancellation.promise)
  await act(async () => toggle.click())
  assert.equal(doc.querySelector("#errors .save-state")?.textContent, "Saving …")
  assert.equal(toggle.disabled, true)
  await act(async () => cancellation.resolve())
  assert.equal(toggle.getAttribute("aria-checked"), "true")
  assert.equal(doc.querySelector("#errors .save-state")?.textContent, "Saved")
})

test("alert tests show only safe HTTP or network details, allow retry and never refetch other panels", async (t) => {
  const { act, doc, client, errors, reads, alertResults } = await mount(t)
  const button = doc.querySelector<HTMLButtonElement>("#test-alert")!
  for (const note of ["Test failed: HTTP 503", "Test failed: Network error", "Test failed: Network error", ""]) {
    await act(async () => button.click())
    assert.equal(button.textContent, note)
    assert.equal(button.disabled, false)
    assert.doesNotMatch(JSON.stringify(client.getQueriesData({})), /private host|url with credentials/)
  }
  assert.deepEqual(alertResults, [false, false, false, true])
  assert.deepEqual(errors, [])
  assert.deepEqual(reads, ["/api/admin/directory", "/api/admin/monitoring?view=errors&range=24h"])
})
