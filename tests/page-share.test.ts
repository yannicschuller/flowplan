import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, User } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-share-"));
const { run, one, all, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { requirePage } = await import("../lib/permissions");
const { acceptInvites, acceptInviteToken } = await import("../lib/auth");
const { pageShares } = await import("../lib/page-share");

// Accounts with a proven address by default (as after SSO or a confirmation link).
async function person(name: string, verified = true): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`, verified ? 1 : 0);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const ada = await person("Ada"),
  ben = await person("Ben"),
  cleo = await person("Cleo");
const wid = await createWorkspace(ada.id, "Familie");
// Cleo is an editor of the workspace with a space of her own.
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "editor");
const as = (user: Identity) => async (b: Record<string, unknown>) => (await command(user, { workspaceId: wid, ...b })) as Record<string, unknown>;
const team = (await bootstrap(ada, wid)).spaces[0].id;
const insurance = String((await as(ada)({ action: "page.create", spaceId: team, title: "Versicherungen", kind: "database" })).id);
const policy = String((await as(ada)({ action: "page.create", spaceId: team, title: "Police", kind: "document", parentId: insurance })).id);
const secret = String((await as(ada)({ action: "page.create", spaceId: team, title: "Geheim", kind: "document" })).id);
const canRead = async (user: Identity, pageId: string) => {
  try {
    await requirePage(user, pageId);
    return true;
  } catch {
    return false;
  }
};

test("an existing account gets exactly one page, as a guest of the workspace", async () => {
  const result = await as(ada)({ action: "page.share", pageId: insurance, email: "BEN@example.test", role: "viewer" });
  assert.equal(result.status, "added");
  assert.equal(result.name, "Ben");
  assert.ok(await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", wid, ben.id));
  assert.ok(await canRead(ben, insurance));
  assert.ok(await canRead(ben, policy), "sub-pages come along");
  assert.ok(!(await canRead(ben, secret)), "nothing else of the workspace");
  const boot = await bootstrap(ben, wid);
  assert.deepEqual(boot.pages.map((p) => p.id).sort(), [insurance, policy].sort());
  assert.equal(boot.workspace.guest, 1);
  // Ben hears about it.
  assert.match((await one<{ body: string }>("SELECT body FROM notifications WHERE user_id=? AND kind='share'", ben.id))!.body, /Ada hat „Versicherungen“ mit dir geteilt/);
  // Viewing only: no editing.
  await assert.rejects(async () => await requirePage(ben, insurance, true), /Keine Berechtigung/);
  // Editing raises the guest's cap.
  await as(ada)({ action: "page.shareUpdate", pageId: insurance, userId: ben.id, role: "editor" });
  assert.ok(await requirePage(ben, insurance, true));
  assert.equal((await pageShares(ada, insurance)).people[0].role, "editor");
});

test("only owners of the workspace or of the space share", async () => {
  await assert.rejects(async () => await as(cleo)({ action: "page.share", pageId: secret, email: "ben@example.test", role: "viewer" }), /Nur Eigentümer/);
  const own = String((await as(cleo)({ action: "space.create", name: "Cleo", private: true })).id);
  const notes = String((await as(cleo)({ action: "page.create", spaceId: own, title: "Notizen", kind: "document" })).id);
  assert.equal((await as(cleo)({ action: "page.share", pageId: notes, email: "ben@example.test", role: "editor" })).status, "added");
  assert.ok(await requirePage(ben, notes, true));
  assert.equal((await pageShares(ben, notes)).manage, false);
  await assert.rejects(async () => await as(ben)({ action: "page.share", pageId: insurance, email: "x@example.test", role: "viewer" }), /Nur Eigentümer/);
  await assert.rejects(async () => await as(ada)({ action: "page.share", pageId: insurance, email: "ada@example.test", role: "viewer" }), /bereits Zugriff/);
});

test("without an account: an invitation, the page is there after signing in", async () => {
  const result = await as(ada)({ action: "page.share", pageId: policy, email: "dora@example.test", role: "editor" });
  assert.equal(result.status, "invited");
  // Without e-mail on the instance (as here) no message goes out, and the
  // invitation's own link is there for an owner of the workspace to pass on.
  assert.equal(result.mailed, false);
  const token = (await one<{ token: string }>("SELECT token FROM invites WHERE email='dora@example.test'"))!.token;
  assert.deepEqual(result.pending, [{ email: "dora@example.test", role: "editor", inviteToken: token }]);
  assert.deepEqual((await pageShares(ada, policy)).pending, result.pending);
  assert.deepEqual((await pageShares(cleo, policy)).pending, [], "an editor sees no invitations");
  const dora = await person("Dora");
  await acceptInvites({ ...(dora as unknown as User) }, true);
  assert.ok(await requirePage(dora, policy, true));
  assert.ok(!(await canRead(dora, insurance)), "the parent stays closed");
  assert.ok(await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", wid, dora.id));
  assert.equal((await all("SELECT 1 FROM invite_grants")).length, 0);
});

test("a cancelled invitation and a removed guest leave nothing behind", async () => {
  await as(ada)({ action: "page.share", pageId: secret, email: "eve@example.test", role: "viewer" });
  await as(ada)({ action: "page.shareUpdate", pageId: secret, email: "eve@example.test", role: "remove" });
  assert.equal(await one("SELECT 1 FROM invites WHERE email='eve@example.test'"), undefined);
  // Dora had only the policy: removing it removes her from the workspace.
  const dora = (await one<{ id: string }>("SELECT id FROM users WHERE email='dora@example.test'"))!;
  await as(ada)({ action: "page.shareUpdate", pageId: policy, userId: dora.id, role: "remove" });
  assert.equal(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", wid, dora.id), undefined);
  // Ben still has Cleo's page, so he stays.
  await as(ada)({ action: "page.shareUpdate", pageId: insurance, userId: ben.id, role: "remove" });
  assert.ok(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", wid, ben.id));
  assert.ok(!(await canRead(ben, insurance)));
});

test("an existing account takes over a later invitation when the app loads", async () => {
  const fritz = await person("Fritz");
  // A confirmed local account (e-mail and password).
  await run("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,?,?,?,?)", fritz.id, fritz.email, "x", 0, 1, 0, Date.now());
  const own = await createWorkspace(fritz.id, "Fritz");
  await as(ada)({ action: "member.invite", email: fritz.email, role: "editor" });
  // Before, the invitation only counted when confirming the address.
  const boot = await bootstrap(fritz, own);
  assert.ok(boot.workspaces.some((w) => w.id === wid));
  assert.match((await one<{ body: string }>("SELECT body FROM notifications WHERE user_id=? AND kind='share'", fritz.id))!.body, /Ada hat dich zu „Familie“ hinzugefügt/);
  assert.equal(await one("SELECT 1 FROM invites WHERE email=?", fritz.email), undefined);
  // Unconfirmed addresses wait.
  const gina = await person("Gina", false);
  await run("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,?,?,?,?)", gina.id, gina.email, "x", 0, 0, 1, Date.now());
  await as(ada)({ action: "member.invite", email: gina.email, role: "viewer" });
  await bootstrap(gina, await createWorkspace(gina.id, "Gina"));
  assert.ok(await one("SELECT 1 FROM invites WHERE email=?", gina.email));
});

test("an existing account gets an e-mail right away, unless they turned it off", async () => {
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_FROM = "flowplan@example.test";
  try {
    const hanna = await person("Hanna");
    const doc = String((await as(ada)({ action: "page.create", spaceId: team, title: "Garten", kind: "document" })).id);
    const result = await as(ada)({ action: "page.share", pageId: doc, email: hanna.email, role: "viewer" });
    assert.equal(result.mailed, true);
    const mail = (await one<{ subject: string; text: string }>("SELECT subject,text FROM mail_queue WHERE recipient=?", hanna.email))!;
    assert.match(mail.subject, /Ada hat „Garten“ mit dir geteilt/);
    assert.match(mail.text, new RegExp(`#page=${doc}`));
    // The summary leaves this notification out.
    assert.ok((await one<{ emailed_at: string | null }>("SELECT emailed_at FROM notifications WHERE user_id=? AND kind='share'", hanna.id))!.emailed_at);
    // Turned off: inbox only.
    const ida = await person("Ida");
    await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email) VALUES(?,'share',1,1,0)", ida.id);
    assert.equal((await as(ada)({ action: "page.share", pageId: doc, email: ida.email, role: "viewer" })).mailed, false);
    assert.equal(await one("SELECT 1 FROM mail_queue WHERE recipient=?", ida.email), undefined);
  } finally {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_FROM;
  }
});

