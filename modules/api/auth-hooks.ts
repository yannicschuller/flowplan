// The steps of the features that auth asks for (modules/auth/auth-hooks.ts):
// auth is below every feature, so the api layer, which composes them, names
// them and registers them when this file loads. Loaded by api.ts and by
// data-steps.ts (every entry point that opens the database), so an account
// is never deleted or merged, an encrypted update never sent, a share link
// never revoked and the emergency access and the demo never run without
// them. The export of the emergency access loads its code on first use, as
// before.
import { registerAuthHooks } from "@/modules/auth/auth-hooks";
import { stopRunning } from "@/modules/timetracking/time-tracking";
import { rewriteDocument, rewriteReferences } from "@/modules/document-model/document-rewrite";
import { rekeyDirectConversations } from "@/modules/chat/chat-rekey";
import { publishEncryptedUpdate } from "@/modules/document-model/document-live";
import { dropLiveProjections } from "@/modules/document-model/shared-live";
import { inPinJournal, pinJournalPageIds } from "@/modules/page-locks/page-locks";
import { removeWatchAudioOf } from "@/modules/mobile/watch-audio";
import { seedDemoShowcase } from "./demo-content";

registerAuthHooks({
  stopRunningTimer: async (userId) => {
    await stopRunning(userId);
  },
  rewriteMergedDocument: (pageId, rowId, userId, swap) => rewriteDocument(pageId, rowId, userId, (doc) => rewriteReferences(doc, swap)),
  removeWatchAudio: removeWatchAudioOf,
  deleteFlowletDrafts: async (userId) => {
    await (await import("@/modules/flowlets/flowlet-drafts")).deleteDraftsOf(userId);
  },
  endAppointments: async (userId) => {
    await (await import("@/modules/appointments/lifecycle")).endAppointments({ userId });
  },
  mergeAppointments: async (from, to) => {
    await (await import("@/modules/appointments/lifecycle")).mergeAppointments(from, to);
  },
  rekeyMergedConversations: rekeyDirectConversations,
  publishEncryptedUpdate,
  setEncryptedFileMeta: async (user, input, after) => (await import("@/modules/encrypted-folders/e2ee-folders")).setFileMeta(user, input, after),
  moveEncryptedFiles: async (user, input, after) => (await import("@/modules/encrypted-folders/e2ee-folders")).moveEncryptedFiles(user, input, after),
  folderRevision: async (page) => (await import("@/modules/folders/folders")).folderRevision(page),
  dropLiveProjections,
  inPinJournal,
  pinJournalPageIds,
  exportMarkdown: async (user, input) => (await import("@/modules/import-export/markdown-export")).exportMarkdown(user, input),
  seedDemoShowcase,
});
