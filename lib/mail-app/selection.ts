// Several rows of the message list chosen at once (#1902, components/mail/
// mail-view.tsx): the chosen mails by envelopeKey. A row is chosen while one
// of its mails is – a conversation stays chosen when a reply joins it – and
// a choice always acts on all mails of its rows, like the row's own menu.
// Pure, for tests/mail-selection.test.ts.
import { envelopeKey, folderWithUse, type FolderEntry, type ListedEnvelope, type ThreadRow } from "./inbox";

export type Chosen = ReadonlySet<string>;
export const NOTHING: Chosen = new Set();

export const rowChosen = (row: ThreadRow, chosen: Chosen) => chosen.size > 0 && row.messages.some((m) => chosen.has(envelopeKey(m)));
export const chosenRows = (rows: ThreadRow[], chosen: Chosen) => (chosen.size ? rows.filter((r) => rowChosen(r, chosen)) : []);

export function toggleRow(chosen: Chosen, row: ThreadRow): Chosen {
  const next = new Set(chosen);
  const on = !rowChosen(row, chosen);
  for (const m of row.messages) {
    if (on) next.add(envelopeKey(m));
    else next.delete(envelopeKey(m));
  }
  return next;
}

// The rows from `anchor` (a mail's key) to `row` join the choice; without
// the anchor in the list just the row.
export function chooseRange(rows: ThreadRow[], chosen: Chosen, anchor: string | null, row: ThreadRow): Chosen {
  const to = rows.findIndex((r) => r.key === row.key);
  const at = anchor ? rows.findIndex((r) => r.messages.some((m) => envelopeKey(m) === anchor)) : -1;
  const from = at < 0 ? to : at;
  const next = new Set(chosen);
  for (const r of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) for (const m of r.messages) next.add(envelopeKey(m));
  return next;
}

// What is no longer in the list leaves the choice; the same set when
// nothing did.
export function pruneChosen(rows: ThreadRow[], chosen: Chosen): Chosen {
  if (!chosen.size) return chosen;
  const here = new Set(rows.flatMap((r) => r.messages.map(envelopeKey)));
  const next = new Set([...chosen].filter((key) => here.has(key)));
  return next.size === chosen.size ? chosen : next;
}

// Mails by account and folder: what one command of a mail server can act on.
export function mailGroups(messages: ListedEnvelope[]) {
  const by = new Map<string, { account: string; folder: string; uids: number[] }>();
  for (const m of messages) {
    const key = `${m.account}\u0000${m.folder}`;
    const group = by.get(key) ?? by.set(key, { account: m.account, folder: m.folder, uids: [] }).get(key)!;
    group.uids.push(m.uid);
  }
  return [...by.values()];
}

// Whether deleting these mails is for good: all of them lie in the trash, or
// in a mailbox without one (once its folders are known).
export const finalRemoval = (messages: ListedEnvelope[], folders: Record<string, FolderEntry[]>) =>
  messages.length > 0 &&
  messages.every((m) => {
    const known = folders[m.account] ?? [];
    const trash = folderWithUse(known, "trash");
    return known.length > 0 && (!trash || trash.path === m.folder);
  });

// Where the chosen mails can move together: the folders of their one
// account, without the one they all are in. Null: from several accounts.
export function moveChoice<F extends { path: string; selectable: boolean }>(messages: ListedEnvelope[], folders: Record<string, F[]>): { account: string; folders: F[] } | null {
  const groups = mailGroups(messages);
  if (!groups.length || groups.some((g) => g.account !== groups[0].account)) return null;
  const { account, folder } = groups[0];
  return { account, folders: (folders[account] ?? []).filter((f) => f.selectable && !(groups.length === 1 && f.path === folder)) };
}
