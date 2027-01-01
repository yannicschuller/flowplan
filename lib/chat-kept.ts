// The conversations one was in last, as they stood when one left
// (components/chat/use-conversation.ts): going back shows them at once, and
// the server's answer then takes the place of the copy. Only in the memory
// of this tab, for one account, with what the server has sent (the messages
// of an encrypted space as ciphers); gone with signing out
// (components/sign-out.ts) and as soon as the server no longer lets the
// person read the conversation.
export const KEPT_CONVERSATIONS = 10;

let owner = "";
const copies = new Map<string, unknown>();
const of = (userId: string) => {
  if (owner !== userId) copies.clear();
  owner = userId;
  return copies;
};
export function keepConversation(userId: string, channelId: string, copy: unknown) {
  const mine = of(userId);
  mine.delete(channelId);
  mine.set(channelId, copy);
  if (mine.size > KEPT_CONVERSATIONS) mine.delete(mine.keys().next().value!);
}
export const keptConversation = <T>(userId: string, channelId: string) => of(userId).get(channelId) as T | undefined;
export const forgetConversation = (channelId: string) => void copies.delete(channelId);
export const forgetConversations = () => copies.clear();
