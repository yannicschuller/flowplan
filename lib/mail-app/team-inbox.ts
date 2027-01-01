// The team inbox of a shared mailbox (docs/specs/mail.md "Team inbox",
// #1442): a conversation is assigned to a member, has a status (open,
// waiting, done) and internal notes the sender never sees. All of it is one
// document per shared mailbox, encrypted in the browser with the mailbox
// key (lib/mail-vault.ts encryptShareInbox) – the server stores ciphertext
// and a version, so it sees that something changed, never who, what or
// about which mail. Conversations are keyed by a hash of their root
// Message-ID, so the same conversation is found in every member's browser
// and in every folder. Pure (the hash uses WebCrypto), for
// tests/mail-team-inbox.test.ts.
import { idsOf } from "./threads";

export type TeamStatus = "open" | "waiting" | "done";
export const TEAM_STATUSES: TeamStatus[] = ["open", "waiting", "done"];
export type TeamNote = { id: string; author: string; text: string; at: number };
// `at`: the last change of assignee or status (a newer mail reopens).
export type TeamItem = { assignee: string | null; status: TeamStatus; notes: TeamNote[]; at: number };
export type TeamInbox = { v: 1; items: Record<string, TeamItem> };
export type TeamView = "all" | "mine" | "unassigned" | "open" | "waiting" | "done";
export const TEAM_VIEWS: TeamView[] = ["all", "mine", "unassigned", "open", "waiting", "done"];

export type TeamOp =
  | { kind: "assign"; key: string; userId: string | null; at: number }
  | { kind: "status"; key: string; status: TeamStatus; at: number }
  | { kind: "note"; key: string; note: TeamNote }
  | { kind: "note.remove"; key: string; noteId: string; by: string };

export const TEAM_NOTE_MAX = 2000;
export const TEAM_NOTES_PER_CONVERSATION = 50;
// The document's plain text at most (the server takes 512 KB of base64).
export const TEAM_INBOX_MAX_CHARS = 360_000;

export const emptyTeamInbox = (): TeamInbox => ({ v: 1, items: {} });

const KEY = /^[0-9a-f]{32}$/;
const isStatus = (value: unknown): value is TeamStatus => TEAM_STATUSES.includes(value as TeamStatus);
const str = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

