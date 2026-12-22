// What the redesigned lock screen of a journal with a PIN gets from the
// server (modules/api/api.ts journalLockInfo): the journal's title and icon for the
// heading, and how many digits the PIN has, so the screen shows that many
// boxes and sends the PIN once the last one is filled
// (modules/page-locks/ui/lock-screen.tsx). The length goes along with the hash
// ("salt:hash:digits"); PINs set before that have none (null) and the
// check reads only salt and hash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scryptSync } from "node:crypto";
import { z } from "zod";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-lock-screen-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const journals = await import("../modules/journal/journal-extras");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  const person: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return person;
}
const owner = await account("Olga"),
  editor = await account("Eddi");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const act = async (input: JsonMembers, as = owner) => await api.command(as, input);
const make = async (input: JsonMembers) => createdResult(await act(input)).id;
const space = await make({ action: "space.create", workspaceId: wid, name: "Team" });
const lockedPage = z.object({ locked: z.object({ journalId: z.string(), title: z.string().optional(), icon: z.string().optional(), digits: z.number().nullish() }).optional() });
const locked = async (as: Identity, page: string) => lockedPage.parse(await api.pageData(as, page)).locked;

test("the lock screen gets the journal's title, icon and the PIN's length", async () => {
  const j = await make({ action: "page.create", workspaceId: wid, spaceId: space, title: "Olgas Tagebuch", kind: "journal" });
  await run("UPDATE pages SET icon=? WHERE id=?", "📔", j);
  let current = "";
  for (const pin of ["123456", "1234567", "12345678"]) {
    // Changing it needs the current PIN.
    await act({ action: "journal.lock", pageId: j, pin, ...(!!current && { current }) });
    current = pin;
    const info = await locked(editor, j);
    assert.equal(info?.journalId, j);
    assert.equal(info?.title, "Olgas Tagebuch");
    assert.equal(info?.icon, "📔");
    assert.equal(info?.digits, pin.length);
    // The right PIN still opens it.
    await act({ action: "journal.unlock", pageId: j, pin }, editor);
    assert.equal(await locked(editor, j), undefined);
    await act({ action: "journal.relock", pageId: j }, editor);
  }
});

test("a PIN set before the length was kept: no length, and it still opens", async () => {
  const j = await make({ action: "page.create", workspaceId: wid, spaceId: space, title: "Altes Tagebuch", kind: "journal" });
  await act({ action: "journal.lock", pageId: j, pin: "246810" });
  const salt = "00112233445566778899aabbccddeeff";
  await run("UPDATE journal_settings SET lock_hash=? WHERE page_id=?", `${salt}:${scryptSync("4711", salt, 32).toString("hex")}`, j);
  assert.equal((await locked(editor, j))?.digits, null);
  await act({ action: "journal.unlock", pageId: j, pin: "4711" }, editor);
  assert.equal(await locked(editor, j), undefined);
});

test("pinDigits reads only a sound length", () => {
  assert.equal(journals.pinDigits("salt:hash:6"), 6);
  assert.equal(journals.pinDigits("salt:hash:8"), 8);
  assert.equal(journals.pinDigits("salt:hash"), null);
  assert.equal(journals.pinDigits("salt:hash:12"), null);
  assert.equal(journals.pinDigits("salt:hash:x"), null);
  assert.equal(journals.pinDigits(null), null);
});
