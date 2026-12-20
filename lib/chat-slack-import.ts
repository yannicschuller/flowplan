// "Slack-Export importieren" (#951): a standard Slack export (ZIP,
// lib/chat-slack-format.ts) becomes the chat's conversations in a space.
//
//   - Who: the workspace's owners, with chat on, into a space they may edit
//     that is not end-to-end encrypted (the server would write readable text
//     there). Not with a read-only token.
//   - Upload (POST /api/import/slack, the raw ZIP): streamed to disk like the
//     other imports (lib/importers/upload.ts) – at most
//     FLOWPLAN_SLACK_IMPORT_MAX_MB (500 MB by default) – and read with the
//     ZIP import's safeguards (lib/archive.ts readZipFile: entry count,
//     sizes, compression ratio, names, a total for everything unpacked).
//     The answer is a preview: the conversations and Slack's people with the
//     member each is matched to by e-mail address (users.json
//     profile.email); the upload waits for the import (or "discard").
//   - The import (a background job, lib/background-jobs.ts launchJob):
//     public channels become public channels of the space, private ones
//     (groups.json) private channels with the matched members, direct and
//     group messages (dms.json, mpims.json) direct conversations when every
//     member is matched – else they are skipped. The page's mapping step may
//     match people by hand or leave them unmatched: their messages show
//     "Name (Slack)" (chat_messages.import_author) – no account is made.
//     Threads stay threads (thread_ts; "also sent to the channel" kept),
//     reactions of matched people stay reactions, mrkdwn becomes the chat's
//     Markdown and tokens, files become links – or, when the ZIP carries
//     them, files of the conversation (lib/chat-files.ts).
//   - Order and time: the messages keep Slack's time (created_at) and are
//     numbered in that order (seq stays monotonic per conversation; an
//     import into a conversation with newer messages appends after them).
//     What the workspace's retention would delete at once is skipped.
//   - Again: a conversation remembers where it came from
//     (chat_channels.import_key "slack:<id>"), a message its Slack time
//     (chat_messages.import_key "slack:<ts>") – a second import of the same
//     (or a newer) export adds only what is new.
//   - Nobody is notified; the imported history counts as read for whoever
//     had read everything before.
import { z } from "zod";
import { closeSync, mkdirSync, openSync, readSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { all, audit, id, one, run, sql, transaction } from "./db";
import { HttpError } from "./auth";
import { spaceRole } from "./permissions";
import { encryptedSpace } from "./e2ee-server";
import { requireModuleIn } from "./workspace-modules";
import { readZipFile } from "./archive";
import { writeZipData, zipText, type ZipData } from "./zip-file";
import { jobProgress } from "./background-jobs";
import { chatsChanged } from "./workspace-live";
import {
  cleanName,
  compareTs,
  exportRoot,
  importedSubtype,
  parseConversations,
  parseMessages,
  parseUsers,
  slackEmoji,
  slackToMarkdown,
  tsMillis,
  type SlackConversation,
  type SlackMessage,
  type SlackUser,
} from "./chat-slack-format";
import type { Identity, Space } from "./types";

export const SLACK_IMPORT_DEFAULT_MB = 500;
export const SLACK_LIMITS = { entries: 250_000, conversations: 5_000, users: 50_000, messages: 1_000_000, textMax: 8000 } as const;
const MAX_ENV_MB = 20480;
const SLACK_ID = /^[A-Z0-9]{2,30}$/;

export const SLACK_TEXTS = {
  owners: "Einen Slack-Export importieren nur die Eigentümer des Arbeitsbereichs.",
  space: "Bereich nicht gefunden.",
  spaceRights: "In diesen Bereich darfst du keine Kanäle erstellen.",
  encrypted: "In verschlüsselte Bereiche lässt sich kein Slack-Export importieren.",
  noExport: "Das ist kein Slack-Export: users.json fehlt oder ist ungültig.",
  badFile: "Eine Datei des Slack-Exports ist ungültig.",
  tooMany: "Der Slack-Export ist zu groß (zu viele Unterhaltungen, Personen oder Nachrichten).",
  member: "Personen lassen sich nur Mitgliedern dieses Arbeitsbereichs zuordnen.",
} as const;
const fail = (status: number, text: string): never => {
  throw new HttpError(status, text);
};

// FLOWPLAN_SLACK_IMPORT_MAX_MB, else 500 MB.
export function slackImportMaxMb(raw = process.env.FLOWPLAN_SLACK_IMPORT_MAX_MB) {
  const n = Number(raw?.trim());
  return raw !== undefined && raw.trim() !== "" && Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_ENV_MB) : SLACK_IMPORT_DEFAULT_MB;
}
export const slackTooLarge = (mb = slackImportMaxMb()) => new HttpError(413, `Der Slack-Export darf höchstens ${mb} MB groß sein (FLOWPLAN_SLACK_IMPORT_MAX_MB).`);

