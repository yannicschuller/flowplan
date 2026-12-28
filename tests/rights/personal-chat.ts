// The chat: channels of a space for whoever reads it, private channels and
// direct messages for the people in them. Guests have no chat.
import { z } from "zod";
import { EDITORS, EVERYONE, type Area, type Case } from "./matrix";
import { as, made, editor, extend, guest, hidden, open, owner, viewer, workspace, type Who } from "./world";
import type { JsonMembers } from "../../modules/shared/json-value";
const { id, run } = await import("../../modules/platform/db");

await as(owner, { action: "workspace.modules", workspaceId: workspace, turnOn: ["chat"] });
// Full members; whoever reads the space writes in its public channels.
const MEMBERS: readonly Who[] = ["owner", "editor", "viewer"];
const LATER = Date.now() + 86400e3;
const sent = z.object({ message: z.object({ id: z.string() }) });
const hooked = z.object({ webhook: z.object({ id: z.string() }) });

await extend(async (c) => {
  const channel = await made(owner, { action: "chat.channel.create", spaceId: c.space, name: `${c.word} channel` });
  const { message } = sent.parse(await as(owner, { action: "chat.send", channelId: channel, text: `${c.word} message` }));
  const { webhook } = hooked.parse(await as(owner, { action: "chat.webhook.create", channelId: channel, name: `${c.word} webhook` }));
  const scheduled = id();
  await run("INSERT INTO chat_scheduled(id,channel_id,user_id,text,send_at,created_at) VALUES(?,?,?,?,?,1)", scheduled, channel, owner.id, `${c.word} later`, LATER);
  return { channel, message: message.id, webhook: webhook.id, scheduled };
});
// A private channel of the owner and the viewer: the editor, who edits the
// space, is not in it. And a direct message between owner and editor.
const club = await made(owner, { action: "chat.channel.create", spaceId: open.space, name: "SECRET club", private: true, members: [viewer.id] });
const { message: clubMessage } = sent.parse(await as(owner, { action: "chat.send", channelId: club, text: "SECRET club message" }));
const direct = await made(owner, { action: "chat.dm.open", workspaceId: workspace, userIds: [editor.id] });
const { message: directMessage } = sent.parse(await as(owner, { action: "chat.send", channelId: direct, text: "Just us" }));
const IN_CLUB: readonly Who[] = ["owner", "viewer"];
const IN_DIRECT: readonly Who[] = EDITORS;

// The same in a channel of the space, a private one and a direct message.
type Where = { channelId?: string; messageId?: string };
const conversations = (make: (w: Where) => JsonMembers): Case[] => [
  { name: "a channel", as: MEMBERS, body: (c) => make({ channelId: c.channel, messageId: c.message }) },
  { name: "a private channel", as: IN_CLUB, body: () => make({ channelId: club, messageId: clubMessage.id }) },
  { name: "a direct message", as: IN_DIRECT, body: () => make({ channelId: direct, messageId: directMessage.id }) },
];
const inChannel = (more: JsonMembers = {}) => conversations(({ channelId }) => ({ channelId, ...more }));
const atMessage = (more: JsonMembers = {}) => conversations(({ messageId }) => ({ messageId, ...more }));
// The message is by whoever asks.
const written: Case["before"] = async (c, me) => await run("UPDATE chat_messages SET author_id=? WHERE id=?", me.id, c.message);
// Whoever asks was made a channel admin.
const promoted: Case["before"] = async (c, me) => await run("INSERT INTO chat_admins(channel_id,user_id,added_at) VALUES(?,?,1) ON CONFLICT DO NOTHING", c.channel, me.id);
const channelAdmins = (body: Case["body"]): Case[] => [
  { name: "who manages the space", as: ["owner"], body },
  { name: "a channel admin", as: MEMBERS, before: promoted, body },
];
const own = (body: JsonMembers): Case => ({ as: EVERYONE, body: () => body });

