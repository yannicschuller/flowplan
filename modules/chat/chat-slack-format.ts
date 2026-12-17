// The Slack export's format (#951, modules/chat/chat-slack-import.ts) – pure, for the
// import and the tests: where the files of a standard export lie, its
// people and conversations, and Slack's "mrkdwn" as the chat's Markdown and
// tokens (modules/chat/chat-messages.ts).
//
// A standard export (Slack: Workspace settings → Import/Export Data) is a
// ZIP with users.json, channels.json (public channels) and one folder per
// channel of daily files (2024-03-01.json, an array of messages). An export
// of all conversations ("Business+"/"Enterprise", or a tool) also has
// groups.json (private channels), dms.json (direct messages, folders named
// by their id) and mpims.json (group messages, folders named by their
// name). Files are links that need a Slack sign-in – unless the ZIP carries
// them (some tools put them under a folder named by the file's id).
import { z } from "zod";
import iamcal from "emojibase-data/en/shortcodes/iamcal.json";

export type SlackUser = { id: string; name: string; email: string | null; bot: boolean; deleted: boolean };
export type SlackConversationKind = "public" | "private" | "dm" | "mpim";
export type SlackConversation = {
  id: string;
  name: string;
  kind: SlackConversationKind;
  members: string[];
  topic: string | null;
  archived: boolean;
  created: number | null;
  // The folder of its daily files, below the export's root.
  folder: string;
};
export type SlackFile = { id: string; name: string; url: string | null };
export type SlackReaction = { name: string; users: string[] };
export type SlackMessage = {
  ts: string;
  threadTs: string | null;
  user: string | null;
  // A bot's or an integration's name (no account).
  username: string | null;
  subtype: string | null;
  text: string;
  edited: string | null;
  files: SlackFile[];
  reactions: SlackReaction[];
};

const slackList = z.custom<unknown[]>(Array.isArray);
type SlackValue = z.infer<typeof slackList>[number];
const isText = (v: SlackValue): v is string => z.util.getParsedType(v) === "string";
const str = (v: SlackValue) => isText(v) ? v : null;
const arr = (v: Parameters<typeof slackList.safeParse>[0]) => v == null ? [] : slackList.safeParse(v).data ?? [];
const obj = (v: SlackValue) => z.util.isObject(v) ? v : {};
const SLACK_ID = /^[A-Z0-9]{2,30}$/;

// The export's root: the folder holding users.json (Slack's ZIP has none,
// a re-packed one often one).
export function exportRoot(names: Iterable<string>): string | null {
  let best: string | null = null;
  for (const name of names) {
    const m = /^(.*\/)?users\.json$/.exec(name);
    if (!m) continue;
    const root = m[1] ?? "";
    if (best === null || root.length < best.length) best = root;
  }
  return best;
}

export function parseUsers(json: Parameters<typeof arr>[0]): SlackUser[] {
  return arr(json)
    .map((raw) => {
      const u = obj(raw);
      const profile = obj(u.profile);
      const id = str(u.id);
      if (!id || !SLACK_ID.test(id)) return null;
      const name = (str(u.real_name) || str(profile.real_name) || str(profile.display_name) || str(u.name) || id).trim();
      const email = str(profile.email)?.trim().toLowerCase() || null;
      return { id, name: cleanName(name) || id, email: email && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null, bot: u.is_bot === true || id === "USLACKBOT", deleted: u.deleted === true };
    })
    .filter((u): u is SlackUser => !!u);
}

export function parseConversations(json: Parameters<typeof arr>[0], kind: SlackConversationKind): SlackConversation[] {
  return arr(json)
    .map((raw) => {
      const c = obj(raw);
      const id = str(c.id);
      if (!id || !SLACK_ID.test(id)) return null;
      const members = arr(c.members).filter((m): m is string => isText(m) && SLACK_ID.test(m));
      // Direct messages have no name: their folder is their id.
      const name = kind === "dm" ? id : str(c.name) || id;
      if (/[/\\]|^\.\.?$/.test(name)) return null;
      const created = Number(c.created);
      return {
        id,
        name: cleanName(name) || id,
        kind,
        members: [...new Set(members)],
        topic: cleanName(str(obj(c.topic).value) || str(obj(c.purpose).value) || "") || null,
        archived: c.is_archived === true,
        created: Number.isFinite(created) && created > 0 ? created * 1000 : null,
        folder: name,
      };
    })
    .filter((c): c is SlackConversation => !!c);
}

