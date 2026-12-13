// "Slack-Export importieren" (#951, modules/chat/chat-slack-import.ts,
// modules/chat/chat-slack-format.ts) with a small export made here (no real data):
// mrkdwn as the chat's Markdown and tokens, people matched by e-mail or by
// hand, unmatched writers as "Name (Slack)" without accounts, threads,
// reactions, Slack's time and order, direct messages, private channels,
// files, a second import adding only what is new, the retention, the
// owners-only rule, encrypted spaces and the ZIP's safeguards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-chat-slack-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { all, id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const slack = await import("../modules/chat/chat-slack-import");
const format = await import("../modules/chat/chat-slack-format");
const { writeZip } = await import("../modules/import-export/archive");

async function account(name: string, email = `${name.toLowerCase()}@example.test`): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, email);
  return { id: uid, name, email, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => await api.command(as, input);
const status = async <T>(fn: () => T) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? (isZodRejection(e) ? 400 : "Missing rejection status");
  }
};
const olga = await account("Olga"),
  ben = await account("Ben", "BEN@Example.test"),
  ed = await account("Ed");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;

// ---- The export ----

const day = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const T0 = 1_760_000_000; // 2025-10-09
type ExtraMessage = { type: string; user: string; ts: string; text: string };
function exportZip(extra: { general?: ExtraMessage[]; folder?: string } = {}) {
  const users = [
    { id: "U0OLGA", name: "olga", real_name: "Olga Ost", profile: { email: "olga@example.test", real_name: "Olga Ost" } },
    { id: "U0BEN", name: "ben", real_name: "Ben Bauer", profile: { email: "ben@example.test" } },
    { id: "U0GAST", name: "gast", real_name: "Greta Gast", profile: { email: "greta@elsewhere.test" } },
    { id: "U0BOT", name: "deploybot", is_bot: true, profile: { real_name: "Deploy Bot" } },
  ];
  const channels = [
    { id: "C0GENERAL", name: "general", created: T0 - 1000, members: ["U0OLGA", "U0BEN", "U0GAST"], topic: { value: "Alles Mögliche" } },
    { id: "C0RANDOM", name: "random", created: T0 - 900, is_archived: true, members: ["U0OLGA"] },
  ];
  const groups = [{ id: "G0SECRET", name: "geheim", created: T0 - 800, members: ["U0OLGA", "U0GAST"] }];
  const dms = [
    { id: "D0OLGABEN", created: T0 - 700, members: ["U0OLGA", "U0BEN"] },
    { id: "D0OLGAGAST", created: T0 - 700, members: ["U0OLGA", "U0GAST"] },
  ];
  const general = [
    // Out of order across the day on purpose: the import sorts by ts.
    { type: "message", user: "U0BEN", ts: `${T0 + 60}.000200`, text: "Antwort im Thread", thread_ts: `${T0}.000100` },
    {
      type: "message",
      user: "U0OLGA",
      ts: `${T0}.000100`,
      text: "Hallo <@U0BEN> und <@U0GAST>, *wichtig*: _bitte_ ~nicht~ <https://example.org|hier> lesen &amp; <#C0RANDOM|random> :tada: <!here>\n```const a = *b*;```",
      reply_count: 2,
      reactions: [
        { name: "+1", users: ["U0BEN", "U0GAST"], count: 2 },
        { name: "custom_party", users: ["U0BEN"], count: 1 },
      ],
    },
    { type: "message", subtype: "channel_join", user: "U0GAST", ts: `${T0 - 10}.000000`, text: "<@U0GAST> has joined the channel" },
    { type: "message", subtype: "thread_broadcast", user: "U0GAST", ts: `${T0 + 120}.000300`, text: "Auch im Kanal", thread_ts: `${T0}.000100` },
    { type: "message", subtype: "bot_message", username: "Deploy Bot", bot_id: "B1", ts: `${T0 + 200}.000000`, text: "Deployed :rocket:" },
    {
      type: "message",
      user: "U0OLGA",
      ts: `${T0 + 300}.000000`,
      text: "Datei",
      files: [
        { id: "F0LINKED1", name: "plan.pdf", permalink: "https://files.slack.com/files-pri/T1-F0LINKED1/plan.pdf" },
        { id: "F0CARRIED", name: "notiz.txt" },
      ],
    },
    ...(extra.general ?? []),
  ];
  const entries = new Map<string, Buffer>();
  const root = extra.folder ?? "";
  const put = (name: string, value: readonly object[]) => entries.set(`${root}${name}`, Buffer.from(JSON.stringify(value)));
  put("users.json", users);
  put("channels.json", channels);
  put("groups.json", groups);
  put("dms.json", dms);
  put("general/" + `${day(T0)}.json`, general);
  put("random/" + `${day(T0)}.json`, [{ type: "message", user: "U0OLGA", ts: `${T0 + 5}.000000`, text: "Zufall" }]);
  put("geheim/" + `${day(T0)}.json`, [{ type: "message", user: "U0GAST", ts: `${T0 + 6}.000000`, text: "Psst" }]);
  put("D0OLGABEN/" + `${day(T0)}.json`, [{ type: "message", user: "U0BEN", ts: `${T0 + 7}.000000`, text: "Nur für dich" }]);
  put("D0OLGAGAST/" + `${day(T0)}.json`, [{ type: "message", user: "U0GAST", ts: `${T0 + 8}.000000`, text: "Hallo Olga" }]);
  entries.set(`${root}__uploads/F0CARRIED/notiz.txt`, Buffer.from("Hallo aus Slack"));
  return entries;
}
let zipCounter = 0;
async function zipFile(entries: Map<string, Buffer>) {
  const path = join(dir, `slack-${++zipCounter}.zip`);
  writeFileSync(path, await writeZip(entries));
  return path;
}

