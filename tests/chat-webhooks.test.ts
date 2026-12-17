// Incoming chat webhooks (#1234, schema 207, modules/chat/chat-webhooks.ts,
// modules/chat/chat-webhook-format.ts, app/api/chat/webhooks/[token]): channel
// admins create, regenerate and revoke them (only a hash of the token is
// stored); Slack's JSON and form payloads post a message whose author is
// the webhook – mrkdwn as Markdown, attachments as cards, blocks as text,
// never a real mention –; plain-text answers like Slack's, a rate limit and
// a body limit per webhook, 404 with chat off, for a gone or archived
// channel and on any address but the app's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { isZodRejection, rejectionMessage, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { onPostgres } from "./helpers/backend";
import type { Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";
// Insertion order of audit rows on both backends (rowid is SQLite-only).
const INSERT_ORDER = onPostgres ? "xmin::text::bigint,ctid" : "rowid";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-webhooks-"));
process.env.APP_URL = "https://app.example.org";
process.env.PUBLIC_PAGES_URL = "https://share.example.org";
const { all, id, one, run, SCHEMA_VERSION, tableColumns } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = await import("../modules/chat/chat");
const hooks = await import("../modules/chat/chat-webhooks");
const format = await import("../modules/chat/chat-webhook-format");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { POST } = await import("../app/api/chat/webhooks/[token]/handler");
const { mentionsOf } = await import("../modules/chat/chat-client");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => await api.command(as, input);
const failure = async <T>(fn: () => T) => {
  try {
    await fn();
    return { status: 200, message: "" };
  } catch (e) {
    return { status: rejectionStatus(e) ?? (isZodRejection(e) ? 400 : 500), message: rejectionMessage(e) };
  }
};
const status = async <T>(fn: () => T) => (await failure(fn)).status;

const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const fresh = async (name: string, by: Identity = olga) => createdResult(await act(by, { action: "chat.channel.create", spaceId: team, name })).id;
const created = z.object({ webhook: z.object({ id: z.string(), name: z.string(), hint: z.string(), lastUsedAt: z.number().nullable() }), url: z.string() });
const create = async (channelId: string, name = "CI", by: Identity = olga) => created.parse(await act(by, { action: "chat.webhook.create", channelId, name }));
const tokenOf = (url: string) => url.split("/").pop()!;

// A delivery through the handler, as the app's address receives it.
async function deliver(token: string, body: string, contentType = "application/json", host = "app.example.org") {
  const request = new Request(`https://${host}/api/chat/webhooks/${token}`, {
    method: "POST",
    headers: { host, "content-type": contentType, "content-length": String(Buffer.byteLength(body)) },
    body,
  });
  const res = await POST(request, { params: Promise.resolve({ token }) });
  return { status: res.status, text: await res.text(), type: res.headers.get("content-type"), retryAfter: res.headers.get("retry-after") };
}
const json = (value: JsonValue) => JSON.stringify(value);
const newest = async (channelId: string) => (await chat.channelMessages(olga, { channelId })).messages.at(-1)!;

test("schema 207: chat_webhooks and the webhook columns of messages", async () => {
  assert.ok(SCHEMA_VERSION >= 207);
  assert.deepEqual(await tableColumns("chat_webhooks"), ["id", "channel_id", "name", "token_hash", "token_hint", "created_by", "created_at", "rotated_at", "last_used_at"]);
  const messages = await tableColumns("chat_messages");
  for (const column of ["webhook_id", "webhook_name", "webhook_icon", "webhook_cards"]) assert.ok(messages.includes(column), column);
});

test("channel admins create, list, regenerate and revoke; only a hash of the token is stored", async () => {
  const c = await fresh("deploys");
  // Not a channel admin: an editor of the space who did not create it, a viewer.
  assert.equal(await status(() => create(c, "CI", ed)), 403);
  assert.equal(await status(() => create(c, "CI", vera)), 403);
  assert.equal(await status(() => hooks.listWebhooks(vera, c)), 403);
  assert.equal(await status(() => create(c, "  \u0000 ")), 400);
  const made = await create(c, "  GitLab <CI>  ");
  assert.equal(made.webhook.name, "GitLab CI");
  assert.match(made.url, /^https:\/\/app\.example\.org\/api\/chat\/webhooks\/fpcw_[A-Za-z0-9_-]{43}$/);
  const token = tokenOf(made.url);
  assert.equal(made.webhook.hint, token.slice(-4));
  const row = (await one<{ token_hash: string; created_by: string }>("SELECT token_hash,created_by FROM chat_webhooks WHERE id=?", made.webhook.id))!;
  assert.equal(row.token_hash, createHash("sha256").update(token).digest("hex"));
  assert.equal(row.created_by, olga.id);
  // The token is in no column and in no audit entry.
  assert.ok(!JSON.stringify(await all("SELECT * FROM chat_webhooks")).includes(token));
  assert.ok(!JSON.stringify(await all("SELECT * FROM audit")).includes(token));
  const listed = await hooks.listWebhooks(olga, c);
  assert.equal(listed.available, true);
  assert.deepEqual(listed.webhooks.map((w) => [w.name, w.hint, w.createdBy?.name, w.lastUsedAt]), [["GitLab CI", token.slice(-4), "Olga", null]]);
  assert.ok(!JSON.stringify(listed).includes(token));
  // Promoted channel admins manage them too.
  await act(olga, { action: "chat.channel.admins", channelId: c, add: [vera.id] });
  const second = await create(c, "Backups", vera);
  // Regenerating: a new address, the old one stops at once.
  const regenerated = created.parse(await act(olga, { action: "chat.webhook.regenerate", webhookId: made.webhook.id }));
  assert.notEqual(tokenOf(regenerated.url), token);
  assert.equal((await deliver(token, json({ text: "alt" }))).status, 403);
  assert.equal((await deliver(tokenOf(regenerated.url), json({ text: "neu" }))).text, "ok");
  // Revoking: gone; its messages stay.
  await act(vera, { action: "chat.webhook.revoke", webhookId: made.webhook.id });
  assert.equal((await deliver(tokenOf(regenerated.url), json({ text: "weg" }))).status, 403);
  const posted = await newest(c);
  assert.equal(posted.text, "neu");
  // Channel admins delete a webhook's messages; others cannot.
  assert.equal((await chat.channelMessages(vera, { channelId: c })).messages.at(-1)!.mayDelete, true);
  assert.equal(await status(() => act(ed, { action: "chat.delete", messageId: posted.id })), 403);
  await act(vera, { action: "chat.delete", messageId: posted.id });
  assert.equal((await newest(c)).deleted, true);
  assert.equal(await status(() => act(olga, { action: "chat.webhook.revoke", webhookId: made.webhook.id })), 404);
  assert.deepEqual((await hooks.listWebhooks(olga, c)).webhooks.map((w) => w.id), [second.webhook.id]);
  const logged = (await all<{ action: string; resource_id: string }>(`SELECT action,resource_id FROM audit WHERE action LIKE 'chat.webhook.%' AND resource_id=? ORDER BY created_at,${INSERT_ORDER}`, c)).map((a) => a.action);
  assert.deepEqual(logged, ["chat.webhook.create", "chat.webhook.create", "chat.webhook.regenerate", "chat.webhook.revoke"]);
  // Direct conversations have none.
  const dm = createdResult(await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [ed.id] })).id;
  assert.equal(await status(() => create(dm)), 400);
  assert.equal((await hooks.listWebhooks(olga, dm)).available, false);
  // German errors with English text.
  assert.ok(localizedMessage(hooks.WEBHOOK_TEXTS.noManage, "en") !== hooks.WEBHOOK_TEXTS.noManage);
});

