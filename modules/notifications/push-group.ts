// Which notifications the app stacks together (flowplan#1467): the messages
// of one chat conversation, or the notifications of one workspace. Sent as
// `group` inside the encrypted relay payload's data (modules/notifications/push.ts relayAlert);
// the app (flowplan-app src/notification-group.ts) makes it Android's
// notification group and the iPhone's thread, with the instance in front so
// two instances never share one. Only ids, never a name, at most 64
// characters in all (the app ignores longer ones). Older apps ignore it.
const ID = /^[A-Za-z0-9_-]{1,56}$/;
const CHAT = /^#chat\/([A-Za-z0-9_-]{1,56})(?:\/|$)/;

export function pushGroup(job: { page_id: string | null; link: string | null }, workspaceId: string | null | undefined): string | null {
  const chat = !job.page_id && job.link ? CHAT.exec(job.link)?.[1] : undefined;
  if (chat) return `chat:${chat}`;
  return workspaceId && ID.test(workspaceId) ? `ws:${workspaceId}` : null;
}