test("open invitations can be withdrawn with their pages, or sent again", async () => {
  await as(ada)({ action: "page.share", pageId: secret, email: "jan@example.test", role: "viewer" });
  const invite = (await one<{ id: string; created_at: number }>("SELECT id,created_at FROM invites WHERE email='jan@example.test'"))!;
  assert.ok(invite.created_at > 0);
  await as(ada)({ action: "invite.resend", inviteId: invite.id });
  await assert.rejects(async () => await as(cleo)({ action: "invite.cancel", inviteId: invite.id }), /Keine Berechtigung/);
  await as(ada)({ action: "invite.cancel", inviteId: invite.id });
  assert.equal(await one("SELECT 1 FROM invites WHERE email='jan@example.test'"), undefined);
  assert.equal(await one("SELECT 1 FROM invite_grants WHERE email='jan@example.test'"), undefined);
});

test("an unproven address gets an invitation link, not the page", async () => {
  // Anyone can sign up with any address where mail is not set up: such an
  // account does not take over pages shared with that address.
  const kim = await person("Kim", false);
  const doc = String((await as(ada)({ action: "page.create", spaceId: team, title: "Steuer", kind: "document" })).id);
  assert.equal((await as(ada)({ action: "page.share", pageId: doc, email: kim.email, role: "viewer" })).status, "invited");
  await bootstrap(kim, await createWorkspace(kim.id, "Kim"));
  assert.ok(!(await canRead(kim, doc)));
  // The link from the invitation proves it.
  const token = (await one<{ token: string }>("SELECT token FROM invites WHERE email=?", kim.email))!.token;
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(await acceptInviteToken(kim as unknown as User, "falsch"), null);
  assert.equal(await acceptInviteToken(kim as unknown as User, token), wid);
  assert.ok(await canRead(kim, doc));
  assert.equal(await one("SELECT 1 FROM invites WHERE token=?", token), undefined);
});

