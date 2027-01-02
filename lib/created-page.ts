// A page just made, as the page list shows it until the workspace has been
// loaded again: from what was asked for (page.create). So the page can open
// right away – with its kind's placeholder, its row in the tree and its
// kept copy – instead of waiting for the whole list first.
import type { Page, PageKind } from "./types";

// The icon a new page starts with (lib/seed.ts createPage).
const KIND_ICONS: Partial<Record<PageKind, string>> = { whiteboard: "whiteboard", journal: "journal", dashboard: "dashboard", notebook: "notebook", workflow: "workflow", folder: "folder" };

/** The entry for the answer of a `page.create`; null when it names no page. */
export function createdPage(command: Record<string, unknown>, result: unknown, userId: string, now = Date.now()): Page | null {
  const id = (result as { id?: unknown } | null)?.id;
  if (typeof id !== "string" || !id) return null;
  const kind = (typeof command.kind === "string" ? command.kind : "document") as PageKind;
  const at = new Date(now).toISOString().slice(0, 19).replace("T", " ");
  return {
    id,
    workspace_id: String(command.workspaceId),
    space_id: String(command.spaceId),
    parent_id: typeof command.parentId === "string" ? command.parentId : null,
    title: typeof command.title === "string" ? command.title : "",
    icon: KIND_ICONS[kind] ?? "file",
    cover: "",
    kind,
    // At the end of its siblings, as the server places it.
    position: now,
    deleted_at: null,
    created_by: userId,
    updated_at: at,
    created_at: at,
    locked: 0,
    public_token: null,
    full_width: 0,
    font: "sans",
  };
}

/** The workspace with the page in its list; as it is when it has the page
 *  already or is another workspace by now. */
export function withCreatedPage<B extends { workspace: { id: string }; pages: Page[] }>(boot: B, page: Page): B {
  if (boot.workspace.id !== page.workspace_id || boot.pages.some((p) => p.id === page.id)) return boot;
  return { ...boot, pages: [...boot.pages, page] };
}
