// What an upload through MCP answers (modules/mcp/mcp-files.ts, #924, and
// modules/mcp/mcp-upload-links.ts, #1751).
import type { acceptUpload } from "@/modules/databases/upload-request";
import { markdownLink, markdownText } from "@/modules/import-export/markdown";
import { appUrl } from "@/modules/platform/app-url";

export type StoredUpload = Awaited<ReturnType<typeof acceptUpload>>;

// What upload_file answers, for a file through a link too.
export function uploadAnswer(stored: StoredUpload, { claimed, size, pageId, alt: given }: { claimed: string; size: number; pageId?: string; alt?: string }) {
  if (stored.mime === null || stored.name === null) throw new TypeError("Missing upload metadata");
  const page = "page" in stored ? stored.page : undefined;
  const picture = stored.mime.startsWith("image/");
  const alt = given || stored.name.replace(/\.[a-z0-9]{1,8}$/i, "");
  const base = appUrl().replace(/\/$/, "");
  return {
    id: stored.id,
    url: stored.url,
    absoluteUrl: `${base}${stored.url}`,
    name: stored.name,
    mime: stored.mime,
    // After the location was removed from a photo.
    size,
    pageId: page?.id ?? pageId,
    markdown: picture ? `![${markdownText(alt)}](${stored.url})` : markdownLink(stored.name, stored.url),
    ...(!!page && { page: { id: page.id, title: page.title, url: `${base}/#page=${page.id}` } }),
    // The type was not kept (SVG, HTML, or not what the content is).
    ...(stored.mime === "application/octet-stream" && claimed !== stored.mime && {
      note: "Stored as a plain download: its type is not shown in the browser (SVG, HTML and other types that could run code) or did not match the content.",
    }),
  };
}
