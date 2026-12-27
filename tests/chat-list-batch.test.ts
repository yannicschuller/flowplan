import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChannelSummary, NotifyLevel } from "../modules/chat/channel-summary";
import type { ChatAccess, ChatChannel } from "../modules/chat/chat-access";
import type { Db } from "../modules/platform/db-driver/types";
import type { Identity, Page, Role, Space } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { onPostgres } from "./helpers/backend";
import { rejectionStatus } from "./helpers/rejection";
import { beforeStatements } from "./helpers/statement-hook";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-list-"));
process.env.FLOWPLAN_METRICS_LOOP = "1";
const { all, id, one, run } = await import("../modules/platform/db");
const { writeGeneration } = await import("../modules/platform/db-write-notes");
const { startRuntimeMetrics } = await import("../modules/platform/runtime-metrics");
const { withReadMemo } = await import("../modules/platform/read-memo");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { listChannels, channelInfo, channelMessages, unreadConversations } = await import("../modules/chat/chat");
const { firstUnread } = await import("../modules/chat/chat-client");
const { MANAGE_MIN, rank } = await import("../modules/chat/chat-access");
const { channelRules, mayAlsoChannel, mayMentionChannel, mayPostTop, mayReply, mayStartCall } = await import("../modules/chat/chat-rules");
const { voiceRoomPeople } = await import("../modules/chat/chat-calls");
const { isGuest, memberRole, pageRole, spaceRole } = await import("../modules/workspaces/permissions");
const { canManageSpace } = await import("../modules/workspaces/space-manage");
const { encryptedSpace } = await import("../modules/auth/e2ee-server");
const { lockedPageIds } = await import("../modules/page-locks/page-locks");
startRuntimeMetrics();

const metrics: typeof globalThis & { flowplanRuntimeMetrics?: { sqlCount: number } } = globalThis;
const statements = () => metrics.flowplanRuntimeMetrics?.sqlCount ?? 0;

