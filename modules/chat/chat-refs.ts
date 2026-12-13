// The people and pages a message's text refers to, as a reader may see
// them, and a message's text with the references as plain words. Moved
// out of modules/chat/chat-messages.ts so the chat settings can name a
// message's text without importing the whole messages module.
import { eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { pageRole } from "@/modules/workspaces/permissions";
import { mentionsOf, refsOfText, replaceTokens } from "./chat-client";
import type { ChatMessageView } from "@/modules/chat/message-view";
import type { Identity, Page } from "@/modules/shared/types";

// Pages one message's references name at most.
const PAGE_REFS_MAX = 50;
const pageRefsOf = (text: string) => [...new Set(refsOfText(text).flatMap((r) => (r.kind === "page" ? [r.id] : [])))].slice(0, PAGE_REFS_MAX);
export const userName = async (userId: string) => (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.name;

// The people and pages the messages refer to, as this reader may see them:
// a page's title only when the reader may open it (not behind a journal
// PIN, a protection password or end-to-end encryption); null otherwise.
export async function refsOf(user: Identity, workspaceId: string, messages: readonly Pick<ChatMessageView, "text">[]) {
  const people = new Set<string>();
  const pages = new Set<string>();
  for (const m of messages) {
    if (!m.text) continue;
    for (const p of mentionsOf(m.text).people) people.add(p);
    for (const p of pageRefsOf(m.text)) pages.add(p);
  }
  const users: Record<string, string | null> = {};
  for (const person of people) users[person] = (await userName(person)) ?? null;
  const pageRefs: Record<string, { title: string; icon: string; kind: string } | null> = {};
  if (pages.size) {
    const locked = await lockedPageIds(user, workspaceId);
    for (const pageId of pages) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
      pageRefs[pageId] =
        page && page.workspace_id === workspaceId && !page.deleted_at && !locked.has(page.id) && (await pageRole(user, page))
          ? { title: page.title, icon: page.icon || "", kind: page.kind }
          : null;
    }
  }
  return { users, pages: pageRefs };
}

// The message's text with references as plain words (a page's title only
// when this person may read it).
export async function readableText(user: Identity, workspaceId: string, text: string) {
  const refs = await refsOf(user, workspaceId, [{ text }]);
  return replaceTokens(text, (ref) => (ref.kind === "user" ? `@${refs.users[ref.id] ?? "?"}` : ref.kind === "channel" ? "@channel" : (refs.pages[ref.id]?.title ?? "📄")));
}
