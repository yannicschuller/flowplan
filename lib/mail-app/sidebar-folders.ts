// Collapsed mail accounts in the sidebar (#1911, components/mail/
// mail-sidebar.tsx): which folders of an account stay visible while it is
// collapsed, and which accounts are. The folders are mail content, so the
// choice lives in the person's vault (`collapsedFolders` of its settings, by
// account id – also for a shared mailbox, whose own data nobody else's
// sidebar reads). Whether an account is collapsed changes with every click:
// kept on this device per person, account ids only, never in the vault.
// Pure (storage passed in), for tests/mail-sidebar-folders.test.ts.
import type { FolderEntry } from "./inbox";
import { INBOX } from "./route";

// ---- The folders that stay visible ----

export type CollapsedFolders = Record<string, string[]>;

// A folder in a choice: a special one by its use (":sent"), so it stays
// chosen when its path changes; any other by its path ("/Work/Projects").
export const folderKey = (f: Pick<FolderEntry, "use" | "path">) => (f.path === INBOX ? ":inbox" : f.use ? `:${f.use}` : `/${f.path}`);
export const DEFAULT_COLLAPSED = [":inbox"];
const MAX_KEYS = 500;
const ACCOUNT_ID = /^[a-z0-9]{1,32}$/;

const own = <V>(record: Record<string, V>, key: string): V | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

// The vault's value as this version understands it: broken entries are left
// out, an account without one has the default.
export function normalizeCollapsedFolders(raw: unknown, maxAccounts: number): CollapsedFolders {
  const out: CollapsedFolders = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, keys] of Object.entries(raw).filter(([id, keys]) => ACCOUNT_ID.test(id) && Array.isArray(keys)).slice(0, maxAccounts))
    out[id] = [...new Set((keys as unknown[]).filter((k): k is string => typeof k === "string" && /^[:/]./.test(k) && k.length <= 1000))].slice(0, MAX_KEYS);
  return out;
}

// The chosen folders that (still) exist, in the sidebar's order. Folders
// deleted or renamed on the server drop out; when nothing chosen is left,
// the inbox stands in. A choice of nothing stays that.
export function chosenFolders(folders: FolderEntry[], all: CollapsedFolders, account: string): FolderEntry[] {
  const keys = new Set(own(all, account) ?? DEFAULT_COLLAPSED);
  // Also by path: the server may name a folder's use only later.
  const found = folders.filter((f) => keys.has(folderKey(f)) || keys.has(`/${f.path}`));
  return found.length || !keys.size ? found : folders.filter((f) => folderKey(f) === DEFAULT_COLLAPSED[0]);
}

// A new choice for one account; the default is not stored.
export function withChosenFolders(all: CollapsedFolders, account: string, folders: FolderEntry[] | null): CollapsedFolders {
  const next = { ...all };
  delete next[account];
  const keys = folders?.map(folderKey);
  if (keys && !(keys.length === 1 && keys[0] === DEFAULT_COLLAPSED[0])) next[account] = keys;
  return next;
}

// What a collapsed account lists: the chosen folders and the open one, so
// nobody loses their place.
export function foldersWhenCollapsed(folders: FolderEntry[], all: CollapsedFolders, account: string, open: string | null): FolderEntry[] {
  const chosen = new Set(chosenFolders(folders, all, account));
  return folders.filter((f) => chosen.has(f) || f.path === open);
}

// Folders with a count in the sidebar: not the trash and spam.
export const countsUnread = (f: Pick<FolderEntry, "use">) => f.use !== "trash" && f.use !== "junk";

// Unread mail in the folders a collapsed account hides. "All mail" and
// "Flagged" show mails of the other folders, which would count twice.
export function hiddenUnread(folders: FolderEntry[], shown: FolderEntry[], unread: (path: string) => number): { count: number; inbox: boolean } {
  const hidden = folders.filter((f) => !shown.includes(f) && countsUnread(f) && f.use !== "all" && f.use !== "flagged");
  return {
    count: hidden.reduce((n, f) => n + unread(f.path), 0),
    inbox: hidden.some((f) => folderKey(f) === DEFAULT_COLLAPSED[0] && unread(f.path) > 0),
  };
}

// ---- Which accounts are collapsed (this device, per person) ----

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
// Its own entry: an older version of the client in another tab rewrites the
// mail prefs (./prefs.ts) without what it does not know.
const storageKey = (userId: string) => `flowplan-mail-collapsed:${userId}`;
const MAX_COLLAPSED = 100;

export function loadCollapsedAccounts(storage: Storage | null, userId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(storageKey(userId)) ?? "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter((x): x is string => typeof x === "string" && ACCOUNT_ID.test(x)))].slice(-MAX_COLLAPSED) : [];
  } catch {
    return [];
  }
}

export const withCollapsed = (list: string[], account: string, on: boolean) => {
  const rest = list.filter((id) => id !== account);
  return on ? [...rest, account].slice(-MAX_COLLAPSED) : rest;
};

// Read again before writing: another tab may have collapsed another account.
export function saveCollapsedAccount(storage: Storage | null, userId: string, account: string, on: boolean) {
  try {
    storage?.setItem(storageKey(userId), JSON.stringify(withCollapsed(loadCollapsedAccounts(storage, userId), account, on)));
  } catch {
    // Private mode or full storage: collapsed until the page is loaded again.
  }
}