test("guests keep shared pages where they are and see no one's addresses", async () => {
  const doc = String((await as(ada)({ action: "page.create", spaceId: team, title: "Urlaub", kind: "document" })).id);
  await as(ada)({ action: "page.share", pageId: doc, email: ben.email, role: "editor" });
  const own = await createWorkspace(ben.id, "Ben");
  const ownSpace = (await bootstrap(ben, own)).spaces[0].id;
  await assert.rejects(async () => await command(ben, { action: "page.move", workspaceId: wid, pageId: doc, spaceId: ownSpace }), /Gäste/);
  assert.equal((await one<{ workspace_id: string }>("SELECT workspace_id FROM pages WHERE id=?", doc))!.workspace_id, wid);
  assert.deepEqual((await pageShares(ben, doc)).people, []);
  // Members see who has access, but only owners see the addresses.
  assert.ok((await pageShares(cleo, doc)).people.every((p) => !("email" in p) || !p.email));
});

test("read-only API tokens do not write", async () => {
  const reader = { ...ada, apiScope: "read" } as Identity;
  await assert.rejects(async () => await command(reader, { workspaceId: wid, action: "page.create", spaceId: team, title: "Nein", kind: "document" }), /nur lesen/);
  await assert.rejects(async () => await command(reader, { workspaceId: wid, action: "page.update", pageId: secret, title: "Nein" }), /nur lesen/);
});

