// Rights matrix: spaces, publishing them, protected pages, sample space.
import type { Area, Case } from "./matrix";
import { EDITORS, EVERYONE } from "./matrix";
import { ADMIN, coOwner, inWorkspace, NOBODY, OWNER, OWNERS, signedIn, TEAM, withEnv, withSettings } from "./access-common";
import { as, editor, extend, hidden, open, owner, workspace, type Content } from "./world";
import type { Space } from "../../lib/types";
const { id, nowText, one, run } = await import("../../lib/db");

// A sub-space of each side, made by the owner.
await extend(async (side) => ({
  sub: (await as(owner, { action: "space.create", ...inWorkspace, name: `${side.word} sub-space`, parentId: side.space })).id,
}));
const row = async (spaceId: string) => (await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId))!;

// Managing a space: its owner, the owner of a space above and the owners of
// the workspace. They rename, move and delete also what they cannot open
// (docs/content/docs/en/workspaces-and-permissions.md), so a second owner is
// allowed with private content, too – and must not read a word of it.
const managed = (body: Case["body"], before?: (c: Content) => Promise<unknown>, more: Partial<Case> = {}): Case => ({
  as: OWNERS,
  hidden: OWNERS,
  body,
  before: async (c) => {
    await before?.(c);
    await coOwner();
  },
  ...more,
});
const trashed = async (c: Content) => {
  await run("UPDATE spaces SET deleted_at=? WHERE id=?", nowText(), c.sub);
};
const lifecycle = async (c: Content) => {
  const s = await row(c.sub);
  return { spaceId: s.id, version: s.version, confirmName: s.name };
};
// The editor owns the sub-space without owning the workspace.
const editorsSub = async (c: Content) => void (await run("UPDATE spaces SET owner_id=? WHERE id=?", editor.id, c.sub));
const ownSub = (body: Case["body"], before?: (c: Content) => Promise<unknown>): Case => ({
  name: "a sub-space of one's own",
  as: EDITORS,
  hidden: EDITORS,
  before: async (c) => {
    await before?.(c);
    await editorsSub(c);
  },
  body,
});

const PASSWORD = "a good protection password";
const protectedSpace = async (c: Content) => void (await as(owner, { action: "protection.set", spaceId: c.space, password: PASSWORD }));
const published = async (c: Content) => {
  await withSettings({ customDomains: true });
  await as(owner, { action: "page.publish", pageId: c.doc, enabled: true });
};
const HOST = "docs.example.org";
const sampleOf = (who: typeof owner) => async () => void (await as(who, { action: "sample.create", ...inWorkspace }));

