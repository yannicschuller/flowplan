// The world of the rights matrix (tests/rights/matrix.ts): one workspace with
// a person per role and every kind of content twice – once in a space all
// members see (`open`) and once in the owner's private space (`hidden`),
// where every title and text carries the word SECRET.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../../modules/shared/types";
import { commandAnswerSchema, type CommandAnswer } from "../../modules/shared/command-answer";
import type { JsonMembers } from "../../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR ??= mkdtempSync(join(tmpdir(), "flowplan-rights-"));
export const dir = process.env.FLOWPLAN_DATA_DIR;
const { one, run, id } = await import("../../modules/platform/db");
const { createWorkspace } = await import("../../modules/workspaces/seed");
const { command, database } = await import("../../modules/api/api");

export const SECRET = "SECRET";
// owner: owns the workspace. editor, viewer: members with that role. guest:
// a guest with one shared page (`open.shared`, to read). outsider: owns
// another workspace. admin: administers the instance, member of nothing.
export const ROLES = ["owner", "editor", "viewer", "guest", "outsider", "admin"] as const;
export type Who = (typeof ROLES)[number];

async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)", uid, uid, name, `${name}@example.test`, Date.now());
  await run("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,created_at) VALUES(?,?,?,?,1,?)", uid, `${name}@example.test`, "-", isAdmin ? 1 : 0, Date.now());
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}

export const people = {
  owner: await account("owner"),
  editor: await account("editor"),
  viewer: await account("viewer"),
  guest: await account("guest"),
  outsider: await account("outsider"),
  admin: await account("admin", true),
} satisfies Record<Who, Identity>;
export const { owner, editor, viewer, guest, outsider, admin } = people;

export const workspace = await createWorkspace(owner.id, "Workspace");
export const elsewhere = await createWorkspace(outsider.id, "Elsewhere");
await run("INSERT INTO members VALUES(?,?,?)", workspace, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", workspace, viewer.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", workspace, guest.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", workspace, guest.id);

const answer = z.custom<CommandAnswer>((value) => commandAnswerSchema.safeParse(value).success);
export const as = async (user: Identity, body: JsonMembers) => answer.parse(await command(user, body));
const something = z.looseObject({ id: z.string() });
// The id of what an action made.
export const made = async (user: Identity, body: JsonMembers) => something.parse(await as(user, body)).id;
export const version = async (page: string) => (await database(page)).version;

export const rowVersion = async (row: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row))!.version;

// The same content in both spaces. An area adds its own with extend().
async function content(space: string, word: string) {
  const page = async (title: string, kind = "document", more: JsonMembers = {}) =>
    await made(owner, { action: "page.create", workspaceId: workspace, spaceId: space, title: `${word} ${title}`, kind, ...more });
  const doc = await page("document");
  const child = await page("sub-page", "document", { parentId: doc });
  const db = await page("database", "database");
  await as(owner, {
    action: "database.update", pageId: db, version: await version(db), views: (await database(db)).views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Note", type: "text" },
      { id: "state", name: "State", type: "select", options: ["Open", "Done"] },
      { id: "due", name: "Due", type: "date" },
      { id: "files", name: "Files", type: "files" },
    ],
  });
  const row = await made(owner, { action: "row.create", pageId: db, cells: { title: `${word} record`, note: `${word} note`, state: "Open", due: "2027-03-01" } });
  const row2 = await made(owner, { action: "row.create", pageId: db, cells: { title: `${word} second record`, state: "Done" } });
  const board = await page("whiteboard", "whiteboard");
  const notebook = await page("notebook", "notebook");
  const folder = await page("folder", "folder");
  const comment = await made(owner, { action: "comment.create", pageId: doc, body: `${word} comment` });
  const rowComment = await made(owner, { action: "comment.create", pageId: db, rowId: row, body: `${word} record comment` });
  mkdirSync(join(dir, "uploads"), { recursive: true });
  const upload = async (pageId: string, name: string) => {
    const fid = id();
    writeFileSync(join(dir, "uploads", fid), `${word} file content`);
    await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, `${word} ${name}`, "text/plain", 20, owner.id);
    return fid;
  };
  const file = await upload(doc, "attachment.txt");
  const folderFile = await upload(folder, "in-folder.txt");
  await as(owner, { action: "page.snapshot", pageId: doc });
  const snapshot = (await one<{ id: string }>("SELECT id FROM snapshots WHERE page_id=?", doc))!.id;
  return { space, doc, child, db, row, row2, board, notebook, folder, comment, rowComment, file, folderFile, snapshot, word };
}
export type Content = Awaited<ReturnType<typeof content>> & Record<string, string>;

const firstSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? AND visibility='team'", workspace))!.id;
const privateSpace = await made(owner, { action: "space.create", workspaceId: workspace, name: `${SECRET} space`, private: true });
export const open: Content = await content(firstSpace, "Shown");
export const hidden: Content = await content(privateSpace, SECRET);
open.shared = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: firstSpace, title: "Shown to the guest", kind: "document" });
hidden.shared = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: privateSpace, title: `${SECRET} not shared`, kind: "document" });
await run("INSERT INTO grants(resource_id,resource_kind,workspace_id,user_id,role) VALUES(?,?,?,?,?)", open.shared, "page", workspace, guest.id, "viewer");

// More content of an area, made once per side by the owner.
export async function extend(make: (side: Content) => Promise<Record<string, string>>) {
  for (const side of [open, hidden]) Object.assign(side, await make(side));
}
