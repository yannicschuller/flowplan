import { expect, test } from "@playwright/test"

test.use({ screenshot: "off", locale: "en-GB", extraHTTPHeaders: { "Accept-Language": "en-GB" } })

for (const url of ["/", "/login"]) {
  test(`the first actionable language button click opens the menu on ${url}`, async ({ page }) => {
    // Hold hydration until the server-rendered menu button is on screen.
    const scripts = Promise.withResolvers<void>()
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() === "script") await scripts.promise
      await route.continue()
    })
    const trigger = page.getByRole("button", { name: /Language: English/ })
    try {
      await page.goto(url, { waitUntil: "commit" })
      await expect(trigger).toBeVisible()
      await expect(trigger).toBeDisabled()
    } finally {
      scripts.resolve()
    }
    // Playwright clicks once, as soon as this button is actionable.
    await trigger.click()
    await expect(page.getByRole("menuitemradio", { name: /English$/, checked: true })).toBeVisible()
  })
}

test("online workspace links bypass the saved shell while offline navigation keeps it", async ({ page, context, baseURL }) => {
  const headers = { origin: new URL(baseURL!).origin }
  await expect(await page.request.post("/api/auth/demo", { headers })).toBeOK()
  const { workspace, spaces } = await (await page.request.get("/api/bootstrap")).json()
  const created = await page.request.post("/api/command", {
    headers,
    data: { action: "page.create", workspaceId: workspace.id, spaceId: spaces[0].id, title: "Offline link" },
  })
  await expect(created).toBeOK()
  const { id } = await created.json()
  await page.goto("/#settings/devices")
  await page.getByRole("button", { name: "Make available offline on this device" }).click()
  await expect(page.getByText(/available offline on this device\./)).toBeVisible({ timeout: 120_000 })
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  // Mark only the stored document. The URL alone looks correct on a stale
  // response because the router also normalizes /w/ links offline.
  await page.evaluate(async () => {
    const cache = await caches.open("flowplan-data-v1")
    const shell = await cache.match("/")
    if (!shell) throw new Error("Missing offline shell")
    const html = (await shell.text()).replace("<html", '<html data-test-shell="cached"')
    await cache.put("/", new Response(html, { headers: shell.headers }))
  })
  for (const [link, hash] of [["/w/inbox", "#inbox"], [`/w/page/${id}`, `#page=${id}`]]) {
    const redirect = await page.request.get(link, { maxRedirects: 0 })
    expect(redirect.status()).toBe(307)
    await page.goto(link)
    // The inbox opens as a panel over the place: the address names that place.
    if (hash === "#inbox") await expect(page).toHaveURL(new RegExp("/#(inbox|home)$"))
    else await expect(page).toHaveURL(new URL("/" + hash, baseURL).href)
    expect.soft(await page.locator("html").getAttribute("data-test-shell"), link).toBeNull()
  }
  await context.setOffline(true)
  try {
    await page.goto("/w/inbox")
    await expect(page.locator("html")).toHaveAttribute("data-test-shell", "cached")
    await expect(page).toHaveURL(new RegExp("/#(inbox|home)$"))
  } finally {
    await context.setOffline(false)
  }
})