test("JSON and form payloads post as the webhook, with Slack's plain-text answers", async () => {
  const c = await fresh("alerts");
  const token = tokenOf((await create(c, "Alertmanager")).url);
  const ok = await deliver(token, json({ text: "*Deploy* fertig: <https://ci.example.org/run/1|Lauf 1> _grün_ ~alt~ `v2`" }));
  assert.deepEqual([ok.status, ok.text], [200, "ok"]);
  assert.match(ok.type || "", /^text\/plain/);
  let m = await newest(c);
  assert.equal(m.author, null);
  assert.equal(m.webhook?.name, "Alertmanager");
  assert.equal(m.text, "**Deploy** fertig: [Lauf 1](https://ci.example.org/run/1) _grün_ ~~alt~~ `v2`");
  assert.equal(m.mayEdit, false);
  // A form with the JSON in `payload`; username and icon_emoji.
  const form = new URLSearchParams({ payload: json({ text: "Backup ok", username: "Nachtsicherung", icon_emoji: ":floppy_disk:", icon_url: "https://tracker.example.net/p.png" }) }).toString();
  assert.equal((await deliver(token, form, "application/x-www-form-urlencoded")).text, "ok");
  m = await newest(c);
  assert.equal(m.webhook?.name, "Nachtsicherung");
  assert.equal(m.webhook?.icon, "💾");
  // icon_url is not kept anywhere in the message (matched as a whole token,
  // not as a URL check).
  assert.equal(JSON.stringify(m).split(/[^a-z0-9.]+/i).filter((part) => part === "tracker.example.net").length, 0, "icon_url is not kept");
  // Last use is noted.
  assert.ok((await hooks.listWebhooks(olga, c)).webhooks[0].lastUsedAt);
  // Bad payloads.
  for (const [body, type, word] of [
    ["{nope", "application/json", "invalid_payload"],
    ["[1,2]", "application/json", "invalid_payload"],
    [json({ text: "" }), "application/json", "no_text"],
    [json({ text: "   ", attachments: [{}] }), "application/json", "no_text"],
    ["text=hallo", "application/x-www-form-urlencoded", "invalid_payload"],
  ] as const) {
    const res = await deliver(token, body, type);
    assert.deepEqual([res.status, res.text], [400, word], body);
  }
  // Bad tokens.
  for (const bad of ["x", "fpcw_" + "A".repeat(43), "../../command"]) assert.deepEqual([(await deliver(bad, json({ text: "x" }))).status, (await deliver(bad, json({ text: "x" }))).text], [403, "invalid_token"]);
  // Too big.
  const big = await deliver(token, json({ text: "x".repeat(hooks.WEBHOOK_BODY_BYTES) }));
  assert.deepEqual([big.status, big.text], [413, "payload_too_large"]);
});

