// The message list of the mail client (docs/specs/mail.md, part 3): folders
// in a useful order with their special use, envelopes from IMAP as the
// cache keeps them, the unified inbox across accounts and conversations
// (threads). Pure, for tests/mail-app.test.ts.
import type { CachedEnvelope } from "../mail/cache";
import type { BodyPart, FetchedMessage, Mailbox } from "../mail/imap";
import { buildThreads } from "./threads";

export type SpecialUse = "inbox" | "sent" | "drafts" | "archive" | "trash" | "junk" | "flagged" | "all" | null;

export function specialUseOf(mailbox: Pick<Mailbox, "specialUse">): SpecialUse {
  switch ((mailbox.specialUse ?? "").toLowerCase()) {
    case "\\inbox":
      return "inbox";
    case "\\sent":
      return "sent";
    case "\\drafts":
      return "drafts";
    case "\\archive":
      return "archive";
    case "\\trash":
      return "trash";
    case "\\junk":
      return "junk";
    case "\\flagged":
      return "flagged";
    case "\\all":
      return "all";
    default:
      return null;
  }
}

const ORDER: SpecialUse[] = ["inbox", "drafts", "sent", "archive", "flagged", "all", "junk", "trash"];

export type FolderEntry = { path: string; name: string; use: SpecialUse; depth: number; selectable: boolean };

// The folders as the sidebar lists them: the special ones first in a fixed
// order, the others by name, sub-folders indented below their parent. One
// folder per special use (the first the server named).
export function orderFolders(mailboxes: Mailbox[]): FolderEntry[] {
  const taken = new Set<SpecialUse>();
  const special: FolderEntry[] = [];
  const rest: FolderEntry[] = [];
  for (const box of mailboxes) {
    const selectable = !box.flags.some((f) => /^\\(noselect|nonexistent)$/i.test(f));
    let use = specialUseOf(box);
    if (use && taken.has(use)) use = null;
    const parts = box.delimiter ? box.name.split(box.delimiter) : [box.name];
    const entry: FolderEntry = { path: box.path, name: parts[parts.length - 1] || box.name, use, depth: 0, selectable };
    if (use) {
      taken.add(use);
      special.push(entry);
    } else rest.push({ ...entry, depth: Math.max(0, parts.length - 1), name: parts[parts.length - 1] || box.name });
  }
  special.sort((a, b) => ORDER.indexOf(a.use) - ORDER.indexOf(b.use));
  // Others: by their full name, so children follow their parent.
  const fullName = new Map(mailboxes.map((b) => [b.path, b.name.toLocaleLowerCase()]));
  rest.sort((a, b) => (fullName.get(a.path) ?? "").localeCompare(fullName.get(b.path) ?? ""));
  return [...special, ...rest];
}

export const folderWithUse = (folders: FolderEntry[], use: SpecialUse) => folders.find((f) => f.use === use) ?? null;

// ---- Envelopes ----

const hasFlag = (flags: string[], flag: string) => flags.some((f) => f.toLowerCase() === flag.toLowerCase());
export const isUnread = (e: Pick<CachedEnvelope, "flags">) => !hasFlag(e.flags, "\\Seen");
export const isFlagged = (e: Pick<CachedEnvelope, "flags">) => hasFlag(e.flags, "\\Flagged");
export const isAnswered = (e: Pick<CachedEnvelope, "flags">) => hasFlag(e.flags, "\\Answered");
export const isDraft = (e: Pick<CachedEnvelope, "flags">) => hasFlag(e.flags, "\\Draft");

// Flags after adding or removing one.
export function withFlag(flags: string[], flag: string, on: boolean): string[] {
  const rest = flags.filter((f) => f.toLowerCase() !== flag.toLowerCase());
  return on ? [...rest, flag] : rest;
}

// Attachments in a BODYSTRUCTURE: a part with a file name or "attachment".
export function hasAttachments(part: BodyPart | undefined): boolean {
  if (!part) return false;
  if (part.disposition === "attachment") return true;
  if (part.children.length === 0) return !!(part.dispositionParams.filename || part.params.name) && part.disposition !== "inline";
  return part.children.some(hasAttachments);
}

// A date of an envelope or INTERNALDATE as ms (0 when unreadable).
export const dateMs = (value: string | null | undefined) => {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : 0;
};

// An IMAP FETCH (fetchEnvelopes with bodyStructure) as the cache keeps it.
export function toCachedEnvelope(message: FetchedMessage, snippet?: string): CachedEnvelope | null {
  if (!message.uid || !message.envelope) return null;
  const e = message.envelope;
  return {
    uid: message.uid,
    messageId: e.messageId,
    inReplyTo: e.inReplyTo,
    ...referencesOf(message),
    subject: e.subject,
    from: e.from.map((a) => ({ name: a.name, address: a.address })),
    to: e.to.map((a) => ({ name: a.name, address: a.address })),
    cc: e.cc.map((a) => ({ name: a.name, address: a.address })),
    date: dateMs(e.date) || dateMs(message.internalDate),
    flags: message.flags ?? [],
    size: message.size,
    snippet,
    hasAttachments: hasAttachments(message.bodyStructure),
  };
}

