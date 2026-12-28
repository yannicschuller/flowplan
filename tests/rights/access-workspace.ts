// Rights matrix: workspaces, their members, groups, links and extensions.
import { readFileSync } from "node:fs";
import type { Area, Case } from "./matrix";
import { EDITORS, EVERYONE, MEMBERS } from "./matrix";
import { ADMIN, coOwner, inWorkspace, join, NOBODY, OWNER, OWNERS } from "./access-common";
import { as, editor, elsewhere, guest, outsider, owner, viewer, workspace, type Content } from "./world";
const { id, one, run } = await import("../../lib/db");

// "Owners manage members, groups and spaces" (docs/content/docs/en/
// workspaces-and-permissions.md): nobody else changes the workspace itself.
const ownerOnly = (body: Record<string, unknown> | (() => Promise<Record<string, unknown>>), before?: Case["before"], name?: string): Case => ({
  as: OWNER,
  body: async () => ({ ...inWorkspace, ...(typeof body === "function" ? await body() : body) }),
  before,
  name,
});
// Where the body names no workspace, only the thing in it.
const ownerOf = (body: Case["body"], before?: Case["before"], name?: string): Case => ({ as: OWNER, body, before, name });

const GROUP = "Rights group";
const group = async () => void (await as(owner, { action: "group.create", ...inWorkspace, name: GROUP }));
const groupId = async () => (await one<{ id: string }>("SELECT id FROM groups WHERE workspace_id=? AND name=?", workspace, GROUP))!.id;

const INVITED = "rights-invited@example.test";
// Written directly: how often one person may invite is counted in memory.
const invited = async () => {
  await run("INSERT INTO invites(id,workspace_id,email,role,created_by,token,created_at) VALUES(?,?,?,'viewer',?,?,?)", id(), workspace, INVITED, owner.id, id(), Date.now());
};
const inviteId = async () => (await one<{ id: string }>("SELECT id FROM invites WHERE workspace_id=? AND email=?", workspace, INVITED))!.id;
const linkId = async () => (await one<{ id: string }>("SELECT id FROM invite_links WHERE workspace_id=?", workspace))!.id;

const FONT = id(),
  HOOK = id(),
  PLUGIN = id(),
  FLOWLET = id();
const font = async () => {
  await run("INSERT INTO workspace_fonts(id,workspace_id,name,mime,format,variable,data,created_by,created_at) VALUES(?,?,'Font','font/woff2','woff2',0,?,?,1)", FONT, workspace, Buffer.from("font"), owner.id);
};
const branding = async () => {
  await run("INSERT INTO brandings(id,kind,workspace_id,updated_by,updated_at) VALUES(?,'workspace',?,?,1)", id(), workspace, owner.id);
};
const hook = async () => {
  await run("INSERT INTO webhooks(id,workspace_id,url,events,secret,created_by,created_at) VALUES(?,?,'https://hooks.example.org/x','[]','-',?,1)", HOOK, workspace, owner.id);
};
const plugin = async () => {
  const manifest = { ...JSON.parse(readFileSync(new URL("../../examples/plugin-hello/flowplan-plugin.json", import.meta.url), "utf8")), permissions: ["read:database"] };
  await run(
    "INSERT INTO plugins(id,workspace_id,url,origin,manifest,permissions,created_by,created_at,updated_at) VALUES(?,?,'https://plugins.example.org/p.json','https://plugins.example.org',?,'[]',?,1,1)",
    PLUGIN, workspace, JSON.stringify(manifest), owner.id,
  );
};
const ACTIVE = "a".repeat(64),
  NEXT = "b".repeat(64);
