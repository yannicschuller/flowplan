// Conversations of the message list (docs/specs/mail.md "Conversations"):
// mails of one thread by Message-ID, In-Reply-To and References; where the
// server answered UID THREAD (RFC 5256, REFERENCES), its grouping as well;
// failing both, a reply ("Re: …", "AW: …", "Fwd: …") that names no mail
// of the list joins the newest conversation with the same subject, if that
// one's last mail is at most THREAD_WINDOW_MS older. Pure, for
// tests/mail-threads.test.ts.
import { normalizeSubject } from "../mail/mime";

// A reply this much younger than a conversation's last mail with the same
// subject still joins it by subject alone.
export const THREAD_WINDOW_MS = 14 * 86_400_000;

export type ThreadMember = {
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string[] | null;
  subject: string;
  date: number;
  // The server's conversation (UID THREAD), unique within the list.
  serverThread?: string | null;
};

// Message-IDs in a header value, with their angle brackets, lower-case
// (the comparison only; mail keeps its own spelling).
export function idsOf(value: string | string[] | null | undefined): string[] {
  if (!value) return [];
  const text = Array.isArray(value) ? value.join(" ") : value;
  return (text.match(/<[^<>\s]+>/g) ?? []).map((id) => id.toLowerCase());
}

const subjectKey = (subject: string) => normalizeSubject(subject).toLowerCase().replace(/\s+/g, " ");
const isReplyish = (subject: string) => subjectKey(subject) !== subject.trim().toLowerCase().replace(/\s+/g, " ");

// The conversations, each oldest first; the conversations newest first.
export function buildThreads<T extends ThreadMember>(messages: T[], options: { windowMs?: number } = {}): T[][] {
  const windowMs = options.windowMs ?? THREAD_WINDOW_MS;
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    let node = key;
    while (node !== root) {
      const next = parent.get(node)!;
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  const keyOf = (index: number) => `#${index}`;
  const known = new Set<string>();
  messages.forEach((m) => idsOf(m.messageId).forEach((id) => known.add(id)));
  const linked: boolean[] = [];
  messages.forEach((m, index) => {
    const key = keyOf(index);
    union(key, key);
    for (const id of idsOf(m.messageId)) union(key, `m:${id}`);
    const refs = [...idsOf(m.references ?? null), ...idsOf(m.inReplyTo)];
    // A parent outside the list still joins two of its replies.
    for (const id of refs) union(key, `m:${id}`);
    if (m.serverThread) union(key, `s:${m.serverThread}`);
    linked[index] = refs.some((id) => known.has(id)) || !!m.serverThread;
  });
  // The subject: oldest first, each subject's newest conversation remembered.
  const order = messages.map((_, i) => i).sort((a, b) => messages[a].date - messages[b].date);
  const latest = new Map<string, { key: string; date: number }>();
  for (const index of order) {
    const m = messages[index];
    const subject = subjectKey(m.subject ?? "");
    if (!subject) continue;
    const key = keyOf(index);
    const before = latest.get(subject);
    if (before && !linked[index] && isReplyish(m.subject) && m.date - before.date <= windowMs) union(before.key, key);
    latest.set(subject, { key: before && find(before.key) === find(key) ? before.key : key, date: m.date });
  }
  const groups = new Map<string, T[]>();
  messages.forEach((m, index) => {
    const root = find(keyOf(index));
    const group = groups.get(root);
    if (group) group.push(m);
    else groups.set(root, [m]);
  });
  const threads = [...groups.values()].map((group) => group.sort((a, b) => a.date - b.date));
  return threads.sort((a, b) => b[b.length - 1].date - a[a.length - 1].date);
}

// The server's answer to UID THREAD as a conversation per UID: the first
// UID of each group names it.
export function serverThreadIds(groups: number[][]): Map<number, number> {
  const out = new Map<number, number>();
  for (const group of groups) if (group.length > 1) for (const uid of group) out.set(uid, group[0]);
  return out;
}
