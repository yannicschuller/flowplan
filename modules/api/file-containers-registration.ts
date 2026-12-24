// Tells the files module how to ask chat and databases (modules/files/
// file-containers.ts): who may read a chat's file, what a conversation's
// uploads and media are, which files only records hidden from the person
// use, and what a file is called in a folder. chat, databases and folders are
// features above files, so files may not import
// them; this file registers lazy loaders when it loads. api.ts (so every route
// handler, data-steps.ts and the job worker) and app/layout.tsx (every page)
// import it. Each loader runs the function of its module
// as the import() it replaces did.
import { registerFileContainers } from "@/modules/files/file-containers";

registerFileContainers({
  readableChatFile: async (user, file) => (await import("@/modules/chat/chat-file-read")).readableChatFile(user, file),
  readableThroughChat: async (user, fileId, ownerPageId) => (await import("@/modules/chat/chat-access")).readableThroughChat(user, fileId, ownerPageId),
  chatMediaItems: async (user, workspaceId, options) => (await import("@/modules/chat/chat-files")).chatMediaItems(user, workspaceId, options),
  chatUploadTarget: async (user, channelId) => (await import("@/modules/chat/chat-files")).chatUploadTarget(user, channelId),
  storeChatUpload: async (user, channel, file) => (await import("@/modules/chat/chat-files")).storeChatUpload(user, channel, file),
  hiddenFileIds: async (user, page) => (await import("@/modules/databases/row-files")).hiddenFileIds(user, page),
  hiddenRowFileIds: async (user, page) => (await import("@/modules/databases/row-files")).hiddenRowFileIds(user, page),
  nameInFolder: async (pageId, name, except) => (await import("@/modules/folders/folders")).nameInFolder(pageId, name, except),
  folderEdited: async (user, pageId) => (await import("@/modules/folders/folders")).folderEdited(user, pageId),
});