test("never a real mention: people, @channel and the chat's own tokens stay words", async () => {
  const c = await fresh("lärm");
  const token = tokenOf((await create(c)).url);
  await run("DELETE FROM notifications");
  // Vera wants every message of the channel.
  await act(vera, { action: "chat.notify", channelId: c, level: "all" });
  const text = `<!channel> <!here> <@U123ABC> <@U9|bob> <@${ed.id}> &lt;@${ed.id}&gt; <#page:${c}> \`<!channel>\`\n\`\`\`\n<@${vera.id}>\n\`\`\``;
  assert.equal((await deliver(token, json({ text }))).text, "ok");
  const m = await newest(c);
  assert.deepEqual(mentionsOf(m.text!), { people: [], channel: false });
  assert.match(m.text!, /^@channel @here @U123ABC @bob /);
  const stored = (await one<{ mentions: string | null; author_id: string | null }>("SELECT mentions,author_id FROM chat_messages WHERE id=?", m.id))!;
  assert.deepEqual(stored, { mentions: null, author_id: null });
  // Nobody is mentioned; Vera (all messages) hears of it under the webhook's name, Ed not.
  const notes = await all<{ user_id: string; kind: string; body: string }>("SELECT user_id,kind,body FROM notifications");
  assert.deepEqual(notes.map((n) => [n.user_id, n.kind]), [[vera.id, "chat"]]);
  assert.match(notes[0].body, /^CI hat in „#lärm“ geschrieben$/);
});

test("mrkdwn, attachments and blocks", () => {
  assert.equal(format.webhookMarkdown("```npm test\nok```"), "```\nnpm test\nok\n```");
  assert.equal(format.webhookMarkdown("a <https://x.example/a(b)|Link> <mailto:o@example.org> <javascript:alert(1)|böse>"), "a [Link](https://x.example/a%28b%29) o@example.org böse");
  assert.equal(format.webhookMarkdown(":white_check_mark: &lt;b&gt; &amp;"), "✅ <b> &");
  assert.equal(format.cardColor("good"), "green");
  assert.equal(format.cardColor("danger"), "red");
  assert.equal(format.cardColor("#36a64f"), "green");
  assert.equal(format.cardColor("#439FE0"), "blue");
  assert.equal(format.cardColor("#888"), "gray");
  assert.equal(format.cardColor("red; background:url(x)"), null);
  const post = format.parseWebhookPayload({
    attachments: [
      {
        fallback: "[FIRING:1] Disk full",
        color: "danger",
        pretext: "*Alarm*",
        author_name: "Prometheus",
        title: "Disk full on <db-1>",
        title_link: "https://alerts.example.org/1",
        text: "Usage `97%`",
        fields: [
          { title: "Severity", value: "critical", short: true },
          { title: "Host", value: "<https://db-1.example.org|db-1>", short: true },
        ],
        footer: "Alertmanager",
      },
      { fallback: "only the fallback" },
      { color: "good", title: "Bad link", title_link: "javascript:alert(1)" },
      {},
    ],
  });
  assert.equal(post.text, "");
  assert.equal(post.summary, "[FIRING:1] Disk full");
  assert.deepEqual(post.cards[0], {
    color: "red",
    pretext: "**Alarm**",
    author: "Prometheus",
    title: "Disk full on db-1",
    titleLink: "https://alerts.example.org/1",
    text: "Usage `97%`",
    fields: [
      { title: "Severity", value: "critical", short: true },
      { title: "Host", value: "[db-1](https://db-1.example.org)", short: true },
    ],
    footer: "Alertmanager",
  });
  assert.deepEqual(post.cards[1], { color: null, text: "only the fallback" });
  assert.deepEqual(post.cards[2], { color: "green", title: "Bad link" });
  assert.equal(post.cards.length, 3);
  // Blocks give the text; `text` is the fallback.
  const blocks = format.parseWebhookPayload({
    text: "Fallback",
    blocks: [
      { type: "header", text: { type: "plain_text", text: "Release *1.2*" } },
      { type: "section", text: { type: "mrkdwn", text: "*Neu:* Webhooks" }, fields: [{ type: "mrkdwn", text: "_A_" }, { type: "plain_text", text: "<!channel>" }] },
      { type: "divider" },
      { type: "context", elements: [{ type: "mrkdwn", text: "von CI" }, { type: "image", image_url: "https://x.example/i.png", alt_text: "i" }] },
      { type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: "fett", style: { bold: true } }, { type: "text", text: " " }, { type: "broadcast", range: "here" }] }] },
      { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Klick" } }] },
    ],
  });
  assert.equal(blocks.text, "**Release \\*1.2\\***\n\n**Neu:** Webhooks\n\n_A_\n\n\\<\\!channel\\>\n\n---\n\nvon CI\n\n**fett** @here");
  assert.equal(blocks.summary, "Fallback");
  assert.deepEqual(mentionsOf(blocks.text), { people: [], channel: false });
  // "mrkdwn": false shows the text as it is.
  assert.equal(format.parseWebhookPayload({ text: "*kein* _Format_", mrkdwn: false }).text, "\\*kein\\* \\_Format\\_");
  // Too long: cut.
  assert.equal(format.parseWebhookPayload({ text: "x".repeat(9000) }).text.length, 8000);
  assert.throws(() => format.parseWebhookPayload("text"), /invalid_payload/);
});

