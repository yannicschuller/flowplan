// Sending later, snoozing, follow-up reminders and filter rules of the mail
// client (docs/specs/mail.md "Organising"). Everything here lives in the
// encrypted vault (lib/mail-app/accounts.ts `organise`) and is acted on by
// the person's open, unlocked Flowplan tabs (components/mail/organise.ts) –
// the server never sees a rule, a due time or a mail, so nothing happens
// while no device has Mail open. Pure (the clock is passed in), for
// tests/mail-organise.test.ts.

// ---- Filter rules ----

export type RuleField = "from" | "to" | "subject" | "contains" | "listId";
export type RuleCondition = { field: RuleField; value: string };
export type RuleActions = {
  // A folder path of the account (moved last, after the flags).
  move: string | null;
  markRead: boolean;
  flag: boolean;
  // An IMAP keyword (lib/mail-app/organise.ts keywordOf); empty: none.
  label: string;
};
export type FilterRule = {
  id: string;
  name: string;
  // The account it is for; null: every account (a move needs one account).
  accountId: string | null;
  enabled: boolean;
  // "all": every condition must match, "any": one is enough.
  match: "all" | "any";
  conditions: RuleCondition[];
  actions: RuleActions;
};

// ---- Sending later ----

export type ScheduledSend = {
  id: string;
  accountId: string;
  // When it goes (epoch ms).
  due: number;
  // The message waits as a draft in the account's Drafts folder: where, and
  // its Message-ID to find it again when the UID changed.
  folder: string;
  uid: number | null;
  messageId: string;
  // SMTP envelope (Bcc only here: it is not in the message's header).
  from: string;
  to: string[];
  // For the "Geplant" list.
  subject: string;
  recipients: string;
  // The mail it answers (marked \Answered after sending), in `account` where
  // that is another one than it goes out from.
  answered: { account?: string; folder: string; uid: number } | null;
  // "Erinnern, wenn keine Antwort" after sending: days, 0 for none.
  remindDays: number;
  // A tab sending it now (another tab leaves it alone until `at` + 5 min).
  claim: { by: string; at: number } | null;
  // The last attempt failed: shown, sent again only on a click.
  error: string;
};

// ---- Snoozing ----

export type SnoozedMail = {
  id: string;
  accountId: string;
  // The "Zurückgestellt" folder it waits in, and where it goes back to.
  folder: string;
  back: string;
  messageIds: string[];
  due: number;
  subject: string;
};

// ---- Follow-up reminders ----

export type FollowUp = {
  id: string;
  accountId: string;
  messageId: string;
  subject: string;
  recipients: string;
  sentAt: number;
  due: number;
  // Due and no answer found: shown until dismissed.
  fired: boolean;
};

export type OrganiseState = {
  rules: FilterRule[];
  scheduled: ScheduledSend[];
  snoozed: SnoozedMail[];
  followUps: FollowUp[];
};

export const MAX_RULES = 100;
export const MAX_CONDITIONS = 10;
export const MAX_SCHEDULED = 50;
export const MAX_SNOOZED = 300;
export const MAX_FOLLOW_UPS = 200;
export const REMIND_CHOICES = [0, 1, 2, 3, 5, 7, 14] as const;
// A send that is due longer ago than this when a tab first sees it is not
// sent without asking (the device was off): the person decides.
export const OVERDUE_ASK_MS = 10 * 60_000;
// A claim older than this is taken over (the tab that claimed it closed).
export const CLAIM_STALE_MS = 5 * 60_000;
// The folder snoozed mail waits in, created when missing.
export const SNOOZE_FOLDER_NAMES = ["Zurückgestellt", "Snoozed"] as const;

export const emptyOrganise = (): OrganiseState => ({ rules: [], scheduled: [], snoozed: [], followUps: [] });

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const id = (value: unknown) => (typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null);
const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : null);
const FIELDS: RuleField[] = ["from", "to", "subject", "contains", "listId"];

// An IMAP keyword from a label a person typed: letters, digits and _-. only
// (RFC 3501 atom without the specials), never a system flag.
export function keywordOf(label: string): string {
  return label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_.-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 60);
}

// The labels of a message as the list shows them: keywords, without the
// system flags and the well-known keywords of clients and servers.
const KNOWN_KEYWORDS = /^(\$|nonjunk$|junk$|notjunk$|old$|forwarded$|redirected$)/i;
export function labelsOf(flags: readonly string[]): string[] {
  return flags.filter((f) => !f.startsWith("\\") && !KNOWN_KEYWORDS.test(f)).slice(0, 5);
}

