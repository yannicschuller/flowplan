// Folders in the browser (#1658, modules/folders/ui/folder-view.tsx): the events
// between a folder's view, the sidebar's tree and the workspace's upload
// queue, what a dragged file carries, and how the view is shown (kept on
// this device). Free of React and the DOM apart from `window` events.
import { z } from "zod";
import type { Dropped } from "@/modules/files/dropped-files";
import type { MoveCheck } from "./folders";
import type { MoveTarget } from "@/modules/database-model/move-targets";

// Files on their way into a folder – from its view, in the main frame or the
// split view: the workspace uploads them with its queue
// (modules/files/ui/file-page-uploads.tsx).
export const FOLDER_UPLOAD_EVENT = "flowplan:folder-upload";
// An upload, a move or a ZIP of an encrypted folder began (modules/encrypted-folders/ui/encrypted-files.ts).
export const SECRET_TRANSFER_EVENT = "flowplan:secret-transfer";
// `tree`: whole folders (#1660, modules/folders/ui/folder-tree-uploads.tsx), dropped
// or chosen in the browser's folder picker.
export type TreeSource = { dropped: Dropped } | { picked: File[] };
export type FolderUpload = { folderId: string; spaceId: string; files: File[]; tree?: TreeSource };
export const uploadToFolder = (detail: FolderUpload) => window.dispatchEvent(new CustomEvent<FolderUpload>(FOLDER_UPLOAD_EVENT, { detail }));

// The content of these folders changed in this window (an upload, a move):
// their views load again, without waiting for the live signal.
export const FOLDER_CHANGED_EVENT = "flowplan:folder-changed";
export const folderChanged = (...ids: string[]) => window.dispatchEvent(new CustomEvent<string[]>(FOLDER_CHANGED_EVENT, { detail: ids }));

// Files dragged out of a folder's view, onto a folder in it or in the tree.
export const FOLDER_FILES_TYPE = "application/x-flowplan-files";
export type DraggedFiles = { fromId: string; files: { id: string; name: string }[] };
const dragged = z.object({ fromId: z.string(), files: z.array(z.unknown()) });
const draggedFile = z.object({ id: z.string(), name: z.string().catch("") });
export function draggedFiles(raw: string): DraggedFiles | null {
  try {
    const value = dragged.safeParse(JSON.parse(raw)).data;
    const files = value?.files.flatMap((f) => draggedFile.safeParse(f).data ?? []) ?? [];
    return value && files.length ? { fromId: value.fromId, files } : null;
  } catch {
    return null;
  }
}

// Whether a move changes something the person should hear about first: who
// may open the files, or pages that show them. A new number in a name alone
// does not ask.
export const moveNeedsAsking = (check: MoveCheck) =>
  check.public || check.gain !== 0 || check.lose !== 0 || check.keeps.length + check.keepsHidden + check.loses.length + check.losesHidden > 0;

export type FolderLook = { view: "list" | "tiles"; sort: "name" | "date" | "size" | "kind" | "person"; dir: "asc" | "desc" };
export const FOLDER_LOOK_KEY = "flowplan.folder-look";
export const DEFAULT_LOOK: FolderLook = { view: "list", sort: "name", dir: "asc" };
const savedLook = z.object({
  view: z.enum(["list", "tiles"]).catch(DEFAULT_LOOK.view),
  sort: z.enum(["name", "date", "size", "kind", "person"]).catch(DEFAULT_LOOK.sort),
  dir: z.enum(["asc", "desc"]).catch(DEFAULT_LOOK.dir),
});
export function parseFolderLook(raw: string | null | undefined): FolderLook {
  try {
    return savedLook.safeParse(JSON.parse(raw || "{}")).data ?? DEFAULT_LOOK;
  } catch {
    return DEFAULT_LOOK;
  }
}

// The files a click with Shift (or Shift+Space) selects: from the one chosen
// last to this one, in the order shown.
export function selectRange(ids: readonly string[], selected: ReadonlySet<string>, last: string | null, to: string): Set<string> {
  const from = last ? ids.indexOf(last) : -1,
    end = ids.indexOf(to);
  if (from < 0 || end < 0) return new Set([...selected, to]);
  return new Set([...selected, ...ids.slice(Math.min(from, end), Math.max(from, end) + 1)]);
}

// The folders with the spaces and pages above them (for orientation, not
// chosen); `fromId`: where the files are now.
export function folderTargets(options: readonly MoveTarget[], fromId: string | null): MoveTarget[] {
  const keep: MoveTarget[] = [];
  let level = -1;
  for (let i = options.length - 1; i >= 0; i--) {
    const option = options[i];
    const folder = option.kind === "folder";
    // Above something kept: the next option with a lower level.
    if (!folder && option.level >= level) continue;
    keep.unshift(folder && option.value !== `page:${fromId}` ? option : { ...option, disabled: true });
    level = option.level;
  }
  return keep;
}

// "Ordner hochladen …" only where the browser can pick folders and there
// are any to pick: not on phones, whose browsers say they can.
export const canPickFolders = () =>
  typeof document !== "undefined" && "webkitdirectory" in document.createElement("input") && window.matchMedia("(pointer: fine)").matches;

// The address of a folder as a ZIP (modules/folders/folder-zip.ts), or of files chosen
// in it. The first 13 characters of an id are enough there.
export const folderZipUrl = (folderId: string, fileIds: readonly string[] = []) =>
  `/api/pages/${folderId}/zip${fileIds.length ? `?ids=${fileIds.map((id) => id.slice(0, 13)).join(",")}` : ""}`;

// Files on their way where one side is encrypted (#1662): what the dialog that
// asks for the target hands to modules/encrypted-folders/ui/encrypted-files.ts.
export type Place = { folderId: string | null; spaceId: string; encrypted: boolean };
export type Transfer = { mode: "move" | "copy"; files: readonly { id: string; name: string }[]; from: Place; to: Place & { folderId: string }; title: string; purge?: boolean };