// The owners of the workspace, with chat on – and, for the import, a space
// they may edit that is not encrypted.
export async function requireSlackImport(user: Identity, workspaceId: string, spaceId?: string) {
  const { chatRole } = await import("./chat");
  if (user.apiScope === "read") fail(403, "Dieses API-Token darf nur lesen.");
  if ((await chatRole(user, workspaceId)) !== "owner") fail(403, SLACK_TEXTS.owners);
  await requireModuleIn("chat", workspaceId);
  if (spaceId === undefined) return null;
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
  if (!space || space.deleted_at || space.workspace_id !== workspaceId) return fail(404, SLACK_TEXTS.space);
  const role = await spaceRole(user, space);
  if (role !== "editor" && role !== "owner") fail(403, SLACK_TEXTS.spaceRights);
  if (await encryptedSpace(space.id)) fail(409, SLACK_TEXTS.encrypted);
  return space;
}

// ---- Reading the export ----

type OpenedExport = {
  users: SlackUser[];
  conversations: SlackConversation[];
  entries: Map<string, ZipData>;
  // A conversation's daily files, oldest first.
  days: Map<string, string[]>;
  // Files the ZIP carries, by their Slack id.
  files: Map<string, string>;
};
const META = /(^|\/)(users|channels|groups|dms|mpims)\.json$/;
function json(entries: Map<string, ZipData>, name: string): unknown {
  const entry = entries.get(name);
  if (!entry) return undefined;
  try {
    return JSON.parse(zipText(entry));
  } catch {
    return fail(400, SLACK_TEXTS.badFile);
  }
}
export async function openSlackExport(path: string): Promise<OpenedExport> {
  // The ZIP import's safeguards; only the lists are read at once, the daily
  // files one at a time.
  const entries = await readZipFile(path, { maxEntries: SLACK_LIMITS.entries, eager: (name) => META.test(name), textBytes: 256 * 1024 * 1024 });
  const root = exportRoot(entries.keys());
  if (root === null) return fail(400, SLACK_TEXTS.noExport);
  const usersJson = json(entries, `${root}users.json`);
  if (!Array.isArray(usersJson)) return fail(400, SLACK_TEXTS.noExport);
  const users = parseUsers(usersJson);
  const conversations = [
    ...parseConversations(json(entries, `${root}channels.json`), "public"),
    ...parseConversations(json(entries, `${root}groups.json`), "private"),
    ...parseConversations(json(entries, `${root}dms.json`), "dm"),
    ...parseConversations(json(entries, `${root}mpims.json`), "mpim"),
  ];
  if (users.length > SLACK_LIMITS.users || conversations.length > SLACK_LIMITS.conversations) fail(413, SLACK_TEXTS.tooMany);
  const days = new Map<string, string[]>();
  const files = new Map<string, string>();
  const folders = new Set(conversations.map((c) => c.folder));
  for (const name of entries.keys()) {
    if (!name.startsWith(root)) continue;
    const rest = name.slice(root.length);
    const day = /^([^/]+)\/(\d{4}-\d{2}-\d{2})\.json$/.exec(rest);
    if (day && folders.has(day[1])) {
      days.set(day[1], [...(days.get(day[1]) ?? []), name]);
      continue;
    }
    // A file the export carries: in a folder named by its id.
    const parts = rest.split("/");
    const at = parts.findIndex((p) => /^F[A-Z0-9]{6,}$/.test(p));
    if (at >= 0 && at < parts.length - 1 && !files.has(parts[at])) files.set(parts[at], name);
  }
  for (const list of days.values()) list.sort();
  return { users, conversations, entries, days, files };
}