const NONE: ChatAccess = { read: false, post: false, top: false, reply: false, also: false, channelMention: false, call: false, manage: false, channelAdmin: false, admin: false, editor: false, encrypted: false };
const has = async (table: "chat_members" | "chat_admins", channelId: string, userId: string) => !!(await one(`SELECT 1 x FROM ${table} WHERE channel_id=? AND user_id=?`, channelId, userId));
async function accessBefore(user: Identity, channel: ChatChannel): Promise<ChatAccess> {
  if (!(await memberRole(user, channel.workspace_id)) || (await isGuest(user, channel.workspace_id))) return NONE;
  const writes = user.apiScope !== "read";
  if (channel.kind === "direct") {
    if (!(await has("chat_members", channel.id, user.id))) return NONE;
    const post = writes && !channel.archived_at;
    return { ...NONE, read: true, post, top: post, reply: post, also: post, channelMention: post, call: post };
  }
  const space = channel.space_id ? await one<Space>("SELECT * FROM spaces WHERE id=?", channel.space_id) : undefined;
  if (!space || space.deleted_at || space.workspace_id !== channel.workspace_id) return NONE;
  const role = await spaceRole(user, space);
  if (!role) return NONE;
  if (channel.private && !(await has("chat_members", channel.id, user.id))) return NONE;
  const encrypted = !!(await encryptedSpace(space.id));
  const admin = writes && (await canManageSpace(user, space));
  const editor = writes && rank[role] >= rank[MANAGE_MIN];
  const channelAdmin = writes && (admin || (!!channel.created_by && channel.created_by === user.id) || (await has("chat_admins", channel.id, user.id)));
  const standing = { base: writes && !channel.archived_at, editor, admin: channelAdmin };
  const rules = channelRules(channel);
  return {
    read: true,
    post: standing.base,
    top: mayPostTop(rules, standing),
    reply: mayReply(rules, standing),
    also: mayAlsoChannel(rules, standing),
    channelMention: mayMentionChannel(rules, standing),
    call: mayStartCall(rules, standing),
    manage: editor || channelAdmin,
    channelAdmin,
    admin,
    editor,
    encrypted,
  };
}
async function unreadBefore(userId: string, channel: ChatChannel) {
  const read = Number((await one<{ read_seq: number }>("SELECT read_seq FROM chat_reads WHERE channel_id=? AND user_id=?", channel.id, userId))?.read_seq || 0);
  if (read >= channel.last_seq) return { messages: 0, mentions: 0 };
  const row = await one<{ n: number; m: number | null }>(
    `SELECT COUNT(*) n,SUM(CASE WHEN mentions LIKE ? OR mentions LIKE '%"channel"%' THEN 1 ELSE 0 END) m FROM chat_messages
     WHERE channel_id=? AND seq>? AND (thread_id IS NULL OR also_channel=1) AND deleted_at IS NULL AND (author_id IS NULL OR author_id<>?)`,
    `%"${userId}"%`,
    channel.id,
    read,
    userId,
  );
  return { messages: Number(row?.n || 0), mentions: Number(row?.m || 0) };
}
async function receiptsBefore(userId: string, channel: ChatChannel) {
  if ((await one<{ on: number | null }>('SELECT chat_receipts "on" FROM users WHERE id=?', userId))?.on === 0) return undefined;
  const rows = await all<{ user_id: string; read_seq: number }>(
    "SELECT r.user_id,r.read_seq FROM chat_reads r JOIN chat_members m ON m.channel_id=r.channel_id AND m.user_id=r.user_id JOIN users u ON u.id=r.user_id WHERE r.channel_id=? AND r.user_id<>? AND (u.chat_receipts IS NULL OR u.chat_receipts<>0) ORDER BY r.user_id",
    channel.id,
    userId,
  );
  return rows.map((r) => ({ userId: r.user_id, seq: Number(r.read_seq) }));
}
async function linkedPageBefore(user: Identity, channel: ChatChannel): Promise<ChannelSummary["linkedPage"]> {
  if (!channel.linked_page_id) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", channel.linked_page_id);
  if (!page || page.deleted_at || page.workspace_id !== channel.workspace_id || !(await pageRole(user, page))) return null;
  if ((await lockedPageIds(user, channel.workspace_id)).has(page.id)) return null;
  const encrypted = !!(await encryptedSpace(page.space_id));
  return { id: page.id, title: encrypted ? null : page.title, icon: encrypted ? "" : page.icon || "", kind: page.kind };
}
async function summaryBefore(user: Identity, channel: ChatChannel, access: ChatAccess): Promise<ChannelSummary> {
  const read = await one<{ notify: NotifyLevel | null; muted_until: number | null; left_at: number | null }>("SELECT notify,muted_until,left_at FROM chat_reads WHERE channel_id=? AND user_id=?", channel.id, user.id);
  const unread = await unreadBefore(user.id, channel);
  return {
    id: channel.id,
    kind: channel.kind,
    spaceId: channel.space_id,
    name: channel.name,
    general: !!channel.general,
    topic: channel.topic,
    private: !!channel.private,
    archived: !!channel.archived_at,
    encrypted: access.encrypted,
    ...(!!(channel.kind === "direct" || channel.private) && {
      members: await all<{ id: string; name: string }>("SELECT u.id,u.name FROM chat_members m JOIN users u ON u.id=m.user_id WHERE m.channel_id=? ORDER BY lower(u.name),u.id", channel.id),
    }),
    lastSeq: Number(channel.last_seq),
    lastMessageAt: channel.last_message_at === null ? null : Number(channel.last_message_at),
    unread: unread.messages,
    mentions: unread.mentions,
    notify: read?.notify ?? (channel.kind === "direct" ? "all" : "mentions"),
    notifyOwn: (read?.notify ?? null) !== null,
    mayPost: access.post && !channel.archived_at,
    mayManage: access.manage && channel.kind === "channel",
    mayDelete: access.admin && channel.kind === "channel" && !channel.general,
    ...(!!channel.name_cipher && { nameCipher: channel.name_cipher }),
    ...(channel.kind === "direct" && { receipts: await receiptsBefore(user.id, channel) }),
    icon: channel.icon ?? null,
    description: channel.description ?? null,
    linkedPage: await linkedPageBefore(user, channel),
    rules: channelRules(channel),
    joined: !(read?.left_at != null && channel.kind === "channel" && !channel.private),
    mutedUntil: read?.muted_until != null && Number(read.muted_until) > Date.now() ? Number(read.muted_until) : null,
    mayPostTop: access.top && !channel.archived_at,
    mayReply: access.reply && !channel.archived_at,
    mayAlsoChannel: access.also && !channel.archived_at,
    mayMentionChannel: access.channelMention,
    mayCall: access.call && !channel.archived_at,
    mayAdmin: access.channelAdmin && channel.kind === "channel",
    ...(channel.kind === "channel" && !!channel.voice && { voicePeople: await voiceRoomPeople(channel.id) }),
  };
}
const rowsOf = async (workspaceId: string) => await all<ChatChannel>("SELECT * FROM chat_channels WHERE workspace_id=? ORDER BY kind,general DESC,lower(COALESCE(name,'')),created_at,id", workspaceId);
async function listBefore(user: Identity, workspaceId: string) {
  const channels: ChannelSummary[] = [];
  const direct: ChannelSummary[] = [];
  for (const channel of await rowsOf(workspaceId)) {
    const access = await accessBefore(user, channel);
    if (access.read) (channel.kind === "direct" ? direct : channels).push(await summaryBefore(user, channel, access));
  }
  direct.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
  return { channels, direct };
}

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  editor = await account("ed"),
  viewer = await account("Vera"),
  grouped = await account("Greta"),
  hidden = await account("Heinz"),
  fresh = await account("Frida"),
  guest = await account("Gus"),
  outsider = await account("Otto");
