// Tells the files module how to ask chat, databases, file-versions and folders
// (modules/files/file-containers.ts): who may read a chat's file, what a
// conversation's uploads and media are, which files only records hidden from
// the person use, what a file is called in a folder and how its content is
// replaced. They are features above files, so files may not import them. And
// tells folders which pages a share link shows (modules/folders/public-tree.ts):
// publishing shows folders, so folders may not import it. This file registers
// lazy loaders when it loads; api.ts (so every route handler, data-steps.ts and
// the job worker) imports it. Each loader runs the function of its module as
// the import() it replaces did.
import { registerFileContainers } from "@/modules/files/file-containers";
import { registerPublicTree } from "@/modules/folders/public-tree";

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
  versionBlocked: async (user, fileId) => !!(await (await import("@/modules/file-versions/file-versions")).versionChange(user, fileId)).blocked,
  requireVersionChange: async (user, fileId) => (await import("@/modules/file-versions/file-versions")).requireVersionChange(user, fileId),
  versionRoom: async (fileId, size) => (await import("@/modules/file-versions/file-versions")).versionRoom(fileId, size),
  replaceFileContent: async (user, fileId, next, options) => (await import("@/modules/file-versions/file-versions")).replaceFileContent(user, fileId, next, options),
  fileCipher: async (user, page, value) => (await import("@/modules/encrypted-folders/e2ee-folders")).fileCipher(user, page, value),
  officeModeOf: async (user, fileId, name) => (await import("@/modules/office/office-sessions")).officeModeOf(user, fileId, name),
  officeFileReplaced: async (fileId) => await (await import("@/modules/office/office-live")).officeFileReplaced(fileId),
});

registerPublicTree(async (token) => (await import("@/modules/publishing/publication")).publicTree(token));
