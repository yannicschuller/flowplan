// #1586: an incident about an account names the person, in the reader's
// language, not the raw detail with an account id.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-security-account-"));
const { run, all, id } = await import("../modules/platform/db");
const { openIncident, withAccountNames } = await import("../modules/auth/security-detect");
const { securityDetail } = await import("../modules/i18n/security-kinds");
const { securityIncidents, securityIncident } = await import("../modules/auth/security-admin");
const { notificationLine } = await import("../modules/notifications/notification-display");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { translate } = await import("../modules/i18n/i18n");
const { adminGroup } = await import("../modules/auth/auth");
const en = translate("en-US"), de = translate("de");

const admin = id(), nora = id(), nameless = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", admin, admin, "Ada", "ada@example.test");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", id(), admin, JSON.stringify([adminGroup()]), Date.now() + 3_600_000);
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", nora, nora, "Nora", "nora@example.test");
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", nameless, nameless, "", "x@example.test");

test("details about accounts are worded, with names for ids", async () => {
  const gone = id();
  assert.deepEqual(await withAccountNames([`new local account ${nora}`, `local account ${nameless}`, `local account ${gone}`]), [
    "new local account Nora",
    "local account x@example.test",
    `local account ${gone}`,
  ]);
  for (const [detail, german, english] of [
    ["new local account Nora", "Neues Konto mit Adminrechten: Nora", "New account with admin rights: Nora"],
    ["local account Nora", "Adminrechte für Nora", "Admin rights for Nora"],
    ["revoked: local account Nora", "Adminrechte entzogen: Nora", "Admin rights removed: Nora"],
    ["SSO group at sign-in", "Adminrechte durch eine Gruppe bei der Anmeldung (SSO)", "Admin rights through a group at sign-in (SSO)"],
    ["directory group at sign-in", "Adminrechte durch eine Gruppe bei der Anmeldung (LDAP)", "Admin rights through a group at sign-in (LDAP)"],
  ]) {
    assert.equal(securityDetail(detail, de), german);
    assert.equal(securityDetail(detail, en), english);
    // The German sentence of the push or e-mail, worded anew.
    assert.equal(securityDetail(german, en), english);
  }
});

test("the notification and the list of incidents name the person", async (t) => {
  await openIncident("privilege_change", nora, { at: Date.now(), actorId: nora, network: "", addressKey: "" } as never, `new local account ${nora}`);
  const notes = await t.waitFor(async () => {
    const found = await all<{ body: string; params: string; subtype: string }>("SELECT * FROM notifications WHERE user_id=?", admin);
    assert.equal(found.length, 1);
    return found;
  }, { timeout: 5000 });
  assert.match(notes[0].body, /Neues Konto mit Adminrechten: Nora/);
  assert.match(englishMessage(notes[0].body), /New account with admin rights: Nora/);
  const line = notificationLine(notes[0] as never, en);
  assert.ok(JSON.stringify(line).includes("New account with admin rights: Nora"), JSON.stringify(line));
  const { items } = await securityIncidents({});
  assert.equal(items[0].detail, "new local account Nora");
  assert.equal((await securityIncident(items[0].id)).incident.detail, "new local account Nora");
});
