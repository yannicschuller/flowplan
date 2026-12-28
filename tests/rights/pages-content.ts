// What the page areas of the rights matrix need besides tests/rights/world.ts,
// once per side, made by the owner. All keys start with "p", so that they
// never meet those of another area.
import { z } from "zod";
import { extend, as, made, dir, guest, open, owner, viewer, version, workspace, type Content } from "./world";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Identity, Row } from "../../modules/shared/types";
import type { JsonMembers } from "../../modules/shared/json-value";
const { all, one, run, id } = await import("../../modules/platform/db");
const { htmlState } = await import("../../modules/document-model/document-server");
const { withCommentDocument } = await import("../../modules/document-model/comment-document");
const { commentAnchor } = await import("../../modules/document-model/comment-positions");
const { commentAnchorSchema } = await import("../../modules/document-model/inline-comment-types");
const { ensureRowDocument } = await import("../../modules/document-model/row-document");
const { database, pageData } = await import("../../modules/api/api");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

// The text of a document, as the editor would have saved it.
export async function write(page: string, html: string) {
  await run("UPDATE documents SET html=?,state=?,generation='1' WHERE page_id=?", html, htmlState(html), page);
}
// A file of a page. `folder`: put into the folder itself.
export async function upload(page: string, name: string, mime: string, data: Buffer | string, by: string = owner.id, folder = false) {
  const fid = id();
  writeFileSync(join(dir, "uploads", fid), data);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by,in_folder) VALUES(?,?,?,?,?,?,?)", fid, page, name, mime, data.length, by, folder ? 1 : 0);
  return fid;
}
// The first word of a document's text, for a text comment.
export const anchor = async (page: string, to = 6) => await withCommentDocument(page, null, (b, g) => commentAnchor(b, 1, to, g));
// A text comment by someone, without asking the rights.
export async function thread(page: string, by: Identity, body: string) {
  const threadId = id();
  const messageId = id();
  await run("INSERT INTO inline_threads(id,page_id,row_id,author_id,anchor) VALUES(?,?,NULL,?,?)", threadId, page, by.id, JSON.stringify(commentAnchorSchema.parse(await anchor(page))));
  await run("INSERT INTO inline_messages(id,thread_id,author_id,author_name,body) VALUES(?,?,?,?,?)", messageId, threadId, by.id, by.name, body);
  return { threadId, messageId };
}
export async function comment(page: string, by: Identity, body: string, row: string | null = null) {
  const cid = id();
  await run("INSERT INTO comments(id,page_id,row_id,author_id,body) VALUES(?,?,?,?,?)", cid, page, row, by.id, body);
  return cid;
}
// Shares a page of the open space with the guest, to read.
export const forGuest = (key: string) => async (c: Content) => {
  if (c.space === open.space)
    await run("INSERT INTO grants(resource_id,resource_kind,workspace_id,user_id,role) VALUES(?,?,?,?,?)", c[key], "page", workspace, guest.id, "viewer");
};
export const sheets = async (page: string) =>
  (await all<{ id: string }>("SELECT id FROM notebook_sheets WHERE page_id=? ORDER BY position", page)).map((s) => s.id);

export const BLOCK = "pBlock1";
const shared = z.object({ token: z.string() });

