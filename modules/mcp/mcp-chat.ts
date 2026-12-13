// The chat through MCP (#951, modules/chat/chat.ts): reading conversations, threads
// and search, and posting – always with the token owner's rights (only
// full members of the workspace; a channel follows its space's rights, a
// private channel and a direct conversation their members). Messages of
// end-to-end encrypted spaces are never handed out (only that there is
// one), and nothing can be posted there. Posting goes through the chat.send
// command, as in the browser: notifications, live signal, read mark.
import { z } from "zod";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { channelMessages, listChannels, searchChat, threadMessages } from "@/modules/chat/chat";
import type { ChatMessageView } from "@/modules/chat/chat-messages";
import type { Identity } from "@/modules/shared/types";

export type ChatTool<Result = unknown> = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  write: boolean;
  thirdParty?: boolean;
  run: (user: Identity, args: never) => Result;
};

const sent = z.object({ message: z.object({ id: z.string(), seq: z.number() }) });
const id = (what: string) => z.uuid().describe(what);
// A message as a model reads it: who, when, the text with its references
// (<@id> people, <#page:id> pages – resolved in `refs`), no ciphertext.
const plain = (m: ChatMessageView) => ({
  id: m.id,
  author: m.author?.name ?? null,
  at: new Date(m.createdAt).toISOString(),
  ...(m.deleted ? { deleted: true } : m.cipher ? { encrypted: true } : { text: m.text }),
  ...(!!m.editedAt && { edited: true }),
  ...(!!m.threadId && { threadId: m.threadId }),
  ...(!!m.replyCount && { replies: m.replyCount }),
  ...(!!m.reactions.length && { reactions: m.reactions.map((r) => `${r.emoji} ${r.count}`) }),
  ...(!!m.attachments.length && { files: m.attachments.map((f) => f.name) }),
});

export const chatTools: ChatTool[] = [
  {
    name: "list_chat_channels",
    title: "List chat conversations",
    description:
      "The chat conversations of a workspace you can read: the channels of its spaces (each space has “General”; private channels only when you are a member) and your direct messages, with unread counts. Chat is for full members of the workspace only and must be switched on for the workspace.",
    input: z.object({ workspaceId: id("Workspace ID from list_workspaces") }),
    write: false,
    run: (async (user: Identity, args: { workspaceId: string }) => {
      const list = await listChannels(user, args.workspaceId);
      const short = (c: (typeof list.channels)[number]) => ({
        id: c.id,
        ...(c.kind === "channel" ? { spaceId: c.spaceId, name: c.general ? "General" : c.name, private: c.private } : { members: c.members?.map((m) => m.name) }),
        ...(c.encrypted && { encrypted: true }),
        ...(c.archived && { archived: true }),
        unread: c.unread,
        mayPost: c.mayPost,
      });
      return { enabled: list.enabled, channels: list.channels.map(short), direct: list.direct.map(short) };
    }),
  },
  {
    name: "read_chat",
    title: "Read a chat conversation",
    description:
      "The latest messages of a chat channel or direct conversation (oldest first), or older ones with `before` (the `seq` of the first message you have). References in the text: <@id> is a person, <#page:id> a page, <!channel> everyone – `refs` names them (a page only when you may read it). Messages of encrypted spaces are not readable through MCP.",
    input: z.object({
      channelId: id("Conversation ID from list_chat_channels"),
      before: z.number().int().min(0).optional().describe("Only messages before this seq"),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    write: false,
    thirdParty: true,
    run: (async (user: Identity, args: { channelId: string; before?: number; limit?: number }) => {
      const page = await channelMessages(user, { channelId: args.channelId, before: args.before, limit: args.limit ?? 30 });
      return {
        messages: page.messages.map((m) => ({ seq: m.seq, ...plain(m) })),
        refs: page.refs,
        ...("hasOlder" in page && page.hasOlder && { olderBefore: page.messages[0]?.seq }),
      };
    }),
  },
  {
    name: "read_chat_thread",
    title: "Read a chat thread",
    description: "A chat message with all replies in its thread.",
    input: z.object({ messageId: id("Message ID") }),
    write: false,
    thirdParty: true,
    run: (async (user: Identity, args: { messageId: string }) => {
      const thread = await threadMessages(user, args.messageId);
      return { parent: plain(thread.parent), replies: thread.replies.map(plain), refs: thread.refs };
    }),
  },
  {
    name: "search_chat",
    title: "Search the chat",
    description: "Chat messages containing all of the words, newest first, in the conversations you can read. Encrypted spaces are never searched.",
    input: z.object({ workspaceId: id("Workspace ID"), query: z.string().min(1).max(200) }),
    write: false,
    thirdParty: true,
    run: (async (user: Identity, args: { workspaceId: string; query: string }) => await searchChat(user, args.workspaceId, args.query)),
  },
  {
    name: "post_chat_message",
    title: "Post a chat message",
    description:
      "Posts a message (Markdown) to a chat channel or direct conversation, or with threadId as a reply in that thread (alsoChannel: also shown in the channel). Mention people as <@accountId>. Needs comment rights in the space (and membership of a private channel). The channel's rules apply: some channels take new messages only from channel admins or editors, some only replies in threads (then no alsoChannel), @channel may be for channel admins only, and slow mode lets one write only every so many seconds – the error says which. Not possible in encrypted spaces.",
    input: z.object({
      channelId: id("Conversation ID"),
      text: z.string().min(1).max(8000),
      threadId: id("Reply in the thread of this message").optional(),
      alsoChannel: z.boolean().optional(),
    }),
    write: true,
    run: (async (user: Identity, args: { channelId: string; text: string; threadId?: string; alsoChannel?: boolean }) => {
      const { message } = sent.parse(await registeredCommandRunner()(user, { action: "chat.send", ...args }));
      return { ok: true, id: message.id, seq: message.seq };
    }),
  },
] satisfies ChatTool<Promise<object>>[];
