// What a mail card in a page needs to know about the mail client without
// loading it (docs/specs/mail.md "Mail cards"): whether mail is unlocked
// and which account ids this person has (own and shared). The mail client
// (modules/mail/ui/runtime.ts) writes it; the card's view in the editor
// (modules/mail/ui/mail-card-view.ts) reads it, and hands a card to open over to
// the mail screen. Nothing of it goes to the server.

export type MailKnown = { state: "off" | "loading" | "locked" | "unlocked"; accounts: ReadonlySet<string> };

let known: MailKnown = { state: "off", accounts: new Set() };
const listeners = new Set<() => void>();

export function setMailKnown(next: MailKnown) {
  known = next;
  for (const listener of listeners) listener();
}
export const mailKnown = () => known;
export function subscribeMailKnown(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// A card to open, taken by the mail screen once it shows (and is unlocked).
export type MailCardOpen = { account: string; folder: string; message: string; uid: number; date: string; subject: string; from: string };
let pending: MailCardOpen | null = null;
export function requestMailCardOpen(card: MailCardOpen) {
  pending = card;
  for (const listener of listeners) listener();
}
export function takeMailCardOpen(): MailCardOpen | null {
  const card = pending;
  pending = null;
  return card;
}
export const pendingMailCardOpen = () => pending;

// A new mail to someone, asked for outside the mail client ("Schreiben" on
// a record, #1439): taken by the mail screen once it shows and is unlocked.
export type MailComposeRequest = { to: string[] };
let compose: MailComposeRequest | null = null;
export function requestMailCompose(request: MailComposeRequest) {
  compose = request;
  for (const listener of listeners) listener();
}
export function takeMailCompose(): MailComposeRequest | null {
  const request = compose;
  compose = null;
  return request;
}
export const pendingMailCompose = () => compose;

// Whether this person can use the mail client at all (the workspace sets
// it from the bootstrap): without it a card only says where the mail is.
let available = false;
export function setMailAvailable(value: boolean) {
  if (available === value) return;
  available = value;
  for (const listener of listeners) listener();
}
export const mailAvailable = () => available;

// The mail client's settings and the person (the workspace sets them with
// the above), so a screen outside the Mail tab can reach the mail runtime:
// serial mail on a database view (#1441, modules/mail/ui/serial-mail-dialog.tsx).
let client: { boot: import("./mail-client-config").MailClientBoot; userId: string } | null = null;
export function setMailClient(next: typeof client) {
  client = next;
}
export const mailClient = () => client;
