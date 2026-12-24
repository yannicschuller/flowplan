// What systems and programs put beside the files for themselves (#1663):
// Finder's "._Report.pdf" and ".DS_Store", "Thumbs.db" and "desktop.ini" of
// Windows, Office's "~$Report.docx", LibreOffice's ".~lock.Report.odt#",
// vim's ".notes.swp". Refusing them makes Finder stop a copy half way, storing
// them fills folders with things nobody meant to put there. So they are taken
// and given back – to the same person, for a day, up to a size – and are never
// a file of the folder: not listed, not in the app, not counted.
import { all, one, run, transaction } from "@/modules/platform/db";
import { isSystemFile, isSystemFolder } from "@/modules/folders/folder-paths";

export const SCRATCH_FILE_MAX = 4 * 1024 * 1024;
const SCRATCH_TOTAL_MAX = 32 * 1024 * 1024;
const KEEP_MS = 86_400_000;

export const isScratchName = (name: string) => isSystemFile(name) || isSystemFolder(name) || /^(?:~\$.|\.~lock\..*#$|\..*\.sw[a-z]$)/i.test(name);

export type Scratch = { path: string; size: number; folder: boolean; updated_at: number };
const present = (r: { path: string; size: number; folder: number; updated_at: number }): Scratch => ({ path: r.path, size: Number(r.size), folder: !!r.folder, updated_at: Number(r.updated_at) });
export async function scratchAt(userId: string, path: string, now = Date.now()): Promise<Scratch | null> {
  const row = await one<{ path: string; size: number; folder: number; updated_at: number }>("SELECT path,size,CASE WHEN data IS NULL THEN 1 ELSE 0 END folder,updated_at FROM webdav_scratch WHERE user_id=? AND path=? AND updated_at>?", userId, path, now - KEEP_MS);
  return row ? present(row) : null;
}
export const scratchData = async (userId: string, path: string) => {
  const row = await one<{ data: Uint8Array | null }>("SELECT data FROM webdav_scratch WHERE user_id=? AND path=?", userId, path);
  return row?.data ? Buffer.from(row.data) : null;
};
// data null: a folder of that kind.
export async function putScratch(userId: string, path: string, data: Buffer | null, now = Date.now()) {
  await transaction(async () => {
    await run(
      "INSERT INTO webdav_scratch(user_id,path,size,data,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,path) DO UPDATE SET size=excluded.size,data=excluded.data,updated_at=excluded.updated_at",
      userId,
      path,
      data?.length ?? 0,
      data,
      now,
    );
    // The oldest make room.
    let total = Number((await one<{ n: number | null }>("SELECT SUM(size) n FROM webdav_scratch WHERE user_id=?", userId))?.n || 0);
    if (total <= SCRATCH_TOTAL_MAX) return;
    for (const old of await all<{ path: string; size: number }>("SELECT path,size FROM webdav_scratch WHERE user_id=? AND path<>? ORDER BY updated_at", userId, path)) {
      if (total <= SCRATCH_TOTAL_MAX) break;
      await run("DELETE FROM webdav_scratch WHERE user_id=? AND path=?", userId, old.path);
      total -= Number(old.size);
    }
  });
}
const below = (path: string) => `${path.replace(/[\\%_]/g, "\\$&")}/%`;
export const dropScratch = (userId: string, path: string) => run("DELETE FROM webdav_scratch WHERE user_id=? AND (path=? OR path LIKE ? ESCAPE '\\')", userId, path, below(path));
export const scratchBelow = async (userId: string, path: string) =>
  (await all<{ path: string; size: number; folder: number; updated_at: number }>("SELECT path,size,CASE WHEN data IS NULL THEN 1 ELSE 0 END folder,updated_at FROM webdav_scratch WHERE user_id=? AND path LIKE ? ESCAPE '\\' ORDER BY path", userId, below(path)))
    .map(present)
    .filter((s) => !s.path.slice(path.length + 1).includes("/"));
