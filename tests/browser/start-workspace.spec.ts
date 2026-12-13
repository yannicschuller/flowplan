import { test, expect } from "@playwright/test"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import { randomUUID, randomBytes, createHash } from "node:crypto"

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000"
test("independent SSR sessions, old fragments and new workspace links", async ({ browser, page }) => {
  const other = await browser.newContext({ baseURL: origin })
  const headers = { origin }
  const titles = ["First " + randomUUID(), "Second " + randomUUID()]
  const contexts = [page.context(), other]
  const sessions = contexts.map((ctx) => ctx.request)
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"))
  db.exec("PRAGMA busy_timeout=5000")
  try {
    const ids = []
    for (const [index, api] of sessions.entries()) {
      const uid = randomUUID(),
        token = randomBytes(32).toString("hex")
      db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(
        uid,
        "start:" + uid,
        "Start " + index,
        uid + "@example.test",
        Date.now(),
      )
      db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
        createHash("sha256").update(token).digest("hex"),
        uid,
        "[]",
        Date.now() + 600000,
      )
      await contexts[index].addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }])
      await api.get("/")
      const boot = await (await api.get("/api/bootstrap")).json()
      const command = <Input extends { action: string }>(data: Input) => api.post("/api/command", { headers, data })
      await command({ action: "profile.onboarded" })
      const doc = await command({
        action: "page.create",
        workspaceId: boot.workspace.id,
        spaceId: boot.spaces[0].id,
        title: titles[index],
        kind: "document",
      })
      expect(doc.ok()).toBeTruthy()
      ids.push((await doc.json()).id)
    }
    const nonces = await Promise.all(
      sessions.map(async (api, i) => {
        const response = await api.get("/")
        expect(response.headers()["cache-control"]).toContain("no-store")
        const html = await response.text()
        expect(html).toContain(titles[i])
        expect(html).not.toContain(titles[1 - i])
        const nonce = response.headers()["content-security-policy"].match(/'nonce-([^']+)'/)?.[1]
        expect(nonce).toBeTruthy()
        expect(html).toContain('nonce="' + nonce + '"')
        return nonce
      }),
    )
    expect(nonces[0]).not.toBe(nonces[1])
    const errors: string[] = []
    page.on("pageerror", (err) => errors.push(err.message))
    // Exercise the fallback chunk used by browsers without native Temporal.
    await page.addInitScript(() => Object.defineProperty(globalThis, "Temporal", { value: undefined, configurable: true }))
    await page.goto("/w/page/" + ids[0])
    await expect(page).toHaveTitle(new RegExp(titles[0]))
    await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible()
    await page.goto("/#settings/account")
    await expect(page).toHaveURL(/#settings\/account$/)
    await page.goBack()
    await expect(page).toHaveTitle(new RegExp(titles[0]))
    await page.reload()
    await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    db.close()
    await other.close()
  }
})
