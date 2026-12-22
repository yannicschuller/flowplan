// Chat messages and chat mentions as conversations in the apps (#1468):
// Android shows them with MessagingStyle (the sender as a Person, a
// conversation shortcut, a bubble), iOS as a communication notification
// (INSendMessageIntent in the Notification Service Extension). For that the
// encrypted push (modules/notifications/push.ts relayAlert, inside `data`) names the
// conversation, the sender and the message's short text. Only through the
// push relay – end-to-end encrypted to the phone, which alone reads it –
// and only when the notification shows its text anyway (MOBILE_PUSH_CONTENT,
// no journal PIN). Apps that do not know the field ignore it.
//
// Never for an end-to-end encrypted conversation or message: the server
// cannot read those, and their notification says no more than "new
// message" (modules/chat/chat.ts notifyMessage). No picture travels: the apps draw
// the sender's initials on the device.
import { z } from "zod";
import { all, one } from "@/modules/platform/db";
import { chatMessageOf } from "./notification-targets";
import { translate, type Locale } from "@/modules/i18n/i18n";

export type PushConversation = {
  // The conversation (chat channel) and the message.
  id: string;
  message: string;
  // The conversation's name for a group ("#design", the other members of a
  // group conversation); null for a direct conversation of two.
  title: string | null;
  group: boolean;
  sender: string;
  // The sender's account (null for a webhook's post).
  senderId: string | null;
  text: string | null;
};

const actorParams = z.object({ actor: z.string() });
const NAME = 80;
const cut = (text: string, max: number) => ([...text].length > max ? `${[...text].slice(0, max - 1).join("").trimEnd()}…` : text);

type Job = { user_id: string; kind: string | null; link: string | null; subtype?: string | null; params?: string | null; actor_id?: string | null; excerpt?: string | null };

export async function pushConversation(job: Job, locale: Locale): Promise<PushConversation | null> {
  if (job.kind !== "chat" && job.kind !== "mention") return null;
  // A ring has its own way (call screen, modules/chat/chat-calls.ts).
  if (job.subtype !== "chat_message" && job.subtype !== "chat_mention") return null;
  const target = chatMessageOf(job.link);
  if (!target) return null;
  const row = await one<{ cipher: string | null; kind: "channel" | "direct"; name: string | null; name_cipher: string | null; general: number }>(
    "SELECT m.cipher,c.kind,c.name,c.name_cipher,c.general FROM chat_messages m JOIN chat_channels c ON c.id=m.channel_id WHERE m.id=? AND m.channel_id=?",
    target.messageId,
    target.channelId,
  );
  if (!row || row.cipher || row.name_cipher) return null;
  let sender = "";
  try {
    if (job.params) sender = actorParams.safeParse(JSON.parse(job.params)).data?.actor.trim() ?? "";
  } catch {}
  if (!sender) return null;
  const say = translate(locale);
  let title: string | null = null,
    group = true;
  if (row.kind === "channel") title = `#${row.general ? say("Allgemein", "General") : row.name || ""}`;
  else {
    const others = (await all<{ name: string }>("SELECT u.name FROM chat_members c JOIN users u ON u.id=c.user_id WHERE c.channel_id=? AND c.user_id<>? ORDER BY lower(u.name)", target.channelId, job.user_id)).map((r) => r.name);
    group = others.length > 1;
    title = group ? others.join(", ") : null;
  }
  return {
    id: target.channelId,
    message: target.messageId,
    title: title ? cut(title, NAME) : null,
    group,
    sender: cut(sender, NAME),
    senderId: job.actor_id || null,
    text: job.excerpt || null,
  };
}