await extend(async (side: Content) => {
  const { space, word } = side;
  const page = async (title: string, kind = "document", more: JsonMembers = {}) =>
    await made(owner, { action: "page.create", workspaceId: workspace, spaceId: space, title: `${word} ${title}`, kind, ...more });
  const pText = await page("text");
  await write(pText, `<p data-block-id="${BLOCK}">${word} words of a text</p><p>${word} second</p>`);
  await as(owner, { action: "page.snapshot", pageId: pText });
  const pTextSnapshot = (await one<{ id: string }>("SELECT id FROM snapshots WHERE page_id=? ORDER BY seq DESC", pText))!.id;
  await write(side.shared, `<p data-block-id="${BLOCK}">${word} words for the guest</p>`);
  const pImage = await upload(pText, `${word} picture.png`, "image/png", PNG);
  // Twice the same file in one text.
  const pSame = await upload(pText, `${word} same.txt`, "text/plain", `${word} twice`);
  const pSame2 = await upload(pText, `${word} same.txt`, "text/plain", `${word} twice`);
  await ensureRowDocument((await one<Row>("SELECT * FROM rows WHERE id=?", side.row))!);
  const pTasks = await page("tasks");
  await write(pTasks, `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${word} task</p></li></ul>`);
  // A database to put things into, besides the world's.
  const pTarget = await page("second database", "database");
  const pHost = await page("with a linked database");
  const pEmbed = id();
  await write(pHost, `<div data-linked-database="${pEmbed}" data-linked-source="${side.db}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify((await database(side.db)).views))}">Linked</div>`);

  // Opened once, so that they have their stored state.
  await pageData(owner, side.board);

  const pFolder = await page("second folder", "folder");
  const pInFolder = await upload(side.folder, `${word} placed.txt`, "text/plain", `${word} placed`, owner.id, true);
  const pInFolder2 = await upload(side.folder, `${word} placed twin.txt`, "text/plain", `${word} placed`, owner.id, true);
  const pTrashedFile = await upload(side.folder, `${word} thrown away.txt`, "text/plain", `${word} gone`, owner.id, true);
  await as(owner, { action: "file.delete", fileIds: [pTrashedFile] });

  const pTrashed = await page("thrown away");
  await as(owner, { action: "page.delete", pageId: pTrashed });
  const pArchived = await page("archived");
  await as(owner, { action: "page.archive", pageId: pArchived });

  const pPublic = await page("published");
  await write(pPublic, `<p>${word} for everyone</p>`);
  await as(owner, { action: "page.publish", pageId: pPublic, enabled: true, allowCopy: true });
  const pPublicToken = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", pPublic))!.public_token;
  const { token: pLink } = shared.parse(await as(owner, { action: "share.create", pageId: pText, name: `${word} link`, role: "viewer" }));
  const pCollect = await made(owner, { action: "collect.create", pageId: side.folder, title: `${word} collecting` });

  await as(owner, { action: "template.save", pageId: pText, name: `${word} template`, spaceId: space });
  await as(owner, { action: "template.save", pageId: pText, name: `${word} old template`, spaceId: space });
  const template = async (name: string) => (await one<{ id: string }>("SELECT id FROM templates WHERE workspace_id=? AND name=?", workspace, `${word} ${name}`))!.id;
  const pTemplate = await template("template");
  const pOldTemplate = await template("old template");
  await as(owner, { action: "template.delete", workspaceId: workspace, templateId: pOldTemplate, version: await templateVersion(pOldTemplate) });

  const pTag = await made(owner, { action: "tag.save", workspaceId: workspace, name: `${word} tag`, spaceId: space });
  const pTag2 = await made(owner, { action: "tag.save", workspaceId: workspace, name: `${word} other tag`, spaceId: space });

  const byOwner = await thread(pText, owner, `${word} text comment`);
  const byViewer = await thread(pText, viewer, `${word} reader's text comment`);

  const pNotebook2 = await page("second notebook", "notebook");
  await as(owner, { action: "notebook.sheet.add", pageId: side.notebook, count: 2 });
  const [pSheet, pSheet2] = await sheets(side.notebook);
  const pPdf = await upload(side.notebook, `${word} paper.pdf`, "application/pdf", "%PDF-1.4\n%%EOF");
  const pNotebookImage = await upload(side.notebook, `${word} drawing.png`, "image/png", PNG);
  return {
    pText, pTextSnapshot, pImage, pSame, pSame2, pTasks, pTarget, pHost, pEmbed,
    pFolder, pInFolder, pInFolder2, pTrashedFile, pTrashed, pArchived,
    pPublic, pPublicToken, pLink, pCollect, pTemplate, pOldTemplate, pTag, pTag2,
    pThread: byOwner.threadId, pMessage: byOwner.messageId, pReaderThread: byViewer.threadId, pReaderMessage: byViewer.messageId,
    pNotebook2, pSheet, pSheet2, pPdf, pNotebookImage,
  };
});
// Lists of pages to look through again: worked off by the next request, so
// they would change in the middle of a case. Empty, each case starts clean.
for (const table of ["text_link_dirty", "ai_embed_dirty"]) await run(`DELETE FROM ${table}`);
export async function templateVersion(template: string) {
  return (await one<{ version: number }>("SELECT version FROM templates WHERE id=?", template))!.version;
}
export { version, workspace };
