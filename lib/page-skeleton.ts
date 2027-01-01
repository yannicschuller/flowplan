// The placeholder a page opens with (components/page-skeleton.tsx): it has
// the shape of the page that comes – a document's column, a database's
// tabs, toolbar and table, a whiteboard's canvas and tool rail – inside the
// same containers as the loaded page, so the content replaces it in place
// (#1354). The page tree knows a page's kind before its content loads; a
// reload knows only the address, so the shape of every page opened in this
// tab is kept (sessionStorage, like the view shape in components/skeleton.tsx)
// for the placeholder before the first paint (lib/route-pending.ts).
// Free of React and the DOM.
import { ENCRYPTED_TITLE } from "./e2ee";
import { iconPixels } from "./page-appearance";
import { hasChosenIcon, shownPageIcon } from "./page-link-icons";
import type { Page, PageKind } from "./types";
import { titleInField } from "./untitled";

export type PageSkeletonVariant = "document" | "database" | "whiteboard" | "canvas" | "list";
export const PAGE_SKELETON_VARIANTS: readonly PageSkeletonVariant[] = ["document", "database", "whiteboard", "canvas", "list"];

/** The placeholder's shape for a page of this kind (unknown: a document). */
export function pageSkeletonVariant(kind: PageKind | string | null | undefined): PageSkeletonVariant {
  switch (kind) {
    case "database":
      return "database";
    case "whiteboard":
      return "whiteboard";
    // Their own surfaces below the page's head: one calm area.
    case "notebook":
    case "workflow":
    case "dashboard":
      return "canvas";
    // The journal's days.
    case "journal":
    // A folder's files.
    case "folder":
      return "list";
    default:
      return "document";
  }
}

/** Whether the loaded page will show the document editor with block
 *  handles – its head then starts where the text starts (.with-block-room,
 *  components/workspace-app.tsx): an editable, unlocked document. */
export function skeletonBlockRoom(page: { kind?: string | null; locked?: number | boolean | null } | null | undefined, editable: boolean): boolean {
  return editable && pageSkeletonVariant(page?.kind) === "document" && !page?.locked;
}

/** The title and icon the page tree knows of a page that opens: they stand in
 *  its placeholder as they will on the page. None for an untitled page, an
 *  encrypted title that is not open here, and a journal's day (its bar comes
 *  above the title). */
export function knownPageHead(page: Partial<Pick<Page, "kind" | "title" | "icon" | "icon_size" | "journal_date">> | null | undefined) {
  const title = page?.title && page.title !== ENCRYPTED_TITLE && !page.journal_date ? titleInField(page.title) : "";
  if (!page || !title) return null;
  return { title, icon: shownPageIcon(page.icon, page.kind), size: iconPixels[page.icon_size || ""] ?? iconPixels[""], chosen: hasChosenIcon(page.icon, page.kind) };
}
export type KnownPageHead = ReturnType<typeof knownPageHead>;

// The shapes of the pages opened in this tab, for the placeholder of a
// reload (only the shape, no content; bounded).
export const PAGE_SHAPE_KEY = "flowplan:page-shape";
const LIMIT = 200;

type Store = Pick<Storage, "getItem" | "setItem">;
const session = (): Store | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

function read(store: Store | null): Record<string, PageSkeletonVariant> {
  try {
    const value = JSON.parse(store?.getItem(PAGE_SHAPE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** Keeps the shape of a page opened in this tab (the document shape is the
 *  default and is not kept). */
export function rememberPageShape(pageId: string, variant: PageSkeletonVariant, store: Store | null = session()) {
  if (!store || !pageId) return;
  const all = read(store);
  if ((all[pageId] ?? "document") === variant) return;
  if (variant === "document") delete all[pageId];
  else all[pageId] = variant;
  const keys = Object.keys(all);
  if (keys.length > LIMIT) delete all[keys[0]];
  try {
    store.setItem(PAGE_SHAPE_KEY, JSON.stringify(all));
  } catch {}
}

/** The shape kept for a page, or "document". */
export function pageShapeOf(pageId: string | null | undefined, store: Store | null = session()): PageSkeletonVariant {
  const value = pageId ? read(store)[pageId] : undefined;
  return value && PAGE_SKELETON_VARIANTS.includes(value) ? value : "document";
}