// The full members of the workspace (no guests, not disabled).
async function fullMembers(workspaceId: string) {
  return await all<{ id: string; name: string; email: string }>(
    "SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0 AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id)",
    workspaceId,
  );
}
// Slack's people matched by e-mail address to members.
export function matchByEmail(users: readonly SlackUser[], members: readonly { id: string; email: string }[]) {
  const byEmail = new Map(members.filter((m) => m.email).map((m) => [m.email.trim().toLowerCase(), m.id]));
  const out = new Map<string, string>();
  for (const u of users) if (u.email && byEmail.has(u.email)) out.set(u.id, byEmail.get(u.email)!);
  return out;
}

export type SlackPreview = {
  users: { id: string; name: string; bot: boolean; deleted: boolean; email: boolean; match: string | null }[];
  conversations: { id: string; name: string; kind: SlackConversation["kind"]; members: string[]; days: number; archived: boolean }[];
};
// The preview after the upload: what is in the export, who matches whom.
export async function slackPreview(user: Identity, workspaceId: string, path: string): Promise<SlackPreview> {
  await requireSlackImport(user, workspaceId);
  const ex = await openSlackExport(path);
  const matched = matchByEmail(ex.users, await fullMembers(workspaceId));
  return {
    users: ex.users.map((u) => ({ id: u.id, name: u.name, bot: u.bot, deleted: u.deleted, email: !!u.email, match: matched.get(u.id) ?? null })),
    conversations: ex.conversations.map((c) => ({ id: c.id, name: c.name, kind: c.kind, members: c.members, days: ex.days.get(c.folder)?.length ?? 0, archived: c.archived })),
  };
}

// ---- The import ----

export type SlackImportSummary = {
  conversations: { created: number; existing: number; skipped: number };
  messages: number;
  replies: number;
  reactions: number;
  files: number;
  // Already there from an earlier import.
  again: number;
  skipped: { messages: number; reactions: number; retention: number };
};
const slackId = z.string().regex(SLACK_ID);
const importInput = z.object({
  workspaceId: z.uuid(),
  spaceId: z.uuid(),
  // A Slack person → a member here (null: none, shown as "Name (Slack)").
  // Those not named are matched by e-mail address.
  users: z.record(slackId, z.uuid().nullable()).optional(),
  // The conversations to bring in (default: all).
  conversations: z.array(slackId).max(SLACK_LIMITS.conversations).optional(),
});

type Context = {
  user: Identity;
  workspaceId: string;
  space: Space;
  users: Map<string, SlackUser>;
  // Slack person → member.
  accounts: Map<string, string>;
  channelNames: Map<string, string>;
  ex: OpenedExport;
  cut: number | null;
  summary: SlackImportSummary;
  scratch: string;
};

