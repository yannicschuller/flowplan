// What the media library's duplicate search answers (file-duplicates.ts in
// whiteboards, which reads the files and the boards) and what the browser
// shows (ui/media-duplicates.tsx): types only, so the browser code of `files`
// needs nothing of the server code above it.
import type { MediaItem } from "./media-library";

export type MergeBlocker = {
  // The page (absent when the person may not read it, or for the workspace's settings).
  pageId?: string;
  title?: string;
  reason: "locked" | "read-only" | "unreadable" | "workspace";
};
export type DuplicateGroup = {
  key: string;
  // Oldest first.
  files: MediaItem[];
  // Exact groups only: whether this person may merge it, and what blocks it.
  canMerge?: boolean;
  blockers?: MergeBlocker[];
  // Exact groups only: the files with annotations (ids), and the file that
  // stays by default – the annotated one, else the oldest. With exactly one
  // annotated file only it may stay; the same for a file of a folder.
  annotated?: string[];
  keepId?: string;
  // Two or more files with annotations: never merged. The pages showing
  // them (their own pages and those using them) that this person may read,
  // the others only counted.
  blocked?: "annotations" | "folders";
  annotationPages?: { pageId: string; title: string }[];
  annotationPagesHidden?: number;
};