// ---- Pure ----

test("mrkdwn: people, channels, links, formatting, emoji and code", () => {
  const refs = {
    user: (sid: string) => (sid === "U1" ? { token: "<@11111111-1111-4111-8111-111111111111>" } : { name: sid === "U2" ? "Greta Gast" : sid }),
    channel: (cid: string) => (cid === "C1" ? "random" : null),
  };
  const md = (text: string) => format.slackToMarkdown(text, refs);
  assert.equal(md("Hi <@U1> and <@U2|greta>"), "Hi <@11111111-1111-4111-8111-111111111111> and @Greta Gast");
  assert.equal(md("see <#C1> or <#C9|other>"), "see #random or #other");
  assert.equal(md("<!here> <!channel> <!everyone|@everyone>"), "<!channel> <!channel> <!channel>");
  assert.equal(md("<!subteam^S1|@devs> ping"), "@devs ping");
  assert.equal(md("<https://example.org/a?b=1&amp;c=2|the page> and <https://x.test>"), "[the page](https://example.org/a?b=1&c=2) and https://x.test");
  assert.equal(md("<mailto:a@b.test|a@b.test>"), "a@b.test");
  assert.equal(md("<javascript:alert(1)|click>"), "click");
  assert.equal(md("*bold* _italic_ ~gone~ and 2*3*4"), "**bold** _italic_ ~~gone~~ and 2*3*4");
  assert.equal(md("a &lt;b&gt; &amp; c"), "a <b> & c");
  // An escaped token stays text, never a mention.
  assert.ok(!md("&lt;@U1&gt;").includes("<@1111"));
  assert.ok(!/<!channel>/.test(md("&lt;!channel&gt;")));
  assert.equal(md(":tada: :+1::skin-tone-3: :no_such_emoji: 10:30:00"), "🎉 👍🏼 :no_such_emoji: 10:30:00");
  assert.equal(md("```*not bold* <@U1>```"), "```*not bold* <@U1>```");
  assert.equal(md("`*x*` *y*"), "`*x*` **y**");
});

