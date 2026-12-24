// What auth asks of the features it must not know. Account deletion and merge,
// the encrypted documents' live channel, revoking a share link, the emergency
// access and the demo's example content each need one step of a feature
// (stop a running timer, rewrite mentions in documents, send an encrypted
// update to open editors, …), and every feature sits above auth. The api layer
// composes those steps (modules/api/auth-hooks.ts) and registers them when it
// loads; the entries that load it are every route through
// modules/api/api.ts and modules/api/data-steps.ts, which instrumentation and
// the test harness load before the database is opened.
// Asking with nothing registered throws, never silently skips a step: an
// account deleted without its feature steps would leave data behind, one
// merged without them would lose data. Each caller asks before it changes
// anything, so a missing registration stops the operation at the start.
// On globalThis because bundles may hold this module more than once.
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Identity, Page } from "@/modules/shared/types";

type CommandInput = Parameters<CommandRunner>[1];

export type EmergencyMarkdownInput = {
  pageId?: string;
  spaceId?: string;
  format: "markdown" | "zip";
  includeSubpages: boolean;
  emergency: { spaceIds: string[] };
};
export type EmergencyMarkdownOutput = { bytes: Buffer; name: string; mime: string };

export type AuthHooks = {
  // Account deletion (account-deletion.ts, removeAccount): the person's timer
  // that still runs stops, after their devices went.
  stopRunningTimer: (userId: string) => Promise<void>;
  // Account merge (account-merge.ts): a document that names the merged
  // account is rewritten (`swap` maps the old id to the new one); what to send
  // to the open editors after the commit comes back, null when nothing changed.
  rewriteMergedDocument: (
    pageId: string,
    rowId: string | null,
    userId: string,
    swap: (value: string) => string,
  ) => Promise<{ publish: () => void } | null | undefined>;
  // Account deletion and merge: the waiting voice notes of the person's watches are files (#1471).
  removeWatchAudio: (userId: string) => Promise<void>;
  // Account deletion: the person's drafts of Flowlets go; published versions stay (#1318).
  deleteFlowletDrafts: (userId: string) => Promise<void>;
  // Account deletion: the person's booking pages end, visitors of upcoming appointments are told (#1655).
  endAppointments: (userId: string) => Promise<void>;
  // Account merge: the source's booking pages, team places and calendars join the target's (#1655).
  mergeAppointments: (from: string, to: string) => Promise<void>;
  // Account merge: the direct conversations of the target get the key of their members again.
  rekeyMergedConversations: (userId: string) => Promise<void>;
  // Encrypted documents (e2ee-server.ts): an appended update reaches the open editors.
  publishEncryptedUpdate: (key: string, update: { seq: number; version: number; data: string }, from?: string) => void;
  // Encrypted folders (#1662, modules/encrypted-folders/e2ee-folders.ts): the names and
  // thumbnails of their files, moving files between encrypted spaces, and
  // what says that a folder's content changed.
  setEncryptedFileMeta: (user: Identity, input: CommandInput, after: (() => void)[]) => Promise<{ ok: boolean }>;
  moveEncryptedFiles: (user: Identity, input: CommandInput, after: (() => void)[]) => Promise<{ ok: boolean; targetId: string; files: number }>;
  folderRevision: (page: Pick<Page, "id" | "updated_at">) => Promise<string>;
  // Revoking a share link or record share (security-admin.ts): its projections go with it.
  dropLiveProjections: (tokens: string[]) => Promise<void>;
  // Emergency access (emergency-access.ts): journals with a PIN and protected pages stay closed.
  inPinJournal: (page: Pick<Page, "id">) => Promise<boolean>;
  pinJournalPageIds: (workspaceId: string) => Promise<Set<string>>;
  // Emergency access: one page or a whole space as the holder's Markdown export.
  exportMarkdown: (user: Identity, input: EmergencyMarkdownInput) => Promise<EmergencyMarkdownOutput>;
  // The public demo (demo.ts): the example workspace's pages.
  seedDemoShowcase: (workspace: string, space: string, user: string) => Promise<string>;
};

const holder: typeof globalThis & { flowplanAuthHooks?: { hooks: AuthHooks } } = globalThis;

export function registerAuthHooks(hooks: AuthHooks): void {
  holder.flowplanAuthHooks = { hooks };
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const AUTH_HOOKS_NOT_REGISTERED = "AUTH_HOOKS_NOT_REGISTERED";
export class AuthHooksNotRegisteredError extends Error {
  readonly code = AUTH_HOOKS_NOT_REGISTERED;
  constructor() {
    super(
      'The steps of the features are not registered: import "@/modules/api/auth-hooks" (or "@/modules/api/api" or "@/modules/api/data-steps") before an account is deleted or merged, an encrypted update is sent, a share link is revoked, the emergency access or the demo runs (modules/auth/auth-hooks.ts).',
    );
    this.name = "AuthHooksNotRegisteredError";
  }
}

export function authHooks(): AuthHooks {
  const registered = holder.flowplanAuthHooks;
  if (!registered) throw new AuthHooksNotRegisteredError();
  return registered.hooks;
}