export async function importSlack(user: Identity, input: unknown, path: string): Promise<SlackImportSummary> {
  const b = importInput.parse(input);
  const space = (await requireSlackImport(user, b.workspaceId, b.spaceId))!;
  const ex = await openSlackExport(path);
  const members = await fullMembers(b.workspaceId);
  const memberIds = new Set(members.map((m) => m.id));
  const accounts = matchByEmail(ex.users, members);
  for (const [slack, account] of Object.entries(b.users ?? {})) {
    if (account === null) accounts.delete(slack);
    else if (!memberIds.has(account)) fail(400, SLACK_TEXTS.member);
    else accounts.set(slack, account);
  }
  const retention = (await one<{ chat_retention_days: number | null }>("SELECT chat_retention_days FROM workspaces WHERE id=?", b.workspaceId))?.chat_retention_days;
  const scratch = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "tmp", "slack-import", randomUUID());
  const ctx: Context = {
    user,
    workspaceId: b.workspaceId,
    space,
    users: new Map(ex.users.map((u) => [u.id, u])),
    accounts,
    channelNames: new Map(ex.conversations.filter((c) => c.kind === "public" || c.kind === "private").map((c) => [c.id, c.name])),
    ex,
    cut: retention === null || retention === undefined ? null : Date.now() - Number(retention) * 86_400_000,
    summary: { conversations: { created: 0, existing: 0, skipped: 0 }, messages: 0, replies: 0, reactions: 0, files: 0, again: 0, skipped: { messages: 0, reactions: 0, retention: 0 } },
    scratch,
  };
  const chosen = b.conversations ? new Set(b.conversations) : null;
  const list = ex.conversations.filter((c) => !chosen || chosen.has(c.id));
  const touched: string[] = [];
  try {
    for (const [i, conversation] of list.entries()) {
      await jobProgress(i / Math.max(1, list.length), { phase: "create", done: i, total: Math.max(1, list.length) });
      const channelId = await importConversation(ctx, conversation);
      if (channelId) touched.push(channelId);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  chatsChanged(touched);
  const s = ctx.summary;
  await audit(user.id, "chat.import.slack", b.workspaceId, `${s.conversations.created + s.conversations.existing} conversations, ${s.messages} messages`);
  return s;
}

// The conversation here for a Slack one: found again, or made. Null when
// it cannot be brought in (a direct message with someone unmatched).
async function conversationFor(ctx: Context, c: SlackConversation): Promise<{ id: string; created: boolean } | null> {
  const key = `slack:${c.id}`;
  const known = await one<{ id: string }>("SELECT id FROM chat_channels WHERE workspace_id=? AND import_key=?", ctx.workspaceId, key);
  if (known) return { id: known.id, created: false };
  const now = Date.now();
  const created = Math.min(c.created ?? now, now);
  if (c.kind === "dm" || c.kind === "mpim") {
    const people = c.members.map((m) => ctx.accounts.get(m));
    if (!people.length || people.some((p) => !p)) return null;
    const unique = [...new Set(people as string[])].sort();
    if (unique.length < 2 || unique.length > 9) return null;
    const dmKey = unique.join(",");
    // The same people's conversation here takes the messages.
    const existing = await one<{ id: string }>("SELECT id FROM chat_channels WHERE workspace_id=? AND dm_key=?", ctx.workspaceId, dmKey);
    if (existing) return { id: existing.id, created: false };
    const channelId = id();
    await run(
      "INSERT INTO chat_channels(id,workspace_id,kind,dm_key,created_by,created_at,import_key) VALUES(?,?,'direct',?,?,?,?)",
      channelId,
      ctx.workspaceId,
      dmKey,
      ctx.user.id,
      created,
      key,
    );
    for (const person of unique) await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", channelId, person, ctx.user.id, now);
    return { id: channelId, created: true };
  }
  // A channel: its name, unless the space has one of that name already.
  const base = cleanName(c.name) || "slack";
  let name = base;
  for (let n = 1; await one(`SELECT 1 FROM chat_channels WHERE space_id=? AND ${sql.ieq("name")} AND archived_at IS NULL`, ctx.space.id, name); n++)
    name = cleanName(`${base.slice(0, 66)} (Slack${n > 1 ? ` ${n}` : ""})`);
  const channelId = id();
  await run(
    "INSERT INTO chat_channels(id,workspace_id,space_id,kind,name,topic,private,created_by,created_at,archived_at,import_key) VALUES(?,?,?,'channel',?,?,?,?,?,?,?)",
    channelId,
    ctx.workspaceId,
    ctx.space.id,
    name,
    c.topic ? cleanName(c.topic, 250) : null,
    c.kind === "private" ? 1 : 0,
    ctx.user.id,
    created,
    c.archived ? now : null,
    key,
  );
  if (c.kind === "private") {
    // Its matched members who may read the space; the importer when none is.
    const { chatRole } = await import("./chat");
    const people = new Set<string>();
    for (const m of c.members) {
      const account = ctx.accounts.get(m);
      if (account && (await chatRole({ id: account }, ctx.workspaceId)) && (await spaceRole({ id: account } as Identity, ctx.space))) people.add(account);
    }
    if (!people.size) people.add(ctx.user.id);
    for (const person of people) await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", channelId, person, ctx.user.id, now);
  }
  return { id: channelId, created: true };
}

const CHUNK = 200;
async function importConversation(ctx: Context, c: SlackConversation): Promise<string | null> {
  const s = ctx.summary;
  const target = await conversationFor(ctx, c);
  if (!target) {
    s.conversations.skipped++;
    return null;
  }
  if (target.created) s.conversations.created++;
  else s.conversations.existing++;
  const channelId = target.id;
  const before = Number((await one<{ last_seq: number }>("SELECT last_seq FROM chat_channels WHERE id=?", channelId))?.last_seq ?? 0);
  // What an earlier import brought in: Slack time → message here.
  const known = new Map(
    (await all<{ id: string; import_key: string; thread_id: string | null }>("SELECT id,import_key,thread_id FROM chat_messages WHERE channel_id=? AND import_key IS NOT NULL", channelId)).map((r) => [
      r.import_key,
      r.id,
    ]),
  );
  // All messages of the conversation, in Slack's order.
  const messages: SlackMessage[] = [];
  for (const day of ctx.ex.days.get(c.folder) ?? []) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(zipText(ctx.ex.entries.get(day)!));
    } catch {
      fail(400, SLACK_TEXTS.badFile);
    }
    for (const m of parseMessages(parsed)) messages.push(m);
    if (messages.length > SLACK_LIMITS.messages) fail(413, SLACK_TEXTS.tooMany);
  }
  messages.sort((a, b) => compareTs(a.ts, b.ts));
  for (let i = 0; i < messages.length; i += CHUNK) {
    const chunk = messages.slice(i, i + CHUNK);
    // Files the ZIP carries are stored for the conversation before the
    // transaction (not shown by any message yet: one the import does not
    // attach goes after a day, lib/chat-files.ts).
    const stored = new Map<string, string>();
    for (const m of chunk)
      for (const f of m.files) {
        const entry = ctx.ex.files.get(f.id);
        if (!entry || stored.has(f.id) || known.has(`slack:${m.ts}`) || !importedSubtype(m.subtype)) continue;
        const fileId = await storeCarried(ctx, channelId, entry, f.name);
        if (fileId) stored.set(f.id, fileId);
      }
    await transaction(async () => {
      for (const m of chunk) await importMessage(ctx, channelId, m, known, stored);
    }, ctx.user);
    await jobProgress(0, undefined);
  }
  // The imported history counts as read for whoever had read everything.
  await markImportedRead(channelId, before);
  return channelId;
}