// The References header fetched with the envelope (fetchEnvelopes with
// `references`), as Message-IDs; nothing when it was not asked for.
function referencesOf(message: FetchedMessage): { references?: string[] } {
  const section = Object.keys(message.bodies).find((name) => /^HEADER\.FIELDS\b/i.test(name));
  if (section === undefined) return {};
  const header = new TextDecoder().decode(message.bodies[section]).replace(/\r?\n[ \t]+/g, " ");
  const value = /^references:(.*)$/im.exec(header)?.[1] ?? "";
  const ids = value.match(/<[^<>\s]+>/g) ?? [];
  // The newest 30 are enough to find a conversation.
  return { references: ids.slice(-30) };
}

// The first characters of a plain text, on one line, for the list.
export function snippetOf(text: string | null | undefined, max = 160): string {
  if (!text) return "";
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    // Quoted replies and the "Am … schrieb …" line add nothing to a preview.
    .filter((line) => !/^\s*>/.test(line));
  return lines.join(" ").replace(/\s+/g, " ").trim().slice(0, max);
}

// ---- Lists ----

// An envelope with where it lives: the unified inbox mixes accounts.
// `thread`: the server's conversation (UID THREAD, the first UID of it);
// `coming`: the preview of its text is still on its way.
export type ListedEnvelope = CachedEnvelope & { account: string; folder: string; thread?: number; coming?: boolean };
export const envelopeKey = (e: Pick<ListedEnvelope, "account" | "folder" | "uid">) => `${e.account}\u0000${e.folder}\u0000${e.uid}`;

// The unified inbox: every account's inbox, newest first, at most `limit`.
export function mergeUnified(lists: { account: string; folder: string; envelopes: CachedEnvelope[] }[], limit = 500): ListedEnvelope[] {
  const all: ListedEnvelope[] = [];
  for (const list of lists) for (const e of list.envelopes) all.push({ ...e, account: list.account, folder: list.folder });
  all.sort((a, b) => b.date - a.date || a.account.localeCompare(b.account) || b.uid - a.uid);
  return all.slice(0, limit);
}

export type ThreadRow = {
  key: string;
  // The newest message: what a click opens and the row shows.
  latest: ListedEnvelope;
  messages: ListedEnvelope[];
  unread: number;
  flagged: boolean;
  attachments: boolean;
  // Everyone who wrote in it, oldest first, without repeats.
  senders: string[];
};

// Conversations of one list (per account: Message-IDs are only trusted
// within one mailbox list), newest first.
export function threadRows(envelopes: ListedEnvelope[], options: { threads: boolean } = { threads: true }): ThreadRow[] {
  const single = (e: ListedEnvelope): ThreadRow => ({
    key: envelopeKey(e),
    latest: e,
    messages: [e],
    unread: isUnread(e) ? 1 : 0,
    flagged: isFlagged(e),
    attachments: !!e.hasAttachments,
    senders: [senderName(e)],
  });
  if (!options.threads) return [...envelopes].sort((a, b) => b.date - a.date).map(single);
  const byAccount = new Map<string, ListedEnvelope[]>();
  for (const e of envelopes) {
    const list = byAccount.get(e.account);
    if (list) list.push(e);
    else byAccount.set(e.account, [e]);
  }
  const rows: ThreadRow[] = [];
  for (const list of byAccount.values()) {
    const members = list.map((e) => ({ e, messageId: e.messageId, inReplyTo: e.inReplyTo, references: e.references, subject: e.subject, date: e.date, serverThread: e.thread ? `${e.folder}\u0000${e.thread}` : null }));
    for (const thread of buildThreads(members)) {
      const messages = thread.map((m) => m.e);
      const latest = messages[messages.length - 1];
      const senders: string[] = [];
      for (const m of messages) {
        const name = senderName(m);
        if (!senders.includes(name)) senders.push(name);
      }
      rows.push({
        key: envelopeKey(latest),
        latest,
        messages,
        unread: messages.filter(isUnread).length,
        flagged: messages.some(isFlagged),
        attachments: messages.some((m) => !!m.hasAttachments),
        senders,
      });
    }
  }
  return rows.sort((a, b) => b.latest.date - a.latest.date);
}

export const senderName = (e: Pick<CachedEnvelope, "from">) => {
  const from = e.from[0];
  return from ? from.name?.trim() || from.address : "";
};

// One page of a mailbox's list: the newest `count` UIDs below `before`
// (all UIDs from UID SEARCH ALL), as UID sets of at most 100 numbers each
// to keep the FETCH commands short. Newest first.
export function pageOf(uids: number[], count: number, before?: number | null): number[] {
  const sorted = [...new Set(uids)].sort((a, b) => b - a);
  const from = before ? sorted.filter((uid) => uid < before) : sorted;
  return from.slice(0, Math.max(0, count));
}

// A UID set for FETCH/STORE: runs of consecutive numbers as ranges.
export function uidSet(uids: number[]): string {
  const sorted = [...new Set(uids)].filter((u) => Number.isInteger(u) && u > 0).sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? String(sorted[i]) : `${sorted[i]}:${sorted[j]}`);
    i = j + 1;
  }
  return parts.join(",");
}
