import type { Editor } from "@tiptap/core"
import { randomUUID } from "node:crypto"
import { expect, test, type Page } from "@playwright/test"
import { recordMenuItem } from "./phone-record"

test.use({ screenshot: "off" })

async function start(page: Page, kind: "database" | "document") {
  const headers = { origin: process.env.TEST_BASE_URL || "http://127.0.0.1:3000" }
  await expect(await page.request.post("/api/auth/demo", { headers })).toBeOK()
  const { workspace, spaces } = await (await page.request.get("/api/bootstrap")).json()
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers, data })
    await expect(response).toBeOK()
    return response.json()
  }
  const { id } = await command({ action: "page.create", workspaceId: workspace.id, spaceId: spaces[0].id, kind, title: `Entwurf ${Date.now()}` })
  return { id, command }
}

test("record conversion includes an edit whose ordinary autosave is still in flight", async ({ page }) => {
  const { id, command } = await start(page, "database")
  const row = await command({ action: "row.create", pageId: id, cells: { title: "Idee" } })
  await page.goto(`/#page=${id}&row=${row.id}`)
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true })
  const editor = entry.getByLabel("Dokumentinhalt", { exact: true })
  await editor.click()
  const text = `Ungespeichert ${Date.now()}`
  const pending = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  await page.route("**/api/command", async route => {
    const body = route.request().postDataJSON()
    if (body.action === "row.document.sync" && body.rowId === row.id && body.html?.includes(text)) {
      pending.resolve()
      await resume.promise
    }
    await route.continue()
  })
  try {
    await page.keyboard.insertText(text)
    await expect(editor).toContainText(text)
    await pending.promise
    // A menu on a computer, the record's sheet on a phone.
    await recordMenuItem(page, entry, "In Seite umwandeln …")
    const dialog = page.getByRole("dialog", { name: "In Seite umwandeln" })
    const moved = page.waitForResponse(r => r.url().endsWith("/api/command") && r.request().postDataJSON().action === "record.toPage")
    await dialog.getByRole("button", { name: "Umwandeln", exact: true }).click()
    // A correct implementation may wait for autosave or issue a separate flush.
    await Promise.race([moved, page.waitForTimeout(1000)])
    resume.resolve()
    const response = await moved
    expect(response.ok()).toBe(true)
    const created = await response.json()
    const saved = await page.request.get(`/api/pages/${created.id}`)
    await expect(saved).toBeOK()
    expect((await saved.json()).html).toContain(text)
  } finally {
    resume.resolve()
  }
})

test("two rapid consent changes in a meeting block restore the original choice", async ({ page }) => {
  const { id } = await start(page, "document")
  const meeting = randomUUID()
  const settings = { consentRequired: false, consentText: "", defaultConsentText: "Hinweis", transcription: true }
  const writes: boolean[] = []
  const both = Promise.withResolvers<void>()
  await page.route(`**/api/meetings/${meeting}`, r => r.fulfill({ json: { id: meeting, status: "done", audio: [], sessions: [], durationMs: 0, transcription: true } }))
  await page.route("**/api/meetings/settings?*", r => r.fulfill({ json: settings }))
  await page.route("**/api/meetings/settings", r => {
    const value = r.request().postDataJSON().settings.consentRequired
    writes.push(value)
    if (writes.length === 2) both.resolve()
    return r.fulfill({ json: { ...settings, consentRequired: value } })
  })
  await page.goto(`/#page=${id}`)
  const editor = page.getByLabel("Dokumentinhalt", { exact: true })
  await editor.click()
  await editor.evaluate((element, meetingId) => {
    const dom: Element & { editor?: Editor } = element
    if (!dom.editor) throw new Error("Missing ProseMirror editor")
    dom.editor.commands.insertContent(`<div data-meeting="${meetingId}" data-meeting-title="Interview" data-meeting-date="2026-11-11" class="meeting-block"><p class="meeting-title">Interview</p><div class="meeting-parts"><div data-meeting-part="summary"><p>Inhalt</p></div><div data-meeting-part="agenda"><p>Agenda</p></div><div data-meeting-part="transcript"><p>Interview</p></div></div></div><p></p>`)
  }, meeting)
  await page.getByRole("button", { name: "Einstellungen der Besprechung" }).click()
  await page.getByRole("menuitem", { name: /^Einwilligung/ }).click()
  const toggle = page.getByRole("menuitemcheckbox", { name: "Vor der Aufnahme bestätigen" })
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveAttribute("aria-checked", "false")
  await toggle.dblclick()
  await both.promise
  expect(writes).toEqual([true, false])
  await expect(toggle).toHaveAttribute("aria-checked", "false")
})