// One daily file's messages.
export function parseMessages(json: Parameters<typeof arr>[0]): SlackMessage[] {
  const out: SlackMessage[] = [];
  for (const raw of arr(json)) {
    const m = obj(raw);
    const ts = str(m.ts);
    if (!ts || !/^\d{1,12}(\.\d{1,9})?$/.test(ts)) continue;
    const threadTs = str(m.thread_ts);
    out.push({
      ts,
      threadTs: threadTs && /^\d{1,12}(\.\d{1,9})?$/.test(threadTs) ? threadTs : null,
      user: str(m.user) && SLACK_ID.test(str(m.user)!) ? str(m.user) : null,
      username: str(m.username) || str(obj(m.user_profile).real_name) || str(obj(m.bot_profile).name) || null,
      subtype: str(m.subtype),
      text: str(m.text) ?? "",
      edited: str(obj(m.edited).ts),
      files: arr(m.files)
        .map((f) => {
          const file = obj(f);
          const id = str(file.id);
          if (!id || !SLACK_ID.test(id)) return null;
          return { id, name: cleanName(str(file.name) || str(file.title) || id) || id, url: safeUrl(str(file.permalink) || str(file.url_private)) };
        })
        .filter((f): f is SlackFile => !!f),
      reactions: arr(m.reactions)
        .map((r) => {
          const reaction = obj(r);
          const name = str(reaction.name);
          return name ? { name, users: arr(reaction.users).filter(isText) } : null;
        })
        .filter((r): r is SlackReaction => !!r),
    });
  }
  return out;
}

// Messages of these kinds are not conversation (joins, topic changes, …).
const SKIPPED_SUBTYPES = new Set([
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
  "channel_name",
  "channel_archive",
  "channel_unarchive",
  "group_join",
  "group_leave",
  "group_topic",
  "group_purpose",
  "group_name",
  "group_archive",
  "group_unarchive",
  "bot_add",
  "bot_remove",
  "pinned_item",
  "unpinned_item",
  "tombstone",
  "joiner_notification",
  "reminder_add",
  "sh_room_created",
  "huddle_thread",
]);
export const importedSubtype = (subtype: string | null) => !subtype || !SKIPPED_SUBTYPES.has(subtype);

// Slack's timestamp ("1700000000.000200") as milliseconds, and an order
// that keeps the microseconds.
export const tsMillis = (ts: string) => Math.floor(Number(ts) * 1000);
export function compareTs(a: string, b: string) {
  const [as, af = ""] = a.split("."),
    [bs, bf = ""] = b.split(".");
  return Number(as) - Number(bs) || Number(af.padEnd(9, "0")) - Number(bf.padEnd(9, "0"));
}

