// A journal PIN keeps the journal private (modules/journal/journal-extras.ts):
// setting one revokes the share links, publications and public forms of
// the journal and every page below it – also the journal's pages in links
// and publications of pages above – records it in the security log and
// says how many. New links, publications and public forms are refused,
// and nothing of it goes out through an older link. Removing a PIN nobody
// knows (the owner's reset) needs a fresh confirmation (modules/auth/step-up.ts).
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { tokenResult } from "./helpers/token-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-pin-shares-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { securityWritesSettled } = await import("../modules/auth/security-events");
const { publicTree } = await import("../modules/publishing/publication");
const { getForm } = await import("../modules/forms/forms");
const { JOURNAL_RESET_STEP_UP } = await import("../modules/journal/journal-extras");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  writer = await account("Wanda");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, writer.id, "editor");
const act = async <Input extends { action: string }>(input: Input, as = owner) => await command(as, input);
const status = async <T>(fn: () => T) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? "Missing rejection status";
  }
};
const space = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const lockResult = z.object({ revoked: z.number() });

test("setting a PIN revokes the journal's links, publications and public forms and says how many", async () => {
  const parent = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Handbuch" })).id;
  const journal = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: parent, title: "Tagebuch", kind: "journal" })).id;
  const below = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: journal, title: "Notiz" })).id;
  const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: journal, title: "Gewohnheiten", kind: "database" })).id;
  const sibling = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: parent, title: "Anderes" })).id;
  // Of the journal: a link on it, a link on a page below, a publication
  // below, a public form. Above it: a link and a publication with sub-pages.
  const journalLink = tokenResult(await act({ action: "share.create", pageId: journal, name: "Familie", role: "viewer" })).token;
  const belowLink = tokenResult(await act({ action: "share.create", pageId: below, name: "Notiz", role: "viewer" })).token;
  await act({ action: "page.publish", pageId: below, enabled: true });
  await act({ action: "form.update", pageId: db, enabled: true, internal: false, anonymous: true });
  const formToken = (await one<{ token: string }>("SELECT token FROM forms WHERE page_id=?", db))!.token;
  const parentLink = tokenResult(await act({ action: "share.create", pageId: parent, name: "Alle", role: "viewer", includeChildren: true })).token;
  await act({ action: "page.publish", pageId: parent, enabled: true, includeChildren: true });
  const parentToken = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", parent))!.public_token;
  assert.ok((await publicTree(parentLink)).pages.some((p) => p.id === below));
  assert.ok(await getForm(formToken, null));
  // A form only for members stays.
  const internalDb = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: journal, title: "Intern", kind: "database" })).id;
  await act({ action: "form.update", pageId: internalDb, enabled: true, internal: true });

  const result = lockResult.parse(await act({ action: "journal.lock", pageId: journal, pin: "123456" }));
  // 2 links of the journal, 1 publication below, 1 public form, the
  // parent's link and publication without the journal: 6.
  assert.equal(result.revoked, 6);
  assert.equal(await one("SELECT 1 FROM share_links WHERE token IN (?,?)", journalLink, belowLink), undefined);
  assert.equal((await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", below))!.public_token, null);
  assert.equal(await one("SELECT 1 FROM publications WHERE page_id=?", below), undefined);
  assert.equal((await one<{ enabled: number }>("SELECT enabled FROM forms WHERE page_id=?", db))!.enabled, 0);
  assert.equal((await one<{ enabled: number }>("SELECT enabled FROM forms WHERE page_id=?", internalDb))!.enabled, 1);
  // The parent stays shared and published – without the journal.
  for (const token of [parentLink, parentToken]) {
    const pages = (await publicTree(token)).pages.map((p) => p.id);
    assert.ok(pages.includes(parent) && pages.includes(sibling));
    assert.ok(!pages.includes(journal) && !pages.includes(below) && !pages.includes(db));
  }
  // Recorded in the activity and the security log.
  assert.match((await one<{ detail: string }>("SELECT detail FROM audit WHERE action='journal.lock.revoke' AND resource_id=?", journal))!.detail, /^6:/);
  await securityWritesSettled();
  assert.ok((await all<{ detail: string }>("SELECT detail FROM security_events WHERE kind='share.revoked'")).some((e) => e.detail.includes(journal)));

  // Changing the PIN finds nothing left to revoke.
  assert.equal(lockResult.parse(await act({ action: "journal.lock", pageId: journal, pin: "654321", current: "123456" })).revoked, 0);
});

