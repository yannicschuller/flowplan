// Whether a person may read a file uploaded straight into a conversation
// (the rules are stated in modules/chat/chat-files.ts). Its own leaf so
// that reading a file (modules/files/file-access.ts) does not import the
// chat files.
import { and, eq, isNull, sql as q } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { chatAttachmentsTable } from "@/modules/platform/db-schema/chat-attachments";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { mayReadChannel, type ChatChannel } from "./chat-access";
import type { Identity } from "@/modules/shared/types";

// Whether the person may read a chat file (see above).
export async function readableChatFile(user: Identity, file: { id: string; chat_channel_id?: string | null; created_by?: string | null; deleted_at?: string | null }) {
  if (!file.chat_channel_id || file.deleted_at) return false;
  // raw: the whole chat_channels row is the ChatChannel mayReadChannel reads
  const channel = await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", file.chat_channel_id);
  if (!channel || !(await mayReadChannel(user, channel))) return false;
  const a = chatAttachmentsTable;
  const m = chatMessagesTable;
  const [shown] = await orm
    .select({ x: q`1` })
    .from(a)
    .innerJoin(m, eq(m.id, a.message_id))
    .where(and(eq(a.file_id, file.id), eq(m.channel_id, channel.id), isNull(m.deleted_at)))
    .limit(1);
  if (shown) return true;
  // Not sent yet: its uploader only.
  return file.created_by === user.id && !(await attached(file.id));
}

// Whether a message shows the file (or one sent later will).
export const attached = async (fileId: string) =>
  (await orm.select({ x: q`1` }).from(chatAttachmentsTable).where(eq(chatAttachmentsTable.file_id, fileId)).limit(1)).length > 0;
