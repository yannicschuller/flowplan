import { z } from "zod"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Field, Identity } from "../modules/shared/types"
import { createdResult } from "./helpers/created-result"

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ticket-access-"))
const { id, run } = await import("../modules/platform/db")
const { bootstrap, command, database, pageData, rows } = await import("../modules/api/api")
const { createWorkspace } = await import("../modules/workspaces/seed")

async function user(name: string): Promise<Identity> {
  const uid = id()
  const email = `${name}@test.invalid`
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, email)
  return { id: uid, name, email, groups: [], isAdmin: false, disabled: 0, created_at: "" }
}

const owner = await user("owner")
const editor = await user("editor")
const workspaceId = await createWorkspace(owner.id, "Tickets")
await run("INSERT INTO members VALUES(?,?,?)", workspaceId, editor.id, "editor")
const spaceId = (await bootstrap(owner, workspaceId)).spaces[0].id

async function createDatabase(title: string, field?: Field) {
  const { id: pageId } = createdResult(await command(owner, {
    action: "page.create",
    workspaceId,
    spaceId,
    title,
    kind: "database",
    databaseKind: "empty",
  }))
  if (field) {
    const { fields, views, version } = await database(pageId)
    await command(owner, { action: "database.update", pageId, fields: [...fields, field], views, version })
  }
  return pageId
}

test("a hidden source cannot be previewed by an editor and its copy keeps the original permissions", async () => {
  const access = { read: "owners", write: "owners" } as const
  const pageId = await createDatabase("Private", { id: "nr", name: "Nr", type: "text", access })
  await command(owner, { action: "row.create", pageId, cells: { nr: "OLD-42" } })
  const preview = { action: "ticket.numbers", pageId, fieldId: "nr" }
  await assert.rejects(command(editor, preview), { status: 400 })
  const result = await command(owner, preview)
  assert.ok(result instanceof Object && "preview" in result && result.preview instanceof Object && "highest" in result.preview)
  assert.equal(result.preview.highest, 42)

  // The owner makes the ticket field public to the team, keeping the original text private.
  const { fields, views, version } = await database(pageId)
  const updated = await command(owner, {
    action: "database.update",
    pageId,
    version,
    views,
    fields: fields.map((f) => (f.id === "nr" ? { id: f.id, name: f.name, type: "id" } : f)),
    ticketTakeover: { fieldId: "nr", copyName: "Original" },
  })
  assert.ok(updated instanceof Object && "copyField" in updated)
  const copyField = z.string().parse(updated.copyField)
  assert.deepEqual((await database(pageId)).fields.find((f) => f.id === copyField)?.access, access)
  assert.equal((await rows(pageId))[0].cells[copyField], "OLD-42")
  const visible = await pageData(editor, pageId)
  assert.ok("rows" in visible && visible.rows)
  assert.equal(Object.hasOwn(visible.rows[0].cells, copyField), false)
})

test("an editor cannot change the next number of a read-only ticket field", async () => {
  const pageId = await createDatabase("Counter", { id: "nr", name: "Nr", type: "id", access: { write: "owners" } })
  const counter = { action: "ticket.numbers", pageId }
  const before = await command(editor, counter)
  await assert.rejects(command(editor, { action: "ticket.next", pageId, next: 100 }), { status: 403 })
  // An import can also raise the counter without sending a ticket cell.
  await assert.rejects(command(editor, { action: "rows.import", pageId, rows: [{}], ticketFloor: 100 }), { status: 403 })
  assert.deepEqual(await command(owner, counter), before)
})

test("a duplicate ticket prefix rejects the whole import without changing fields, version, rows or counter", async () => {
  await createDatabase("Existing", { id: "nr", name: "Nr", type: "id", prefix: "DUP" })
  const pageId = await createDatabase("Target")
  const before = await database(pageId)
  const counter = await command(owner, { action: "ticket.numbers", pageId })
  const key = id()
  await assert.rejects(
    command(owner, {
      action: "rows.import",
      pageId,
      newFields: [{ id: key, name: "Nr", type: "id", prefix: "DUP" }],
      rows: [{ [before.fields[0].id]: "Imported", [key]: 42 }],
      ticketFloor: 42,
    }),
    { status: 409 },
  )
  assert.deepEqual(await database(pageId), before)
  assert.deepEqual(await rows(pageId), [])
  assert.deepEqual(await command(owner, { action: "ticket.numbers", pageId }), counter)
})