const wid = await createWorkspace(owner.id, "Firma");
const PEOPLE: [Identity, Role][] = [[editor, "editor"], [viewer, "viewer"], [grouped, "editor"], [hidden, "viewer"], [fresh, "viewer"], [guest, "viewer"]];
for (const [who, role] of PEOPLE) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, role);
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
await run("UPDATE users SET chat_receipts=0 WHERE id=?", hidden.id);
const make = async (input: { action: string } & Record<string, string | boolean>, as = owner) => createdResult(await command(as, input)).id;
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const space = async (name: string, extra: { private?: boolean; parentId?: string } = {}, as = owner) => await make({ action: "space.create", workspaceId: wid, name, ...extra }, as);
const secret = await space("Geheim", { private: true }),
  shared = await space("Gruppe", { private: true }),
  vault = await space("Tresor"),
  sub = await space("Unterbereich", { parentId: team }),
  owned = await space("Eds Bereich", {}, editor),
  trashed = await space("Papierkorb");
const group = id();
await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, wid, "Team");
await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, grouped.id);
await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,'',?,'viewer','space',?)", shared, group, wid);
const openPage = await make({ action: "page.create", workspaceId: wid, spaceId: team, title: "Handbuch" }),
  secretPage = await make({ action: "page.create", workspaceId: wid, spaceId: secret, title: "Pläne" }),
  gonePage = await make({ action: "page.create", workspaceId: wid, spaceId: team, title: "Weg" }),
  vaultPage = await make({ action: "page.create", workspaceId: wid, spaceId: vault, title: "Akte" });
await run("UPDATE pages SET icon='📘' WHERE id=?", openPage);
await run("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", gonePage);
await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
await run("UPDATE spaces SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", trashed);
await command(owner, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });

