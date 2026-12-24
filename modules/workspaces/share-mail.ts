// The e-mail to a person a page was shared with, late-bound:
// modules/notifications/mail.ts registers its queueShareMail here when it
// loads, and sharePage (modules/workspaces/page-share.ts) calls through this
// slot instead of importing mail.ts (notifications sit above workspaces).
// Every entry that runs sharePage loads mail.ts: the command runner
// (modules/api/api.ts) imports it. Calling it with nothing registered
// throws, never silently skips the mail. On globalThis because bundles may
// hold this module more than once (as in modules/platform/command-runner.ts).
export type ShareMailInput = { userId: string; inviter: string; pageId: string; page: string; workspace: string };
export type ShareMailQueuer = (input: ShareMailInput) => Promise<boolean>;

const holder: typeof globalThis & { flowplanShareMail?: { queue: ShareMailQueuer; configured: () => boolean } } = globalThis;

export function registerShareMail(queue: ShareMailQueuer, configured: () => boolean): void {
  holder.flowplanShareMail = { queue, configured };
}

export const SHARE_MAIL_NOT_REGISTERED = "SHARE_MAIL_NOT_REGISTERED";
export class ShareMailNotRegisteredError extends Error {
  readonly code = SHARE_MAIL_NOT_REGISTERED;
  constructor() {
    super('Share mail is not registered: import "@/modules/notifications/mail" before a page is shared with an existing account (modules/workspaces/share-mail.ts).');
    this.name = "ShareMailNotRegisteredError";
  }
}

export function queueShareMail(input: ShareMailInput): Promise<boolean> {
  const registered = holder.flowplanShareMail;
  if (!registered) throw new ShareMailNotRegisteredError();
  return registered.queue(input);
}

// Whether the instance sends e-mail at all; without, the share dialog offers
// the invitation's own link (pageShares).
export function shareMailSent(): boolean {
  const registered = holder.flowplanShareMail;
  if (!registered) throw new ShareMailNotRegisteredError();
  return registered.configured();
}