// A file of the ZIP as a file of the conversation; null when it is too
// large or over a quota (its name stays in the text).
async function storeCarried(ctx: Context, channelId: string, entry: string, name: string) {
  mkdirSync(ctx.scratch, { recursive: true });
  const path = resolve(ctx.scratch, randomUUID());
  try {
    await writeZipData(ctx.ex.entries.get(entry)!, path);
    const size = statSync(path).size;
    const head = Buffer.alloc(Math.min(size, 4100));
    const fd = openSync(path, "r");
    try {
      readSync(fd, head, 0, head.length, 0);
    } finally {
      closeSync(fd);
    }
    const { storeChatUpload } = await import("./chat-files");
    return (await storeChatUpload(ctx.user, { id: channelId, workspace_id: ctx.workspaceId }, { name, type: "", path, size, head })).id;
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return null;
  } finally {
    rmSync(path, { force: true });
  }
}

async function importMessage(ctx: Context, channelId: string, m: SlackMessage, known: Map<string, string>, stored: Map<string, string>) {
  const s = ctx.summary;
  const key = `slack:${m.ts}`;
  if (known.has(key)) {
    s.again++;
    return;
  }
  if (!importedSubtype(m.subtype)) {
    s.skipped.messages++;
    return;
  }
  const createdAt = tsMillis(m.ts);
  if (ctx.cut !== null && createdAt < ctx.cut) {
    s.skipped.retention++;
    return;
  }
  const author = m.user ? ctx.accounts.get(m.user) ?? null : null;
  const authorName = author ? null : cleanName((m.user && ctx.users.get(m.user)?.name) || m.username || "Slack", 80) || "Slack";
  let text = slackToMarkdown(m.text, {
    user: (slack) => {
      const account = ctx.accounts.get(slack);
      return account ? { token: `<@${account}>` } : { name: ctx.users.get(slack)?.name ?? slack };
    },
    channel: (slack) => ctx.channelNames.get(slack) ?? null,
  });
  if (m.subtype === "me_message") text = `_${text}_`;
  // Files Slack keeps behind its sign-in: links in the text.
  const carried: SlackMessage["files"] = [];
  const links: string[] = [];
  for (const f of m.files) {
    if (stored.has(f.id)) carried.push(f);
    else links.push(f.url ? `📎 [${f.name.replace(/[[\]]/g, "")}](${f.url})` : `📎 ${f.name}`);
  }
  if (links.length) text = [text, ...links].filter(Boolean).join("\n");
  if (text.length > SLACK_LIMITS.textMax) text = `${text.slice(0, SLACK_LIMITS.textMax - 1)}…`;
  if (!text && !carried.length) {
    s.skipped.messages++;
    return;
  }
  // A reply: its thread's first message (imported now or before).
  const parentId = m.threadTs && m.threadTs !== m.ts ? known.get(`slack:${m.threadTs}`) ?? null : null;
  const parent = parentId ? await one<{ id: string; thread_id: string | null }>("SELECT id,thread_id FROM chat_messages WHERE id=?", parentId) : undefined;
  const threadId = parent && !parent.thread_id ? parent.id : null;
  const { textMentions } = await import("./chat");
  const mentions = textMentions(text);
  await run("UPDATE chat_channels SET last_seq=last_seq+1,last_message_at=" + sql.greatest("COALESCE(last_message_at,0)", "?") + " WHERE id=?", createdAt, channelId);
  const seq = Number((await one<{ last_seq: number }>("SELECT last_seq FROM chat_channels WHERE id=?", channelId))!.last_seq);
  const messageId = id();
  await run(
    "INSERT INTO chat_messages(id,channel_id,seq,author_id,thread_id,also_channel,text,mentions,created_at,edited_at,import_key,import_author) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    messageId,
    channelId,
    seq,
    author,
    threadId,
    threadId && m.subtype === "thread_broadcast" ? 1 : 0,
    text,
    mentions.people.length || mentions.channel ? JSON.stringify([...mentions.people, ...(mentions.channel ? ["channel"] : [])]) : null,
    createdAt,
    m.edited ? Math.max(createdAt, tsMillis(m.edited)) : null,
    key,
    authorName,
  );
  known.set(key, messageId);
  if (threadId) {
    await run(`UPDATE chat_messages SET reply_count=reply_count+1,last_reply_at=${sql.greatest("COALESCE(last_reply_at,0)", "?")} WHERE id=?`, createdAt, threadId);
    s.replies++;
  } else s.messages++;
  // Reactions of matched people.
  for (const r of m.reactions) {
    const emoji = slackEmoji(r.name);
    for (const person of r.users) {
      const account = ctx.accounts.get(person);
      if (!emoji || !account || !/^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}|‍|️)+$/u.test(emoji)) {
        s.skipped.reactions++;
        continue;
      }
      await run("INSERT INTO chat_reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", messageId, account, emoji, createdAt);
      s.reactions++;
    }
  }
  // Files the ZIP carries: files of the conversation, shown by this message.
  for (const [position, f] of carried.entries()) {
    await run("INSERT INTO chat_attachments(message_id,file_id,position) VALUES(?,?,?) ON CONFLICT DO NOTHING", messageId, stored.get(f.id)!, position);
    stored.delete(f.id);
    s.files++;
  }
}

