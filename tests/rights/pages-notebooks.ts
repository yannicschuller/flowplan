// Notebooks: their sheets, contents, stickers and paper templates.
import { z } from "zod";
import { EDITORS, MEMBERS, type Area, type Case } from "./matrix";
import { forGuest, sheets } from "./pages-content";
import { editor, owner, workspace, type Content } from "./world";
import type { Identity } from "../../modules/shared/types";
const { id, run } = await import("../../modules/platform/db");
const { command } = await import("../../modules/api/api");

const READERS = ["owner", "editor", "viewer"] as const;
const stroke = { id: "s1", type: "pen", color: "#000000", width: 2, points: [0, 0, 0.5, 10, 10, 0.5] };
const paper = { style: "lined" };
// Writing: not the guest either, whom the notebook is shared with to read.
const write = (body: Case["body"]): Case => ({ as: EDITORS, before: forGuest("notebook"), body });

let sticker = "";
const ownSticker = async (_: Content, me: Identity) => {
  sticker = id();
  await run("INSERT INTO notebook_stickers(id,workspace_id,user_id,name,mime,data,items,width,height,created_at) VALUES(?,?,?,?,?,NULL,?,10,10,1)", sticker, workspace, me.id, "Mine", "application/x-flowplan-ink", JSON.stringify([stroke]));
};
const strangersSticker = async (c: Content) => { await ownSticker(c, owner); };
let template = "";
const paperTemplate = (by: Identity) => async () => {
  template = id();
  await run("INSERT INTO notebook_templates(id,workspace_id,name,kind,mime,data,width,height,fit,created_by,created_at) VALUES(?,?,?,'image','image/png',?,10,10,'stretch',?,1)", template, workspace, "Paper", Buffer.from("x"), by.id);
};
let trashed: string[] = [];