test("a journal with a PIN is not shared, published or given a public form – entered or not", async () => {
  const journal = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Privat", kind: "journal" })).id;
  const below = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: journal, title: "Seite" })).id;
  const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: journal, title: "Tabelle", kind: "database" })).id;
  await act({ action: "journal.lock", pageId: journal, pin: "246810" });
  // The owner has just entered the PIN and still may not share.
  for (const pageId of [journal, below]) {
    assert.equal(await status(async () => await act({ action: "share.create", pageId, name: "Link", role: "viewer" })), 423);
    assert.equal(await status(async () => await act({ action: "page.publish", pageId, enabled: true })), 423);
  }
  assert.equal(await status(async () => await act({ action: "form.update", pageId: db, enabled: true, internal: false })), 423);
  // A form for members is fine; unpublishing too.
  assert.equal(await status(async () => await act({ action: "form.update", pageId: db, enabled: true, internal: true })), 200);
  assert.equal(await status(async () => await act({ action: "page.publish", pageId: below, enabled: false })), 200);
  // A page above shares and publishes, the journal stays out.
  const top = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Oben" })).id;
  await run("UPDATE pages SET parent_id=? WHERE id=?", top, journal);
  const link = tokenResult(await act({ action: "share.create", pageId: top, name: "Oben", role: "viewer", includeChildren: true })).token;
  assert.deepEqual((await publicTree(link)).pages.map((p) => p.id), [top]);
  assert.equal(await one("SELECT 1 FROM share_link_pages WHERE token=? AND page_id=?", link, journal), undefined);
});

test("a shared page moved into a journal with a PIN is no longer served", async () => {
  const journal = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Später", kind: "journal" })).id;
  await act({ action: "journal.lock", pageId: journal, pin: "135790" });
  const page = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Wandert" })).id;
  const link = tokenResult(await act({ action: "share.create", pageId: page, name: "Link", role: "viewer" })).token;
  await act({ action: "page.publish", pageId: page, enabled: true });
  const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", page))!.public_token;
  assert.equal((await publicTree(link)).root.id, page);
  await run("UPDATE pages SET parent_id=? WHERE id=?", journal, page);
  assert.equal(await status(async () => await publicTree(link)), 404);
  assert.equal(await status(async () => await publicTree(token)), 404);
});

test("the owner's reset of a PIN nobody knows needs a fresh confirmation", async () => {
  const journal = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Vergessen", kind: "journal" }, writer)).id;
  await act({ action: "journal.lock", pageId: journal, pin: "777777" }, writer);
  // Without step-up (an API token, a plain command): refused with the hint.
  await assert.rejects(async () => await act({ action: "journal.lock", pageId: journal, pin: null }), (e: Error) => e.message === JOURNAL_RESET_STEP_UP);
  assert.ok(await one("SELECT lock_hash FROM journal_settings WHERE page_id=? AND lock_hash IS NOT NULL", journal));
  // Confirmed (POST /api/auth/journal-pin-reset after confirmStep): removed.
  assert.equal(await status(async () => await command({ ...owner, stepUp: true }, { action: "journal.lock", pageId: journal, pin: null })), 200);
  assert.equal(await one("SELECT 1 FROM journal_settings WHERE page_id=? AND lock_hash IS NOT NULL", journal), undefined);
  // Who knows the PIN removes it as before, without step-up.
  await act({ action: "journal.lock", pageId: journal, pin: "888888" }, writer);
  assert.equal(await status(async () => await act({ action: "journal.lock", pageId: journal, pin: null, current: "888888" }, writer)), 200);
});

test("the reset route confirms the step before it removes the PIN", () => {
  const route = readFileSync(join(import.meta.dirname, "../app/api/auth/[action]/handler.ts"), "utf8");
  const start = route.indexOf('if (action === "journal-pin-reset") {');
  assert.ok(start > 0);
  const block = route.slice(start, start + 600);
  assert.match(block, /await confirm\(\);[\s\S]*command\(\{ \.\.\.user, stepUp: true \}, \{ action: "journal\.lock", pageId, pin: null \}\)/);
  // Only that route, the reset of a space's protection password (#950,
  // "protection-reset") and changes to one's end-to-end key pair
  // ("e2ee-identity-update", "e2ee-identity-reset") set stepUp.
  assert.equal((route.match(/stepUp: true/g) || []).length, 3);
  // The UI asks in the step-up dialog of the sign-in methods.
  const ui = readFileSync(join(import.meta.dirname, "../modules/page-locks/ui/journal-lock-screen.tsx"), "utf8");
  assert.match(ui, /StepUpDialog/);
  assert.match(ui, /post\("journal-pin-reset", \{ pageId: journalId, confirm \}\)/);
});