let clock = Date.now() - 1_000_000;
type Values = Partial<Record<keyof ChatChannel, string | number | null>>;
async function channel(name: string | null, spaceId: string | null, extra: Values = {}, members: Identity[] = []) {
  const channelId = id();
  const values = { id: channelId, workspace_id: wid, space_id: spaceId, kind: spaceId ? "channel" : "direct", name, created_by: owner.id, created_at: clock++, ...extra };
  await run(`INSERT INTO chat_channels(${Object.keys(values).join(",")}) VALUES(${Object.keys(values).map(() => "?").join(",")})`, ...Object.values(values));
  for (const who of members) await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?)", channelId, who.id, owner.id, clock++);
  return channelId;
}
async function say(channelId: string, author: Identity | null, extra: Record<string, string | number> = {}) {
  const messageId = id();
  await run("UPDATE chat_channels SET last_seq=last_seq+1,last_message_at=? WHERE id=?", ++clock, channelId);
  const seq = Number((await one<{ last_seq: number }>("SELECT last_seq FROM chat_channels WHERE id=?", channelId))!.last_seq);
  const values = { id: messageId, channel_id: channelId, seq, author_id: author?.id ?? null, text: "Hallo", created_at: clock, ...extra };
  await run(`INSERT INTO chat_messages(${Object.keys(values).join(",")}) VALUES(${Object.keys(values).map(() => "?").join(",")})`, ...Object.values(values));
  return messageId;
}
const state = async (channelId: string, who: Identity, extra: Record<string, string | number> = {}) => {
  const values = { channel_id: channelId, user_id: who.id, read_seq: 0, updated_at: clock, ...extra };
  await run(`INSERT INTO chat_reads(${Object.keys(values).join(",")}) VALUES(${Object.keys(values).map(() => "?").join(",")})`, ...Object.values(values));
};
async function talk(channelId: string) {
  const root = await say(channelId, owner);
  await say(channelId, editor, { mentions: JSON.stringify([viewer.id]) });
  await say(channelId, viewer, { mentions: JSON.stringify(["channel"]) });
  await say(channelId, editor, { mentions: JSON.stringify([viewer.id, "channel", editor.id]) });
  await say(channelId, editor, { thread_id: root, mentions: JSON.stringify([viewer.id]) });
  await say(channelId, editor, { thread_id: root, also_channel: 1 });
  await say(channelId, owner, { deleted_at: clock, mentions: JSON.stringify(["channel"]) });
  await say(channelId, null, { webhook_id: "hook", webhook_name: "CI", mentions: JSON.stringify(["channel"]) });
}
const plain = await channel("projekt", team, { topic: "Thema", icon: "🚀", description: "Worum es geht", linked_page_id: openPage });
await talk(plain);
await state(plain, viewer, { read_seq: 2 });
await state(plain, editor, { read_seq: 8 });
const privateRoom = await channel("intern", team, { private: 1, linked_page_id: secretPage, created_by: editor.id }, [viewer, editor, owner]);
await talk(privateRoom);
await run("INSERT INTO chat_admins(channel_id,user_id,added_by,added_at) VALUES(?,?,?,?)", privateRoom, viewer.id, owner.id, clock);
await talk(await channel("nur-olga", team, { private: 1 }, [owner]));
const left = await channel("verlassen", team, { linked_page_id: gonePage });
await talk(left);
await state(left, viewer, { left_at: clock });
await state(await channel("stumm", team), viewer, { notify: "muted" });
await state(await channel("alle", team), viewer, { notify: "all", muted_until: Date.now() + 3_600_000 });
await state(await channel("wach", team, { linked_page_id: vaultPage }), viewer, { muted_until: Date.now() - 1000 });
await talk(await channel("archiv", team, { archived_at: clock }));
await channel("regeln", team, { post_rule: "admins", mention_rule: "admins", call_rule: "editors", threads_only: 1, slow_mode: 30, retention_days: 7 });
await channel(null, vault, { name_cipher: '{"v":1,"d":"x"}' });
await talk(await channel("unten", sub));
await talk(await channel("eds", owned));
await talk(await channel("gruppe", shared));
await talk(await channel("geheim", secret));
await talk(await channel("weg", trashed));
const voice = await channel("lounge", team, { voice: 1 });
const call = id();
await run("INSERT INTO calls(id,workspace_id,context_kind,context_id,started_by,started_at) VALUES(?,?,'channel',?,?,?)", call, wid, voice, editor.id, Date.now());
await run("INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at) VALUES(?,?,?,?,?)", call, viewer.id, "c1", 1, Date.now());
await channel("leere-lounge", team, { voice: 1 });
const direct = await channel(null, null, { dm_key: "a" }, [viewer, editor, hidden]);
await talk(direct);
await state(direct, editor, { read_seq: 8 });
await state(direct, viewer, { read_seq: 1 });
await state(direct, hidden, { read_seq: 5 });
await channel(null, null, { dm_key: "b" }, [viewer, owner]);
await talk(await channel(null, null, { dm_key: "c", archived_at: clock }, [viewer, fresh]));
await talk(await channel(null, null, { dm_key: "d" }, [owner, editor]));
const elsewhere = await createWorkspace(viewer.id, "Nebenan");
await command(viewer, { action: "workspace.modules", workspaceId: elsewhere, turnOn: ["chat"] });

