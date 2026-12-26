import { expect, test, type Page } from "@playwright/test"

const headers = { origin: process.env.TEST_BASE_URL || "http://127.0.0.1:3000" }

async function demo(page: Page) {
  const command = async <Data extends { action: string }>(data: Data) => {
    const result = await page.request.post("/api/command", { headers, data })
    expect(result.ok(), await result.text()).toBe(true)
    return result.json()
  }
  const login = await page.request.post("/api/auth/demo", { headers })
  expect(login.ok()).toBe(true)
  await command({ action: "profile.onboarded" })
  return command
}

test("a delayed template list keeps a database kind selected while loading", async ({ page }) => {
  const command = await demo(page)
  const boot = await (await page.request.get("/api/bootstrap")).json()
  const workspaceId = boot.workspace.id
  const name = `Template ${Date.now()}`
  const source = await command({ action: "page.create", workspaceId, spaceId: boot.spaces[0].id, kind: "database", title: name })
  const template = await command({ action: "template.save", workspaceId, pageId: source.id, name })
  await page.addInitScript(() => localStorage.setItem("flowplan-database-kind", "template:gone"))
  const gate = Promise.withResolvers<void>()
  const url = "**/api/templates?workspace=*"
  await page.route(
    url,
    async (route) => {
      await gate.promise
      await route.continue()
    },
    { times: 1 },
  )
  await page.goto("/#new")
  const dialog = page.getByRole("dialog", { name: "Neue Seite" })
  const kind = dialog.getByLabel("Art der Datenbank")
  const requested = page.waitForRequest(url)
  try {
    await dialog.getByRole("radio", { name: "Datenbank", exact: true }).click()
    await requested
    await kind.selectOption({ label: "Leer" })
  } finally {
    gate.resolve()
  }
  await expect(kind.locator("option").filter({ hasText: name })).toHaveCount(1)
  await expect(kind).toHaveValue("empty")
  await expect(dialog.getByText("Nur ein Titel", { exact: true })).toBeVisible()
  await command({ action: "template.delete", workspaceId, templateId: template.id, version: 1 })
  await command({ action: "page.delete", pageId: source.id })
})

test("changing the media destination resets the file field before a record is created", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Uses the desktop context menu")
  const command = await demo(page)
  const boot = await (await page.request.get("/api/bootstrap")).json()
  const tag = String(Date.now())
  const create = async (kind: string, title: string): Promise<string> =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title })).id
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json()
  const database = async (title: string, first: string) => {
    const pageId = await create("database", title)
    await command({
      action: "database.update",
      pageId,
      version: (await read(pageId)).database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: first, name: first, type: "files" },
        { id: "other", name: "Other", type: "files" },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    })
    return pageId
  }
  const source = await create("document", `Source ${tag}`)
  const upload = await page.request.post("/api/upload", {
    headers,
    multipart: { pageId: source, file: { name: `${tag}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") } },
  })
  expect(upload.ok(), await upload.text()).toBe(true)
  const a = await database(`A${tag}`, "first")
  const b = await database(`B${tag}`, "second")
  await page.goto("/#media")
  const library = page.locator(".media-library")
  await library.getByLabel("Dateien suchen").fill(tag)
  await library.locator(".media-item").filter({ hasText: tag }).click({ button: "right" })
  await page.getByRole("menuitem", { name: /Als Eintrag in Datenbank/ }).click()
  const dialog = page.getByRole("dialog", { name: "Als Eintrag in Datenbank" })
  const pick = async (title: string) => {
    await dialog.getByRole("combobox", { name: "Datenbank suchen" }).fill(title)
    await dialog.getByRole("option").filter({ hasText: title }).first().click()
  }
  const field = dialog.getByLabel("Dateien-Eigenschaft")
  await pick(`A${tag}`)
  await expect(field).toHaveValue("first")
  await field.selectOption("other")
  await pick(`B${tag}`)
  await expect(field).toHaveValue("second")
  await dialog.getByRole("button", { name: "Eintrag erstellen" }).click()
  await expect(dialog).toHaveCount(0)
  expect((await read(a)).rows).toHaveLength(0)
  expect((await read(b)).rows[0].cells.second).toBeTruthy()
  for (const pageId of [a, b, source]) await command({ action: "page.delete", pageId })
})
