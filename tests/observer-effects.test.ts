import assert from "node:assert/strict"
import { after, test } from "node:test"
import { Window } from "happy-dom"
import React, { act, createElement, StrictMode, useRef } from "react"
import { renderToString } from "react-dom/server"
import { useNearOnce, useResizeMeasure } from "@/modules/ui/ui/observer-effects"

const measurements: string[] = []
function Probe({ label = "a", eager = false, first = false }) {
  const ref = useRef<HTMLDivElement>(null)
  const near = useNearOnce(ref, {
    rootMargin: first ? "300px 0px" : "600px 0px",
    initiallyNear: eager, entries: first ? "first" : "any", fallback: first ? "skip" : "show",
  })
  useResizeMeasure(ref, element => measurements.push(label + element.tagName))
  return React.createElement("div", { ref }, String(near))
}

const html = renderToString(createElement(Probe))
const win = new Window()
const intersections: Intersection[] = []
const resizes: Resize[] = []
class Intersection {
  disconnected = false
  constructor(readonly fire: (entries: { isIntersecting: boolean }[]) => void, readonly options: IntersectionObserverInit) {}
  observe() { intersections.push(this) }
  disconnect() { this.disconnected = true }
}
class Resize {
  disconnected = false
  constructor(readonly fire: () => void) {}
  observe() { resizes.push(this) }
  disconnect() { this.disconnected = true }
}

function install(name: string, value: Window | Window["document"] | boolean | typeof Intersection | typeof Resize) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else Reflect.deleteProperty(globalThis, name)
  })
}
install("window", win)
install("document", win.document)
install("IS_REACT_ACT_ENVIRONMENT", true)
after(() => win.happyDOM.close())
const { createRoot } = await import("react-dom/client")

test("server render, missing observers and eager thumbnails", async () => {
  assert.equal(html, "<div>false</div>")
  assert.deepEqual(measurements, [])
  const host = document.createElement("div")
  const root = createRoot(host)
  await act(async () => root.render(createElement(Probe)))
  assert.equal(host.textContent, "true")
  assert.deepEqual(measurements, ["aDIV"])
  await act(async () => root.render(createElement(Probe, { key: 2, first: true })))
  assert.equal(host.textContent, "false")
  await act(async () => root.render(createElement(Probe, { key: 3, first: true, eager: true })))
  assert.equal(host.textContent, "true")
  await act(async () => root.unmount())
})

test("strict cleanup, latest measurement, margins and one-shot intersection batches", async () => {
  install("IntersectionObserver", Intersection)
  install("ResizeObserver", Resize)
  const host = document.createElement("div")
  const root = createRoot(host)
  const render = (label: string, first: boolean) => act(async () => root.render(createElement(StrictMode, null, createElement(Probe, { label, first }))))
  await render("a", true)
  assert.equal(intersections[0].disconnected, true)
  assert.equal(resizes[0].disconnected, true)
  assert.equal(intersections[1].options.rootMargin, "300px 0px")
  const batch = [{ isIntersecting: false }, { isIntersecting: true }]
  await act(async () => {
    intersections[0].fire(batch.slice(1))
    intersections[1].fire(batch)
  })
  assert.equal(host.textContent, "false")
  await render("b", false)
  assert.equal(intersections[1].disconnected, true)
  assert.equal(intersections[2].options.rootMargin, "600px 0px")
  const count = measurements.length
  resizes[0].fire()
  resizes[1].fire()
  assert.deepEqual(measurements.slice(count), ["bDIV"])
  await act(async () => intersections[2].fire(batch))
  assert.equal(host.textContent, "true")
  assert.equal(intersections[2].disconnected, true)
  await act(async () => root.unmount())
  assert.equal(resizes[1].disconnected, true)
  resizes[1].fire()
  assert.equal(measurements.length, count + 1)
})
