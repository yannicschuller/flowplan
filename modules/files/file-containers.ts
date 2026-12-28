// The containers a file can sit in that the files module must not know: a
// chat conversation (uploads, who may read, the media library's chat files),
// a database's records (files used only by records hidden from the person),
// a folder (names are unique in it, its content has a "changed" time, #1658)
// and the versions of a file (its content is replaced, #1659), which the upload
// and the rename in databases ask for. chat, databases, file-versions and
// folders are features above files, so
// modules/api/file-containers-registration.ts registers how to ask them when
// it loads; the entries that load it – modules/api/api.ts and through it
// data-steps.ts (every request) and the job worker – find it registered.
// Asking with nothing registered throws (FileContainersNotRegisteredError, an
// HTTP 500), never allows a read or a change or skips a hidden file. On
// globalThis because bundles may hold this module more than once.
import type { CommandRunner } from "@/modules/platform/command-runner";
import { all } from "@/modules/platform/db";
import type { Identity, Page } from "@/modules/shared/types";
import type { OfficeMode } from "./office-edit";

export type ChatFileRow = { id: string; chat_channel_id?: string | null; created_by?: string | null; deleted_at?: string | null };
export type ChatChannelRef = { id: string; workspace_id: string };
export type ChatMediaItem = { id: string; name: string; mime: string; size: number; created_at: string; url: string; channelId: string; messageId: string; kind: "direct" | "channel"; channelName: string | null; general: boolean };
type PageRef = Pick<Page, "id" | "kind" | "workspace_id"> & Partial<Page>;

// The next content of a file and what replacing it answers
// (modules/file-versions/file-versions.ts replaceFileContent).
export type NewContent = {
  // A complete file next to the uploads folder; moved into place, removed on
  // a refusal by whoever made it.
  path: string;
  name: string;
  mime: string;
  size: number;
  sha256?: string | null;
  // Its hash as it was sent, when a photo lost its location (#1660).
  sourceSha256?: string | null;
};
export type Replaced = { id: string; url: string; name: string; mime: string; size: number; version: number; unchanged?: boolean; placeholder?: { w: number; h: number; hash?: string } };

export type FileContainers = {
  readableChatFile(user: Identity, file: ChatFileRow): Promise<boolean>;
  readableThroughChat(user: Identity, fileId: string, ownerPageId: string): Promise<boolean>;
  chatMediaItems(user: Identity, workspaceId: string, options?: { kindSql?: string; query?: string }): Promise<ChatMediaItem[]>;
  chatUploadTarget(user: Identity, channelId: string | undefined): Promise<ChatChannelRef>;
  storeChatUpload(
    user: Identity,
    channel: ChatChannelRef,
    file: { name: string; type: string; path: string; size: number; head: Buffer },
  ): Promise<{ id: string; url: string; name: string; mime: string; size: number }>;
  hiddenFileIds(user: Identity, page: PageRef): Promise<Set<string>>;
  hiddenRowFileIds(user: Identity, page: PageRef): Promise<Set<string>>;
  // Inside a transaction: the name a file gets in the folder (`except`: the
  // file itself), and that the folder's content changed.
  nameInFolder(pageId: string, name: string, except?: string): Promise<string>;
  folderEdited(user: Identity, pageId: string): Promise<void>;
  // Whether this person may not replace the file's content; the page of a file
  // whose content they may replace (refused otherwise); what a new content of
  // this size adds to the storage at most; and the replacing itself.
  versionBlocked(user: Identity, fileId: string): Promise<boolean>;
  requireVersionChange(user: Identity, fileId: string): Promise<{ page: Page }>;
  versionRoom(fileId: string, size: number): Promise<number>;
  // `session`: the editing session of a save, `sameName`: saved under the same
  // name over WebDAV, `cipher`: what goes with the content in an encrypted folder.
  replaceFileContent(user: Identity, fileId: string, next: NewContent, options: { expected: number | null; session?: string | null; sameName?: boolean; cipher?: string }): Promise<Replaced>;
  // The encrypted name of a file of an encrypted folder, checked (#1662).
  fileCipher(user: Identity, page: Pick<Page, "space_id">, value: Parameters<CommandRunner>[1][string]): Promise<string>;
  // Whether the office server edits the file for this person or only shows it (#1664).
  officeModeOf(user: Identity, fileId: string, name: string): Promise<OfficeMode | null>;
  // Another content took the file's place: whoever has it open in the app's
  // own office editor hears of it.
  officeFileReplaced(fileId: string): Promise<void>;
};

const holder: typeof globalThis & { flowplanFileContainers?: { containers: FileContainers } } = globalThis;

export function registerFileContainers(containers: FileContainers): void {
  holder.flowplanFileContainers = { containers };
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const FILE_CONTAINERS_NOT_REGISTERED = "FILE_CONTAINERS_NOT_REGISTERED";
export class FileContainersNotRegisteredError extends Error {
  readonly code = FILE_CONTAINERS_NOT_REGISTERED;
  constructor() {
    super('File containers are not registered: import "@/modules/api/file-containers-registration" (api.ts does) before a file is read, listed, renamed, uploaded or replaced (modules/files/file-containers.ts).');
    this.name = "FileContainersNotRegisteredError";
  }
}

export function fileContainers(): FileContainers {
  const registered = holder.flowplanFileContainers;
  if (!registered) throw new FileContainersNotRegisteredError();
  return registered.containers;
}

// Files of a page in the trash (partial index files_trashed).
export const trashedFileIds = async (pageId: string) =>
  new Set((await all<{ id: string }>("SELECT id FROM files WHERE page_id=? AND deleted_at IS NOT NULL", pageId)).map((f) => f.id));

// Files of a page hidden from the person (modules/databases/row-files.ts
// hiddenFileIds): the files in the trash for everyone and, in a database,
// those only records hidden from the person use. Only a database needs
// the registration.
export async function hiddenFileIds(user: Identity, page: PageRef): Promise<Set<string>> {
  if (page.kind !== "database") return await trashedFileIds(page.id);
  return await fileContainers().hiddenFileIds(user, page);
}
// Only the files of records hidden from the person (trashed files not included).
export async function hiddenRowFileIds(user: Identity, page: PageRef): Promise<Set<string>> {
  if (page.kind !== "database") return new Set();
  return await fileContainers().hiddenRowFileIds(user, page);
}
