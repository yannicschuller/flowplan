// What a display may show (docs/specs/displays.md §1): content is read with
// the rights of the person who assigned it, checked again on every read,
// and narrower than what that person sees in the app:
//
//   - Pages of end-to-end encrypted spaces, protected pages and journals
//     with a PIN (and what lies below them) never, unlocked or not.
//   - No right that a running call gives them (`apiScope`, as for an API
//     token: modules/workspaces/permissions.ts pageRole).
//   - Content of another page that the assigned page brings along (an
//     embed, a synced block, a database behind a dashboard's tile, a file)
//     only from the same workspace, and from a private space only when the
//     assigned page lies in the same space and is not shared for editing on
//     its own. Whoever edits the assigned page chooses what it embeds; they
//     must not be able to put the private pages of the person who assigned
//     it on a wall.
//   - Records marked "private" never, as on published pages
//     (modules/publishing/publication.ts), nor pages below them; and no property with a
//     read rule (records.ts).
import { all, one } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { inPinJournal } from "@/modules/workspaces/page-locks";
import { isEncryptedPage, PLAINTEXT_REFUSED } from "@/modules/auth/e2ee-server";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { readableFile } from "@/modules/files/file-access";
import type { Identity, Page, Space } from "@/modules/shared/types";
import type { RenderContext } from "../types";

export const DISPLAY_LOCKED = "Ein Journal mit PIN oder eine geschützte Seite lässt sich nicht auf Displays zeigen.";
export const DISPLAY_UNSUITABLE = "Dieser Inhalt lässt sich auf Displays nicht zeigen.";
export const DISPLAY_PERSONAL = "Dieses Dashboard hat keine Kacheln, die sich auf Displays zeigen lassen. Persönliche Kacheln wie „Meine Aufgaben“ bleiben dort leer.";

export type MediaFile = { id: string; page_id: string; name: string; mime: string; size: number; width: number | null; height: number | null; content_key: string | null };
type SpaceRow = Pick<Space, "id" | "visibility" | "parent_id">;

export class Reader {
  // The person who assigned the content, without their session: nothing is
  // unlocked for a display.
  readonly user: Identity;
  private pages = new Map<string, Promise<Page | null>>();
  private sources = new Map<string, Promise<Page | null>>();
  private hidden = new Map<string, Promise<Set<string>>>();
  private files = new Map<string, Promise<MediaFile | null>>();
  private people: Promise<Map<string, string>> | null = null;
  // `host`: the assigned page (or another key of the item without one),
  // which every picture is bound to (media-id.ts).
  constructor(
    readonly ctx: RenderContext,
    public host = "",
  ) {
    this.user = { ...ctx.sharer, apiScope: "read", unlockKey: undefined };
  }

  // The assigned page, or the reason why it may not be shown.
  async require(pageId: string): Promise<Page> {
    const missing = () => new HttpError(404, "Seite nicht gefunden.");
    if (this.user.disabled || !/^[0-9a-f-]{36}$/i.test(String(pageId))) throw missing();
    let page: Page;
    try {
      page = await requirePage(this.user, pageId);
    } catch (error) {
      if (error instanceof HttpError) throw missing();
      throw error;
    }
    if (page.workspace_id !== this.ctx.workspaceId || page.template_draft) throw missing();
    if (await isEncryptedPage(page)) throw new HttpError(409, PLAINTEXT_REFUSED);
    if (await inPinJournal(page)) throw new HttpError(409, DISPLAY_LOCKED);
    return page;
  }
  page(pageId: string): Promise<Page | null> {
    let found = this.pages.get(pageId);
    if (!found) {
      found = this.require(pageId).catch((error) => {
        if (error instanceof HttpError) return null;
        throw error;
      });
      this.pages.set(pageId, found);
    }
    return found;
  }
  // Another page whose content or name `host` brings along (see above).
  async source(pageId: string): Promise<Page | null> {
    let found = this.sources.get(pageId);
    if (!found) this.sources.set(pageId, (found = this.bringAlong(pageId)));
    return found;
  }
  private async bringAlong(pageId: string): Promise<Page | null> {
    const page = await this.page(pageId);
    if (!page || page.id === this.host) return page;
    const above = await this.above(page);
    for (const p of above) if (p.parent_row_id && (await one<{ access: string }>("SELECT access FROM rows WHERE id=?", p.parent_row_id))?.access === "private") return null;
    if (!(await this.privateSpace(page.space_id))) return page;
    const host = this.host ? await this.page(this.host) : null;
    if (page.space_id !== host?.space_id) return null;
    return above.some((p) => p.id === host!.id) || !(await this.editedByOthers(host!)) ? page : null;
  }
  // The page and those above it.
  private async above(page: Page): Promise<Page[]> {
    const found = [page];
    for (let id = page.parent_id; id && found.length < 50; ) {
      const next: Page | undefined = await one<Page>("SELECT * FROM pages WHERE id=?", id);
      if (!next || found.some((p) => p.id === next.id)) break;
      found.push(next);
      id = next.parent_id;
    }
    return found;
  }
  // Shared for editing by itself (people, groups, a link): those who edit it
  // do not see the rest of its space.
  private async editedByOthers(host: Page) {
    for (const { id } of await this.above(host))
      if (
        (await one("SELECT 1 FROM grants WHERE resource_kind='page' AND resource_id=? AND role<>'viewer'", id)) ||
        (await one("SELECT 1 FROM share_links WHERE root_id=? AND role='editor'", id))
      )
        return true;
    return false;
  }
  private async privateSpace(spaceId: string | null) {
    // A sub-space without access of its own follows the one it sits in.
    for (let id: string | null | undefined = spaceId, depth = 0; id; depth++) {
      const space: SpaceRow | undefined = await one<SpaceRow>("SELECT id,visibility,parent_id FROM spaces WHERE id=?", id);
      if (!space || space.visibility === "private" || depth > 20) return true;
      id = space.parent_id;
    }
    return false;
  }

  // A file shown on page `source`: of a page the display may bring along,
  // or used there from the media library (modules/files/file-links.ts).
  file(fileId: string, source: string): Promise<MediaFile | null> {
    const key = `${fileId} ${source}`;
    let found = this.files.get(key);
    if (!found) this.files.set(key, (found = this.lookUpFile(fileId, source)));
    return found;
  }
  private async lookUpFile(fileId: string, source: string): Promise<MediaFile | null> {
    if (!/^[0-9a-f-]{36}$/i.test(fileId)) return null;
    const file = await one<MediaFile & { deleted_at: string | null }>("SELECT id,page_id,name,mime,size,width,height,content_key,deleted_at FROM files WHERE id=?", fileId);
    if (!file?.page_id || file.deleted_at) return null;
    const owner = await this.source(file.page_id);
    if (owner) {
      if (!this.hidden.has(owner.id)) this.hidden.set(owner.id, hiddenFileIds(this.user, owner));
      if (!(await this.hidden.get(owner.id)!).has(file.id)) return file;
    }
    if (!source || !(await this.source(source)) || !(await one("SELECT 1 FROM file_links WHERE file_id=? AND page_id=?", file.id, source))) return null;
    try {
      return (await readableFile(this.user, file.id)) && file;
    } catch {
      return null;
    }
  }

  // The names of the workspace's members, by id.
  members(): Promise<Map<string, string>> {
    return (this.people ??= all<{ id: string; name: string }>("SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=?", this.ctx.workspaceId).then(
      (rows) => new Map(rows.map((row) => [row.id, row.name])),
    ));
  }
}
