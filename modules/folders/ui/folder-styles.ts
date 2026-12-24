// The look of a folder's content (#1658), shared by the folder's page
// (folder-view.tsx) and the same list on a shared or published page
// (public-folder.tsx): one line per file with size, date and person in
// columns, or tiles with the picture above the name. Sized by the folder's
// own width (`folder-narrow`), so it also fits the split view.
import { cn } from "@/modules/ui/cn";
import type { FolderLook } from "@/modules/folders/folder-client";

type View = FolderLook["view"];

export const FOLDER = cn("@container/folder display-grid grid-cols-[minmax(0,1fr)] gap-3 min-w-0 pb-6");
export const TOOLBAR = cn("flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0");
export const TOTAL = cn("m-0 text-sm text-muted-foreground");
// Files from the computer or another folder over it.
export const FOLDER_OVER = cn("outline-2 outline-dashed outline-offset-8 outline-primary rounded-md");
export const ACTIONS = cn("flex flex-wrap items-center gap-1 min-w-0");
export const SEARCH = cn("min-w-0 flex-[1_1_10rem] px-2.5 py-1 text-md folder-narrow:basis-full pointer-coarse:min-h-11");
export const FILTERS = cn("ms-auto flex flex-wrap items-center gap-1 min-w-0 folder-narrow:ms-0");
// A filter reads as text until the mouse or the keyboard is on it.
export const FILTER = cn("w-auto max-w-40 px-2 py-1 border-transparent bg-transparent text-md text-secondary-text hover:bg-hover pointer-coarse:min-h-11");
export const LOOK_BUTTON = cn("inline-flex size-6 items-center justify-center p-0 pointer-coarse:size-11");
export const NOTE = cn("m-0 text-md text-muted-foreground");
export const SELECTION_BAR = cn("position-sticky top-0 z-3 flex flex-wrap items-center gap-1 px-2 py-1 border border-border rounded-control bg-background text-md shadow-raised");

export const folderList = (view: View) =>
  cn("m-0 p-0 list-none", view === "tiles" && "display-grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3 folder-narrow:grid-cols-2");

const ROW = cn(
  "group/entry display-grid grid-cols-[1.5rem_minmax(0,1fr)_auto_auto] items-center gap-2 min-w-0 min-h-10 px-2 border-b border-border pointer-coarse:min-h-11",
  "folder-narrow:grid-cols-[1.5rem_minmax(0,1fr)_auto] folder-narrow:gap-y-0 folder-narrow:px-0 folder-narrow:py-1",
);
const PUBLIC_ROW = cn("grid-cols-[minmax(0,1fr)_auto_auto] folder-narrow:grid-cols-[minmax(0,1fr)_auto]");
const TILE = cn("group/entry relative display-grid grid-cols-[minmax(0,1fr)_auto] content-start items-center gap-x-1 min-w-0 p-1 rounded-control");

export const folderEntry = (view: View, { selected = false, over = false, shared = false } = {}) =>
  cn(
    view === "tiles" ? TILE : ROW,
    view === "list" && shared && PUBLIC_ROW,
    selected ? "bg-blue-light" : "mouse-only:hover:bg-hover",
    over && "outline-2 -outline-offset-2 outline-primary",
  );

// The link of a file or page: a long press opens the file's menu, not the system's.
export const folderLink = (view: View, shared = false) =>
  cn(
    "flex min-w-0 text-foreground no-underline [-webkit-touch-callout:none]",
    view === "tiles" ? "col-span-full flex-col items-stretch gap-1" : "items-center gap-3 min-h-10 pointer-coarse:min-h-11 folder-narrow:row-start-1 folder-narrow:min-h-8",
    view === "list" && (shared ? "col-start-1" : "col-start-2"),
  );

// The row is dragged, never the picture alone.
export const folderPicture = (view: View, selected = false) =>
  cn(
    "inline-flex flex-none items-center justify-center overflow-hidden text-secondary-text [&_img]:size-full [&_img]:object-cover *:pointer-events-none",
    view === "tiles" ? "aspect-4/3 border border-border rounded-md bg-surface" : "size-7 rounded-(--radius-xs)",
    view === "tiles" && selected && "outline-2 outline-primary",
  );

export const folderName = (view: View) => cn("min-w-0 truncate", view === "tiles" ? "text-sm" : "text-md");

// On a narrow folder size and date stand below the name, not below the picture.
const BELOW_NAME = cn("folder-narrow:flex folder-narrow:row-start-2 folder-narrow:ps-10");
export const folderMeta = (view: View, { shared = false, page = false } = {}) =>
  cn(
    "min-w-0 text-sm text-muted-foreground",
    view === "tiles" && "flex gap-2",
    view === "list" && BELOW_NAME,
    view === "list" && (shared ? "folder-narrow:col-start-1" : "folder-narrow:col-start-2"),
    view === "list" && page && "col-start-3 -col-end-1 folder-narrow:col-end-auto",
    view === "list" && !page && "display-grid items-center gap-3 grid-cols-[4.5rem_5.25rem_minmax(0,7.5rem)]",
    view === "list" && shared && "grid-cols-[4.5rem_5.25rem]",
  );
export const META_TEXT = cn("truncate");
export const folderSize = (view: View) => cn(META_TEXT, view === "list" && "text-end folder-narrow:text-start");
export const folderPerson = (view: View) => cn(META_TEXT, view === "tiles" && "hidden");

export const folderMore = (view: View, shared = false) =>
  cn(view === "list" && "folder-narrow:row-start-1 folder-narrow:row-end-3", view === "list" && (shared ? "folder-narrow:col-start-2" : "folder-narrow:col-start-3"));

// With a mouse a row's checkbox and menu wait until the row is under it or has the focus.
const WAITS = cn("mouse-only:opacity-0 mouse-only:group-focus-within/entry:opacity-100 mouse-only:group-hover/entry:opacity-100");
export const folderAction = (view: View, open: boolean) => cn(folderMore(view), !open && WAITS);
// The label is only the checkbox's box; a finger may land beside it.
export const folderSelect = (view: View, selecting: boolean) =>
  cn(
    "m-0 flex-row items-center justify-center pointer-coarse:after:absolute pointer-coarse:after:inset-y-0 pointer-coarse:after:-inset-x-2.5 pointer-coarse:after:content-['']",
    view === "tiles" ? "absolute top-2 start-2 z-1 p-1 border border-border rounded-(--radius-sm) bg-background" : "relative self-stretch folder-narrow:row-start-1 folder-narrow:row-end-3",
    !selecting && WAITS,
  );
