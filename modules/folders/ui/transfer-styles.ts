// The look of the panels of a folder on its way up (folder-tree-upload.tsx) and
// of encrypted files on their way (encrypted-transfers.tsx).
import { cn } from "@/modules/ui/cn";

export const PANEL = cn("file-page-uploads folder-tree-upload display-grid grid-cols-[minmax(0,1fr)] gap-2");
export const HEAD = cn("file-page-uploads-head flex min-h-7 items-center gap-2");
export const STATUS = cn("upload-placeholder-status row-auto m-0 wrap-anywhere");
export const NAME_LIST = cn("mt-2 mb-0 display-grid max-h-40 grid-cols-[minmax(0,1fr)] gap-1 overflow-auto ps-4 text-sm text-secondary-text list-none");
