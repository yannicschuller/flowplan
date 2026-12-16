import type { WebhookCard } from "./chat-webhook-format";

// ---- Reading ----
export type ChatMessageView = {
  id: string;
  channelId: string;
  seq: number;
  author: { id: string; name: string } | null;
  text: string | null;
  cipher: string | null;
  threadId: string | null;
  alsoChannel: boolean;
  replyCount: number;
  lastReplyAt: number | null;
  createdAt: number;
  editedAt: number | null;
  deleted: boolean;
  reactions: { emoji: string; count: number; mine: boolean }[];
  // clip: a video clip (modules/calls/clips.ts) – the player with its transcript.
  attachments: { id: string; name: string; mime: string; size: number; url: string; clip?: true }[];
  links: { pageId: string; rowId: string | null }[];
  mayEdit: boolean;
  mayDelete: boolean;
  // The message announces this call of the conversation (#952).
  callId?: string;
  // Imported from Slack (modules/chat/chat-slack-import.ts) by a writer without an
  // account here: their name there (author is null).
  importedAuthor?: string;
  // Posted by an incoming webhook (#1234, modules/chat/chat-webhooks.ts; author is
  // null): the name and emoji it showed, and Slack's attachments as cards.
  webhook?: { name: string; icon: string | null; cards: WebhookCard[] };
};
