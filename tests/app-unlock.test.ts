// Face ID, Touch ID or the fingerprint in the iPhone, iPad and Android app
// for journals with a PIN and protected pages (modules/auth/app-unlock.ts, POST
// /api/auth/app-unlock-register, journal-app-unlock, protection-app-unlock,
// app-unlocks, app-unlock-remove): the instance keeps only the SHA-256 of
// the app's secret, per session; setting it up needs the PIN (only whoever
// set it) or the protection password under their limits; a new PIN or
// password takes the lock away; the key ends with its session; never with
// an API token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { isZodRejection } from "./helpers/rejection";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-app-unlock-"));
const { id, one, run, transactionKeepingRefusals } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const journals = await import("../modules/journal/journal-extras");
const protection = await import("../modules/page-locks/protected-pages");
const unlock = await import("../modules/auth/app-unlock");
const { sessionUnlockKey } = await import("../modules/auth/auth");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
}
// A live session of the person (the stored token hash is the text given).
async function session(user: Identity, key: string) {
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", `${user.id}-${key}`, user.id, "[]", Date.now() + 86_400_000);
  return { ...user, unlockKey: sessionUnlockKey(`${user.id}-${key}`) } satisfies Identity;
}
const owner = await account("Olga"),
  writer = await account("Wanda"),
  editor = await account("Eddi");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, writer.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const olga = await session(owner, "browser"),
  wanda = await session(writer, "phone"),
  wandaTablet = await session(writer, "tablet"),
  eddi = await session(editor, "phone");
const act = async <Input extends { action: string }>(input: Input, as: Identity) => await api.command(as, input);
const withStatus = z.object({ status: z.number() });
const status = async <Result>(fn: () => Result) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    const refused = withStatus.safeParse(e);
    return refused.success ? refused.data.status : isZodRejection(e) ? 400 : String(e);
  }
};
const secretA = "A".repeat(42) + "w",
  secretB = "B".repeat(42) + "w";
const verifier = (secret: string) => createHash("sha256").update(secret).digest("base64url");
const agent = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 FlowplanMobile/1.5.0";
// What the route does (POST /api/auth/app-unlock-register).
const registerJournal = async (as: Identity, pageId: string, pin: string, secret?: string) =>
  await transactionKeepingRefusals(
    async () => {
      await journals.proveJournalPin(as, pageId, pin);
      await unlock.registerAppUnlock(as, { kind: "journal", id: pageId }, secret ? verifier(secret) : undefined, agent);
    },
    as,
    [journals.pinAttemptKey(as, pageId)],
  );
const registerSpace = async (as: Identity, spaceId: string, password: string, secret?: string) =>
  await transactionKeepingRefusals(
    async () => {
      await protection.unlockSpace(as, spaceId, password);
      await unlock.registerAppUnlock(as, { kind: "space", id: spaceId }, secret ? verifier(secret) : undefined, agent);
    },
    as,
    [protection.protectionAttemptKey(as, spaceId)],
  );