// Whoever had read the conversation up to `before` has read what came in.
async function markImportedRead(channelId: string, before: number) {
  const { mayReadChannel } = await import("./chat");
  const channel = await one<import("./chat").ChatChannel>("SELECT * FROM chat_channels WHERE id=?", channelId);
  if (!channel || Number(channel.last_seq) <= before) return;
  const candidates =
    channel.kind === "direct" || channel.private
      ? await all<{ user_id: string }>("SELECT user_id FROM chat_members WHERE channel_id=?", channelId)
      : await all<{ user_id: string }>("SELECT m.user_id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0", channel.workspace_id);
  const reads = new Map(
    (await all<{ user_id: string; read_seq: number }>("SELECT user_id,read_seq FROM chat_reads WHERE channel_id=?", channelId)).map((r) => [r.user_id, Number(r.read_seq)]),
  );
  const now = Date.now();
  for (const { user_id } of candidates) {
    if ((reads.get(user_id) ?? 0) < before) continue;
    if (!(await mayReadChannel({ id: user_id } as Identity, channel))) continue;
    await run(
      `INSERT INTO chat_reads(channel_id,user_id,read_seq,updated_at) VALUES(?,?,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET read_seq=${sql.greatest("chat_reads.read_seq", "excluded.read_seq")},updated_at=excluded.updated_at`,
      channelId,
      user_id,
      Number(channel.last_seq),
      now,
    );
  }
}