export const accessSpace: Area = {
  "space.create": [
    { as: EDITORS, body: () => ({ ...inWorkspace, name: "Another space" }) },
    { name: "in a space", as: EDITORS, body: (c) => ({ ...inWorkspace, name: "Another sub-space", parentId: c.space }) },
  ],
  "space.update": [
    managed(async (c) => ({ spaceId: c.sub, name: "Renamed" })),
    { name: "without managing it", as: OWNER, body: (c) => ({ spaceId: c.space, name: "Renamed" }) },
    ownSub((c) => ({ spaceId: c.sub, name: "Renamed" })),
    { name: "opening it to the team", as: OWNERS, before: coOwner, body: (c) => ({ spaceId: c.space, name: "Renamed", private: false }) },
  ],
  "space.delete": [managed(lifecycle), { name: "without managing it", as: OWNER, body: lifecycle }, ownSub(lifecycle), managed(async (c) => ({ ...(await lifecycle(c)), pagesTo: "parent" }), undefined, { name: "its pages to the space above", hidden: OWNER })],
  "space.restore": [managed(lifecycle, trashed), { name: "without managing it", as: OWNER, before: trashed, body: lifecycle }, ownSub(lifecycle, trashed)],
  "space.purge": [managed(lifecycle, trashed), { name: "without managing it", as: OWNER, before: trashed, body: lifecycle }, ownSub(lifecycle, trashed)],
  "space.duplicate": { as: OWNERS, before: coOwner, body: async (c) => ({ spaceId: c.space, version: (await row(c.space)).version, name: "Copy", visibility: "private" }) },
  // Moving opens it to other people: only by whoever may see it.
  "space.move": [
    managed((c) => ({ ...inWorkspace, spaceId: c.sub, parentId: null }), undefined, { name: "to the top", hidden: OWNER }),
    { name: "without managing it", as: OWNER, body: (c) => ({ ...inWorkspace, spaceId: c.sub, parentId: null }) },
    { name: "into another space", as: OWNERS, before: coOwner, body: (c) => ({ ...inWorkspace, spaceId: open.sub, parentId: c.space }), noMixed: "one space of the content only" },
  ],
  "space.moveCheck": [
    managed((c) => ({ spaceId: c.sub, parentId: null }), undefined, { name: "to the top", hidden: OWNER }),
    { name: "without managing it", as: OWNER, body: (c) => ({ spaceId: c.sub }) },
  ],
  // Content of the space, not its management: whoever writes there.
  "space.overview": { as: EDITORS, body: (c) => ({ spaceId: c.space, description: "What this is for" }) },
  "space.reorder": {
    as: OWNER,
    body: () => ({ ...inWorkspace, order: [hidden.space, open.space] }),
  },
  "space.reorderChildren": { as: EDITORS, body: (c) => ({ parentId: c.space, order: [c.sub] }) },
  "space.access": managed((c) => ({ spaceId: c.sub })),
  "space.gitExport": {
    // Copies the content out: the space's owner alone, no matter who owns
    // the workspace.
    as: OWNER,
    before: async () => {
      withEnv({ SPACE_GIT_EXPORT: "true" });
      await coOwner();
    },
    body: (c) => ({ spaceId: c.space, enabled: false }),
  },
  // Whoever reads the space sees that it is published; guests read single pages.
  "space.publication": [
    { as: TEAM, body: (c) => ({ spaceId: c.space }) },
    {
      name: "while somebody edits a template there",
      // Open template edits are only their editor's (lib/template-drafts.ts).
      as: TEAM,
      before: async (c) => {
        await run("INSERT INTO pages(id,workspace_id,space_id,title,created_by,template_draft) VALUES(?,?,?,?,?,?)", id(), workspace, c.space, `${hidden.word} template`, owner.id, id());
      },
      body: (c) => ({ spaceId: c.space }),
    },
  ],
  "space.publish": { as: EDITORS, body: (c) => ({ spaceId: c.space, enabled: true, startPageId: c.doc }) },

  "domain.add": { as: EDITORS, before: published, body: (c) => ({ pageId: c.doc, host: HOST }) },
  "domain.remove": {
    as: EDITORS,
    before: async (c) => {
      await published(c);
      await as(owner, { action: "domain.add", pageId: c.doc, host: HOST });
    },
    body: (c) => ({ pageId: c.doc }),
  },

  "protection.status": { as: TEAM, body: (c) => ({ spaceId: c.space }) },
  // Whoever manages the space (docs/content/docs/en/encrypted-spaces.md).
  "protection.set": [
    managed((c) => ({ spaceId: c.space, password: PASSWORD })),
    { name: "without managing it", as: OWNER, body: (c) => ({ spaceId: c.space, password: PASSWORD }) },
    { name: "without the current password", as: NOBODY, before: protectedSpace, body: (c) => ({ spaceId: c.space, password: null }) },
  ],
  "protection.unlock": {
    as: TEAM,
    before: async (c, me) => {
      await protectedSpace(c);
      signedIn(me, { unlockKey: "rights-session" });
    },
    body: (c) => ({ spaceId: c.space, password: PASSWORD }),
  },
  // Ends what one's own session opened, whatever it names.
  "protection.lock": { as: EVERYONE, body: () => ({}) },
  "protection.page": { as: EDITORS, before: protectedSpace, body: (c) => ({ pageId: c.doc, protected: true }) },

  "features.counts": [
    { name: "one's own", as: EVERYONE, body: () => ({ scope: "me" }) },
    { name: "of the workspace", as: OWNER, body: () => ({ scope: "workspace", workspaceId: workspace }) },
    { name: "of the instance", as: ADMIN, body: () => ({ scope: "instance" }) },
  ],
  "sample.create": { as: EDITORS, body: () => inWorkspace },
  "sample.remove": [
    { name: "the owner's", as: OWNER, before: sampleOf(owner), body: () => inWorkspace },
    { name: "the editor's", as: ["editor"], before: sampleOf(editor), body: () => inWorkspace },
  ],
};
