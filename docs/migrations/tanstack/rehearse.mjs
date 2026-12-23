// Run from the repo root after building the backup and the migrated app.
// Always create a fresh SQLite store. Neither build may inherit the operator’s database.
import { tmpdir } from "node:os"
import { createRequire } from "node:module"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { setTimeout as sleep } from "node:timers/promises"
import { mkdtempSync, cpSync, symlinkSync, rmSync, mkdirSync } from "node:fs"
import assert from "node:assert/strict"
import { join, resolve } from "node:path"
import { chromiumChannel } from "../../../scripts/chromium.mjs"
const require = createRequire(process.cwd() + "/package.json")
const { chromium } = require("@playwright/test")
const { freePort, seedAccount } = await import(process.cwd() + "/scripts/production-server.mjs")
if (!process.env.NEXT_CHECKOUT) throw new Error("Set NEXT_CHECKOUT to a built backup checkout")
const base = resolve(process.env.NEXT_CHECKOUT)
const work = mkdtempSync(join(tmpdir(), "flowplan-switch-")),
  data = join(work, "data"),
  prior = join(work, "next")
let c, browser
async function stop() {
  if (!c || c.exitCode !== null || c.signalCode) return
  const exited = once(c, "exit")
  c.kill("SIGTERM")
  const timeout = setTimeout(() => c.kill("SIGKILL"), 10000)
  await exited
  clearTimeout(timeout)
}
try {
  mkdirSync(data)
  cpSync(join(base, ".next/standalone"), prior, { recursive: true, verbatimSymlinks: true })
  rmSync(join(prior, "public"), { recursive: true, force: true })
  symlinkSync(join(base, "public"), join(prior, "public"))
  symlinkSync(join(base, ".next/static"), join(prior, ".next/static"))
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port
  async function start(cwd) {
    c = spawn(process.execPath, ["server.js"], {
      cwd,
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        PATH: process.env.PATH,
        HOME: work,
        TZ: "UTC",
        NODE_ENV: "production",
        FLOWPLAN_DATA_DIR: data,
        PORT: String(port),
        APP_URL: origin,
        HOSTNAME: "127.0.0.1",
      },
    })
    for (let i = 0; i < 150; i++) {
      if (c.exitCode != null) throw new Error("Server exit")
      const [probe] = await Promise.allSettled([fetch(origin + "/api/health")])
      if (probe.status === "fulfilled" && probe.value.ok) return
      await sleep(250)
    }
    throw new Error("Health timeout")
  }
  await start(prior)
  browser = await chromium.launch({ channel: chromiumChannel })
  const context = await browser.newContext({ baseURL: origin, locale: "en-US" })
  const { documentId } = await seedAccount(context.request, origin, undefined, { language: "en" })
  const p = await context.newPage()
  p.on("pageerror", (e) => console.log("pageerror", e.message.slice(0, 130)))
  await p.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"))
  await p.goto("/#settings/devices")
  await p.getByRole("button", { name: "Make available offline on this device" }).click()
  await p
    .getByTestId("offline-sync")
    .filter({ hasText: /available offline on this device\./ })
    .waitFor({ timeout: 180000 })
  console.log("NEXT cached")
  await p.goto("/?r=2#page=" + documentId)
  const editor = p.locator(".page-content .ProseMirror").first()
  await editor.waitFor()
  await context.route("**/*", (r) => r.abort("internetdisconnected"))
  await context.setOffline(true)
  await editor.click()
  await p.keyboard.press("Meta+End")
  const text = "roundtrip" + Date.now()
  await p.keyboard.type(text)
  await p.getByText(text, { exact: false }).first().waitFor()
  await sleep(2000)
  await stop()
  console.log("Next offline draft written")
  await start(resolve(process.env.START_COPY || "dist"))
  async function copies() {
    const res = await context.request.get(origin + "/api/pages/" + documentId)
    assert.equal(res.status(), 200)
    const page = await res.json()
    return (page.html ?? "").split(text).length - 1
  }
  assert.equal(await copies(), 0)
  await context.unrouteAll()
  await context.setOffline(false)
  for (let i = 0; i < 80 && !(await copies()); i++) await sleep(500)
  assert.equal(await copies(), 1)
  console.log("START accepted exactly once")
  await p.goto("/w/page/" + documentId)
  await p.locator('html[data-flowplan-ready="1"]').waitFor()
  await editor.waitFor()
  await p.waitForFunction((t) => document.querySelector(".page-content .ProseMirror")?.textContent.includes(t), text, { timeout: 45000 })
  console.log("Start deep link loaded")
  // The previous controller can still be active while Chromium checks the new
  // worker. Wait for that check and for the app to finish replacing the cache.
  await p.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    if (!registration) throw new Error("No offline service worker")
    await registration.update()
  })
  await p.waitForFunction(
    async () => {
      const r = await navigator.serviceWorker.getRegistration()
      return r?.active?.state === "activated" && !r.installing && !r.waiting && r.active === navigator.serviceWorker.controller
    },
    undefined,
    { timeout: 65000 },
  )
  await p.waitForFunction(
    async () => {
      const marker = await (await (await caches.open("flowplan-settings")).match("/__flowplan-offline"))?.json()
      return (
        marker?.app?.complete &&
        marker.app.shell &&
        (await (await caches.open("flowplan-data-v1")).match("/"))?.headers?.get("X-Flowplan-Build") === marker.app.build &&
        document.documentElement.getAttribute("data-flowplan-runtime") === "tanstack" &&
        !!(await (await caches.open("flowplan-static-" + marker.app.build)).keys()).find((r) => new URL(r.url).pathname.startsWith("/assets/"))
      )
    },
    undefined,
    { timeout: 90000 },
  )
  console.log("Start offline marker and assets verified")
  console.log("Start service worker ready for reload")
  await p.reload({ waitUntil: "commit" })
  console.log("Start reload committed")
  await p.locator('html[data-flowplan-ready="1"]').waitFor()
  await editor.waitFor()
  await p.waitForFunction((t) => document.querySelector(".page-content .ProseMirror")?.textContent.includes(t), text, { timeout: 45000 })
  await p.goto("/w/settings/devices")
  await p.locator('html[data-flowplan-ready="1"]').waitFor()
  await p.goto("/w/page/" + documentId)
  await editor.waitFor()
  await p.waitForFunction(
    async () => {
      const r = await navigator.serviceWorker.getRegistration()
      return r?.active?.state === "activated" && !r.installing && !r.waiting && r.active === navigator.serviceWorker.controller
    },
    undefined,
    { timeout: 60000 },
  )
  console.log("Start service worker active, no pending installation")
  assert.equal(await copies(), 1)
  console.log("START new deep link plus reload, one copy")
  await stop()
  await start(prior)
  assert.equal(await copies(), 1)

  await p.goto("/?old=1#page=" + documentId, { waitUntil: "commit", timeout: 60000 })
  await editor.waitFor()
  await p.waitForFunction((t) => document.querySelector(".page-content .ProseMirror")?.textContent.includes(t), text, { timeout: 45000 })
  assert.equal(await copies(), 1)
  console.log("BACKUP rollback retained session and text")
  await stop()
  await start(resolve(process.env.START_COPY || "dist"))
  await p.goto("/?restore=1#page=" + documentId, { waitUntil: "commit", timeout: 60000 })
  await p.locator('html[data-flowplan-ready="1"][data-flowplan-runtime="tanstack"]').waitFor()
  await editor.waitFor()
  await p.waitForFunction((t) => document.querySelector(".page-content .ProseMirror")?.textContent.includes(t), text, { timeout: 45000 })
  assert.equal(await copies(), 1)
  console.log("START forward recovery retained session and one copy")
} finally {
  await browser?.close()
  await stop()
  rmSync(work, { recursive: true, force: true })
}
