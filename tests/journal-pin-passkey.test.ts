// Unlocking a journal's PIN with a passkey (modules/journal/journal-extras.ts
// unlockJournalWithPasskey, POST /api/auth/journal-passkey): only the
// person who set the PIN – for a PIN set before that was stored, the
// journal's creator – and only while a PIN is set. The unlock is the one of
// a correct PIN (15 minutes, the lock button ends it); a passkey that fails
// never counts against the PIN's limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-pin-passkey-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const journals = await import("../modules/journal/journal-extras");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
}
const owner = await account("Olga"),
  writer = await account("Wanda"),
  editor = await account("Eddi");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, writer.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
for (const user of [owner, writer, editor])
  await run("INSERT INTO passkeys(id,user_id,public_key,counter,transports,name,created_at) VALUES(?,?,?,?,?,?,?)", id(), user.id, Buffer.from([1]), 0, "[]", "Touch ID", Date.now());
const act = async <Input extends { action: string }>(input: Input, as = owner) => await api.command(as, input);
const withStatus = z.object({ status: z.number() });
const status = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    const refused = withStatus.safeParse(e);
    return refused.success ? refused.data.status : String(e);
  }
};
const team = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
type Locked = { journalId: string; canReset?: boolean; passkey?: boolean };
const locked = async (as: Identity, page: string): Promise<Locked | undefined> => {
  const data = await api.pageData(as, page);
  return "locked" in data ? data.locked : undefined;
};
const page = async (pageId: string) => (await one<import("../modules/shared/types").Page>("SELECT * FROM pages WHERE id=?", pageId))!;
const journal = async (title: string, as = writer) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind: "journal" }, as)).id;

test("whoever set the PIN unlocks with a passkey, the others need the PIN", async () => {
  const j = await journal("Wandas Tagebuch");
  await act({ action: "journal.lock", pageId: j, pin: "123456" }, writer);
  assert.equal((await one<{ lock_set_by: string }>("SELECT lock_set_by FROM journal_settings WHERE page_id=?", j))?.lock_set_by, writer.id);
  await act({ action: "journal.relock", pageId: j }, writer);
  // The lock screen offers the passkey only to her.
  assert.equal((await locked(writer, j))?.passkey, true);
  assert.equal((await locked(editor, j))?.passkey, false);
  assert.equal((await locked(owner, j))?.passkey, false);
  // Not even a workspace owner or another member unlocks with theirs.
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(editor, j)), 403);
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(owner, j)), 403);
  assert.ok(await locked(editor, j));
  // Never with an API token.
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey({ ...writer, apiScope: "read" } satisfies Identity, j)), 403);
  // Not a journal: refused.
  const doc = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Notiz" }, writer)).id;
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(writer, doc)), 400);
  // She does: the journal opens like with the PIN, for 15 minutes.
  const before = Date.now();
  await journals.unlockJournalPageWithPasskey(writer, j);
  assert.equal(await locked(writer, j), undefined);
  const until = Number((await one<{ until: number }>("SELECT until FROM journal_unlocks WHERE user_id=? AND page_id=?", writer.id, j))?.until);
  assert.ok(until >= before + 15 * 60_000 && until <= Date.now() + 15 * 60_000);
  // Only for her.
  assert.ok(await locked(editor, j));
  // The lock button ends it.
  await act({ action: "journal.relock", pageId: j }, writer);
  assert.ok(await locked(writer, j));
});

test("an owner who sets the PIN is the one with the passkey, not the creator", async () => {
  const j = await journal("Geteiltes Tagebuch");
  await act({ action: "journal.lock", pageId: j, pin: "654321" }, owner);
  await act({ action: "journal.relock", pageId: j }, owner);
  assert.equal((await locked(owner, j))?.passkey, true);
  assert.equal((await locked(writer, j))?.passkey, false);
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(writer, j)), 403);
  await journals.unlockJournalPageWithPasskey(owner, j);
  assert.equal(await locked(owner, j), undefined);
  // The creator changes the PIN (she knows it): now she is the one.
  await act({ action: "journal.lock", pageId: j, pin: "111222", current: "654321" }, writer);
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(owner, j)), 403);
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(writer, j)), 200);
});

test("a PIN set before the setter was stored: the creator unlocks with a passkey", async () => {
  const j = await journal("Altes Tagebuch");
  await act({ action: "journal.lock", pageId: j, pin: "123456" }, writer);
  await run("UPDATE journal_settings SET lock_set_by=NULL WHERE page_id=?", j);
  await act({ action: "journal.relock", pageId: j }, writer);
  assert.equal((await locked(writer, j))?.passkey, true);
  assert.equal((await locked(owner, j))?.passkey, false);
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(owner, j)), 403);
  await journals.unlockJournalPageWithPasskey(writer, j);
  assert.equal(await locked(writer, j), undefined);
});

test("without a PIN there is nothing to unlock; removing it clears the setter", async () => {
  const j = await journal("Offenes Tagebuch");
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(writer, j)), 409);
  await act({ action: "journal.lock", pageId: j, pin: "123456" }, writer);
  await act({ action: "journal.lock", pageId: j, pin: null, current: "123456" }, writer);
  assert.equal((await one<{ lock_set_by: string | null }>("SELECT lock_set_by FROM journal_settings WHERE page_id=?", j))?.lock_set_by, null);
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(writer, j)), 409);
  assert.equal(await locked(writer, j), undefined);
});

test("a person without a passkey is not offered one", async () => {
  const nopasskey = await account("Nina");
  await run("INSERT INTO members VALUES(?,?,?)", wid, nopasskey.id, "editor");
  const j = await journal("Ninas Tagebuch", nopasskey);
  await act({ action: "journal.lock", pageId: j, pin: "123456" }, nopasskey);
  await act({ action: "journal.relock", pageId: j }, nopasskey);
  assert.equal((await locked(nopasskey, j))?.passkey, false);
  assert.equal(await journals.mayUnlockJournalWithPasskey(nopasskey, await page(j)), true);
});

test("the route checks the passkey first, apart from the PIN's limits", () => {
  const route = readFileSync("app/api/auth/[action]/handler.ts", "utf8");
  const start = route.indexOf('if (action === "journal-passkey") {');
  assert.ok(start > 0);
  const block = route.slice(start, route.indexOf("return NextResponse.json", start));
  assert.ok(block.indexOf("await verifyUnlockPasskey(") < block.indexOf("unlockJournalPageWithPasskey("));
  // The verification is the protected pages' one: required user
  // verification, failures counted on the step-up key, not on "pin:…".
  const verify = route.slice(route.indexOf("const verifyUnlockPasskey"), start);
  assert.match(verify, /passkeyUnlock\(user\.id/);
  assert.match(verify, /`totp:\$\{user\.id\}`/);
  assert.doesNotMatch(verify, /pin:/);
});
