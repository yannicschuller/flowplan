import test from "node:test"
import assert from "node:assert/strict"
import { workspaceFragment } from "../modules/ui/workspace-path"
import { parsePageLocation } from "../modules/ui/page-location"
const id = "3fc222a8-a004-4a7a-bbfd-8278fd9bb266"
const row = "c1508df7-6bee-41e0-8f0d-8836e7ddccae"

test("workspace links keep page, row, thread, study and editor semantics", () => {
  for (const query of ["", "row=" + row + "&full=1", "thread=" + row, "view=cards&study=1", "item=shape", "block=abc", "edit=1", "properties=1"]) {
    const fragment = workspaceFragment("/w/page/" + id, "?" + query)
    assert.ok(fragment)
    assert.deepEqual(parsePageLocation(fragment), parsePageLocation("#page=" + id + "&" + query))
  }
  for (const target of ["settings", "settings/account", "settings/instance/threats", "home", "inbox", "chat/" + id])
    assert.equal(workspaceFragment("/w/" + target, ""), "#" + target)
})
test("workspace links reject duplicate identifiers, invalid combinations and secrets", () => {
  for (const query of [
    "page=" + id,
    "row=" + row + "&row=" + id,
    "full=1",
    "study=1",
    "config=secret",
    "invite=a",
    "row=" + row + "&edit=1",
    "view=v&row=" + id,
  ])
    assert.equal(workspaceFragment("/w/page/" + id, "?" + query), null)
  for (const url of ["/w/private", "/w/page/bad", "/w/chat/wrong", "/w/settings/../home", "/w/settings/secret%2Fpath", "/share/" + id])
    assert.equal(workspaceFragment(url, ""), null)
})