test("the export's lists and Slack's time", () => {
  assert.equal(format.exportRoot(["a/b/users.json", "a/users.json", "x.json"]), "a/");
  assert.equal(format.exportRoot(["channels.json"]), null);
  const users = format.parseUsers([{ id: "U1", name: "o", profile: { email: " O@X.TEST ", real_name: "O <b>" } }, { id: "bad id" }, { id: "USLACKBOT", name: "slackbot" }]);
  assert.deepEqual(users, [
    { id: "U1", name: "O b", email: "o@x.test", bot: false, deleted: false },
    { id: "USLACKBOT", name: "slackbot", email: null, bot: true, deleted: false },
  ]);
  // A folder that would leave the export is refused.
  assert.deepEqual(format.parseConversations([{ id: "C1", name: "../etc" }, { id: "C2", name: "ok" }], "public").map((c) => c.folder), ["ok"]);
  assert.ok(format.compareTs("1700000000.000200", "1700000000.000100") > 0);
  assert.ok(format.compareTs("1700000000.9", "1700000001.000001") < 0);
  assert.equal(format.tsMillis("1700000000.123456"), 1_700_000_000_123);
  assert.equal(format.importedSubtype("channel_join"), false);
  assert.equal(format.importedSubtype("thread_broadcast"), true);
  assert.equal(format.importedSubtype(null), true);
  assert.equal(slack.slackImportMaxMb(undefined), 500);
  assert.equal(slack.slackImportMaxMb("50"), 50);
  assert.equal(slack.slackImportMaxMb("abc"), 500);
  assert.equal(slack.slackImportMaxMb("999999"), 20480);
});

// ---- Rights and safety ----

test("owners only, chat on, never into encrypted spaces", async () => {
  const path = await zipFile(exportZip());
  assert.equal(await status(() => slack.slackPreview(ben, wid, path)), 403);
  assert.equal(await status(() => slack.importSlack(ben, { workspaceId: wid, spaceId: team }, path)), 403);
  assert.equal(await status(() => slack.slackPreview({ ...olga, apiScope: "read" }, wid, path)), 403);
  const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" }));
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault.id);
  assert.equal(await status(() => slack.importSlack(olga, { workspaceId: wid, spaceId: vault.id }, path)), 409);
  // A space of another workspace.
  const other = await createWorkspace(olga.id, "Anderswo");
  const otherSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", other))!.id;
  assert.equal(await status(() => slack.importSlack(olga, { workspaceId: wid, spaceId: otherSpace }, path)), 404);
  // Chat off in that workspace.
  assert.equal(await status(() => slack.slackPreview(olga, other, path)), 403);
  // Matching to someone who is not a member.
  const stranger = await account("Fremd");
  assert.equal(await status(() => slack.importSlack(olga, { workspaceId: wid, spaceId: team, users: { U0BEN: stranger.id } }, path)), 400);
});

test("the ZIP's safeguards: not an export, a broken list, a zip bomb", async () => {
  assert.equal(await status(async () => await slack.openSlackExport(await zipFile(new Map([["readme.txt", Buffer.from("hi")]])))), 400);
  assert.equal(await status(async () => await slack.openSlackExport(await zipFile(new Map([["users.json", Buffer.from("{not json")]])))), 400);
  const bomb = new Map([
    ["users.json", Buffer.from("[]")],
    ["general/2025-01-01.json", Buffer.alloc(20 * 1024 * 1024, 0x20)],
  ]);
  assert.equal(await status(async () => await slack.openSlackExport(await zipFile(bomb))), 413);
  const notZip = join(dir, "not.zip");
  writeFileSync(notZip, "PK nope");
  assert.equal(await status(() => slack.openSlackExport(notZip)), 400);
});

// ---- The import ----

test("preview: conversations and people matched by e-mail", async () => {
  const preview = await slack.slackPreview(olga, wid, await zipFile(exportZip({ folder: "Firma Slack export/" })));
  assert.deepEqual(
    preview.conversations.map((c) => [c.id, c.kind, c.days]),
    [
      ["C0GENERAL", "public", 1],
      ["C0RANDOM", "public", 1],
      ["G0SECRET", "private", 1],
      ["D0OLGABEN", "dm", 1],
      ["D0OLGAGAST", "dm", 1],
    ],
  );
  const match = Object.fromEntries(preview.users.map((u) => [u.id, u.match]));
  // Ben's address differs only in case.
  assert.deepEqual(match, { U0OLGA: olga.id, U0BEN: ben.id, U0GAST: null, U0BOT: null });
  // No addresses go back to the page.
  assert.ok(!JSON.stringify(preview).includes("@example.test"));
});