const flowlet = (createdBy = owner.id) => async () => {
  const manifest = readFileSync(new URL("../../examples/flowlet-tasks/flowplan-plugin.json", import.meta.url), "utf8");
  await run(
    "INSERT INTO plugins(id,workspace_id,url,origin,manifest,kind,active_version,created_by,created_at,updated_at) VALUES(?,?,?,'',?,'bundle',?,?,1,1)",
    FLOWLET, workspace, `flowlet:${FLOWLET}`, manifest, ACTIVE, createdBy,
  );
  for (const hash of [ACTIVE, NEXT]) await run("INSERT INTO plugin_versions(plugin_id,hash,manifest,created_by,created_at) VALUES(?,?,?,?,1)", FLOWLET, hash, manifest, createdBy);
};
// The editor made the Flowlet, in a group that may create them.
const editorsFlowlet = async () => {
  await group();
  await as(owner, { action: "group.member", groupId: await groupId(), userId: editor.id, enabled: true });
  await as(owner, { action: "group.rights", groupId: await groupId(), rights: ["flowlets.create"] });
  await flowlet(editor.id)();
};
const nextVersion = () => ({ pluginId: FLOWLET, hash: NEXT });
const backup = () => ({ format: "flowplan-1", pages: [{ id: id(), parent_id: null, title: "Imported", kind: "document", data: { html: "<p>Imported</p>" } }] });