const team = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" }, olga)).id;
const journal = async (title: string) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind: "journal" }, wanda)).id;
type Locked = { journalId: string; appUnlock?: { allowed: boolean; key: boolean; ready: boolean }; protected?: { appUnlock?: { allowed: boolean; key: boolean; ready: boolean } } };
const locked = async (as: Identity, page: string): Promise<Locked | undefined> => {
  const data = await api.pageData(as, page);
  return "locked" in data ? data.locked : undefined;
};
const pinFailures = async (as: Identity, pageId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM login_failures WHERE key=?", journals.pinAttemptKey(as, pageId)))?.n ?? 0);

test("only the SHA-256 is kept; setting up needs the right PIN and is for whoever set it", async () => {
  const j = await journal("Wandas Tagebuch");
  await act({ action: "journal.lock", pageId: j, pin: "123456" }, wanda);
  await act({ action: "journal.relock", pageId: j }, wanda);
  assert.deepEqual((await locked(wanda, j))?.appUnlock, { allowed: true, key: false, ready: false });
  // Others are not offered it and cannot set it up – not even with the PIN.
  assert.deepEqual((await locked(eddi, j))?.appUnlock, { allowed: false, key: false, ready: false });
  assert.equal(await status(() => registerJournal(eddi, j, "123456", secretB)), 403);
  assert.equal(await status(() => registerJournal(olga, j, "123456", secretB)), 403);
  // A wrong PIN is refused and counts on the PIN's limits.
  assert.equal(await status(() => registerJournal(wanda, j, "000000", secretA)), 403);
  assert.equal(await pinFailures(wanda, j), 1);
  assert.equal(await one("SELECT 1 FROM app_unlock_keys WHERE user_id=?", writer.id), undefined);
  // Without a secret and without a key yet: 409, the app makes one.
  assert.equal(await status(() => registerJournal(wanda, j, "123456")), 409);
  await registerJournal(wanda, j, "123456", secretA);
  const row = await one<{ secret_hash: string; label: string; targets: string }>("SELECT secret_hash,label,targets FROM app_unlock_keys WHERE user_id=?", writer.id);
  assert.equal(row?.secret_hash, verifier(secretA));
  assert.doesNotMatch(JSON.stringify(row), new RegExp(secretA));
  assert.equal(row?.label, "Flowplan app · iPhone");
  assert.deepEqual(JSON.parse(row!.targets), [`journal:${j}`]);
  // The right PIN cleared the failures (the PIN's own bookkeeping).
  assert.equal(await pinFailures(wanda, j), 0);
  await act({ action: "journal.relock", pageId: j }, wanda);
  assert.deepEqual((await locked(wanda, j))?.appUnlock, { allowed: true, key: true, ready: true });
  // Another session of hers has no key.
  assert.deepEqual((await locked(wandaTablet, j))?.appUnlock, { allowed: true, key: false, ready: false });
});

test("the secret is checked in constant time, per session and per lock", async () => {
  const j = await journal("Zweites Tagebuch");
  await act({ action: "journal.lock", pageId: j, pin: "222333" }, wanda);
  const first = await journal("Drittes Tagebuch");
  await act({ action: "journal.lock", pageId: first, pin: "444555" }, wanda);
  // A second journal joins the session's key without a new secret.
  await registerJournal(wanda, first, "444555");
  const target = { kind: "journal" as const, id: first };
  assert.equal(await unlock.checkAppUnlock(wanda, target, secretA), true);
  assert.ok(Number((await one<{ at: number }>("SELECT last_used_at at FROM app_unlock_keys WHERE user_id=?", writer.id))?.at) > 0);
  assert.equal(await unlock.checkAppUnlock(wanda, target, secretB), false);
  assert.equal(await unlock.checkAppUnlock(wanda, target, "short"), false);
  assert.equal(await unlock.checkAppUnlock(wanda, target, 42), false);
  // Another session (the tablet) or another person: nothing.
  assert.equal(await unlock.checkAppUnlock(wandaTablet, target, secretA), false);
  assert.equal(await unlock.checkAppUnlock(eddi, target, secretA), false);
  // A journal it was not set up for.
  assert.equal(await unlock.checkAppUnlock(wanda, { kind: "journal", id: j }, secretA), false);
  // Never with an API token.
  assert.equal(await status(() => unlock.checkAppUnlock({ ...wanda, apiScope: "write" } satisfies Identity, target, secretA)), 403);
  assert.equal(await status(() => unlock.registerAppUnlock({ ...wanda, apiScope: "write" } satisfies Identity, target, verifier(secretA), agent)), 403);
  assert.equal(await status(() => unlock.registerAppUnlock({ ...writer }, target, verifier(secretA), agent)), 403);
  // After the check the route opens it like the passkey: setter only.
  await act({ action: "journal.relock", pageId: first }, wanda);
  await journals.unlockJournalPageWithPasskey(wanda, first, journals.JOURNAL_APP_SETTER_ONLY);
  assert.equal(await locked(wanda, first), undefined);
  assert.equal(await status(() => journals.unlockJournalPageWithPasskey(eddi, first, journals.JOURNAL_APP_SETTER_ONLY)), 403);
});

test("a new PIN takes the journal away; a new secret replaces the key and what it opened", async () => {
  const j = await journal("Wechselndes Tagebuch");
  await act({ action: "journal.lock", pageId: j, pin: "123123" }, wanda);
  await registerJournal(wanda, j, "123123");
  assert.equal(await unlock.checkAppUnlock(wanda, { kind: "journal", id: j }, secretA), true);
  await act({ action: "journal.lock", pageId: j, pin: "321321", current: "123123" }, wanda);
  assert.equal(await unlock.checkAppUnlock(wanda, { kind: "journal", id: j }, secretA), false);
  assert.deepEqual((await locked(wanda, (await act({ action: "journal.relock", pageId: j }, wanda), j)))?.appUnlock, { allowed: true, key: true, ready: false });
  // The device made a new secret (biometrics changed): the old one opens nothing.
  await registerJournal(wanda, j, "321321", secretB);
  assert.equal(await unlock.checkAppUnlock(wanda, { kind: "journal", id: j }, secretB), true);
  assert.equal(await unlock.checkAppUnlock(wanda, { kind: "journal", id: j }, secretA), false);
  const targets = JSON.parse((await one<{ targets: string }>("SELECT targets FROM app_unlock_keys WHERE user_id=?", writer.id))!.targets);
  assert.deepEqual(targets, [`journal:${j}`]);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_unlock_keys WHERE user_id=?", writer.id))?.n), 1);
});

test("protected pages: set up with the protection password, gone with a new one", async () => {
  await act({ action: "protection.set", spaceId: team, password: "geheim-genug-1" }, olga);
  const doc = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Gehälter" }, olga)).id;
  await act({ action: "protection.page", pageId: doc, protected: true }, olga);
  await act({ action: "protection.lock", spaceId: team }, olga);
  assert.deepEqual((await locked(eddi, doc))?.protected?.appUnlock, { allowed: true, key: false, ready: false });
  assert.equal(await status(() => registerSpace(eddi, team, "falsch", secretB)), 403);
  await registerSpace(eddi, team, "geheim-genug-1", secretB);
  await act({ action: "protection.lock", spaceId: team }, eddi);
  assert.deepEqual((await locked(eddi, doc))?.protected?.appUnlock, { allowed: true, key: true, ready: true });
  assert.equal(await unlock.checkAppUnlock(eddi, { kind: "space", id: team }, secretB), true);
  await protection.unlockSpaceWithPasskey(eddi, team);
  assert.equal((await locked(eddi, doc))?.protected, undefined);
  // A new protection password: set it up again.
  await act({ action: "protection.set", spaceId: team, password: "anders-genug-2", current: "geheim-genug-1" }, olga);
  assert.equal(await unlock.checkAppUnlock(eddi, { kind: "space", id: team }, secretB), false);
});

test("the key ends with its session; the list marks this one and removes only one's own", async () => {
  const listed = await unlock.listAppUnlockKeys(wanda);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].current, true);
  assert.equal(listed[0].label, "Flowplan app · iPhone");
  assert.equal((await unlock.listAppUnlockKeys(wandaTablet))[0].current, false);
  assert.equal(await status(() => unlock.listAppUnlockKeys({ ...wanda, apiScope: "read" } satisfies Identity)), 403);
  // Someone else cannot remove it.
  await unlock.removeAppUnlockKey(eddi, listed[0].id);
  assert.equal((await unlock.listAppUnlockKeys(wanda)).length, 1);
  // Signing the phone out (here, everywhere, a password change) ends it.
  await run("DELETE FROM sessions WHERE token=?", `${writer.id}-phone`);
  assert.equal((await unlock.listAppUnlockKeys(wandaTablet)).length, 0);
  // Eddi removes his in the settings.
  const his = await unlock.listAppUnlockKeys(eddi);
  assert.equal(his.length, 1);
  await unlock.removeAppUnlockKey(eddi, his[0].id);
  assert.equal((await unlock.listAppUnlockKeys(eddi)).length, 0);
  assert.equal(await unlock.checkAppUnlock(eddi, { kind: "space", id: team }, secretB), false);
});

