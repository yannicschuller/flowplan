import { test, expect } from "@playwright/test"
import { searchPageMenu } from "./page-top-bar"

test("moving a page waits for the last edit and keeps the source when saving fails", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The desktop page actions menu opens the conversion dialog.")
  const headers = { origin: process.env.TEST_BASE_URL || "http://127.0.0.1:3000" }
  const command = async <Data extends { action: string }>(data: Data) => {
    const response = await page.request.post("/api/command", { headers, data })
    expect(response.ok(), await response.text()).toBe(true)
    return response.json()
  }
  await page.request.post("/api/auth/demo", { headers })
  await command({ action: "profile.onboarded" })
  const boot = await (await page.request.get("/api/bootstrap")).json()
  const create = { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id }
  const stamp = Date.now()
  const db = await command({ ...create, title: `Wissen ${stamp}`, kind: "database", databaseKind: "documents" })
  const source = await command({ ...create, title: `Anleitung ${stamp}`, kind: "document" })
  const stored = async () => (await (await page.request.get(`/api/pages/${source.id}`)).json()).html

  await page.goto(`/#page=${source.id}`)
  await page.getByLabel("Dokumentinhalt", { exact: true }).click()
  await page.keyboard.insertText("Schritt eins")
  await expect.poll(stored, { timeout: 15000 }).toContain("Schritt eins")

  const gate = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<void>()
  let failNextSave = true
  let moves = 0
  await page.route("**/api/command", async (route) => {
    const data = route.request().postDataJSON()
    if (data.pageId === source.id && data.action === "document.sync") {
      // Keep the ordinary autosave in flight. The explicit flush sends the entire document.
      if (data.html?.includes("Schritt eins.")) {
        pending.resolve()
        await gate.promise
      } else if (!data.html && failNextSave) {
        failNextSave = false
        return route.abort("failed")
      }
    }
    if (data.action === "page.toRecord") moves++
    return route.continue()
  })
  try {
    await page.keyboard.insertText(".")
    await pending.promise
    expect(await stored()).not.toContain("Schritt eins.")
    await page.getByRole("button", { name: "Seitenaktionen" }).click()
    await searchPageMenu(page, "In Datenbank verschieben")
    await page.getByRole("menuitem", { name: "In Datenbank verschieben …" }).click()
    const dialog = page.getByRole("dialog", { name: "In Datenbank verschieben" })
    await dialog.getByLabel("Datenbank").selectOption(db.id)
    const move = dialog.getByRole("button", { name: "Verschieben", exact: true })
    await move.click()
    await expect(dialog.getByRole("alert")).toBeVisible()
    expect(moves).toBe(0)
    expect(await stored()).toContain("Schritt eins")
    await move.click()
    await expect(page).toHaveURL(new RegExp(`page=${db.id}&row=`))
    await expect(page.locator(".record-page")).toContainText("Schritt eins.")
    expect(moves).toBe(1)
  } finally {
    gate.resolve()
    await page.unrouteAll({ behavior: "wait" })
  }
})