const READERS: [string, Identity][] = [
  ["the owner", owner],
  ["an editor who owns a space", editor],
  ["a viewer", viewer],
  ["a member of a group with a grant", grouped],
  ["somebody without read receipts", hidden],
  ["somebody who has opened nothing yet", fresh],
  ["a read-only token", { ...viewer, apiScope: "read" }],
  ["a writing token", { ...editor, apiScope: "write" }],
];

test("the general channel of a space is made once, and a list writes nothing after that", async () => {
  const general = async () => (await rowsOf(wid)).filter((c) => c.general).map((c) => c.space_id);
  await listChannels({ ...owner, apiScope: "read" }, wid);
  assert.deepEqual(await general(), []);
  const seen = await listChannels(viewer, wid);
  const open = [team, vault, sub, owned].sort();
  assert.deepEqual((await general()).toSorted(), open);
  assert.deepEqual(seen.channels.filter((c) => c.general).map((c) => c.spaceId).sort(), open);
  await listChannels(owner, wid);
  assert.deepEqual((await general()).toSorted(), [...open, secret, shared].sort());
  const before = writeGeneration();
  await listChannels(owner, wid);
  assert.equal(writeGeneration(), before);
});

for (const [who, user] of READERS)
  test(`the list for ${who} is what the channel-by-channel reading gave, and so is each conversation alone`, async () => {
    const expected = await listBefore(user, wid);
    const list = await withReadMemo(() => listChannels(user, wid));
    assert.equal(JSON.stringify(list.channels), JSON.stringify(expected.channels));
    assert.equal(JSON.stringify(list.direct), JSON.stringify(expected.direct));
    assert.deepEqual(await listChannels(user, wid), list);
    const listed = new Map([...list.channels, ...list.direct].map((c) => [c.id, c]));
    for (const { id: channelId } of await rowsOf(wid)) {
      const single = await channelInfo(user, channelId).catch(rejectionStatus);
      assert.deepEqual(single, listed.get(channelId) ?? 404);
    }
  });

test("the workspace has every state the comparison is about", async () => {
  const { channels, direct: people } = await listChannels(viewer, wid);
  const named = (name: string) => channels.find((c) => c.name === name)!;
  assert.deepEqual([named("projekt").unread, named("projekt").mentions], [3, 2]);
  assert.deepEqual([named("unten").unread, named("unten").mentions], [5, 3]);
  assert.deepEqual(named("intern").members!.map((m) => m.name), ["ed", "Olga", "Vera"]);
  assert.equal(named("intern").mayAdmin, true);
  assert.equal(named("intern").linkedPage, null);
  assert.equal(named("projekt").linkedPage!.title, "Handbuch");
  assert.equal(named("wach").linkedPage, null);
  assert.equal(named("verlassen").joined, false);
  assert.equal(named("lounge").voicePeople!.length, 1);
  assert.equal(channels.some((c) => ["nur-olga", "gruppe", "geheim", "weg"].includes(c.name ?? "")), false);
  assert.deepEqual(people.find((c) => c.id === direct)!.receipts, [{ userId: editor.id, seq: 8 }]);
  assert.deepEqual(people.map((c) => c.lastMessageAt), people.map((c) => c.lastMessageAt).toSorted((a, b) => (b ?? 0) - (a ?? 0)));
  assert.equal((await listChannels(grouped, wid)).channels.some((c) => c.name === "gruppe"), true);
  const receipts = (await listChannels(hidden, wid)).direct.map((c) => c.receipts);
  assert.deepEqual(receipts, [undefined]);
});

