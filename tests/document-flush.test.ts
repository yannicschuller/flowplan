import { test } from "node:test"
import assert from "node:assert/strict"
import { flushOpenDocuments, registerDocumentFlush } from "../modules/document-model/document-flush"

test("a bulk move waits for every selected editor, excluding unrelated and closed pages", async (t) => {
  const saved: string[] = []
  const gate = Promise.withResolvers<void>()
  const opened = (id: string, label: string) => {
    const close = registerDocumentFlush(id, async () => {
      if (label === "second") await gate.promise
      saved.push(label)
    })
    t.after(close)
    return close
  }
  opened("a", "first")
  opened("a", "other pane")
  opened("b", "second")
  opened("c", "unrelated")
  opened("a", "closed")()
  const pending = flushOpenDocuments(["a", "b"])
  assert.deepEqual(saved, ["first", "other pane"])
  gate.resolve()
  await pending
  assert.deepEqual(saved, ["first", "other pane", "second"])
  saved.length = 0
  await flushOpenDocuments()
  assert.deepEqual(saved.sort(), ["first", "other pane", "second", "unrelated"])
})

test("only a failed save of a selected page blocks conversion", async (t) => {
  t.after(
    registerDocumentFlush("a", async () => {
      throw new Error("save refused")
    }),
  )
  await flushOpenDocuments(["b"])
  await assert.rejects(flushOpenDocuments(["a", "b"]), /save refused/)
  await assert.rejects(flushOpenDocuments(), /save refused/)
})
