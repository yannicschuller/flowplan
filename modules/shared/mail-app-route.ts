// Where the mail client is (docs/specs/mail.md, part 3): the address in the
// fragment, like the other screens (#chat/…, #meeting/…).
//
//   #mail                                  the unified inbox of all accounts
//   #mail/<account>                        an account's inbox
//   #mail/<account>/<folder>               a folder ("all" = the unified inbox)
//   #mail/<account>/<folder>/<uid>         one message open in the reader
//   #mail/all/INBOX/<account>-<uid>        …of the unified inbox (it names its account)
//
// <account> is the id the client gave the account (modules/mail/mail-app/accounts.ts,
// letters and digits) or "all"; <folder> is the IMAP path, URI-encoded (it
// may hold "/", spaces and non-ASCII). Nothing of it reaches the server:
// the fragment never leaves the browser. Pure, for tests/mail-app.test.ts.

export const UNIFIED = "all";
export const INBOX = "INBOX";

export type MailPlace = {
  // An account id or UNIFIED.
  account: string;
  // The folder's IMAP path (INBOX for the unified inbox).
  folder: string;
  // The message open in the reader.
  uid: number | null;
  // In the unified inbox: the account of the open message.
  messageAccount?: string | null;
};

const ACCOUNT_ID = /^[a-z0-9]{1,32}$/;

export const isMailFragment = (fragment: string) => /^mail(\/|$)/.test(fragment.replace(/^#/, ""));

const CONTROL_CHARACTER = new RegExp(String.raw`[\x00-\x1f]`);
export function parseMailHash(fragment: string): MailPlace | null {
  const raw = fragment.replace(/^#/, "");
  if (raw === "mail") return { account: UNIFIED, folder: INBOX, uid: null, messageAccount: null };
  if (!raw.startsWith("mail/")) return null;
  const parts = raw.slice(5).split("/");
  if (parts.length > 3) return null;
  const [account, folderPart, uidPart] = parts;
  if (!account || !ACCOUNT_ID.test(account)) return null;
  let folder = INBOX;
  if (folderPart !== undefined) {
    try {
      folder = decodeURIComponent(folderPart);
    } catch {
      return null;
    }
    if (!folder || folder.length > 1000 || CONTROL_CHARACTER.test(folder)) return null;
  }
  // The unified inbox has only its inbox.
  if (account === UNIFIED && folder !== INBOX) return null;
  let uid: number | null = null,
    messageAccount: string | null = null;
  if (uidPart !== undefined) {
    // In the unified inbox a message names its account: "<account>-<uid>".
    const match = account === UNIFIED ? /^([a-z0-9]{1,32})-([1-9]\d{0,9})$/.exec(uidPart) : /^()([1-9]\d{0,9})$/.exec(uidPart);
    if (!match || match[1] === UNIFIED) return null;
    uid = Number(match[2]);
    if (uid > 0xffffffff) return null;
    messageAccount = match[1] || null;
  }
  return { account, folder, uid, messageAccount };
}

export function mailHash(place: Partial<MailPlace> = {}): string {
  const account = place.account ?? UNIFIED;
  const folder = place.folder ?? INBOX;
  if (account === UNIFIED && folder === INBOX && !place.uid) return "mail";
  const base = `mail/${account}/${encodeURIComponent(folder)}`;
  if (!place.uid) return base;
  return account === UNIFIED ? `${base}/${place.messageAccount}-${place.uid}` : `${base}/${place.uid}`;
}

// The same place (a reload, a hash written twice): no new step.
export const samePlace = (a: MailPlace | null, b: MailPlace | null) =>
  !!a && !!b && a.account === b.account && a.folder === b.folder && a.uid === b.uid && (a.messageAccount ?? null) === (b.messageAccount ?? null);