test("cards are stored, shown, searched and exported", async () => {
  const c = await fresh("monitoring");
  const token = tokenOf((await create(c, "Uptime Kuma")).url);
  await deliver(token, json({ attachments: [{ color: "#d00000", title: "Website down", text: "HTTP 503 seit 5 Minuten", fields: [{ title: "Monitor", value: "Shop" }] }] }));
  const m = await newest(c);
  assert.equal(m.text, "");
  assert.deepEqual(m.webhook?.cards, [{ color: "red", title: "Website down", text: "HTTP 503 seit 5 Minuten", fields: [{ title: "Monitor", value: "Shop", short: false }] }]);
  const found = await chat.searchChat(olga, wid, "Website down");
  assert.deepEqual(found.results.map((r) => [r.messageId, r.author]), [[m.id, "Uptime Kuma"]]);
  assert.match(found.results[0].snippet, /Website down/);
  const md = await (await import("../modules/chat/chat-settings")).exportChannel(olga, c, "md");
  assert.match(md.body, /\*\*Uptime Kuma\*\*/);
  assert.match(md.body, /HTTP 503 seit 5 Minuten/);
  // A channel admin deletes it like anyone else's message.
  await act(olga, { action: "chat.delete", messageId: m.id });
  assert.deepEqual((await newest(c)).webhook?.cards, []);
});

