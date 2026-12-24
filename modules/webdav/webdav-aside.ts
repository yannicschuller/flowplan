// A program saves by moving the file aside and a new one under its name
// (#1663) – Word: "Report.docx" → "~WRL0001.tmp", "~WRD0002.tmp" →
// "Report.docx", then it deletes "~WRL0001.tmp"; editors with a backup do it
// as "notes.txt~". Taken literally, the original with its versions, its
// address and everything that shows it would end in the trash and a stranger
// stand in its place. So a file moved to such a name stays what and where it
// is; only this person's network drive shows it under that name, for a few
// minutes. What then comes under the old name is its new version, and the
// name it was moved to stands for the content before it, until it is deleted.
import { all, one, run, sql } from "@/modules/platform/db";
import { nameKey } from "./webdav-tree";

export const ASIDE_MS = 10 * 60_000;
export const isAsideName = (name: string) => /\.tmp$|[^~]~$/i.test(name);

// version null: nothing new has come under the old name yet.
export type Aside = { file_id: string; name: string; version: number | null };
export const asidesIn = async (userId: string, pageId: string, now = Date.now()): Promise<Aside[]> =>
  (await all<Aside>("SELECT a.file_id,a.name,a.version FROM webdav_aside a JOIN files f ON f.id=a.file_id WHERE a.user_id=? AND a.at>? AND f.page_id=? AND f.in_folder=1 AND f.deleted_at IS NULL", userId, now - ASIDE_MS, pageId)).map((a) => ({
    ...a,
    version: a.version === null ? null : Number(a.version),
  }));
export const asideNamed = (asides: Aside[], name: string) => asides.find((a) => nameKey(a.name) === nameKey(name));
export const setAside = (userId: string, fileId: string, name: string, version: number | null = null, now = Date.now()) =>
  run("INSERT INTO webdav_aside(file_id,user_id,name,version,at) VALUES(?,?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET user_id=excluded.user_id,name=excluded.name,version=excluded.version,at=excluded.at", fileId, userId, name, version, now);
export const endAside = (fileIds: string[]) => run(`DELETE FROM webdav_aside WHERE file_id IN ${sql.jsonValues()}`, JSON.stringify(fileIds));
// The content that was moved aside, while it is kept.
export const asideContent = (fileId: string, version: number) =>
  one<{ content_key: string; mime: string; size: number }>("SELECT content_key,mime,size FROM file_versions WHERE file_id=? AND version=?", fileId, version);
