// What an upload through MCP shares (lib/mcp-files.ts, #924, and
// lib/mcp-upload-links.ts, #1751): the page a file may go to and the answer.
import { appUrl, HttpError } from "./auth";
import { requirePlaintext } from "./e2ee-server";
import { requireUnlocked } from "./journal-extras";
import { uploadedFileBlock } from "./file-blocks";
import { formatAttributes } from "./markdown-directives";
import { markdownLink, markdownText } from "./markdown";
import { requirePage } from "./permissions";
import type { Identity } from "./types";

// The page a file is for, also through a link (lib/mcp-upload-links.ts).
export async function uploadPage(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  await requirePlaintext(page);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  return page;
}

// What upload_file answers, for a file through a link too.
export type Stored = { id: string; url: string; name: string; mime: string; page?: { id: string; title: string } };
export function uploadAnswer(stored: Stored, { claimed, size, pageId, alt: given }: { claimed: string; size: number; pageId?: string; alt?: string }) {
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
    pageId: stored.page?.id ?? pageId,
    markdown: picture
      ? `![${markdownText(alt)}](${stored.url})`
      : uploadedFileBlock({ url: stored.url, name: stored.name, type: stored.mime }).type === "media"
        ? `::file[${markdownText(stored.name)}]${formatAttributes({ id: stored.id })}`
        : markdownLink(stored.name, stored.url),
    ...(stored.page ? { page: { id: stored.page.id, title: stored.page.title, url: `${base}/#page=${stored.page.id}` } } : {}),
    // The type was not kept (SVG, HTML, or not what the content is).
    ...(stored.mime === "application/octet-stream" && claimed !== stored.mime
      ? { note: "Stored as a plain download: its type is not shown in the browser (SVG, HTML and other types that could run code) or did not match the content." }
      : {}),
  };
}
