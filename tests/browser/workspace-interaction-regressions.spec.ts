import { expect, test, type Page } from "@playwright/test"
import { diagramPng } from "../helpers/png"

test.use({ screenshot: "off", locale: "en-GB", extraHTTPHeaders: { "Accept-Language": "en-GB" } })

const headers = { origin: process.env.TEST_BASE_URL || "http://127.0.0.1:3000" }

async function command<Input extends { action: string }>(page: Page, data: Input) {
  const response = await page.request.post("/api/command", { headers, data })
  await expect(response).toBeOK()
  return response.json()
}

test.beforeEach(async ({ page }) => {
  await expect(await page.request.post("/api/auth/demo", { headers })).toBeOK()
})

async function createPage(page: Page, kind = "document") {
  const { workspace, spaces } = await (await page.request.get("/api/bootstrap")).json()
  const title = `Keyboard ${Date.now()}`
  const { id } = await command(page, { action: "page.create", workspaceId: workspace.id, spaceId: spaces[0].id, title, kind })
  return { id, title, workspaceId: workspace.id }
}

test("sidebar page rows share one Tab stop that follows arrow-key focus", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop sidebar")
  await createPage(page)
  const doc = await createPage(page)
  await page.goto(`/#page=${doc.id}`)
  await expect(page.getByLabel("Document content", { exact: true })).toBeVisible()
  const row = page.locator(`[role=treeitem][data-page-id="${doc.id}"]`).first()
  const tree = page.getByRole("tree").filter({ has: row })
  const rows = tree.locator("[role=treeitem][data-page-id]")
  const tabStop = tree.locator('[role=treeitem][data-page-id][tabindex="0"]')
  await expect(tabStop).toHaveCount(1)
  await expect(row).toHaveAttribute("tabindex", "0")
  await row.focus()
  await page.keyboard.press("Home")
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(rows.nth(1)).toBeFocused()
  await expect(tabStop).toHaveCount(1)
  await expect(tabStop).toBeFocused()
  await page.keyboard.press("Tab")
  // The separate Add sub-space action can still be inside the tree.
  await expect(tree.locator("[role=treeitem][data-page-id]:focus-within")).toHaveCount(0)
  await page.keyboard.press("Shift+Tab")
  await expect(rows.nth(1)).toBeFocused()
})

test("Escape returns focus to the mobile Search trigger", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile tab bar")
  await page.goto("/#home")
  const trigger = page.locator(".mobile-tab-bar").getByRole("button", { name: /search/i })
  await trigger.tap()
  const dialog = page.getByRole("dialog", { name: /search/i })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("combobox", { name: "Search or command" })).toBeFocused()
  await expect(page.locator(".mobile-tab-bar")).toHaveAttribute("inert", "")
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})

test.describe(() => {
  // A controlled page can reach the server without Playwright seeing the search request.
  test.use({ serviceWorkers: "block" })

  test("a failed search is distinguishable from a successful query with zero matches", async ({ page }) => {
    await page.goto("/#home")
    await expect(page.locator(".topbar:not([inert])")).toBeAttached()
    const input = page.getByRole("combobox", { name: "Search or command" })
    await expect(async () => {
      if (!(await input.isVisible())) await page.keyboard.press("ControlOrMeta+k")
      await expect(input).toBeVisible({ timeout: 2000 })
    }).toPass({ timeout: 15000 })
    const query = "no-such-result-5298"
    const search = (url: URL) => url.pathname === "/api/search" && url.searchParams.get("q") === query
    let failing = true
    await page.route(search, route => failing
      ? route.fulfill({ status: 503, json: { error: "Search unavailable" } })
      : route.fulfill({ json: [] }))
    const nextSearch = () => page.waitForResponse(r => search(new URL(r.url())))
    const response = nextSearch()
    await input.fill(query)
    expect((await response).status()).toBe(503)
    const dialog = page.getByRole("dialog").filter({ has: input })
    const error = dialog.getByRole("alert")
    const empty = dialog.getByText("Nothing found.", { exact: true })
    await expect(error).toBeVisible()
    await expect(error).toContainText("Something went wrong on the server. Try again.")
    await expect(empty).toHaveCount(0)
    failing = false
    const retry = nextSearch()
    await error.getByRole("button", { name: "Try again", exact: true }).click()
    expect((await retry).status()).toBe(200)
    await expect(input).toHaveValue(query)
    await expect(input).toBeFocused()
    await expect(empty).toBeVisible()
    await expect(error).toHaveCount(0)
  })
})