test("guests and strangers get no list", async () => {
  for (const user of [guest, outsider]) assert.equal(await listChannels(user, wid).then(() => 200, rejectionStatus), 403);
});

test("somebody whose access ends while the list is read gets nothing of the conversation", async () => {
  const during = async (change: () => Promise<void>) => {
    let changed = false;
    const stop = beforeStatements(async (statement) => {
      if (changed || !statement.includes("chat_receipts")) return;
      changed = true;
      await change();
    });
    try {
      const list = await withReadMemo(() => listChannels(viewer, wid));
      assert.ok(changed);
      return [...list.channels, ...list.direct].map((c) => c.id);
    } finally {
      stop();
    }
  };
  const all = [plain, privateRoom, direct];
  const ids = await during(async () => {});
  assert.ok(all.every((c) => ids.includes(c)));
  const removed = await during(async () => {
    await run("DELETE FROM chat_members WHERE user_id=? AND channel_id IN (?,?)", viewer.id, privateRoom, direct);
  });
  assert.deepEqual(all.filter((c) => removed.includes(c)), [plain]);
  const closed = await during(async () => {
    await run("UPDATE chat_channels SET private=1 WHERE id=?", plain);
  });
  assert.equal(closed.includes(plain), false);
  assert.ok(closed.includes(left));
  await run("UPDATE chat_channels SET private=0 WHERE id=?", plain);
  const shut = await during(async () => {
    await run("UPDATE spaces SET visibility='private' WHERE id=?", team);
  });
  assert.equal(shut.includes(plain), false);
  await run("UPDATE spaces SET visibility='team' WHERE id=?", team);
  const deleted = await during(async () => {
    await run("DELETE FROM chat_channels WHERE id=?", left);
  });
  assert.equal(deleted.includes(left), false);
  assert.ok(deleted.includes(plain));
});

async function linkedDuring(when: "roles" | "locks", change: (page: string, space: string) => Promise<void>, before: { private: boolean; locked: boolean }, prepare?: (page: string) => Promise<void>) {
  const pages = await Promise.all(["Erste", "Zweite"].map((title) => make({ action: "page.create", workspaceId: wid, spaceId: team, title })));
  const [first, second] = pages.sort();
  const page = when === "roles" ? first : second,
    other = when === "roles" ? second : first;
  const own = await space("Eigener Bereich", { private: before.private });
  await run("UPDATE pages SET space_id=? WHERE id=?", own, page);
  if (before.locked) await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,'x')", page);
  await prepare?.(page);
  const channels = [await channel("eine-seite", team, { linked_page_id: page }), await channel("andere-seite", team, { linked_page_id: other })];
  let seen = false,
    changed = false;
  const stop = beforeStatements(async (statement) => {
    const locks = statement.includes("lock_hash");
    if (!changed && (when === "roles" ? locks : seen)) {
      changed = true;
      await change(page, own);
    }
    seen ||= locks;
  });
  try {
    const list = await withReadMemo(() => listChannels(viewer, wid));
    assert.ok(changed);
    const linked = channels.map((channelId) => list.channels.find((c) => c.id === channelId)!.linkedPage);
    assert.deepEqual(linked.map((shown) => shown?.id), [undefined, other]);
  } finally {
    stop();
  }
  for (const channelId of channels) await run("DELETE FROM chat_channels WHERE id=?", channelId);
}

