import { hiddenFieldsFor, stripCells } from "@/modules/record-access/field-access";
import { all, one, sql } from "@/modules/platform/db";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { trashedRole, type Payload } from "./trashed-role";
import { trashedFileIds } from "@/modules/files/file-containers";
import { isCellText } from "@/modules/database-model/empty-value";
import type { Identity, Page, Row } from "@/modules/shared/types";

type FilePage = Pick<Page, "id" | "kind" | "workspace_id"> & Partial<Page>;

function permissionPage(page: FilePage): Page {
  return {
    space_id: "",
    parent_id: null,
    created_by: "",
    locked: 1,
    public_token: null,
    deleted_at: null,
    title: "",
    icon: "",
    cover: "",
    position: 0,
    updated_at: "",
    full_width: 0,
    font: "",
    ...page,
  };
}

// Files of a page hidden from the person: in the file list, downloads,
// search, the media library, copies and backups.
// - Files in the trash (#164, modules/files/file-trash.ts), for everyone.
// - Files of a database belong to the page, not to a record. Those used only
//   by records hidden from the person (private records) stay hidden with them.
//   So do those of a hidden record that also appear in a visible one, unless
//   the visible use is evidently not about the hidden record (see
//   hiddenRowFileIds).
export async function hiddenFileIds(user: Identity, page: FilePage): Promise<Set<string>> {
  const trashed = await trashedFileIds(page.id);
  if (page.kind !== "database") return trashed;
  const rowHidden = await hiddenRowFileIds(user, page);
  for (const id of trashed) rowHidden.add(id);
  return rowHidden;
}
// Files of a page in the trash: trashedFileIds, in modules/files/file-containers.ts.

// Who a hidden use of a file belongs to: the people who created the record
// or hold a grant on it (users, groups); `always` for uses whose owners are
// not told apart (properties hidden from the person).
type HiddenUse = { users: Set<string>; groups: Set<string>; always: boolean };
const ids = (text: string) => [...text.matchAll(/\/api\/files\/([\w-]+)/g)].map((m) => m[1]);