export function normalizeRule(raw: unknown): FilterRule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const ruleId = id(r.id);
  if (!ruleId) return null;
  const conditions = Array.isArray(r.conditions)
    ? r.conditions
        .filter((c): c is RuleCondition => !!c && typeof c === "object" && FIELDS.includes((c as RuleCondition).field) && typeof (c as RuleCondition).value === "string")
        .map((c) => ({ field: c.field, value: c.value.trim().slice(0, 200) }))
        .filter((c) => c.value)
        .slice(0, MAX_CONDITIONS)
    : [];
  if (!conditions.length) return null;
  const a = (r.actions && typeof r.actions === "object" ? r.actions : {}) as Record<string, unknown>;
  const actions: RuleActions = {
    move: typeof a.move === "string" && a.move ? a.move.slice(0, 500) : null,
    markRead: a.markRead === true,
    flag: a.flag === true,
    label: keywordOf(text(a.label, 60)),
  };
  const accountId = typeof r.accountId === "string" && /^[a-z0-9]{1,32}$/.test(r.accountId) ? r.accountId : null;
  // A move without an account would need the same folder everywhere.
  if (!accountId) actions.move = null;
  return {
    id: ruleId,
    name: text(r.name, 100),
    accountId,
    enabled: r.enabled !== false,
    match: r.match === "any" ? "any" : "all",
    conditions,
    actions,
  };
}

// Whether a rule does anything at all.
export const ruleActs = (rule: FilterRule) => !!(rule.actions.move || rule.actions.markRead || rule.actions.flag || rule.actions.label);

// One IMAP SEARCH per condition (lib/mail/imap.ts SearchQuery), combined by
// combineHits: the provider does the matching (it has the mail anyway), so
// "contains" covers the whole text without downloading anything. All are
// substring matches without regard to case (RFC 3501).
export type ConditionSearch = { from?: string; to?: string; subject?: string; text?: string; header?: { name: string; value: string } };
export function conditionSearch(condition: RuleCondition): ConditionSearch {
  const value = condition.value.trim();
  switch (condition.field) {
    case "from":
      return { from: value };
    case "to":
      return { to: value };
    case "subject":
      return { subject: value };
    case "contains":
      return { text: value };
    case "listId":
      // "<news.example.org>" or a part of it.
      return { header: { name: "List-Id", value: value.replace(/^<|>$/g, "") } };
  }
}

export function combineHits(match: "all" | "any", hits: number[][]): number[] {
  if (!hits.length) return [];
  let result: Set<number>;
  if (match === "any") result = new Set(hits.flat());
  else {
    result = new Set(hits[0]);
    for (const list of hits.slice(1)) {
      const next = new Set(list);
      result = new Set([...result].filter((uid) => next.has(uid)));
    }
  }
  return [...result].sort((a, b) => a - b);
}

// The rules for one account, in their order, enabled and doing something.
export const rulesFor = (rules: FilterRule[], accountId: string) => rules.filter((r) => r.enabled && ruleActs(r) && (r.accountId === null || r.accountId === accountId));

// What to do with the messages a run found: flags per keyword set and one
// move per target; a message a rule moved is left alone by the rules after
// it (it is not in the inbox any more).
export type RulePlan = { seen: number[]; flagged: number[]; labels: Map<string, number[]>; moves: Map<string, number[]> };
export function planRules(matches: { rule: FilterRule; uids: number[] }[]): RulePlan {
  const moved = new Set<number>();
  const seen = new Set<number>(),
    flagged = new Set<number>();
  const labels = new Map<string, Set<number>>(),
    moves = new Map<string, Set<number>>();
  for (const { rule, uids } of matches) {
    const left = uids.filter((uid) => !moved.has(uid));
    if (!left.length) continue;
    if (rule.actions.markRead) left.forEach((u) => seen.add(u));
    if (rule.actions.flag) left.forEach((u) => flagged.add(u));
    if (rule.actions.label) {
      const set = labels.get(rule.actions.label) ?? new Set<number>();
      left.forEach((u) => set.add(u));
      labels.set(rule.actions.label, set);
    }
    if (rule.actions.move) {
      const set = moves.get(rule.actions.move) ?? new Set<number>();
      left.forEach((u) => {
        set.add(u);
        moved.add(u);
      });
      moves.set(rule.actions.move, set);
    }
  }
  const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b);
  return {
    seen: sorted(seen),
    flagged: sorted(flagged),
    labels: new Map([...labels].map(([k, v]) => [k, sorted(v)])),
    moves: new Map([...moves].map(([k, v]) => [k, sorted(v)])),
  };
}

