// A channel's rules (#951, schema 185): who writes new messages, who may
// use @channel, who starts calls, threads only, slow mode and how long the
// channel keeps its messages. Pure – the server (lib/chat.ts chatAccess,
// lib/chat-settings.ts) and the settings dialog
// (components/chat/channel-settings.tsx) decide with the same functions,
// and tests/chat-settings.test.ts checks every rule.
//
// "Channel admins": who manages the space (the workspace's owners, the
// space's owner – lib/workspace-lifecycle.ts canManageSpace), who created
// the channel, and people a channel admin promoted (chat_admins). They
// change the rules, are never slowed down and may always post.

export type PostRule = "all" | "editors" | "admins";
export type MentionRule = "all" | "admins";
export type CallRule = "all" | "editors" | "none";
export const POST_RULES: readonly PostRule[] = ["all", "editors", "admins"];
export const MENTION_RULES: readonly MentionRule[] = ["all", "admins"];
export const CALL_RULES: readonly CallRule[] = ["all", "editors", "none"];
// The choices of slow mode in seconds (the API takes any number between
// the first and the last).
export const SLOW_MODE_CHOICES = [10, 30, 60, 300, 900, 3600] as const;
export const SLOW_MODE_MIN = 5;
export const SLOW_MODE_MAX = 21_600;

export type ChannelRules = {
  post: PostRule;
  mention: MentionRule;
  call: CallRule;
  threadsOnly: boolean;
  // Seconds between two messages of one person; null: off.
  slowMode: number | null;
  // Days the channel keeps its messages; null: as the workspace.
  retentionDays: number | null;
  // A "Sprachraum" (schema 187): the channel's call is always open (see
  // voiceRoom below).
  voice: boolean;
};

// The stored columns as rules (NULL: the open default).
export function channelRules(row: {
  post_rule?: string | null;
  mention_rule?: string | null;
  call_rule?: string | null;
  threads_only?: number | null;
  slow_mode?: number | null;
  retention_days?: number | null;
  voice?: number | null;
}): ChannelRules {
  const pick = <T extends string>(value: string | null | undefined, list: readonly T[], fallback: T) => (list.includes(value as T) ? (value as T) : fallback);
  return {
    post: pick(row.post_rule, POST_RULES, "all"),
    mention: pick(row.mention_rule, MENTION_RULES, "all"),
    call: pick(row.call_rule, CALL_RULES, "all"),
    threadsOnly: !!Number(row.threads_only ?? 0),
    slowMode: row.slow_mode ? Number(row.slow_mode) : null,
    retentionDays: row.retention_days ? Number(row.retention_days) : null,
    voice: !!Number(row.voice ?? 0),
  };
}

// Where a person stands in a channel: `base` – may write there at all
// (comment rights in the space, not archived, not a read-only token);
// `editor` – may edit the space; `admin` – a channel admin.
export type Standing = { base: boolean; editor: boolean; admin: boolean };

const byRule = (rule: PostRule | CallRule, s: Standing) => (rule === "all" ? true : rule === "editors" ? s.editor || s.admin : rule === "admins" ? s.admin : false);

// New messages in the channel itself (not replies in a thread).
export function mayPostTop(rules: ChannelRules, s: Standing) {
  return s.base && byRule(rules.post, s);
}
// Replies in a thread: with "threads only" everyone who may write at all
// (the post rule then limits only new messages), else the post rule.
export function mayReply(rules: ChannelRules, s: Standing) {
  return s.base && (rules.threadsOnly || byRule(rules.post, s));
}
// A reply also sent to the channel: never with "threads only".
export function mayAlsoChannel(rules: ChannelRules, s: Standing) {
  return !rules.threadsOnly && mayPostTop(rules, s);
}
export function mayMentionChannel(rules: ChannelRules, s: Standing) {
  return s.base && (rules.mention === "all" || s.admin);
}
// Starting a call (joining a running one follows the reading and writing
// rights, lib/chat-calls.ts). "none": nobody, channel admins included.
export function mayStartCall(rules: ChannelRules, s: Standing) {
  return s.base && rules.call !== "none" && byRule(rules.call, s);
}

// A voice room ("Sprachraum", schema 187) – like a Discord voice channel:
// its call is always open. One click joins (starting the call when nobody
// is in it, which follows the call rule like any channel call – joining a
// running one follows the reading and writing rights, lib/chat-calls.ts);
// there is no announcement message and nobody is rung; the people in it
// are listed under the channel in the sidebar; the text chat stays. When
// the last person leaves, the call ends and the room stays joinable.
// Only channels (not direct conversations), never archived ones.
export function mayEnterVoiceRoom(rules: ChannelRules, s: Standing, running: boolean) {
  if (!rules.voice) return false;
  return running ? true : mayStartCall(rules, s);
}
// Whether starting the channel's call posts an announcement (and may ring
// the people it mentions): never in a voice room.
export function announcesCall(rules: Pick<ChannelRules, "voice">) {
  return !rules.voice;
}
// Seconds the person still has to wait before their next message (0: now).
// Channel admins are never slowed down; the last message is any of theirs
// in the channel, replies included.
export function slowWait(rules: ChannelRules, s: Standing, lastAt: number | null, now: number) {
  if (!rules.slowMode || s.admin || lastAt === null) return 0;
  const left = lastAt + rules.slowMode * 1000 - now;
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

// A channel keeps its messages at most as long as its workspace: shorter
// or the same (null: as the workspace).
export function retentionAllowed(days: number | null, workspaceDays: number | null) {
  if (days === null) return true;
  return Number.isInteger(days) && days >= 1 && (workspaceDays === null || days <= workspaceDays);
}
// What applies: the shorter of the two (null: for good).
export function effectiveRetention(workspaceDays: number | null, channelDays: number | null) {
  if (workspaceDays === null) return channelDays;
  if (channelDays === null) return workspaceDays;
  return Math.min(workspaceDays, channelDays);
}
// Whether a new time deletes messages that stay as it is now (null: for
// good): asked before it is saved.
export const deletesSooner = (now: number | null, next: number | null) => next !== null && (now === null || next < now);

// A snooze ("Stumm für 1 Stunde", "Stumm bis morgen 8:00"): the end, in
// the person's local time. Tomorrow 8:00 is the next 8:00 after midnight.
export function snoozeEnd(kind: "hour" | "morning", now: Date) {
  if (kind === "hour") return now.getTime() + 3_600_000;
  const end = new Date(now);
  end.setDate(end.getDate() + 1);
  end.setHours(8, 0, 0, 0);
  return end.getTime();
}
// The longest snooze the server takes.
export const SNOOZE_MAX_MS = 8 * 86_400_000;
