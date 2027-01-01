// Moves a file, also onto another file system (#161): a backups folder
// mounted from an SMB/NFS share or another volume makes rename() fail with
// EXDEV. Then the file is copied next to its destination first and renamed
// there – so a half-written file never carries the final name – and the
// source is removed afterwards.
import { copyFileSync, renameSync, rmSync } from "node:fs";
import { copyFile } from "node:fs/promises";

export function moveFile(from: string, to: string, rename: (a: string, b: string) => void = renameSync) {
  try {
    rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "EXDEV") throw error;
    const part = `${to}.${process.pid}.part`;
    try {
      copyFileSync(from, part);
      renameSync(part, to);
    } catch (copyError) {
      rmSync(part, { force: true });
      throw copyError;
    }
    rmSync(from, { force: true });
  }
}

// The same for a backup's copy, as large as the database: copied without
// holding up the requests meanwhile. `keep`: the source stays (it goes to
// another target as well), so it is always copied.
export async function storeFile(from: string, to: string, { keep = false, rename = renameSync }: { keep?: boolean; rename?: (a: string, b: string) => void } = {}) {
  if (!keep)
    try {
      return rename(from, to);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "EXDEV") throw error;
    }
  const part = `${to}.${process.pid}.part`;
  try {
    await copyFile(from, part);
    renameSync(part, to);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
  if (!keep) rmSync(from, { force: true });
}
