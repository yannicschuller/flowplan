// Settings → Freigaben (#1232, modules/workspaces/sharing-overview.ts): everything a person
// shared, across workspaces; every share of the instance for administrators
// only; never a page the person may not see; the actions are the share
// dialog's commands with their own checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-sharing-overview-"));
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { sharingOverview } = await import("../modules/workspaces/sharing-overview");
const { securityAction } = await import("../modules/auth/security-admin");
const { parsePageLocation, pageLocationHash } = await import("../modules/ui/page-location");

const person = async (name: string, isAdmin = false) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const identity: Identity = { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
  return identity;
};
const created = z.looseObject({ id: z.string() });
const page = async (user: Identity, workspaceId: string, title: string, kind = "document") => {
  const space = (await bootstrap(user, workspaceId)).spaces[0].id;
  return created.parse(await command(user, { action: "page.create", workspaceId, spaceId: space, title, kind })).id;
};

const cara = await person("Cara");
const dana = await person("Dana");
const fritz = await person("Fritz");
const root = await person("Root", true);
const team = await createWorkspace(cara.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", team, dana.id, "editor");
const own = await createWorkspace(fritz.id, "Fritz privat");

// Cara's plan: a link, the publication, Dana, a group and an invitation.
const plan = await page(cara, team, "Plan");
const { token: planLink } = z.looseObject({ token: z.string() }).parse(await command(cara, { action: "share.create", workspaceId: team, pageId: plan, name: "Team-Link", role: "viewer", password: "ein langes Passwort" }));
await command(cara, { action: "page.publish", workspaceId: team, pageId: plan, enabled: true });
await command(cara, { action: "page.share", workspaceId: team, pageId: plan, email: dana.email, role: "editor" });
await command(cara, { action: "page.share", workspaceId: team, pageId: plan, email: "neu@example.test", role: "viewer" });
const group = created.parse(await command(cara, { action: "group.create", workspaceId: team, name: "Vertrieb" })).id;
await command(cara, { action: "grant.set", workspaceId: team, resourceId: plan, groupId: group, role: "viewer" });
// A public form on Cara's database.
const db = await page(cara, team, "Anfragen", "database");
await command(cara, { action: "form.update", workspaceId: team, pageId: db, enabled: true, internal: false });
// Fritz's page in his own workspace, shared by link.
const secret = await page(fritz, own, "Fritz geheim");
await command(fritz, { action: "share.create", workspaceId: own, pageId: secret, name: "Fritz-Link", role: "editor" });

test("mine: every way one's pages are shared, and nobody else's", async () => {
  const mine = await sharingOverview(cara, "mine");
  assert.equal(mine.scope, "mine");
  assert.deepEqual(mine.rows.map((r) => r.title).sort(), ["Anfragen", "Plan"]);
  const row = mine.rows.find((r) => r.pageId === plan)!;
  assert.deepEqual([...new Set(row.shares.map((s) => s.kind))].sort(), ["group", "invitation", "link", "person", "web"]);
  const link = row.shares.find((s) => s.kind === "link");
  assert.ok(link?.kind === "link" && link.token === planLink && link.password && link.role === "viewer");
  assert.ok(row.shares.some((s) => s.kind === "person" && s.userId === dana.id && s.email === dana.email));
  assert.ok(row.shares.some((s) => s.kind === "invitation" && s.email === "neu@example.test"));
  assert.deepEqual(row.can, { open: true, write: true, share: true, owner: true });
  assert.equal(row.workspace, "Team");
  assert.ok(mine.rows.find((r) => r.pageId === db)?.shares.some((s) => s.kind === "form"));
  // Fritz's page is not Cara's, and Cara cannot see it anyway.
  assert.ok(!mine.rows.some((r) => r.pageId === secret));
  // Dana shared nothing herself.
  assert.equal((await sharingOverview(dana, "mine")).rows.length, 0);
});

test("mine: a page one no longer sees is left out, even when one shared it", async () => {
  const draft = await page(dana, team, "Danas Entwurf");
  await command(dana, { action: "share.create", workspaceId: team, pageId: draft, name: "Danas Link", role: "viewer" });
  assert.ok((await sharingOverview(dana, "mine")).rows.some((r) => r.pageId === draft));
  // Out of the workspace: no row, no link, no title.
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", team, dana.id);
  const after = await sharingOverview(dana, "mine");
  assert.equal(after.rows.length, 0);
  await run("INSERT INTO members VALUES(?,?,?)", team, dana.id, "editor");
});

test("all: administrators only, refused for everyone else on the server", async () => {
  await assert.rejects(async () => await sharingOverview(cara, "all"), /Administrator/);
  const rootToken: Identity = { ...root, apiScope: "read" };
  await assert.rejects(async () => await sharingOverview(rootToken, "all"), /API-Token/);
  const everyone = await sharingOverview(root, "all");
  assert.equal(everyone.admin, true);
  const ids = everyone.rows.map((r) => r.pageId);
  assert.ok(ids.includes(plan) && ids.includes(secret) && ids.includes(db));
  // Not a member: nothing to open, and the links' tokens stay hidden
  // (Offene Zugänge's id only).
  const fritzRow = everyone.rows.find((r) => r.pageId === secret)!;
  assert.deepEqual(fritzRow.can, { open: false, write: false, share: false, owner: false });
  const link = fritzRow.shares.find((s) => s.kind === "link");
  assert.ok(link?.kind === "link" && !link.token && link.id.length === 12);
  // The administrator's "mine" holds only their own.
  assert.equal((await sharingOverview(root, "mine")).rows.length, 0);
});

test("actions go through the share dialog's commands and checks", async () => {
  // share.role: an editing role on the page, as for a new link.
  await assert.rejects(async () => await command(fritz, { action: "share.role", pageId: plan, token: planLink, role: "editor" }), /Seite nicht gefunden|Berechtigung/);
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", team, dana.id);
  await assert.rejects(async () => await command(dana, { action: "share.role", pageId: plan, token: planLink, role: "editor" }), /Berechtigung/);
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", team, dana.id);
  await command(cara, { action: "share.role", workspaceId: team, pageId: plan, token: planLink, role: "editor" });
  assert.equal((await one<{ role: string }>("SELECT role FROM share_links WHERE token=?", planLink))?.role, "editor");
  await assert.rejects(async () => await command(cara, { action: "share.role", pageId: plan, token: planLink, role: "owner" }));
  // People and invitations: whoever shares the page (an editor alone may not).
  await assert.rejects(async () => await command(dana, { action: "page.shareUpdate", pageId: plan, email: "neu@example.test", role: "remove" }), /Eigentümer/);
  await command(cara, { action: "page.shareUpdate", workspaceId: team, pageId: plan, email: "neu@example.test", role: "remove" });
  await command(cara, { action: "page.shareUpdate", workspaceId: team, pageId: plan, userId: dana.id, role: "remove" });
  // Groups: workspace owners (grant.set).
  await assert.rejects(async () => await command(dana, { action: "grant.set", resourceId: plan, groupId: group, role: "remove" }));
  await command(cara, { action: "grant.set", resourceId: plan, groupId: group, role: "remove" });
  // The form and the publication: an editing role.
  await command(cara, { action: "form.update", workspaceId: team, pageId: db, enabled: false });
  await command(cara, { action: "page.publish", workspaceId: team, pageId: plan, enabled: false });
  const row = (await sharingOverview(cara, "mine")).rows.find((r) => r.pageId === plan)!;
  assert.deepEqual(row.shares.map((s) => s.kind), ["link"]);
  assert.ok(!(await sharingOverview(cara, "mine")).rows.some((r) => r.pageId === db));
  // An administrator who is no member: the instance's own action for links.
  await assert.rejects(async () => await command(root, { action: "share.revoke", pageId: secret, token: "00000000-0000-4000-8000-000000000000" }), /Seite nicht gefunden|Berechtigung/);
  const fritzLink = (await sharingOverview(root, "all")).rows.find((r) => r.pageId === secret)!.shares.find((s) => s.kind === "link")!;
  assert.ok(fritzLink.kind === "link");
  await securityAction(root, { action: "share.revoke", id: fritzLink.id }, new Headers());
  assert.ok(!(await sharingOverview(root, "all")).rows.some((r) => r.pageId === secret));
});

test("the share dialog by address: &share=1, only alone", () => {
  const pageId = "0b6d5c1e-5e3a-4f0b-9a55-1c2d3e4f5a6b";
  assert.deepEqual(parsePageLocation(`#page=${pageId}&share=1`), { pageId, share: true });
  assert.equal(pageLocationHash({ pageId, share: true }), `#page=${pageId}&share=1`);
  assert.equal(parsePageLocation(`#page=${pageId}&share=2`), null);
  assert.equal(parsePageLocation(`#page=${pageId}&share=1&row=${pageId}`), null);
});