const deleted = z.object({ trashed: z.array(z.string()) });
export const notebooks: Area = {
  "notebook.paper": write((c) => ({ pageId: c.notebook, paper })),
  "notebook.sheet.add": write((c) => ({ pageId: c.notebook, count: 1, after: c.pSheet })),
  "notebook.sheet.duplicate": write((c) => ({ pageId: c.notebook, sheetId: c.pSheet })),
  "notebook.sheet.delete": write((c) => ({ pageId: c.notebook, sheetId: c.pSheet })),
  "notebook.sheet.move": write(async (c) => ({ pageId: c.notebook, order: (await sheets(c.notebook)).reverse() })),
  "notebook.sheet.paper": write((c) => ({ pageId: c.notebook, sheetIds: [c.pSheet], paper })),
  "notebook.sheet.meta": write((c) => ({ pageId: c.notebook, sheetIds: [c.pSheet], title: "Titled", bookmark: true })),
  "notebook.sheet.links": write((c) => ({ pageId: c.notebook, sheetId: c.pSheet, links: [{ id: "l1", x: 1, y: 1, w: 10, h: 10, target: { kind: "sheet", sheet: c.pSheet2 } }] })),
  "notebook.sheet.tapes": write((c) => ({ pageId: c.notebook, sheetId: c.pSheet, tapes: [] })),
  "notebook.sheets.duplicate": write((c) => ({ pageId: c.notebook, sheetIds: [c.pSheet, c.pSheet2] })),
  "notebook.sheets.delete": write((c) => ({ pageId: c.notebook, sheetIds: [c.pSheet, c.pSheet2] })),
  "notebook.sheets.transfer": [
    { name: "copied", as: EDITORS, body: (c) => ({ mode: "copy", pageId: c.notebook, targetPageId: c.pNotebook2, sheetIds: [c.pSheet] }) },
    { name: "moved", as: EDITORS, body: (c) => ({ mode: "move", pageId: c.notebook, targetPageId: c.pNotebook2, sheetIds: [c.pSheet] }) },
  ],
  "notebook.outline": write((c) => ({ pageId: c.notebook, outline: [{ id: "o1", title: "Chapter", sheet: c.pSheet, level: 0 }] })),
  "notebook.outline.add": write((c) => ({ pageId: c.notebook, sheetId: c.pSheet, title: "Chapter" })),
  "notebook.import": write((c) => ({ pageId: c.notebook, fileId: c.pPdf, pages: [{ width: 100, height: 100 }] })),
  "notebook.attach": write((c) => ({ pageId: c.notebook, fileId: c.pPdf })),
  "notebook.detach": {
    as: EDITORS, before: async (c) => { await command(owner, { action: "notebook.attach", pageId: c.notebook, fileId: c.pPdf }); },
    body: (c) => ({ pageId: c.notebook, fileId: c.pPdf }),
  },
  "notebook.trash.restore": {
    as: EDITORS,
    before: async (c) => { trashed = deleted.parse(await command(owner, { action: "notebook.sheet.delete", pageId: c.notebook, sheetId: c.pSheet })).trashed; },
    body: (c) => ({ pageId: c.notebook, trashIds: trashed }),
  },
  "notebook.pictures": [
    { as: READERS, body: (c) => ({ pageId: c.notebook }) },
    { name: "shared with the guest", as: MEMBERS, before: forGuest("notebook"), body: (c) => ({ pageId: c.notebook }) },
  ],

  // ---- Stickers: everybody's own ----
  "notebook.stickers": [
    { as: READERS, body: (c) => ({ pageId: c.notebook }) },
    { name: "shared with the guest", as: MEMBERS, before: forGuest("notebook"), body: (c) => ({ pageId: c.notebook }) },
  ],
  "notebook.sticker.save": [
    { name: "a picture", as: READERS, body: (c) => ({ pageId: c.notebook, fileId: c.pNotebookImage, name: "Mine" }) },
    { name: "ink, shared with the guest", as: MEMBERS, before: forGuest("notebook"), body: (c) => ({ pageId: c.notebook, items: [stroke], name: "Mine" }) },
    { name: "ink", as: READERS, body: (c) => ({ pageId: c.notebook, items: [stroke], name: "Mine" }) },
  ],
  "notebook.sticker.rename": [
    { name: "the own one", as: MEMBERS, before: ownSticker, body: () => ({ stickerId: sticker, name: "Renamed" }) },
    { name: "somebody else's", as: ["owner"], before: strangersSticker, body: () => ({ stickerId: sticker, name: "Renamed" }) },
  ],
  "notebook.sticker.delete": [
    { name: "the own one", as: MEMBERS, before: ownSticker, body: () => ({ stickerId: sticker }) },
    { name: "somebody else's", as: ["owner"], before: strangersSticker, body: () => ({ stickerId: sticker }) },
  ],
  "notebook.sticker.insert": [
    { name: "the own one", as: EDITORS, before: ownSticker, body: (c) => ({ pageId: c.notebook, stickerId: sticker }) },
    { name: "somebody else's", as: ["owner"], before: strangersSticker, body: (c) => ({ pageId: c.notebook, stickerId: sticker }) },
  ],

  // ---- Paper templates of the workspace: who added it, and owners ----
  "notebook.templates": { as: READERS, before: paperTemplate(owner), body: (c) => ({ pageId: c.notebook }) },
  "notebook.template.update": [
    { name: "the editor's", as: EDITORS, before: paperTemplate(editor), body: () => ({ templateId: template, name: "Renamed" }) },
    { name: "the owner's", as: ["owner"], before: paperTemplate(owner), body: () => ({ templateId: template, name: "Renamed" }) },
  ],
  "notebook.template.delete": [
    { name: "the editor's", as: EDITORS, before: paperTemplate(editor), body: () => ({ templateId: template }) },
    { name: "the owner's", as: ["owner"], before: paperTemplate(owner), body: () => ({ templateId: template }) },
  ],
};