// A name without control characters or angle brackets (the chat's rule
// for channel names, modules/chat/chat.ts).
export function cleanName(value: string, max = 80) {
  return value
    .replace(/[^ -\uffff]|[\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}
function safeUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// ---- Emoji ----

let shortcodes: Map<string, string> | null = null;
// Slack's short names (":thumbsup:", ":+1:") as emoji – Slack uses iamcal's
// list; skin tones as ":thumbsup::skin-tone-3:". Null for custom emoji.
export function slackEmoji(name: string): string | null {
  if (!shortcodes) {
    shortcodes = new Map();
    for (const [hexcode, codes] of Object.entries(iamcal)) {
      const emoji = String.fromCodePoint(...hexcode.split("-").map((h) => parseInt(h, 16)));
      for (const code of Array.isArray(codes) ? codes : [codes]) if (!shortcodes.has(code)) shortcodes.set(code, emoji);
    }
  }
  const [base, tone] = name.toLowerCase().split("::");
  const emoji = shortcodes.get(base);
  if (!emoji) return null;
  const skin = /^skin-tone-([2-6])$/.exec(tone ?? "");
  return skin ? emoji + String.fromCodePoint(0x1f3fb + Number(skin[1]) - 2) : emoji;
}

// ---- mrkdwn ----

export type MrkdwnRefs = {
  // A Slack user: the token of their account here, else their name (the
  // label of <@U123|name> when the text carries one).
  user: (id: string, label: string | null) => { token: string } | { name: string };
  // A Slack channel's name (Flowplan has no channel tokens).
  channel: (id: string) => string | null;
  // @here/@channel/@everyone as plain words, never as the <!channel> token
  // (incoming webhooks, modules/chat/chat-webhook-format.ts: nobody is notified).
  plainBroadcast?: boolean;
};
const decode = (text: string) =>
  text
    .replace(/&lt;(?=[@#!])/g, "<​")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

// Slack's text as the chat's Markdown: people as <@account> (or @Name),
// @here/@channel/@everyone as <!channel>, channels as #name, links as
// [text](url), *bold* as **bold**, ~strike~ as ~~strike~~, :emoji: as
// emoji; code (``` and `) stays as it is.
export function slackToMarkdown(text: string, refs: MrkdwnRefs): string {
  const parts = text.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts
    .map((part, i) => (i % 2 ? decode(part) : outsideCode(part, refs)))
    .join("")
    .replace(/\r\n?/g, "\n")
    .trim();
}
const tokenBoundary = "\0";
const tokenPattern = new RegExp(`${tokenBoundary}(\\d+)${tokenBoundary}`, "g");
function outsideCode(text: string, refs: MrkdwnRefs) {
  const tokens: string[] = [];
  const keep = (value: string) => `${tokenBoundary}${tokens.push(value) - 1}${tokenBoundary}`;
  let out = text.replace(/<([^<>\n]{1,2000})>/g, (_, inner: string) => {
    const [target, label] = splitLabel(inner);
    if (target.startsWith("@")) {
      const person = refs.user(target.slice(1), label ? decode(label) : null);
      return keep("token" in person ? person.token : `@${person.name}`);
    }
    if (target.startsWith("#")) {
      const name = label || refs.channel(target.slice(1)) || target.slice(1);
      return keep(`#${decode(name)}`);
    }
    if (target.startsWith("!")) {
      const command = target.slice(1);
      if (/^(here|channel|everyone)$/.test(command)) return keep(refs.plainBroadcast ? `@${command}` : "<!channel>");
      if (command.startsWith("subteam^")) return keep(decode(label || "@team"));
      return keep(decode(label || ""));
    }
    if (/^(https?:|mailto:)/i.test(target)) {
      const url = decode(target);
      const shown = label ? decode(label) : url.replace(/^mailto:/i, "");
      if (shown === url || `mailto:${shown}`.toLowerCase() === url.toLowerCase()) return keep(shown);
      return keep(`[${shown.replace(/[[\]]/g, "")}](${url.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)})`);
    }
    return keep(decode(label || target));
  });
  out = decode(out)
    // *bold* → **bold**, ~strike~ → ~~strike~~ (Slack's markers stand at word edges).
    .replace(/(^|[\s(>_~])\*([^*\n]+?)\*(?=$|[\s.,!?;:)_~])/g, "$1**$2**")
    .replace(/(^|[\s(>_*])~([^~\n]+?)~(?=$|[\s.,!?;:)_*])/g, "$1~~$2~~")
    .replace(/:([a-z0-9_+'-]+(?:::skin-tone-[2-6])?):/gi, (whole, name: string) => slackEmoji(name) ?? whole);
  return out.replace(tokenPattern, (_, n: string) => tokens[Number(n)]);
}
function splitLabel(inner: string): [string, string | null] {
  const bar = inner.indexOf("|");
  return bar < 0 ? [inner, null] : [inner.slice(0, bar), inner.slice(bar + 1)];
}