// Only the files of records hidden from the person (trashed files not included).
//
// A reference in a visible record does not by itself open a file a hidden
// record uses: whoever may edit a visible record could write
// `/api/files/<id>` of a private record's file into it and then download
// the file. Copies of records get files of their own (modules/databases/row-transfer.ts),
// so the same file in a hidden and a visible record means a reference was
// written by hand or came from a record template. Such a file stays hidden
// when it was uploaded for the hidden record – by whoever created it or
// holds a grant on it, or by nobody known (form and shared uploads) – and is
// shown when the person uploaded it themselves, when it was uploaded by
// someone else unrelated to the hidden record (a file of a visible record
// that somebody also used in their private one), or when its uploader put
// it into a record template of the database.
export async function hiddenRowFileIds(user: Identity, page: FilePage): Promise<Set<string>> {
  if (page.kind !== "database") return new Set();
  const database = permissionPage(page);
  const hidden = await hiddenRowIds(user, database);
  const inHidden = new Map<string, HiddenUse>(),
    inVisible = new Set<string>();
  const use = (file: string) => {
    let entry = inHidden.get(file);
    if (!entry) inHidden.set(file, (entry = { users: new Set(), groups: new Set(), always: false }));
    return entry;
  };
  // Kept audio of a meeting in a record (modules/meetings/meetings.ts keepOrDropAudio) is
  // a file of the database referenced only from meetings.audio: it belongs to
  // the record and is hidden with it (#476).
  const meetingFiles = new Map<string, string>();
  for (const m of await all<{ row_id: string; audio: string }>(
    "SELECT row_id,audio FROM meetings WHERE page_id=? AND row_id IS NOT NULL AND audio<>'[]'",
    page.id,
  )) {
    let audio: { fileId?: unknown }[];
    try {
      audio = JSON.parse(m.audio);
    } catch {
      continue;
    }
    const refs = (Array.isArray(audio) ? audio : [])
      .map((a) => (isCellText(a?.fileId) ? ` /api/files/${a.fileId}` : ""))
      .join("");
    if (refs) meetingFiles.set(m.row_id, `${meetingFiles.get(m.row_id) || ""}${refs}`);
  }
  // Records in the trash keep their permissions too.
  for (const trashed of await all<{ id: string; payload: string }>(
    "SELECT id,payload FROM row_trash WHERE page_id=? AND (payload LIKE '%/api/files/%' OR id IN (SELECT row_id FROM meetings WHERE page_id=? AND audio<>'[]'))",
    page.id,
    page.id,
  )) {
    const payload: Payload = JSON.parse(trashed.payload);
    if (await trashedRole(user, database, payload)) continue;
    for (const id of ids(`${trashed.payload} ${meetingFiles.get(trashed.id) || ""}`)) {
      const entry = use(id);
      if (payload.row?.created_by) entry.users.add(String(payload.row.created_by));
      for (const grant of payload.grants || []) {
        if (grant.user_id) entry.users.add(grant.user_id);
        if (grant.group_id) entry.groups.add(grant.group_id);
      }
    }
  }
  // Files in properties hidden from this person (modules/record-access/field-access.ts).
  const hiddenFields = await hiddenFieldsFor(user, database);
  if (!hidden.size && !inHidden.size && !hiddenFields.size) return new Set();
  const hiddenRowsOf = new Map<string, string[]>();
  // Attachments of a record's comments and text comments (#450) belong to
  // the record: hidden with it.
  const commentFiles = new Map(meetingFiles);
  for (const c of await all<{ row_id: string; t: string }>(
    `SELECT c.row_id,c.rich_body t FROM comments c WHERE c.page_id=? AND c.row_id IS NOT NULL AND c.rich_body LIKE '%/api/files/%'
     UNION ALL SELECT h.row_id,m.rich_body t FROM inline_messages m JOIN inline_threads h ON h.id=m.thread_id WHERE h.page_id=? AND h.row_id IS NOT NULL AND m.rich_body LIKE '%/api/files/%'`,
    page.id,
    page.id,
  ))
    commentFiles.set(c.row_id, `${commentFiles.get(c.row_id) || ""} ${c.t}`);
  for (const row of await all<{ id: string; cells: string; text: string; created_by: string | null }>(
    `SELECT r.id,r.cells,r.created_by,COALESCE(r.icon,'')||' '||COALESCE(r.cover,'')||' '||COALESCE(r.content,'')||' '||COALESCE(d.html,'') text
     FROM rows r LEFT JOIN row_documents d ON d.row_id=r.id WHERE r.page_id=?`,
    page.id,
  )) {
    row.text += commentFiles.get(row.id) || "";
    let cells = row.cells;
    if (hiddenFields.size && cells.includes("/api/files/")) {
      const parsed: Row["cells"] = JSON.parse(cells);
      for (const key of hiddenFields) for (const id of ids(JSON.stringify(parsed[key] ?? ""))) use(id).always = true;
      cells = stripCells(cells, hiddenFields);
    }
    const found = ids(`${cells} ${row.text}`);
    if (!hidden.has(row.id)) {
      for (const id of found) inVisible.add(id);
      continue;
    }
    for (const id of found) {
      const entry = use(id);
      if (row.created_by) entry.users.add(row.created_by);
      hiddenRowsOf.set(id, [...(hiddenRowsOf.get(id) || []), row.id]);
    }
  }
  const result = new Set<string>();
  for (const [id, entry] of inHidden) {
    if (!inVisible.has(id)) result.add(id);
    else if (await uploadedForHidden(user, page.id, id, entry, hiddenRowsOf.get(id) || [])) result.add(id);
  }
  return result;
}

// Whether a file used by hidden records and by visible ones belongs to the
// hidden ones (see above).
async function uploadedForHidden(user: Identity, pageId: string, fileId: string, entry: HiddenUse, hiddenRows: string[]) {
  const file = await one<{ created_by: string | null }>("SELECT created_by FROM files WHERE id=?", fileId);
  const uploader = file?.created_by ?? null;
  if (uploader && uploader === user.id) return false;
  // A file its uploader put into a record template of the database: records
  // made from it carry it, private ones and others alike.
  if (
    uploader &&
    (await one(
      `SELECT 1 FROM row_templates WHERE page_id=? AND created_by=? AND (${sql.instr("cells", "?")}>0 OR ${sql.instr("html", "?")}>0)`,
      pageId,
      uploader,
      `/api/files/${fileId}`,
      `/api/files/${fileId}`,
    ))
  )
    return false;
  if (entry.always || !uploader || entry.users.has(uploader)) return true;
  if (hiddenRows.length) {
    const grants = await all<{ user_id: string | null; group_id: string | null }>(
      `SELECT user_id,group_id FROM row_grants WHERE row_id IN (${hiddenRows.map(() => "?").join(",")})`,
      ...hiddenRows,
    );
    for (const grant of grants) {
      if (grant.user_id) entry.users.add(grant.user_id);
      if (grant.group_id) entry.groups.add(grant.group_id);
    }
    if (entry.users.has(uploader)) return true;
  }
  if (!entry.groups.size) return false;
  const groups = [...entry.groups];
  return !!(await one(
    `SELECT 1 FROM group_members WHERE user_id=? AND group_id IN (${groups.map(() => "?").join(",")})`,
    uploader,
    ...groups,
  ));
}
