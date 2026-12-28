import type { Page } from "./types";

// "Auch in Unterordnern" (#1899, the folder's menu below "Volle Breite"):
// pages.full_width_below on a folder shows it and every folder below it at
// full width, at every level, also folders created or moved in later –
// nothing is written to the subfolders. The chain goes through folders
// only: documents and databases in the tree keep their own width, and so
// does a folder below one of them.
type FolderPage = Pick<Page, "id" | "parent_id" | "kind"> & Pick<Partial<Page>, "full_width_below">;

// The folders that take full width from a folder above them.
export function foldersWideFromAbove(pages: readonly FolderPage[]): ReadonlySet<string> {
  const wide = new Set<string>();
  if (!pages.some((p) => p.kind === "folder" && p.full_width_below)) return wide;
  const folders = new Map(pages.filter((p) => p.kind === "folder").map((p) => [p.id, p]));
  for (const folder of folders.values()) {
    const seen = new Set([folder.id]);
    for (let above = folders.get(folder.parent_id || ""); above && !seen.has(above.id); above = folders.get(above.parent_id || "")) {
      seen.add(above.id);
      if (above.full_width_below || wide.has(above.id)) {
        wide.add(folder.id);
        break;
      }
    }
  }
  return wide;
}

// The two switches depend on each other: with the subfolders the folder
// itself is wide, and a narrow folder does not widen what is below it.
export function folderWidthPatch<T extends { full_width?: boolean; full_width_below?: boolean }>(patch: T): T {
  if (patch.full_width_below) return { ...patch, full_width: true };
  if (patch.full_width === false) return { ...patch, full_width_below: false };
  return patch;
}