// What a browser decrypted, checked: unknown or broken entries are left out.
export function normalizeTeamInbox(value: unknown): TeamInbox {
  const out = emptyTeamInbox();
  const items = (value as { items?: unknown } | null)?.items;
  if (!items || typeof items !== "object") return out;
  for (const [key, raw] of Object.entries(items as Record<string, unknown>)) {
    if (!KEY.test(key) || !raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const notes = Array.isArray(item.notes)
      ? item.notes
          .filter((n): n is Record<string, unknown> => !!n && typeof n === "object")
          .map((n) => ({ id: str(n.id, 40), author: str(n.author, 64), text: str(n.text, TEAM_NOTE_MAX), at: num(n.at) }))
          .filter((n) => n.id && n.text)
          .slice(-TEAM_NOTES_PER_CONVERSATION)
      : [];
    out.items[key] = {
      assignee: typeof item.assignee === "string" && item.assignee ? item.assignee.slice(0, 64) : null,
      status: isStatus(item.status) ? item.status : "open",
      notes,
      at: num(item.at),
    };
  }
  return out;
}

const untracked = (): TeamItem => ({ assignee: null, status: "open", notes: [], at: 0 });
const isEmpty = (item: TeamItem) => !item.assignee && item.status === "open" && !item.notes.length;

// One change, applied to the newest document (again after a conflict).
export function applyTeamOp(inbox: TeamInbox, op: TeamOp): TeamInbox {
  const before = inbox.items[op.key] ?? untracked();
  let item: TeamItem;
  switch (op.kind) {
    case "assign":
      item = { ...before, assignee: op.userId, at: op.at };
      break;
    case "status":
      item = { ...before, status: op.status, at: op.at };
      break;
    case "note": {
      const text = op.note.text.trim().slice(0, TEAM_NOTE_MAX);
      if (!text || before.notes.some((n) => n.id === op.note.id)) return inbox;
      // By time: a deleted note that is brought back takes its place again.
      item = { ...before, notes: [...before.notes, { ...op.note, text }].sort((a, b) => a.at - b.at).slice(-TEAM_NOTES_PER_CONVERSATION) };
      break;
    }
    case "note.remove":
      // One's own notes only.
      item = { ...before, notes: before.notes.filter((n) => n.id !== op.noteId || n.author !== op.by) };
      break;
  }
  const items = { ...inbox.items };
  if (isEmpty(item)) delete items[op.key];
  else items[op.key] = item;
  return { v: 1, items };
}

// Too large: the conversations done longest ago go first, then those
// without notes; null when even that is not enough.
export function pruneTeamInbox(inbox: TeamInbox, maxChars = TEAM_INBOX_MAX_CHARS): TeamInbox | null {
  const size = (i: TeamInbox) => JSON.stringify(i).length;
  if (size(inbox) <= maxChars) return inbox;
  const items = { ...inbox.items };
  const order = (filter: (item: TeamItem) => boolean) =>
    Object.entries(items)
      .filter(([, item]) => filter(item))
      .sort((a, b) => a[1].at - b[1].at)
      .map(([key]) => key);
  for (const keys of [order((i) => i.status === "done"), order((i) => !i.notes.length)])
    for (const key of keys) {
      delete items[key];
      if (size({ v: 1, items }) <= maxChars) return { v: 1, items };
    }
  return null;
}

// ---- Conversations ----

type Member = { messageId?: string | null; inReplyTo?: string | null; references?: string[] | null; date: number };

// The conversation's first mail by Message-ID: the first entry of the
// References of any of its mails (all replies name the root first), else
// what the oldest mail answers, else the oldest mail itself. The same in
// every member's browser, whichever mails of it each one has loaded.
export function rootMessageId(messages: Member[]): string | null {
  const sorted = [...messages].sort((a, b) => a.date - b.date);
  for (const m of sorted) {
    const first = idsOf(m.references ?? null)[0];
    if (first) return first;
  }
  for (const m of sorted) {
    const parent = idsOf(m.inReplyTo)[0];
    if (parent) return parent;
    const own = idsOf(m.messageId)[0];
    if (own) return own;
  }
  return null;
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const hashes = new Map<string, Promise<string>>();
// The key of a conversation in the document: 32 hex digits of a SHA-256
// of its root Message-ID (lower-case, with its angle brackets).
export function conversationKey(rootId: string): Promise<string> {
  const id = rootId.trim().toLowerCase();
  let hash = hashes.get(id);
  if (!hash) {
    hash = crypto.subtle.digest("SHA-256", new TextEncoder().encode(`flowplan:mail:team:v1:${id}`)).then((d) => hex(d).slice(0, 32));
    hashes.set(id, hash);
  }
  return hash;
}

// ---- Views ----

// The status as the list shows it: waiting or done, and a mail came after
// that change – open again.
export function effectiveStatus(item: TeamItem | undefined, latestMail: number): TeamStatus {
  if (!item) return "open";
  if (item.status !== "open" && latestMail > item.at) return "open";
  return item.status;
}
// A newer mail reopened it (shown as "Neue Antwort").
export const reopened = (item: TeamItem | undefined, latestMail: number) => !!item && item.status !== "open" && latestMail > item.at;

export function inTeamView(view: TeamView, item: TeamItem | undefined, latestMail: number, me: string): boolean {
  const status = effectiveStatus(item, latestMail);
  switch (view) {
    case "all":
      return true;
    case "mine":
      return item?.assignee === me && status !== "done";
    case "unassigned":
      return !item?.assignee && status !== "done";
    default:
      return status === view;
  }
}

// Conversations assigned to me and not done (the sidebar's "dir zugewiesen").
export const assignedTo = (inbox: TeamInbox, me: string) => Object.values(inbox.items).filter((i) => i.assignee === me && i.status !== "done").length;