test("import: channels, threads, reactions, authors, files, order and time", async () => {
  const path = await zipFile(exportZip());
  const summary = await slack.importSlack(olga, { workspaceId: wid, spaceId: team }, path);
  // The DM with Greta (no account) is skipped.
  assert.deepEqual(summary.conversations, { created: 4, existing: 0, skipped: 1 });
  assert.equal(summary.replies, 2);
  assert.equal(summary.files, 1);
  // 👍 of Ben counts, Greta's (unmatched) and the custom emoji do not.
  assert.equal(summary.reactions, 1);
  assert.equal(summary.skipped.reactions, 2);
  assert.equal(summary.skipped.messages, 1); // the join
  const channels = await all<{ id: string; name: string | null; private: number; archived_at: number | null; topic: string | null; kind: string; import_key: string }>(
    "SELECT id,name,private,archived_at,topic,kind,import_key FROM chat_channels WHERE workspace_id=? AND import_key IS NOT NULL ORDER BY import_key",
    wid,
  );
  const byKey = Object.fromEntries(channels.map((c) => [c.import_key, c]));
  assert.equal(byKey["slack:C0GENERAL"].name, "general");
  assert.equal(byKey["slack:C0GENERAL"].topic, "Alles Mögliche");
  assert.ok(byKey["slack:C0RANDOM"].archived_at);
  assert.equal(byKey["slack:G0SECRET"].private, 1);
  assert.equal(byKey["slack:D0OLGABEN"].kind, "direct");
  // The private channel: its matched member (Olga) only – Ben may not read it.
  assert.equal(await chat.mayReadChannel(ben, (await one("SELECT * FROM chat_channels WHERE id=?", byKey["slack:G0SECRET"].id))!), false);
  assert.equal(await chat.mayReadChannel(olga, (await one("SELECT * FROM chat_channels WHERE id=?", byKey["slack:G0SECRET"].id))!), true);

  const general = byKey["slack:C0GENERAL"].id;
  const page = await chat.channelMessages(olga, { channelId: general });
  // In Slack's order, with Slack's time; the thread's reply only when also sent to the channel.
  assert.deepEqual(
    page.messages.map((m) => [m.seq, m.createdAt]),
    [
      [1, T0 * 1000],
      [3, (T0 + 120) * 1000],
      [4, (T0 + 200) * 1000],
      [5, (T0 + 300) * 1000],
    ],
  );
  const first = page.messages[0];
  assert.equal(first.author?.id, olga.id);
  assert.equal(
    first.text,
    `Hallo <@${ben.id}> und @Greta Gast, **wichtig**: _bitte_ ~~nicht~~ [hier](https://example.org) lesen & #random 🎉 <!channel>\n\`\`\`const a = *b*;\`\`\``,
  );
  assert.equal(first.replyCount, 2);
  assert.deepEqual(first.reactions, [{ emoji: "👍", count: 1, mine: false }]);
  // Greta has no account: "Greta Gast (Slack)" on the page, no user made.
  const broadcast = page.messages[1];
  assert.equal(broadcast.author, null);
  assert.equal(broadcast.importedAuthor, "Greta Gast");
  assert.equal(broadcast.threadId, first.id);
  assert.equal(broadcast.alsoChannel, true);
  assert.equal(await one("SELECT 1 FROM users WHERE name LIKE 'Greta%'"), undefined);
  assert.equal(page.messages[2].importedAuthor, "Deploy Bot");
  assert.equal(page.messages[2].text, "Deployed 🚀");
  // Files: the one in the ZIP as a file of the conversation, the other as a link.
  const withFiles = page.messages[3];
  assert.ok(withFiles.text?.includes("📎 [plan.pdf](https://files.slack.com/files-pri/T1-F0LINKED1/plan.pdf)"));
  assert.deepEqual(withFiles.attachments.map((a) => a.name), ["notiz.txt"]);
  const thread = await chat.threadMessages(ben, first.id);
  assert.deepEqual(thread.replies.map((r) => r.text), ["Antwort im Thread", "Auch im Kanal"]);
  assert.equal(thread.replies[0].author?.id, ben.id);
  // The DM with Ben, and nobody notified; the history counts as read.
  const dm = byKey["slack:D0OLGABEN"].id;
  assert.deepEqual((await chat.channelMessages(ben, { channelId: dm })).messages.map((m) => m.text), ["Nur für dich"]);
  assert.equal(await one("SELECT 1 FROM notifications WHERE link LIKE '#chat/%'"), undefined);
  assert.equal((await chat.listChannels(ben, wid)).channels.find((c) => c.id === general)?.unread, 0);
  // Ed (no Slack account) also sees the public channel read.
  assert.equal((await chat.listChannels(ed, wid)).channels.find((c) => c.id === general)?.unread, 0);
});

