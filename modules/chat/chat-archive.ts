// The chat part of the workspace archive export (#951,
// modules/import-export/archive.ts): a leaf of modules/chat/chat.ts, whose
// closure (chat-access, chat-files) reaches no feature back, so the archive
// need not import chat.ts itself. chat.ts re-exports chatArchive from here.
import { all } from "@/modules/platform/db";
import { chatAccess, chatRole, type ChatChannel, type ChatMessageRow } from "./chat-access";
import { chatArchiveFiles } from "./chat-files";
import { cardsPlainText, storedCards } from "./chat-webhook-format";
import type { Identity } from "@/modules/shared/types";
import { registerChatArchive, type ChatArchiveData } from "@/modules/import-export/archive-chat";

// ---- Export (workspace archive, modules/import-export/archive.ts) ----

// The channels of the spaces the exporter may read, with their messages
// (not of encrypted spaces, not direct conversations – those are
// personal). Not imported again (Slack exports are, modules/chat/chat-slack-import.ts).
export async function chatArchive(user: Identity, workspaceId: string): Promise<ChatArchiveData | undefined> {
  if (!(await chatRole(user, workspaceId))) return undefined;
  const channels: ChatArchiveData["channels"] = [];
  for (const channel of await all<ChatChannel>("SELECT * FROM chat_channels WHERE workspace_id=? AND kind='channel' ORDER BY created_at,id", workspaceId)) {
    const access = await chatAccess(user, channel);
    if (!access.read || access.encrypted) continue;
    const messages = await all<ChatMessageRow & { author: string | null }>(
      "SELECT m.*,COALESCE(u.name,m.import_author,m.webhook_name) author FROM chat_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.channel_id=? AND m.deleted_at IS NULL ORDER BY m.seq",
      channel.id,
    );
    const files = await chatArchiveFiles(messages.map((m) => m.id));
    channels.push({
      id: channel.id,
      spaceId: channel.space_id,
      name: channel.general ? null : channel.name,
      general: !!channel.general,
      topic: channel.topic,
      private: !!channel.private,
      archived: !!channel.archived_at,
      messages: messages.map((m) => ({
        id: m.id,
        author: m.author,
        text: m.webhook_cards ? [m.text, cardsPlainText(storedCards(m.webhook_cards))].filter(Boolean).join("\n\n") : m.text,
        threadId: m.thread_id,
        alsoChannel: !!m.also_channel,
        createdAt: new Date(Number(m.created_at)).toISOString(),
        ...(!!m.edited_at && { editedAt: new Date(Number(m.edited_at)).toISOString() }),
        // Files uploaded into the channel (modules/chat/chat-files.ts): in the
        // archive under chat-files/<id>.
        ...(files.some((f) => f.message_id === m.id) && {
          files: files.filter((f) => f.message_id === m.id).map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: Number(f.size || 0) })),
        }),
      })),
    });
  }
  return channels.length ? { format: "flowplan-chat-1", channels } : undefined;
}
// The workspace archive export (modules/import-export/archive.ts) reads the
// chat through this registration (modules/import-export/archive-chat.ts).
registerChatArchive(chatArchive);