test("a linked page that gets a PIN and readers while the list is read does not show its title", async () => {
  await linkedDuring("locks", async (page, own) => {
    await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,'x')", page);
    await run("UPDATE spaces SET visibility='team' WHERE id=?", own);
  }, { private: true, locked: false });
});

test("a linked page that loses its PIN and its readers while the list is read does not show its title", async () => {
  await linkedDuring("roles", async (page, own) => {
    await run("UPDATE spaces SET visibility='private' WHERE id=?", own);
    await run("DELETE FROM journal_settings WHERE page_id=?", page);
  }, { private: false, locked: true });
});

test("a linked page that moves from a locked journal to a private space while the list is read does not show its title", async () => {
  const journal = await make({ action: "page.create", workspaceId: wid, spaceId: team, title: "Journal" });
  await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,'x')", journal);
  await linkedDuring("roles", async (page, own) => {
    await run("UPDATE pages SET parent_id=NULL,space_id=? WHERE id=?", own, page);
  }, { private: true, locked: false }, async (page) => {
    await run("UPDATE pages SET parent_id=?,space_id=? WHERE id=?", journal, team, page);
  });
});

test("a linked page that gets a PIN and then a new title while the list is read does not show the new title", async () => {
  const page = await make({ action: "page.create", workspaceId: wid, spaceId: team, title: "Offener Titel" });
  const channelId = await channel("umbenannt", team, { linked_page_id: page });
  let asked = false,
    changed = false;
  const stop = beforeStatements(async (statement) => {
    if (asked && !changed) {
      changed = true;
      await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,'x')", page);
      await run("UPDATE pages SET title='Geheimer Titel' WHERE id=?", page);
    }
    asked ||= statement.includes("lock_hash");
  });
  try {
    const list = await withReadMemo(() => listChannels(viewer, wid));
    assert.ok(changed);
    assert.equal(list.channels.find((c) => c.id === channelId)!.linkedPage?.title, "Offener Titel");
  } finally {
    stop();
  }
  await run("DELETE FROM chat_channels WHERE id=?", channelId);
});