test("the rate limit per webhook", async () => {
  const c = await fresh("flut");
  const token = tokenOf((await create(c)).url);
  const other = tokenOf((await create(c, "Andere")).url);
  for (let i = 0; i < hooks.WEBHOOK_RATE.minute; i++) assert.equal((await deliver(token, json({ text: `n${i}` }))).status, 200, `delivery ${i}`);
  const limited = await deliver(token, json({ text: "zu viel" }));
  assert.deepEqual([limited.status, limited.text, limited.retryAfter], [429, "rate_limited", "60"]);
  // Another webhook is not affected.
  assert.equal((await deliver(other, json({ text: "ich darf" }))).status, 200);
});

test("404: chat off, archived, encrypted or gone channels; only the app's own address", async () => {
  const c = await fresh("wechselhaft");
  const token = tokenOf((await create(c)).url);
  // Not on the public pages' address, not on a custom domain.
  const pub = await deliver(token, json({ text: "x" }), "application/json", "share.example.org");
  assert.deepEqual([pub.status, pub.text], [404, "no_service"]);
  const route = await import("../app/api/[...path]/route");
  const body = json({ text: "x" });
  const viaDispatch = await route.POST(
    new Request(`https://share.example.org/api/chat/webhooks/${token}`, { method: "POST", headers: { host: "share.example.org", "content-type": "application/json", "content-length": String(body.length) }, body }),
    { params: Promise.resolve({ path: ["chat", "webhooks", token] }) },
  );
  assert.equal(viaDispatch.status, 404);
  const ok = await route.POST(
    new Request(`https://app.example.org/api/chat/webhooks/${token}`, { method: "POST", headers: { host: "app.example.org", "content-type": "application/json", "content-length": String(body.length) }, body }),
    { params: Promise.resolve({ path: ["chat", "webhooks", token] }) },
  );
  assert.equal(await ok.text(), "ok");
  await saveInstanceSettings({ customDomains: true });
  const pageId = createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: team, title: "Doku" })).id;
  await run("INSERT INTO custom_domains(host,page_id,token,created_by,created_at) VALUES(?,?,?,?,?)", "docs.example.com", pageId, "flowplan-verify-0123456789abcdef0123456789abcdef", olga.id, Date.now());
  assert.equal((await deliver(token, json({ text: "x" }), "application/json", "docs.example.com")).status, 404);
  await saveInstanceSettings({ customDomains: false });
  // Chat switched off for the workspace.
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOff: ["chat"] });
  assert.deepEqual(Object.values(await deliver(token, json({ text: "x" }))).slice(0, 2), [404, "no_service"]);
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  // Archived.
  await act(olga, { action: "chat.channel.update", channelId: c, archived: true });
  assert.deepEqual(Object.values(await deliver(token, json({ text: "x" }))).slice(0, 2), [404, "channel_is_archived"]);
  assert.equal(await status(() => create(c, "Neu")), 409);
  await act(olga, { action: "chat.channel.update", channelId: c, archived: false });
  // An encrypted space: no webhooks made there, none delivered.
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", team);
  assert.deepEqual(Object.values(await deliver(token, json({ text: "x" }))).slice(0, 2), [404, "channel_not_found"]);
  assert.equal(await status(() => create(c)), 409);
  assert.equal((await hooks.listWebhooks(olga, c)).available, false);
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", team);
  // Deleted with its channel.
  await act(olga, { action: "chat.channel.delete", channelId: c });
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM chat_webhooks WHERE channel_id=?", c))!.n), 0);
  assert.deepEqual(Object.values(await deliver(token, json({ text: "x" }))).slice(0, 2), [403, "invalid_token"]);
});