export const accessWorkspace: Area = {
  "workspace.create": { as: EVERYONE, body: () => ({ name: "Another workspace" }) },
  "workspace.update": ownerOnly({ name: "Renamed" }),
  "workspace.modules": ownerOnly({ turnOff: ["whiteboards"] }),
  "workspace.discoveryPanels": ownerOnly({ discoveryPanels: { related: true, backlinks: true, mentions: false } }),
  "workspace.theme": ownerOnly({ theme: null }),
  "workspace.uiTheme": ownerOnly({ themeId: null }),
  "workspace.linkRules": ownerOnly({ rules: [] }),
  "workspace.printPresets": ownerOnly({ presets: [], defaultId: null }),
  "workspace.font.rename": ownerOnly({ fontId: FONT, name: "Other" }, font),
  "workspace.font.delete": ownerOnly({ fontId: FONT }, font),
  "workspace.branding.remove": ownerOnly({ slot: "logo" }, branding),
  // How the workspace looks: whoever is in it sees that, guests too.
  "workspace.branding": { as: MEMBERS, body: () => inWorkspace },
  "workspace.look": { as: MEMBERS, body: () => inWorkspace },
  "workspace.delete": ownerOnly({ confirmName: "Workspace" }, async () => await join(elsewhere, owner.id, "viewer")),
  "workspace.leave": [
    { as: MEMBERS.filter((w) => w !== "owner"), refusal: { status: 409, why: "the last owner stays" }, body: () => ({ ...inWorkspace, confirmName: "Workspace" }) },
    { name: "with somebody else owning it", as: MEMBERS, before: coOwner, body: (_, me) => ({ ...inWorkspace, confirmName: "Workspace", transferTo: me.id === owner.id ? editor.id : owner.id }) },
  ],
  "workspace.import": { as: EDITORS, body: (c) => ({ ...inWorkspace, spaceId: c.space, backup: backup() }) },

  "member.invite": [ownerOnly({ email: "somebody@example.test", role: "viewer" }), ownerOnly({ email: "somebody@example.test", role: "viewer", guest: true }, undefined, "a guest")],
  "member.role": [ownerOnly({ userId: viewer.id, role: "editor" }), ownerOnly({ userId: viewer.id, role: "remove" }, undefined, "removing"), { name: "oneself to owner", as: OWNER, body: (_, me) => ({ ...inWorkspace, userId: me.id, role: "owner" }) }],
  "member.guest": ownerOnly({ userId: viewer.id, guest: true }),
  "member.changeName": [
    ownerOnly({ userId: editor.id, name: "Another name" }),
    {
      name: "of somebody who also belongs to a workspace of others",
      as: NOBODY,
      before: async () => await join(elsewhere, editor.id, "viewer"),
      body: () => ({ ...inWorkspace, userId: editor.id, name: "Another name" }),
    },
    { name: "of somebody who is no member", as: NOBODY, body: () => ({ ...inWorkspace, userId: outsider.id, name: "Another name" }) },
  ],
  "invite.cancel": ownerOnly(async () => ({ inviteId: await inviteId() }), invited),
  "invite.resend": ownerOnly(async () => ({ inviteId: await inviteId() }), invited),
  "inviteLink.create": ownerOnly({ role: "viewer", expires: "7d" }),
  "inviteLink.revoke": ownerOnly(async () => ({ linkId: await linkId() }), async () => void (await as(owner, { action: "inviteLink.create", ...inWorkspace, role: "viewer", expires: "7d" }))),

  "group.create": ownerOnly({ name: "Another group" }),
  "group.rename": ownerOf(async () => ({ groupId: await groupId(), name: "Renamed" }), group),
  "group.delete": ownerOf(async () => ({ groupId: await groupId(), confirmName: GROUP }), group),
  "group.rights": ownerOf(async () => ({ groupId: await groupId(), rights: ["flowlets.create"] }), group),
  "group.usage": {
    // What a group reaches: an owner who may not see it gets no name.
    as: OWNERS,
    hidden: OWNERS,
    before: async (c: Content) => {
      await group();
      await as(owner, { action: "grant.set", resourceId: c.doc, groupId: await groupId(), role: "viewer" });
      await coOwner();
    },
    body: async (c) => ({ groupId: await groupId(), pageId: c.doc }),
    noMixed: "the page is only named to have both sides tried; the action takes the group alone",
  },
  "group.member": [
    ownerOf(async () => ({ groupId: await groupId(), userId: viewer.id, enabled: true }), group),
    {
      name: "oneself, into a group with access to a page",
      // An owner does not get into what they cannot see by joining.
      as: OWNERS,
      before: async (c: Content) => {
        await group();
        await as(owner, { action: "grant.set", resourceId: c.doc, groupId: await groupId(), role: "viewer" });
        await coOwner();
      },
      body: async (c, me) => ({ groupId: await groupId(), userId: me.id, enabled: true, pageId: c.doc }),
      noMixed: "the page is only named to have both sides tried; the action takes the group alone",
    },
  ],
  "grant.set": [
    { as: OWNERS, before: coOwner, body: (c) => ({ resourceId: c.doc, userId: viewer.id, role: "editor" }) },
    { name: "a space", as: OWNERS, before: coOwner, body: (c) => ({ resourceId: c.space, userId: guest.id, role: "viewer" }) },
    { name: "for oneself", as: OWNER, body: (c, me) => ({ resourceId: c.doc, userId: me.id, role: "editor" }) },
    { name: "to somebody who is no member", as: NOBODY, refusal: { status: 400, why: "access is for members of the workspace" }, body: (c) => ({ resourceId: c.doc, userId: outsider.id, role: "viewer" }) },
  ],

  "webhook.delete": ownerOnly({ id: HOOK }, hook),
  "plugin.update": [
    ownerOf(() => ({ pluginId: PLUGIN, enabled: false }), plugin),
    {
      name: "with a database it may read",
      as: OWNERS,
      before: async () => {
        await plugin();
        await coOwner();
      },
      body: (c) => ({ pluginId: PLUGIN, databases: [c.db] }),
    },
  ],
  "plugin.delete": [ownerOf(() => ({ pluginId: PLUGIN }), plugin), ownerOf(() => ({ pluginId: FLOWLET }), flowlet(), "a Flowlet")],
  "flowlet.activate": [ownerOf(nextVersion, flowlet()), { name: "of one's own", as: EDITORS, before: editorsFlowlet, body: nextVersion }],
  "flowlet.version.delete": [ownerOf(nextVersion, flowlet()), { name: "of one's own", as: EDITORS, before: editorsFlowlet, body: nextVersion }],
  "flowlet.approve": [
    { as: EDITORS, before: flowlet(), body: (c) => ({ pluginId: FLOWLET, hash: ACTIVE, pageId: c.doc }) },
    {
      name: "in a page a guest may edit",
      as: EDITORS,
      before: async () => {
        await flowlet()();
        await run("UPDATE grants SET role='editor' WHERE user_id=?", guest.id);
        await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", workspace, guest.id);
      },
      body: (c) => ({ pluginId: FLOWLET, hash: ACTIVE, pageId: c.shared }),
    },
    { name: "on the start page", as: EDITORS, before: flowlet(), body: () => ({ pluginId: FLOWLET, hash: ACTIVE, ...inWorkspace }) },
  ],
  "admin.flowlet.block": { as: ADMIN, before: flowlet(), body: () => ({ pluginId: FLOWLET, blocked: true }) },
};
