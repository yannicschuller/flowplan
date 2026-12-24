// Who may read an uploaded file (GET /api/files/<id>): whoever may read its
// page, with a journal behind a PIN unlocked, unless only a record hidden
// from them uses it – or whoever may read another page that shows it from
// the media library (#947, lib/file-links.ts). The download and the HTML
// preview (#398) both ask here.
import { one } from "./db";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { hiddenFileIds } from "./row-files";
import { readableThroughLink } from "./file-links";
import type { Identity } from "./types";

export type StoredFile = { id: string; page_id: string; name: string; mime: string; content_key?: string | null };
type FileRow = StoredFile & { deleted_at?: string | null; chat_channel_id?: string | null; created_by?: string | null };

export async function readableFile(user: Identity, fileId: string): Promise<StoredFile> {
  const file = await one<FileRow>("SELECT * FROM files WHERE id=?", fileId);
  if (!file) throw new HttpError(404, "Datei fehlt.");
  // Uploaded into a chat conversation (#951, lib/chat-files.ts): no page,
  // only the conversation's readers (before it is sent: its uploader).
  if (!file.page_id && file.chat_channel_id) {
    if (await (await import("./chat-files")).readableChatFile(user, file)) return file;
    throw new HttpError(404, "Datei fehlt.");
  }
  try {
    const owner = await requirePage(user, file.page_id);
    await requireUnlocked(user, owner);
    // A file used only by a record hidden from this person stays hidden.
    if ((await hiddenFileIds(user, owner)).has(file.id)) throw new HttpError(404, "Datei fehlt.");
    return file;
  } catch (error) {
    // Not through its own page: through a page that shows it, else the
    // same answer as before.
    if (error instanceof HttpError && (await readableThroughLink(user, file))) return file;
    throw error;
  }
}
