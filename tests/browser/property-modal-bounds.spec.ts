import { expect, test } from "@playwright/test"

test.use({ colorScheme: "dark", screenshot: "off" })

test("New property keeps its heading inside the dialog", async ({ page, baseURL, isMobile }) => {
  const headers = { origin: new URL(baseURL!).origin }
  await expect(await page.request.post("/api/auth/demo", { headers })).toBeOK()
  const command = async (data: Record<string, string>) => {
    const response = await page.request.post("/api/command", { headers, data })
    await expect(response).toBeOK()
    return response.json()
  }
  const emptyWorkspace = await command({ action: "workspace.create", name: `Eigenschaften ${Date.now()}` })
  const bootstrap = await page.request.get(`/api/bootstrap?workspace=${emptyWorkspace.id}`)
  await expect(bootstrap).toBeOK()
  const boot = await bootstrap.json()
  const doc = await command({ action: "page.create", workspaceId: emptyWorkspace.id, spaceId: boot.spaces[0].id, title: "Projekt", kind: "document" })
  await page.goto(`/#page=${doc.id}`)
  const bar = page.getByRole("region", { name: "Tags und Eigenschaften" })
  await bar.getByRole("button", { name: "Eigenschaft", exact: true }).click()

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark")
  const dialog = page.getByRole("dialog", { name: "Neue Eigenschaft", exact: true })
  const heading = dialog.locator(".modal-heading")
  const close = heading.getByRole("button", { name: "Schließen" })
  await expect(heading).toBeVisible()
  await dialog.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished))
    await document.fonts.ready
  })
  await expect(heading.getByRole("heading", { name: "Neue Eigenschaft" })).toBeInViewport({ ratio: 1 })
  await expect(close).toBeInViewport({ ratio: 1 })
  await expect(dialog.getByRole("textbox", { name: "Name" })).toBeVisible()
  await expect(dialog.getByRole("searchbox", { name: "Typ suchen" })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Speichern" })).toBeVisible()

  const modal = (await dialog.boundingBox())!
  const head = (await heading.boundingBox())!
  if (!isMobile) {
    const sharp = (await import("sharp")).default
    const mean = (rows: Buffer) => rows.reduce((sum, value) => sum + value, 0) / rows.length
    for (const x of [modal.x - 24, modal.x + modal.width + 16]) {
      const clip = { x: Math.round(x), y: Math.round(head.y + head.height) - 12, width: 8, height: 24 }
      const strip = await page.screenshot({ clip, scale: "css" })
      const pixels = await sharp(strip).greyscale().raw().toBuffer()
      const beside = mean(pixels.subarray(0, pixels.length / 3))
      const below = mean(pixels.subarray(-pixels.length / 3))
      expect.soft(Math.abs(beside - below), `backdrop at x=${x}: ${beside} vs ${below}`).toBeLessThan(10)
    }
  }

  const unclippedShadowOffsets = await heading.evaluate((el) => {
    const shadows = [getComputedStyle(el).boxShadow, getComputedStyle(el, "::before").boxShadow]
    return shadows.flatMap((shadow) => {
      const lengths = shadow.match(/-?[\d.]+px/g) ?? []
      const lengthsPerShadow = 4
      return lengths.filter((_, i) => i % lengthsPerShadow === 0).map(parseFloat)
    })
  })
  const left = head.x + Math.min(0, ...unclippedShadowOffsets)
  const right = head.x + head.width + Math.max(0, ...unclippedShadowOffsets)
  await close.click()
  await expect(dialog).toBeHidden()
  expect.soft(left, "left edge of heading including shadows").toBeGreaterThanOrEqual(modal.x - 1)
  expect.soft(right, "right edge of heading including shadows").toBeLessThanOrEqual(modal.x + modal.width + 1)
})
