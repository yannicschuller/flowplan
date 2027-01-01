// A chat message typed but not sent, kept on this device per account and
// conversation (a thread on its own): the system may end the app in the
// background, and the text was gone. Never for an end-to-end encrypted
// conversation – its text leaves the tab only encrypted; the caller names no
// key there and calls forgetConversationDrafts. Edits of a sent message and
// attachments are not kept. Removed when sent or emptied, on signing out and
// with the offline copy (components/sign-out.ts, components/offline.ts).
import type { ComposerRef } from "./chat-client";
import { forgetUnsentInTab, UNSENT_PREFIX, unsentKey } from "./chat-outbox";
import { unsentTab } from "./chat-unsent-flag";

const PREFIX = "flowplan-chat-draft:";
export const DRAFT_DAYS = 30;
export const DRAFTS_PER_ACCOUNT = 50;
export const DRAFT_MAX_CHARS = 20_000;
const DAY = 86_400_000;

export type ChatDraft = { text: string; refs: ComposerRef[] };
type Store = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

const here = (): Store | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};
const conversation = (userId: string, channelId: string) => `${PREFIX}${userId}:${channelId}`;
export const chatDraftKey = (userId: string, channelId: string, threadId?: string) => conversation(userId, channelId) + (threadId ? `:${threadId}` : "");

type Kept = ChatDraft & { at: number };
function parse(raw: string | null, now: number): Kept | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Kept> | null;
    if (!value || typeof value.text !== "string" || !value.text || typeof value.at !== "number") return null;
    if (now - value.at > DRAFT_DAYS * DAY || value.at - now > DAY) return null;
    const refs = Array.isArray(value.refs) ? value.refs.filter((r) => r && typeof r.label === "string" && typeof r.token === "string") : [];
    return { text: value.text, refs, at: value.at };
  } catch {
    return null;
  }
}
const keys = (store: Store, prefix: string) => {
  const out: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(prefix)) out.push(key);
  }
  return out;
};

export const draftText = (raw: string | null) => parse(raw, Date.now())?.text ?? null;

export function readChatDraft(key: string, store = here(), now = Date.now()): ChatDraft | null {
  try {
    const raw = store?.getItem(key) ?? null;
    const kept = parse(raw, now);
    if (raw && !kept) store!.removeItem(key);
    return kept && { text: kept.text, refs: kept.refs };
  } catch {
    return null;
  }
}

export function writeChatDraft(key: string, draft: ChatDraft, store = here(), now = Date.now()) {
  if (!store) return;
  try {
    const value = JSON.stringify({ at: now, text: draft.text, refs: draft.refs.filter((r) => draft.text.includes(r.label)) });
    // Too long: nothing rather than an older state of it.
    if (!draft.text.trim() || value.length > DRAFT_MAX_CHARS) return store.removeItem(key);
    if (store.getItem(key) === null) makeRoom(store, key, now);
    store.setItem(key, value);
  } catch {
    // Storage full or blocked: the text is still in the field.
  }
}
// Before another conversation's draft: what is too old goes, of every
// account, and the oldest of this one beyond the limit.
function makeRoom(store: Store, key: string, now: number) {
  const mine = key.slice(0, key.indexOf(":", PREFIX.length) + 1);
  const left: { key: string; at: number }[] = [];
  for (const other of keys(store, PREFIX)) {
    const kept = parse(store.getItem(other), now);
    if (!kept) store.removeItem(other);
    else if (other.startsWith(mine)) left.push({ key: other, at: kept.at });
  }
  left.sort((a, b) => b.at - a.at);
  for (const old of left.slice(DRAFTS_PER_ACCOUNT - 1)) store.removeItem(old.key);
}

const drop = (store: Store | null, prefix: string, only?: (key: string) => boolean) => {
  try {
    if (store) for (const key of keys(store, prefix)) if (!only || only(key)) store.removeItem(key);
  } catch {}
};
// A conversation that is encrypted (now): nothing of it stays, threads included.
export const forgetConversationDrafts = (userId: string, channelId: string, store = here()) => {
  const own = conversation(userId, channelId);
  drop(store, own, (key) => key === own || key.startsWith(`${own}:`));
  const unsent = unsentKey(userId, channelId);
  drop(store, unsent, (key) => key === unsent);
};
// Whether forgetChatDrafts() would lose something, of anyone on this device.
export function anyChatDrafts(store = here(), now = Date.now()) {
  if ([...unsentTab.values()].some((list) => list.length)) return true;
  try {
    return !!store && (keys(store, UNSENT_PREFIX).length > 0 || keys(store, PREFIX).some((key) => parse(store.getItem(key), now)));
  } catch {
    return false;
  }
}
// Of one account, or of everyone on this device (signing out).
// What was not sent goes with them (lib/chat-outbox.ts).
export const forgetChatDrafts = (userId?: string, store = here()) => {
  drop(store, userId ? `${PREFIX}${userId}:` : PREFIX);
  drop(store, userId ? `${UNSENT_PREFIX}${userId}:` : UNSENT_PREFIX);
  forgetUnsentInTab(userId ? `${UNSENT_PREFIX}${userId}:` : UNSENT_PREFIX);
};