test("routes: the key is checked first, on the step-up limits; API tokens refused; merges drop it", () => {
  const route = readFileSync("app/api/auth/[action]/handler.ts", "utf8");
  const list = route.slice(route.indexOf('if (["sign-in-methods"'), route.indexOf("const user = await currentUser();", route.indexOf('if (["sign-in-methods"')));
  for (const action of ["app-unlock-register", "journal-app-unlock", "protection-app-unlock", "app-unlocks", "app-unlock-remove"]) assert.match(list, new RegExp(`"${action}"`));
  const gate = route.slice(route.indexOf('if (["sign-in-methods"'), route.indexOf('if (["sign-in-methods"') + 2000);
  assert.match(gate, /if \(user\.apiScope\) throw new HttpError\(403/);
  for (const action of ["journal-app-unlock", "protection-app-unlock"]) {
    const start = route.indexOf(`if (action === "${action}") {`);
    const block = route.slice(start, route.indexOf("\n      }\n", start));
    assert.ok(block.indexOf("await verifyAppUnlock(") >= 0 && block.indexOf("await verifyAppUnlock(") < block.search(/unlock(JournalPage|Space)WithPasskey\(/));
  }
  const verify = route.slice(route.indexOf("const verifyAppUnlock"), route.indexOf('if (action === "journal-app-unlock")'));
  assert.match(verify, /checkAppUnlock\(user, target, secret\)/);
  assert.match(verify, /`totp:\$\{user\.id\}`/);
  assert.doesNotMatch(verify, /pin:/);
  const register = route.slice(route.indexOf('if (action === "app-unlock-register")'), route.indexOf("const verifyAppUnlock"));
  assert.match(register, /pinAttemptKey\(user, input\.id\)/);
  assert.match(register, /protectionAttemptKey\(user, input\.id\)/);
  assert.equal(USER_REFERENCES["app_unlock_keys.user_id"], "drop");
});