async function openDocument(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, html: (url: string) => string) {
  const { htmlState } = await import("../../modules/document-model/document-server")
  const doc = await createPage(page)
  const upload = await page.request.post("/api/upload", { headers, multipart: { pageId: doc.id, file } })
  await expect(upload).toBeOK()
  const { url } = await upload.json()
  const { generation } = await (await page.request.get(`/api/pages/${doc.id}`)).json()
  await command(page, { action: "document.sync", workspaceId: doc.workspaceId, pageId: doc.id, generation, update: Buffer.from(htmlState(html(url))).toString("base64") })
  await page.goto(`/#page=${doc.id}`)
  await expect(page.getByLabel("Document content", { exact: true })).toBeVisible()
}

test("Escape returns focus to Expand image after closing the image viewer", async ({ page }) => {
  await openDocument(page, { name: "landscape.png", mimeType: "image/png", buffer: diagramPng(600, 300) },
    url => `<p>Image</p><img src="${url}" alt="Landscape">`)
  await page.getByAltText("Landscape").hover()
  const expand = page.getByRole("toolbar", { name: "Image", exact: true }).getByRole("button", { name: "Expand image" })
  await expand.click()
  const viewer = page.getByRole("dialog", { name: "Landscape" })
  await expect(viewer).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(viewer).toBeHidden()
  await expect(expand).toBeFocused()
})

test("Escape from a focused CSV filter dismisses the viewer", async ({ page }) => {
  await openDocument(page, { name: "cities.csv", mimeType: "text/csv", buffer: Buffer.from("City,Value\nKyoto,1\nNara,2\n") },
    url => `<div data-sheet-file="true" data-title="cities.csv" class="sheet-block"><a href="${url}">cities.csv</a></div>`)
  await page.getByRole("button", { name: "Open preview of “cities.csv”" }).click()
  const viewer = page.getByRole("dialog", { name: "cities.csv" })
  const input = viewer.getByRole("searchbox", { name: "Filter rows" })
  await input.fill("Nara")
  await expect(viewer.locator(".sheet-grid tbody tr:not(.sheet-spacer)")).toHaveCount(1)
  await expect(input).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(viewer).toBeHidden()
})

test("the sidebar context menu creates a child of the selected page using only the keyboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop tree keyboard navigation")
  const doc = await createPage(page)
  await page.goto(`/#page=${doc.id}`)
  await expect(page.getByLabel("Document content", { exact: true })).toBeVisible()
  const row = page.locator(`[role=treeitem][data-page-id="${doc.id}"]`).first()
  await row.focus()
  await expect(row).toBeFocused()
  await page.keyboard.press("Shift+F10")
  const add = page.getByRole("menuitem", { name: "Add sub-page", exact: true })
  await expect(add).toBeVisible()
  await page.keyboard.press("Home")
  const itemCount = await page.getByRole("menuitem").count()
  for (let i = 0; i < itemCount && !(await add.evaluate(e => e === document.activeElement)); i++) {
    await page.keyboard.press("ArrowDown")
  }
  await expect(add).toBeFocused()
  await page.keyboard.press("Enter")
  const input = page.getByRole("dialog", { name: "New page" }).getByRole("textbox", { name: "Name" })
  await expect(input).toBeFocused()
  const title = `Child ${doc.id}`
  await page.keyboard.insertText(title)
  await page.keyboard.press("Enter")
  await expect.poll(async () => {
    const { pages } = await (await page.request.get("/api/bootstrap")).json()
    return pages.find((item: { title: string }) => item.title === title)?.parent_id
  }).toBe(doc.id)
})
