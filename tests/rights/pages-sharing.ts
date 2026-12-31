// Passing pages on: people, links, the web, collecting files; and what a
// workspace's pages have in common: templates, tags, collections, sources.
import { EDITORS, EVERYONE, MEMBERS, type Area, type Case } from "./matrix";
import { templateVersion } from "./pages-content";
import { editor, elsewhere, open, owner, people, workspace, type Content } from "./world";
import type { Identity } from "../../lib/types";
const { id, one, run } = await import("../../lib/db");
const { command } = await import("../../lib/api");

const OWNER = ["owner"] as const;
const READERS = ["owner", "editor", "viewer"] as const;
const FROM = "colleague@example.test";

let made = "";
// A request of the reader to let somebody in, for the owner to decide.
const requested = async (c: Content) => {
  made = id();
  await run("INSERT INTO access_requests(id,workspace_id,page_id,email,requested_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?)", made, workspace, c.doc, FROM, people.viewer.id, Date.now(), Date.now() + 86_400_000);
};
// Templates of the side as if the editor had made them.
const byEditor = (key: string) => async (c: Content) => { await run("UPDATE templates SET created_by=? WHERE id=?", editor.id, c[key]); };
const ofTemplate = async (c: Content, key: string) => ({ workspaceId: workspace, templateId: c[key], version: await templateVersion(c[key]) });
// Their maker keeps managing them (docs: "ihr Ersteller oder ein Eigentümer"),
// also when their space is not theirs to open any more.
const managed = (key: string, more: Record<string, unknown> = {}): Case[] => [
  { name: "the own one", as: EDITORS, hidden: EDITORS, before: byEditor(key), body: async (c) => ({ ...(await ofTemplate(c, key)), ...more }) },
  { name: "somebody else's", as: OWNER, body: async (c) => ({ ...(await ofTemplate(c, key)), ...more }) },
];
const collection = (by: Identity, shared: boolean, deleted = false) => async () => {
  made = id();
  await run("INSERT INTO collections(id,workspace_id,owner_id,name,query,shared,created_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?,1,1,?)", made, workspace, by.id, "Mine", "is:open", shared ? 1 : 0, deleted ? 1 : null);
};
const ofCollection = (more: Record<string, unknown> = {}, deleted = false): Case[] => [
  { name: "the own one", as: MEMBERS, before: async (_, me) => await collection(me, false, deleted)(), body: () => ({ collectionId: made, ...more }) },
  { name: "the editor's, shared", as: EDITORS, before: collection(editor, true, deleted), body: () => ({ collectionId: made, ...more }) },
  { name: "the editor's, not shared", as: ["editor"], before: collection(editor, false, deleted), body: () => ({ collectionId: made, ...more }) },
];

