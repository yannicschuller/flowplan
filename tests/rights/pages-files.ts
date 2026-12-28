// Files, folders and the media library, the trash, and what is made of them.
import { EDITORS, MEMBERS, type Area, type Case } from "./matrix";
import { workspace } from "./world";
import { forGuest } from "./pages-content";
const { one, id } = await import("../../modules/platform/db");

const READERS = ["owner", "editor", "viewer"] as const;
const text = (name: string): Case => ({
  name, as: EDITORS, body: (c) => ({ fileIds: name === "in a folder" ? [c.pInFolder, c.pInFolder2] : [c.file] }),
});

export const files: Area = {
  "file.delete": [text("of a page"), text("in a folder")],
  "file.restore": { as: EDITORS, body: (c) => ({ fileId: c.pTrashedFile }) },
  "file.purge": { as: EDITORS, body: (c) => ({ fileId: c.pTrashedFile }) },
  "file.rename": [
    { as: EDITORS, body: (c) => ({ fileId: c.file, name: "Renamed.txt" }) },
    { name: "in a folder", as: EDITORS, body: (c) => ({ fileId: c.pInFolder, name: "Renamed.txt" }) },
  ],
  "file.move": { as: EDITORS, body: (c) => ({ fileIds: [c.pInFolder], targetId: c.pFolder }) },
  "file.moveCheck": { as: EDITORS, body: (c) => ({ fileIds: [c.pInFolder], targetId: c.pFolder }) },
  "file.copy": { as: EDITORS, body: (c) => ({ fileIds: [c.pInFolder], targetId: c.pFolder }) },
  "files.deleteUnused": { as: EDITORS, body: () => ({ workspaceId: workspace }) },
  "files.merge": { as: EDITORS, body: (c) => ({ fileIds: [c.pSame, c.pSame2], keepId: c.pSame }) },
  "folder.sameNames": { as: EDITORS, body: (c) => ({ pageId: c.folder, names: ["Shown placed.txt"] }) },
  "folder.checkTree": { as: EDITORS, body: (c) => ({ spaceId: c.space, parentId: c.folder, paths: ["A/B"], files: [{ path: "", name: "Shown placed.txt" }] }) },
  "folder.createTree": { as: EDITORS, body: (c) => ({ spaceId: c.space, parentId: c.folder, paths: ["A/B"] }) },
  "media.use": [
    { as: EDITORS, body: (c) => ({ pageId: c.pText, fileId: c.pInFolder }) },
    { name: "the page shared with the guest", as: EDITORS, body: (c) => ({ pageId: c.shared, fileId: c.pInFolder }) },
  ],
  "media.toRecord": { as: EDITORS, body: (c) => ({ pageId: c.db, fileId: c.pInFolder, fileField: "files" }) },
  "media.toPage": [
    { as: EDITORS, body: (c) => ({ pageId: c.pText, fileId: c.pInFolder }) },
    { name: "a record", as: EDITORS, body: (c) => ({ pageId: c.db, rowId: c.row, fileId: c.pInFolder }) },
  ],
  "trash.empty": [
    { as: EDITORS, body: () => ({ workspaceId: workspace, scope: "workspace" }) },
    { name: "of templates", as: EDITORS, body: () => ({ workspaceId: workspace, scope: "templates" }) },
  ],

  // ---- Whiteboards ----
  "whiteboard.sync": [
    { name: "reading", as: READERS, body: async (c) => ({ pageId: c.board, generation: await generation(c.board), cursor: { x: 1, y: 1 } }) },
    { name: "reading, shared with the guest", as: MEMBERS, before: forGuest("board"), body: async (c) => ({ pageId: c.board, generation: await generation(c.board) }) },
    { name: "drawing", as: EDITORS, before: forGuest("board"), body: async (c) => ({ pageId: c.board, generation: await generation(c.board), update: await drawing() }) },
  ],
  "whiteboard.toRecords": {
    as: EDITORS, body: (c) => ({ pageId: c.board, databaseId: c.db, records: [{ itemId: "a", rowId: id(), text: "Idea" }] }),
  },
};
const Y = await import("yjs");
const generation = async (page: string) => (await one<{ generation: string }>("SELECT generation FROM whiteboards WHERE page_id=?", page))?.generation ?? "1";
const drawing = async () => { const d = new Y.Doc(); d.getMap("x").set("y", 1); return Buffer.from(Y.encodeStateAsUpdate(d)).toString("base64"); };
