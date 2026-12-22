// STUB: replaced by feat/displays-content. The interface lib/displays calls:
// here a page is checked with the sharer's rights and named, without a body.
import { HttpError } from "../../auth";
import { requirePage } from "../../permissions";
import { isEncryptedPage } from "../../e2ee-server";
import { behindJournalPin } from "../../workflows/runner";
import type { DisplayItemConfig, DisplayItemType, MediaWidth, RenderContext, RenderedContent } from "../types";

export function mediaHosts(_type: DisplayItemType, raw: unknown): string[] {
  const { pageId, imageFileId } = raw as { pageId?: string; imageFileId?: string };
  return pageId ? [pageId] : imageFileId ? [`file:${imageFileId}`] : [];
}
export async function checkContent(type: DisplayItemType, raw: unknown, ctx: RenderContext): Promise<{ title: string }> {
  const config = raw as DisplayItemConfig[DisplayItemType];
  if ("pageId" in config) {
    const page = await requirePage(ctx.sharer, config.pageId);
    if (page.workspace_id !== ctx.workspaceId) throw new HttpError(404, "Seite nicht gefunden.");
    if ((await isEncryptedPage(page)) || (await behindJournalPin(page))) throw new HttpError(409, "Diese Seite lässt sich nicht auf einem Display zeigen.");
    return { title: page.title };
  }
  return { title: "headline" in config ? config.headline : type };
}
export async function renderContent(type: DisplayItemType, raw: unknown, ctx: RenderContext): Promise<RenderedContent | { type: "unavailable" }> {
  try {
    const { title } = await checkContent(type, raw, ctx);
    const config = raw as DisplayItemConfig[DisplayItemType];
    const updated = "pageId" in config ? (await requirePage(ctx.sharer, config.pageId)).updated_at : "";
    return { type, title, rev: Buffer.from(`${title}|${updated}`).toString("base64url").slice(0, 40), updatedAt: 0, body: {} } as unknown as RenderedContent;
  } catch {
    return { type: "unavailable" };
  }
}
export async function renderMedia(_mediaId: string, _width: MediaWidth, _allowed: (host: string) => boolean, _ctx: RenderContext): Promise<{ bytes: Buffer; mime: string; etag: string } | null> {
  return null;
}