test("again: only what is new; seq stays monotonic after newer messages", async () => {
  const general = (await one<{ id: string }>("SELECT id FROM chat_channels WHERE workspace_id=? AND import_key='slack:C0GENERAL'", wid))!.id;
  // Someone wrote here since.
  await act(ed, { action: "chat.send", channelId: general, text: "Neu hier" });
  const lastBefore = Number((await one<{ last_seq: number }>("SELECT last_seq FROM chat_channels WHERE id=?", general))!.last_seq);
  const path = await zipFile(exportZip({ general: [{ type: "message", user: "U0BEN", ts: `${T0 + 400}.000000`, text: "Nachgereicht" }] }));
  const summary = await slack.importSlack(olga, { workspaceId: wid, spaceId: team, conversations: ["C0GENERAL"] }, path);
  assert.deepEqual(summary.conversations, { created: 0, existing: 1, skipped: 0 });
  assert.equal(summary.messages, 1);
  assert.equal(summary.replies, 0);
  // The five messages of the first import (the join was never brought in).
  assert.equal(summary.again, 5);
  const added = (await one<{ seq: number; created_at: number }>("SELECT seq,created_at FROM chat_messages WHERE channel_id=? AND import_key=?", general, `slack:${T0 + 400}.000000`))!;
  assert.equal(Number(added.seq), lastBefore + 1);
  assert.equal(Number(added.created_at), (T0 + 400) * 1000);
  // No duplicate channels or messages.
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM chat_channels WHERE workspace_id=? AND import_key='slack:C0GENERAL'", wid))!.n), 1);
  const seqs = (await all<{ seq: number }>("SELECT seq FROM chat_messages WHERE channel_id=? ORDER BY seq", general)).map((r) => Number(r.seq));
  assert.deepEqual(seqs, [...new Set(seqs)]);
});

test("by hand: someone matched in the mapping step, someone left without an account; retention", async () => {
  const w2 = await createWorkspace(olga.id, "Zweite");
  await run("INSERT INTO members VALUES(?,?,?)", w2, ed.id, "editor");
  await act(olga, { action: "workspace.modules", workspaceId: w2, turnOn: ["chat"] });
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", w2))!.id;
  // Messages older than 30 days are not brought in when the workspace keeps 30 days.
  await act(olga, { action: "chat.retention", workspaceId: w2, days: 30 });
  const recent = Math.floor(Date.now() / 1000) - 3600;
  const entries = exportZip({ general: [{ type: "message", user: "U0GAST", ts: `${recent}.000000`, text: "Frisch" }] });
  const summary = await slack.importSlack(olga, { workspaceId: w2, spaceId: space, users: { U0GAST: ed.id, U0OLGA: null }, conversations: ["C0GENERAL", "D0OLGAGAST"] }, await zipFile(entries));
  assert.equal(summary.messages, 1);
  assert.ok(summary.skipped.retention >= 5);
  const general = (await one<{ id: string }>("SELECT id FROM chat_channels WHERE workspace_id=? AND import_key='slack:C0GENERAL'", w2))!.id;
  const [fresh] = (await chat.channelMessages(ed, { channelId: general })).messages;
  assert.equal(fresh.author?.id, ed.id);
  // Olga was left unmatched: the DM with Greta (now Ed) has an unmatched member.
  assert.equal(summary.conversations.skipped, 1);
});