test("removing a member leaves no rights or traces behind", async () => {
  const lou = await person("Lou");
  await run("INSERT INTO members VALUES(?,?,?)", wid, lou.id, "editor");
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", secret, lou.id, "editor");
  await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?)", lou.id, secret);
  await as(ada)({ action: "member.role", userId: lou.id, role: "remove" });
  assert.equal(await one("SELECT 1 FROM members WHERE user_id=?", lou.id), undefined);
  assert.equal(await one("SELECT 1 FROM grants WHERE user_id=?", lou.id), undefined, "a later invitation does not bring old rights back");
  assert.equal(await one("SELECT 1 FROM favorites WHERE user_id=?", lou.id), undefined);
});

test("the invitation's link: only for owners of the workspace and only without e-mail; it opens just the shared page", async () => {
  const doc = String((await as(ada)({ action: "page.create", spaceId: team, title: "Nur diese", kind: "document" })).id);
  const shared = await as(ada)({ action: "page.share", pageId: doc, email: "link@example.test", role: "viewer" });
  const token = (shared.pending as { inviteToken?: string }[])[0].inviteToken!;
  assert.ok(token);
  // The owner of a space shares, but gets no link: it would also carry what
  // others add to the same invitation.
  const space = String((await as(cleo)({ action: "space.create", name: "Cleos Bereich", private: true })).id);
  const notes = String((await as(cleo)({ action: "page.create", spaceId: space, title: "Notiz", kind: "document" })).id);
  const byCleo = await as(cleo)({ action: "page.share", pageId: notes, email: "link2@example.test", role: "viewer" });
  assert.equal(byCleo.mailed, false);
  assert.deepEqual(byCleo.pending, [{ email: "link2@example.test", role: "viewer" }]);
  // With e-mail the invitation goes there, and no answer carries a link.
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_FROM = "flowplan@example.test";
  try {
    const mailed = await as(ada)({ action: "page.share", pageId: doc, email: "post@example.test", role: "viewer" });
    assert.equal(mailed.mailed, true);
    assert.ok((mailed.pending as { inviteToken?: string }[]).every((p) => p.inviteToken === undefined));
  } finally {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_FROM;
  }
  // Whoever opens it gets this page as a guest, nothing else, and it is used up.
  const lou = await person("Lou", false);
  assert.equal(await acceptInviteToken(lou as unknown as User, token), wid);
  assert.ok(await canRead(lou, doc));
  assert.ok(!(await canRead(lou, notes)));
  assert.ok(await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", wid, lou.id));
  await assert.rejects(async () => await requirePage(lou, doc, true), /Keine Berechtigung/);
  assert.equal(await acceptInviteToken((await person("Mia", false)) as unknown as User, token), null);
});

test("a guest who is here already: a confirmed address at once, any other when the invitation is accepted", async () => {
  const more = String((await as(ada)({ action: "page.create", spaceId: team, title: "Mehr", kind: "document" })).id);
  const shares = async (user: Identity) => (await all<{ page_id: string }>("SELECT page_id FROM notifications WHERE user_id=? AND kind='share' AND page_id=?", user.id, more)).length;
  // Wilma came with an invitation's link: her address is not proven.
  const wilma = await person("Wilma", false);
  await as(ada)({ action: "page.share", pageId: secret, email: wilma.email, role: "viewer" });
  const tokenOf = async () => (await one<{ token: string }>("SELECT token FROM invites WHERE email=?", wilma.email))!.token;
  assert.equal(await acceptInviteToken(wilma as unknown as User, await tokenOf()), wid);
  const result = await as(ada)({ action: "page.share", pageId: more, email: wilma.email, role: "editor" });
  assert.equal(result.status, "invited");
  assert.ok(!(await canRead(wilma, more)), "an address nobody confirmed gives no access");
  await acceptInviteToken(wilma as unknown as User, await tokenOf());
  assert.ok(await requirePage(wilma, more, true), "the role chosen for this page");
  assert.equal(await shares(wilma), 1, "and hears of it");
  // Xaver's address is confirmed: at once.
  const xaver = await person("Xaver");
  await as(ada)({ action: "page.share", pageId: secret, email: xaver.email, role: "viewer" });
  assert.equal((await as(ada)({ action: "page.share", pageId: more, email: xaver.email, role: "editor" })).status, "added");
  assert.ok(await requirePage(xaver, more, true));
  assert.equal(await shares(xaver), 1);
});