// ---- Normalizing the vault's part ----

function normalizeScheduled(raw: unknown): ScheduledSend | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const entryId = id(s.id),
    due = time(s.due);
  if (!entryId || !due || typeof s.accountId !== "string" || typeof s.messageId !== "string" || !s.messageId) return null;
  const to = Array.isArray(s.to) ? s.to.filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 320)).slice(0, 500) : [];
  if (!to.length || typeof s.from !== "string" || typeof s.folder !== "string") return null;
  const answered = s.answered && typeof s.answered === "object" ? (s.answered as { account?: unknown; folder?: unknown; uid?: unknown }) : null;
  const claim = s.claim && typeof s.claim === "object" ? (s.claim as { by?: unknown; at?: unknown }) : null;
  return {
    id: entryId,
    accountId: s.accountId.slice(0, 32),
    due,
    folder: s.folder.slice(0, 500),
    uid: time(s.uid),
    messageId: s.messageId.slice(0, 500),
    from: s.from.slice(0, 320),
    to,
    subject: text(s.subject, 300),
    recipients: text(s.recipients, 500),
    answered: answered && typeof answered.folder === "string" && time(answered.uid) ? { ...(typeof answered.account === "string" ? { account: answered.account.slice(0, 32) } : {}), folder: answered.folder, uid: time(answered.uid)! } : null,
    remindDays: (REMIND_CHOICES as readonly number[]).includes(s.remindDays as number) ? (s.remindDays as number) : 0,
    claim: claim && typeof claim.by === "string" && time(claim.at) ? { by: claim.by.slice(0, 64), at: time(claim.at)! } : null,
    error: text(s.error, 300),
  };
}

function normalizeSnoozed(raw: unknown): SnoozedMail | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const entryId = id(s.id),
    due = time(s.due);
  const messageIds = Array.isArray(s.messageIds) ? s.messageIds.filter((x): x is string => typeof x === "string" && !!x).map((x) => x.slice(0, 500)).slice(0, 100) : [];
  if (!entryId || !due || typeof s.accountId !== "string" || typeof s.folder !== "string" || !messageIds.length) return null;
  return { id: entryId, accountId: s.accountId.slice(0, 32), folder: s.folder.slice(0, 500), back: text(s.back, 500) || "INBOX", messageIds, due, subject: text(s.subject, 300) };
}

function normalizeFollowUp(raw: unknown): FollowUp | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  const entryId = id(f.id),
    due = time(f.due);
  if (!entryId || !due || typeof f.accountId !== "string" || typeof f.messageId !== "string" || !f.messageId) return null;
  return {
    id: entryId,
    accountId: f.accountId.slice(0, 32),
    messageId: f.messageId.slice(0, 500),
    subject: text(f.subject, 300),
    recipients: text(f.recipients, 500),
    sentAt: time(f.sentAt) ?? due,
    due,
    fired: f.fired === true,
  };
}

const list = <T>(raw: unknown, parse: (x: unknown) => T | null, max: number, key: (x: T) => string) => {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const parsed = parse(item);
    if (!parsed || seen.has(key(parsed))) continue;
    seen.add(key(parsed));
    out.push(parsed);
    if (out.length >= max) break;
  }
  return out;
};

export function normalizeOrganise(raw: unknown): OrganiseState {
  if (!raw || typeof raw !== "object") return emptyOrganise();
  const o = raw as Record<string, unknown>;
  return {
    rules: list(o.rules, normalizeRule, MAX_RULES, (r) => r.id),
    scheduled: list(o.scheduled, normalizeScheduled, MAX_SCHEDULED, (s) => s.id),
    snoozed: list(o.snoozed, normalizeSnoozed, MAX_SNOOZED, (s) => s.id),
    followUps: list(o.followUps, normalizeFollowUp, MAX_FOLLOW_UPS, (f) => f.id),
  };
}

// ---- Due work ----

// Scheduled sends a tab may act on now: those due and not claimed by
// another tab in the last minutes, not failed. `firstLook`: what this tab
// sees right after unlocking – then a send due longer than OVERDUE_ASK_MS
// ago is asked about, not sent (the device was off; it may be stale).
export function dueSends(scheduled: ScheduledSend[], now: number, me: string, seenSince: number) {
  const send: ScheduledSend[] = [],
    ask: ScheduledSend[] = [];
  for (const s of scheduled) {
    if (s.due > now || s.error) continue;
    if (s.claim && s.claim.by !== me && now - s.claim.at < CLAIM_STALE_MS) continue;
    // Due while this tab was watching (or only just before): it goes.
    if (s.due >= seenSince - OVERDUE_ASK_MS) send.push(s);
    else ask.push(s);
  }
  return { send, ask };
}