export const sharing: Area = {
  // ---- People ----
  "page.share": { as: OWNER, body: (c) => ({ pageId: c.doc, email: "guest@example.test", role: "viewer" }) },
  "page.shareUpdate": [
    { as: OWNER, body: (c) => ({ pageId: c.shared, userId: people.guest.id, role: "editor" }), noHidden: "Nobody has access to the private page yet: there is nothing to change." },
    { name: "taking the right away", as: OWNER, body: (c) => ({ pageId: c.shared, userId: people.guest.id, role: "remove" }) },
  ],
  "share.request": {
    as: ["editor", "viewer"], body: (c) => ({ pageId: c.doc, email: FROM, message: "Please" }), hidden: [],
    refusal: { status: 409, why: "Who may share does not ask: owners are told to share themselves." },
  },
  "share.request.withdraw": {
    as: ["viewer"], before: requested, body: () => ({ requestId: made }),
    refusal: { status: 409, why: "Answered as a request that is gone, so nobody learns that somebody else asked." },
  },
  "share.request.decide": [
    { name: "approve", as: OWNER, before: requested, body: (c) => ({ pageId: c.doc, email: FROM, decision: "approve" }) },
    { name: "decline", as: OWNER, before: requested, body: (c) => ({ pageId: c.doc, email: FROM, decision: "decline" }) },
  ],

  // ---- Links ----
  "share.create": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, name: "Link", role: "viewer", includeChildren: true }) },
    { name: "the page shared with the guest", as: EDITORS, body: (c) => ({ pageId: c.shared, name: "Link", role: "viewer" }) },
  ],
  "share.revoke": { as: EDITORS, body: (c) => ({ pageId: c.pText, token: c.pLink }) },
  "share.protect": { as: EDITORS, body: (c) => ({ pageId: c.pText, token: c.pLink, password: "a long password" }) },
  "share.role": { as: EDITORS, body: (c) => ({ pageId: c.pText, token: c.pLink, role: "editor" }) },
  "collect.create": { as: EDITORS, body: (c) => ({ pageId: c.folder, title: "Your files" }) },
  "collect.update": { as: EDITORS, body: (c) => ({ pageId: c.folder, id: c.pCollect, title: "Your files" }) },
  "collect.renew": { as: EDITORS, body: (c) => ({ pageId: c.folder, id: c.pCollect }) },
  "collect.delete": { as: EDITORS, body: (c) => ({ pageId: c.folder, id: c.pCollect }) },

  // ---- The web ----
  "page.publish": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, enabled: true, includeChildren: true }) },
    { name: "ending it", as: EDITORS, body: (c) => ({ pageId: c.pPublic, enabled: false }) },
    { name: "the page shared with the guest", as: EDITORS, body: (c) => ({ pageId: c.shared, enabled: true }) },
  ],
  "publication.protect": { as: EDITORS, body: (c) => ({ pageId: c.pPublic, password: "a long password" }) },
  "publication.theme": { as: EDITORS, body: (c) => ({ pageId: c.pPublic, theme: { accent: "#336699" } }) },
  // A published page is everybody's to copy (into a place of their own).
  "publication.copy": [
    { as: EDITORS, body: (c) => ({ token: c.pPublicToken, workspaceId: workspace, spaceId: c.space }), noMixed: "What is published is everybody's to copy: the page is not private any more." },
    { name: "into the own workspace", as: ["outsider"], before: elsewhereSpace, body: () => ({ token: open.pPublicToken, workspaceId: elsewhere, spaceId: made }) },
  ],

  // ---- Templates ----
  "template.save": [
    { as: EDITORS, body: (c) => ({ pageId: c.pText, name: "Template", spaceId: c.space }) },
    { name: "only for oneself", as: EDITORS, body: (c) => ({ pageId: c.pText, name: "Template", private: true }) },
    { name: "for the whole workspace", as: OWNER, body: (c) => ({ pageId: c.pText, name: "Template", spaceId: null }) },
  ],
  "template.apply": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, templateId: c.pTemplate }) },
    { name: "the page shared with the guest", as: EDITORS, body: (c) => ({ pageId: c.shared, templateId: c.pTemplate }) },
  ],
  "template.copy": [
    { as: EDITORS, body: (c) => ({ workspaceId: workspace, templateId: c.pTemplate, spaceId: c.space, name: "Copy" }) },
    { name: "for the whole workspace", as: OWNER, body: (c) => ({ workspaceId: workspace, templateId: c.pTemplate, spaceId: null, name: "Copy" }) },
  ],
  "template.dependencies": { as: EDITORS, body: (c) => ({ workspaceId: workspace, templateId: c.pTemplate, spaceId: c.space }) },
  "template.properties": { as: EDITORS, body: (c) => ({ workspaceId: workspace, templateId: c.pTemplate, spaceId: c.space }) },
  "template.update": managed("pTemplate", { name: "Renamed", visibility: "workspace" }),
  "template.delete": managed("pTemplate"),
  "template.restore": managed("pOldTemplate"),
  "template.purge": managed("pOldTemplate"),
  "template.draft": [
    { name: "the own one", as: EDITORS, before: byEditor("pTemplate"), body: (c) => ({ workspaceId: workspace, templateId: c.pTemplate }) },
    { name: "somebody else's", as: OWNER, body: (c) => ({ workspaceId: workspace, templateId: c.pTemplate }) },
  ],
  "template.draft.discard": {
    name: "the own one", as: OWNER,
    before: async (c) => { made = ((await command(owner, { action: "template.draft", workspaceId: workspace, templateId: c.pTemplate })) as { id: string }).id; },
    body: () => ({ pageId: made }),
  },
  "template.content": [
    { name: "the own one", as: EDITORS, before: byEditor("pTemplate"), body: async (c) => ({ ...(await ofTemplate(c, "pTemplate")), pageId: c.doc }) },
    { name: "somebody else's", as: OWNER, body: async (c) => ({ ...(await ofTemplate(c, "pTemplate")), pageId: c.doc }) },
  ],

  // ---- Tags ----
  "tag.save": [
    { name: "a new one in a space", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, name: "New tag" }) },
    { name: "a new one for all", as: OWNER, body: () => ({ workspaceId: workspace, name: "New tag" }) },
    { name: "renaming", as: OWNER, body: (c) => ({ workspaceId: workspace, tagId: c.pTag, name: "Renamed" }) },
  ],
  "tag.delete": { as: OWNER, body: (c) => ({ workspaceId: workspace, tagId: c.pTag }) },
  "tag.merge": { as: OWNER, body: (c) => ({ workspaceId: workspace, tagId: c.pTag, into: c.pTag2 }) },
  "tag.reorder": { as: OWNER, body: (c) => ({ workspaceId: workspace, order: [c.pTag2, c.pTag] }) },
  "tag.scope": { as: OWNER, body: (c) => ({ workspaceId: workspace, tagId: c.pTag, spaceId: null }) },
  "tag.usage": { as: OWNER, body: (c) => ({ workspaceId: workspace, tagIds: [c.pTag] }) },
  "tag.mergeMany": { as: OWNER, body: (c) => ({ workspaceId: workspace, tagIds: [c.pTag], into: c.pTag2 }) },
  "tag.deleteMany": { as: OWNER, body: (c) => ({ workspaceId: workspace, tagIds: [c.pTag, c.pTag2], used: true }) },
  "tag.scopeMany": { as: OWNER, body: (c) => ({ workspaceId: workspace, tagIds: [c.pTag], spaceId: null }) },
  "meta.usage": { as: OWNER, body: (c) => ({ workspaceId: workspace, kind: "tag", id: c.pTag, spaceId: null }) },

  // ---- Collections (saved searches) ----
  "collection.create": [
    { as: MEMBERS, body: () => ({ workspaceId: workspace, name: "Mine", query: "is:open" }) },
    { name: "shared", as: READERS, body: () => ({ workspaceId: workspace, name: "Ours", query: "is:open", shared: true }) },
  ],
  "collection.update": ofCollection({ name: "Renamed" }),
  "collection.delete": ofCollection(),
  "collection.restore": ofCollection({}, true),
  "collection.duplicate": [
    { name: "the own one", as: MEMBERS, before: async (_, me) => await collection(me, false)(), body: () => ({ collectionId: made }) },
    { name: "a shared one", as: READERS, before: collection(editor, true), body: () => ({ collectionId: made }) },
    { name: "the editor's, not shared", as: ["editor"], before: collection(editor, false), body: () => ({ collectionId: made }) },
  ],
  // Everybody's own order of those they see; the others are left out, and
  // without any the answer is "not found". What it stores is looked at in
  // tests/rights-pages.test.ts.
  "collection.reorder": { as: READERS, before: collection(editor, true), body: () => ({ workspaceId: workspace, order: [made] }) },

  // ---- Sources ----
  "citation.import": { as: EDITORS, body: () => ({ workspaceId: workspace, text: "@book{key1, title={A book}, author={Doe, Jane}, year={2020}}" }) },
  "citation.remove": {
    as: EDITORS, before: async () => { await command(owner, { action: "citation.import", workspaceId: workspace, text: "@book{key1, title={A book}, author={Doe, Jane}, year={2020}}" }); },
    body: () => ({ workspaceId: workspace, key: "key1" }),
  },
};
async function elsewhereSpace() {
  made = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", elsewhere))!.id;
}
