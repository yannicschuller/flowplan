// The chat part of the workspace archive (modules/import-export/archive.ts,
// #951): chat sits above import-export (chat-slack-import and chat.ts import
// from it), so the export does not import chat. chat-archive.ts registers
// chatArchive here when it loads (modules/chat/chat-archive.ts); the entries
// that load modules/api/data-steps.ts have it registered, which every entry
// point does before the database is opened, and so does every test that loads
// the api. Exporting with nothing registered throws, never leaves the chat out
// of an archive without a word. On globalThis because bundles may hold this
// module more than once (as in modules/workflows/node-registry.ts).
import type { Identity } from "@/modules/shared/types";

export type ChatArchiveFile = { id: string; name: string; mime: string; size: number };
export type ChatArchiveMessage = {
  id: string;
  author: string | null;
  text: string | null;
  threadId: string | null;
  alsoChannel: boolean;
  createdAt: string;
  editedAt?: string;
  files?: ChatArchiveFile[];
};
export type ChatArchiveChannel = {
  id: string;
  spaceId: string | null;
  name: string | null;
  general: boolean;
  topic: string | null;
  private: boolean;
  archived: boolean;
  messages: ChatArchiveMessage[];
};
export type ChatArchiveData = { format: "flowplan-chat-1"; channels: ChatArchiveChannel[] };
export type ChatArchiveReader = (user: Identity, workspaceId: string) => Promise<ChatArchiveData | undefined>;

const holder: typeof globalThis & { flowplanChatArchive?: { read: ChatArchiveReader } } = globalThis;

export function registerChatArchive(read: ChatArchiveReader): void {
  holder.flowplanChatArchive = { read };
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const CHAT_ARCHIVE_NOT_REGISTERED = "CHAT_ARCHIVE_NOT_REGISTERED";
export class ChatArchiveNotRegisteredError extends Error {
  readonly code = CHAT_ARCHIVE_NOT_REGISTERED;
  constructor() {
    super('The chat archive is not registered: import "@/modules/api/data-steps" (or "@/modules/chat/chat-archive") before a workspace archive is exported (modules/import-export/archive-chat.ts).');
    this.name = "ChatArchiveNotRegisteredError";
  }
}

export function registeredChatArchive(): ChatArchiveReader {
  const registered = holder.flowplanChatArchive;
  if (!registered) throw new ChatArchiveNotRegisteredError();
  return registered.read;
}