// Claims a scheduled send for this tab, unless another tab holds a fresh
// claim. Applied to the newest vault contents on a conflict (runtime.update),
// so two tabs never both hold it.
export function claimSend(state: OrganiseState, sendId: string, me: string, now: number): OrganiseState {
  return {
    ...state,
    scheduled: state.scheduled.map((s) => (s.id === sendId && (!s.claim || s.claim.by === me || now - s.claim.at >= CLAIM_STALE_MS) ? { ...s, claim: { by: me, at: now } } : s)),
  };
}
export const holdsClaim = (state: OrganiseState, sendId: string, me: string) => state.scheduled.find((s) => s.id === sendId)?.claim?.by === me;

export const dueSnoozed = (snoozed: SnoozedMail[], now: number) => snoozed.filter((s) => s.due <= now);
export const dueFollowUps = (followUps: FollowUp[], now: number) => followUps.filter((f) => !f.fired && f.due <= now);

// Whether a message answers one with this Message-ID (In-Reply-To or
// References name it).
export function answers(messageId: string, reply: { inReplyTo?: string | null; references?: string | string[] | null }): boolean {
  const target = messageId.trim().toLowerCase();
  const ids = [reply.inReplyTo ?? "", ...(Array.isArray(reply.references) ? reply.references : (reply.references ?? "").split(/\s+/))].map((x) => x.trim().toLowerCase());
  return ids.includes(target);
}

// ---- Choosing a time ----

// The quick choices for "Später senden" and "Zurückstellen", in the
// browser's local time: later today (3 hours, when that is still today
// before 21:00), tomorrow morning, tomorrow afternoon (sending only), next
// Monday morning. Each with its time; the dialog adds a free date and time.
export type TimeChoice = { key: "later" | "tomorrow" | "afternoon" | "monday"; at: number };
export function timeChoices(now: Date, kind: "send" | "snooze"): TimeChoice[] {
  const at = (days: number, hour: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, 0, 0, 0);
    return d.getTime();
  };
  const out: TimeChoice[] = [];
  const later = new Date(now.getTime() + 3 * 3600_000);
  if (kind === "snooze" && later.getDate() === now.getDate() && later.getHours() < 21) {
    later.setMinutes(0, 0, 0);
    out.push({ key: "later", at: later.getTime() });
  }
  out.push({ key: "tomorrow", at: at(1, 8) });
  if (kind === "send") out.push({ key: "afternoon", at: at(1, 13) });
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  out.push({ key: "monday", at: at(toMonday, 8) });
  return out;
}

// A <input type="datetime-local"> value ("2026-12-22T09:30") in local time,
// and back. Null for what is not a time.
export function localInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromLocalInput(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

// A random id for vault entries.
export function newEntryId(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  return Array.from(random(16), (byte) => alphabet[byte & 31]).join("");
}

// Replaces the Date header of a message waiting as a draft with the time it
// really goes out (the rest stays byte for byte).
export function withDate(raw: Uint8Array, date: string): Uint8Array {
  const head = new TextDecoder("latin1").decode(raw.subarray(0, Math.min(raw.length, 64 * 1024)));
  const end = head.search(/\r?\n\r?\n/);
  if (end < 0) return raw;
  const match = /(^|\n)Date:[^\r\n]*(\r?\n[ \t][^\r\n]*)*/i.exec(head.slice(0, end));
  if (!match) return raw;
  const start = match.index + match[1].length;
  const stop = match.index + match[0].length;
  const encoder = new TextEncoder();
  const before = raw.subarray(0, start),
    after = raw.subarray(stop);
  const line = encoder.encode(`Date: ${date}`);
  const out = new Uint8Array(before.length + line.length + after.length);
  out.set(before, 0);
  out.set(line, before.length);
  out.set(after, before.length + line.length);
  return out;
}

// The Message-ID header of a raw message, lower-cased, or "".
export function messageIdOf(raw: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(raw.subarray(0, Math.min(raw.length, 64 * 1024)));
  const end = head.search(/\r?\n\r?\n/);
  const unfolded = (end < 0 ? head : head.slice(0, end)).replace(/\r?\n[ \t]+/g, " ");
  const m = /(?:^|\n)Message-ID:\s*(<[^>\r\n]+>)/i.exec(unfolded);
  return m ? m[1].toLowerCase() : "";
}