export const chat: Area = {
  "chat.channel.create": [
    { name: "public", as: EDITORS, body: (c) => ({ spaceId: c.space, name: "News" }) },
    { name: "private", as: EDITORS, body: (c) => ({ spaceId: c.space, name: "Circle", private: true, members: [viewer.id] }), noHidden: "The viewer cannot be in a channel of a space they do not read." },
  ],
  "chat.channel.update": [
    { name: "its description", as: EDITORS, body: (c) => ({ channelId: c.channel, topic: "Topic", linkedPageId: c.doc }) },
    ...channelAdmins((c) => ({ channelId: c.channel, postRule: "editors", private: true })),
    { name: "a private one", as: ["owner"], body: () => ({ channelId: club, topic: "Topic" }) },
  ],
  "chat.channel.admins": channelAdmins((c) => ({ channelId: c.channel, add: [owner.id] })),
  // Whoever manages the space; a channel admin does not.
  "chat.channel.delete": [
    { as: ["owner"], body: (c) => ({ channelId: c.channel }) },
    { name: "a channel admin", as: ["owner"], before: promoted, body: (c) => ({ channelId: c.channel }) },
  ],
  "chat.channel.members": [
    { name: "adding", as: IN_CLUB, body: () => ({ channelId: club, add: [editor.id] }) },
    {
      name: "removing others", as: EDITORS, body: () => ({ channelId: club, remove: [editor.id] }),
      // The editor of the space among its members, once they were added.
      before: async () => await run("INSERT INTO chat_members(channel_id,user_id,joined_at) VALUES(?,?,1)", club, editor.id),
    },
  ],
  "chat.channel.leave": inChannel(),
  "chat.channel.join": inChannel(),
  "chat.dm.open": [
    { as: MEMBERS, body: () => ({ workspaceId: workspace, userIds: [viewer.id] }) },
    { name: "with a guest", as: [], body: () => ({ workspaceId: workspace, userIds: [guest.id] }), refusal: { status: 400, why: "A guest is no person one can write to; the message says so." } },
  ],

  "chat.send": [
    ...inChannel({ text: "Hello" }),
    {
      name: "for editors only", as: EDITORS, body: (c) => ({ channelId: c.channel, text: "Hello" }),
      before: async (c) => await run("UPDATE chat_channels SET post_rule='editors' WHERE id=?", c.channel),
    },
    // The answer names a page only to whoever may read it.
    { name: "with a link to a private page", as: MEMBERS, body: () => ({ channelId: open.channel, text: `See <#page:${hidden.doc}>` }) },
  ],
  "chat.edit": [
    { name: "one's own", as: MEMBERS, before: written, body: (c) => ({ messageId: c.message, text: "Changed" }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ messageId: c.message, text: "Changed" }) },
  ],
  "chat.delete": [
    { name: "one's own", as: MEMBERS, before: written, body: (c) => ({ messageId: c.message }) },
    { name: "somebody else's", as: ["owner"], before: async (c) => await run("UPDATE chat_messages SET author_id=? WHERE id=?", guest.id, c.message), body: (c) => ({ messageId: c.message }) },
  ],
  "chat.react": atMessage({ emoji: "👍" }),
  "chat.pin": atMessage({ on: true }),
  "chat.read": inChannel(),
  "chat.notify": inChannel({ level: "all" }),
  "chat.remind": atMessage({ at: LATER }),
  "chat.typing": inChannel({ on: true }),
  "chat.schedule": inChannel({ text: "Later", sendAt: LATER }),
  "chat.schedule.cancel": { name: "somebody else's", as: ["owner"], body: (c) => ({ id: c.scheduled }) },
  "chat.toTask": { as: EDITORS, body: (c) => ({ messageId: c.message, databaseId: c.db }) },
  "chat.toPage": { as: EDITORS, body: (c) => ({ messageId: c.message, spaceId: c.space }) },

  "chat.retention": { as: ["owner"], body: () => ({ workspaceId: workspace, days: 90 }) },
  "chat.webhook.create": channelAdmins((c) => ({ channelId: c.channel, name: "Build" })),
  "chat.webhook.regenerate": channelAdmins((c) => ({ webhookId: c.webhook })),
  "chat.webhook.revoke": channelAdmins((c) => ({ webhookId: c.webhook })),

  // One's own presence, in every workspace.
  "chat.status": own({ text: "Away", emoji: null, until: null }),
  "chat.dnd": own({ until: LATER }),
  "chat.quiet": own({ quiet: null }),
  "chat.receipts": own({ on: false }),
  "chat.showTyping": own({ on: false }),
};