const handle: typeof globalThis & { flowplanAsyncDb?: Db } = globalThis;
async function beforeCount<T>(change: () => Promise<void>, read: () => Promise<T>, which = /\bcount\(/i): Promise<T> {
  const db = handle.flowplanAsyncDb!;
  const { all: rows, values } = db;
  let changed = false;
  const first = async (statement: string) => {
    if (changed || !which.test(statement) || !statement.includes("chat_messages")) return;
    changed = true;
    await change();
  };
  db.all = async (statement, ...params) => {
    await first(statement);
    return await rows(statement, ...params);
  };
  db.values = async (statement, ...params) => {
    await first(statement);
    return await values(statement, ...params);
  };
  try {
    const answer = await withReadMemo(read);
    assert.ok(changed);
    return answer;
  } finally {
    db.all = rows;
    db.values = values;
  }
}

test("what is unread is counted up to the message the conversation was read at", async () => {
  const room = await channel("grenze", owned);
  for (let i = 0; i < 5; i++) await say(room, editor);
  await state(room, viewer, { read_seq: 5 });
  const post = async () => {
    await say(room, editor);
  };
  const listed = (await beforeCount(post, () => listChannels(viewer, wid))).channels.find((c) => c.id === room)!;
  assert.deepEqual([listed.lastSeq, listed.unread], [5, 0]);
  await run("UPDATE chat_reads SET read_seq=6 WHERE channel_id=? AND user_id=?", room, viewer.id);
  const opened = await beforeCount(post, () => channelMessages(viewer, { channelId: room }));
  assert.equal(opened.messages.at(-1)!.seq, 6);
  assert.equal(firstUnread(opened.messages, opened.channel.unread, viewer.id), null);
  const again = await beforeCount(post, () => channelMessages(viewer, { channelId: room }));
  assert.equal(firstUnread(again.messages, again.channel.unread, viewer.id), again.messages.find((m) => m.seq === 7)!.id);
  for (const [name, input, between, newest] of [
    ["opened", {}, /m\.seq</, 9],
    ["opened at a linked message", { before: 9 + 25 }, /m\.seq</, 10],
    ["catching up", { after: 6 }, /m\.seq>\?/, 11],
  ] as const) {
    const answer = await beforeCount(post, () => channelMessages(viewer, { channelId: room, ...input }), between);
    assert.equal(answer.messages.at(-1)!.seq, newest, name);
    assert.deepEqual([answer.channel.lastSeq, answer.channel.unread], [newest, newest - 6], name);
    assert.equal(firstUnread(answer.messages, answer.channel.unread, viewer.id), answer.messages.find((m) => m.seq === 7)!.id, name);
  }
  const older = await channelMessages(viewer, { channelId: room, before: 5 });
  assert.deepEqual([older.messages.at(-1)!.seq, older.channel.lastSeq, older.channel.unread], [4, 11, 5]);
  assert.equal((await listChannels(viewer, wid)).channels.find((c) => c.id === room)!.unread, 5);
});

test("the widget shows nothing written after the person left the private channel", async () => {
  const room = await channel("vertraulich", team, { private: 1 }, [viewer, editor]);
  for (let i = 0; i < 5; i++) await say(room, editor, { text: `Nachricht ${i + 1}` });
  await state(room, viewer, { read_seq: 4, notify: "all" });
  const removed = async () => {
    await run("DELETE FROM chat_members WHERE channel_id=? AND user_id=?", room, viewer.id);
    await say(room, editor, { text: "Nur noch für uns" });
  };
  const widget = async (change: () => Promise<void>) => (await beforeCount(change, () => unreadConversations(viewer))).find((c) => c.id === room);
  const read = await widget(async () => {
    await run("UPDATE chat_reads SET read_seq=5 WHERE channel_id=? AND user_id=?", room, viewer.id);
    await removed();
  });
  assert.equal(read, undefined);
  await run("DELETE FROM chat_messages WHERE channel_id=? AND seq=6", room);
  await run("UPDATE chat_channels SET last_seq=5 WHERE id=?", room);
  await run("UPDATE chat_reads SET read_seq=4 WHERE channel_id=? AND user_id=?", room, viewer.id);
  await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?)", room, viewer.id, owner.id, clock);
  const shown = await widget(removed);
  assert.deepEqual([shown?.count, shown?.text], [1, "Nachricht 5"]);
});

test("the statements do not grow with the channels", { skip: onPostgres && "statements are counted on SQLite only" }, async () => {
  const busy = await createWorkspace(owner.id, "Viele Kanäle");
  await run("INSERT INTO members VALUES(?,?,?)", busy, viewer.id, "viewer");
  await command(owner, { action: "workspace.modules", workspaceId: busy, turnOn: ["chat"] });
  const spaceId = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", busy))!.id;
  const count = async () => {
    await listChannels(viewer, busy);
    const before = statements();
    const list = await withReadMemo(() => listChannels(viewer, busy));
    return { asked: statements() - before, listed: list.channels.length + list.direct.length };
  };
  const add = async (n: number) => {
    for (let i = 0; i < n; i++) {
      const isDirect = i % 4 === 3;
      const channelId = await channel(isDirect ? null : `kanal-${i}-${n}`, isDirect ? null : spaceId, { workspace_id: busy, private: i % 4 === 2 ? 1 : 0, dm_key: isDirect ? `${i}-${n}` : null }, i % 4 > 1 ? [viewer, owner] : []);
      await say(channelId, owner);
    }
  };
  await add(20);
  const few = await count();
  await add(180);
  const many = await count();
  assert.equal(few.listed, 21);
  assert.equal(many.listed, 201);
  assert.ok(few.asked > 0);
  assert.equal(many.asked, few.asked);
  assert.ok(many.asked <= 30, `${many.asked} statements`);
});
