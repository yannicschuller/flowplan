// The pages a share link or a publication shows, for the ZIP of a shared
// folder (modules/folders/folder-zip.ts) and the question before a move whether
// the target is public (pageIsPublic below).
// publishing shows folders on its pages and sits above them, so folders may not
// import it: modules/api/file-containers-registration.ts registers
// publication.ts publicTree() when it loads (modules/api/api.ts imports it).
// Asking with nothing registered throws (PublicTreeNotRegisteredError, an
// HTTP 500), never says "not public". On globalThis because bundles may hold
// this module more than once.
import { all } from "@/modules/platform/db";
import type { Page } from "@/modules/shared/types";

// Refuses a link that ended, expired or needs its password.
type PublicTree = (token: string) => Promise<{ pages: Page[] }>;
const holder: typeof globalThis & { flowplanPublicTree?: PublicTree } = globalThis;

export function registerPublicTree(tree: PublicTree): void {
  holder.flowplanPublicTree = tree;
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const PUBLIC_TREE_NOT_REGISTERED = "PUBLIC_TREE_NOT_REGISTERED";
export class PublicTreeNotRegisteredError extends Error {
  readonly code = PUBLIC_TREE_NOT_REGISTERED;
  constructor() {
    super('The pages of a share link are not registered: import "@/modules/api/file-containers-registration" (api.ts does) before a shared folder is downloaded or a file is moved into a folder (modules/folders/public-tree.ts).');
    this.name = "PublicTreeNotRegisteredError";
  }
}

export function registeredPublicTree(): PublicTree {
  const tree = holder.flowplanPublicTree;
  if (!tree) throw new PublicTreeNotRegisteredError();
  return tree;
}

// Whether a page can be opened without an account: it, a page above it or
// its space is published, or a link includes it. For the question before a
// move (modules/folders/folders.ts moveCheck).
export async function pageIsPublic(page: Pick<Page, "id" | "space_id">): Promise<boolean> {
  const tokens = await all<{ token: string }>(
    `WITH RECURSIVE up(id) AS (SELECT id FROM pages WHERE id=? UNION SELECT p.parent_id FROM pages p JOIN up u ON p.id=u.id WHERE p.parent_id IS NOT NULL)
     SELECT p.public_token token FROM pages p JOIN up u ON u.id=p.id WHERE p.public_token IS NOT NULL
     UNION SELECT s.token FROM share_links s JOIN up u ON u.id=s.root_id
     UNION SELECT p.public_token token FROM publications b JOIN pages p ON p.id=b.page_id WHERE b.space_id=? AND p.public_token IS NOT NULL`,
    page.id,
    page.space_id,
  );
  // Before the loop: a missing registration is no ended link.
  const publicTree = registeredPublicTree();
  for (const { token } of tokens) {
    try {
      if ((await publicTree(token)).pages.some((p) => p.id === page.id)) return true;
    } catch {
      // Ended or expired: opens nothing.
    }
  }
  return false;
}
