// Who hears about a new comment – a page comment, a record comment or the
// first message of a text comment. Never the whole workspace: only people
// the comment concerns.
//   - who follows the page (whoever creates a page follows it; the bell),
//   - the page's owner (modules/documents/page-review.ts),
//   - for a record: whoever created it and the people its person
//     properties name,
//   - who already commented on the same page or record (page comments and
//     text comments) – the conversation's participants.
// Mentions are added by the caller (text comments: the mention nodes;
// page and record comments: "@Name" in the text, commentTextMentions). The
// author, disabled accounts, anyone who may not read the page or the
// record and whoever hides comments (#794, mayHearComment) are left out.
import { z } from "zod";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { inlineMessagesTable } from "@/modules/platform/db-schema/inline-messages";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pageFollowsTable } from "@/modules/platform/db-schema/page-follows";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { isGuest, pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
import { hidesModule } from "@/modules/feature-modules/user-feature-modules";

// The person as an identity for checks on their behalf (null: disabled or gone).
export async function asRecipient(userId: string): Promise<Identity | null> {
  // Raw: the whole user row (SELECT *) becomes the Identity for pageRole().
  const user = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", userId);
  if (!user) return null;
  const g = groupMembersTable;
  const groups = (await orm.select({ group_id: g.group_id }).from(g).where(eq(g.user_id, userId))).map((m) => m.group_id);
  return { ...user, groups, isAdmin: false };
}

// Whether this person may read the page and, for a record, the record.
export async function mayHear(userId: string, page: Page, rowId: string | null) {
  const recipient = await asRecipient(userId);
  return !!recipient && !!(await pageRole(recipient, page)) && (!rowId || !(await hiddenRowIds(recipient, page)).has(rowId));
}

// The same for news of a comment (a new one, a reply, a mention in one):
// who hides comments (#794, Settings → Funktionen) hears nothing of them.
export async function mayHearComment(userId: string, page: Page, rowId: string | null) {
  return !(await hidesModule(userId, "comments")) && (await mayHear(userId, page, rowId));
}

const personId = z.string().min(1);
async function recordPeople(page: Page, rowId: string) {
  const r = rowsTable,
    d = databasesTable;
  const [row] = await orm.select({ cells: r.cells, created_by: r.created_by }).from(r).where(and(eq(r.id, rowId), eq(r.page_id, page.id))).limit(1);
  if (!row) return [];
  const fields: Field[] = JSON.parse((await orm.select({ fields: d.fields }).from(d).where(eq(d.page_id, page.id)).limit(1))[0]?.fields || "[]");
  const cells: Row["cells"] = JSON.parse(row.cells || "{}");
  const people: string[] = row.created_by ? [row.created_by] : [];
  for (const f of fields)
    if (f.type === "person")
      for (const value of [cells[f.id]].flat()) {
        const id = personId.safeParse(value);
        if (id.success) people.push(id.data);
      }
  return people;
}

export async function commentRecipients(author: Pick<Identity, "id">, page: Page, rowId: string | null, mentions: Iterable<string> = []) {
  const c = commentsTable,
    m = inlineMessagesTable,
    t = inlineThreadsTable;
  const candidates = new Set<string>([
    ...(await orm.select({ user_id: pageFollowsTable.user_id }).from(pageFollowsTable).where(eq(pageFollowsTable.page_id, page.id))).map((f) => f.user_id),
    ...(page.owner_id ? [page.owner_id] : []),
    ...(rowId ? (await recordPeople(page, rowId)) : []),
    ...(await orm
      .selectDistinct({ author_id: c.author_id })
      .from(c)
      .where(and(eq(c.page_id, page.id), sql`${c.row_id} is not distinct from ${rowId}`, isNotNull(c.author_id)))).map((x) => x.author_id!),
    ...(await orm
      .selectDistinct({ author_id: m.author_id })
      .from(m)
      .innerJoin(t, eq(t.id, m.thread_id))
      .where(and(eq(t.page_id, page.id), sql`${t.row_id} is not distinct from ${rowId}`, isNotNull(m.author_id)))).map((x) => x.author_id!),
    ...mentions,
  ]);
  candidates.delete(author.id);
  return await filterAsync([...candidates], async (uid) => await mayHearComment(uid, page, rowId));
}

// People named with "@Name" in the plain text of a page or record comment:
// members of the workspace, matched by their full name (or e-mail address),
// case-insensitive, the longest name at each "@" – "@Anna Berg" is Anna
// Berg, not Anna. An "@" inside a word (an e-mail address in the text) is
// no mention. Guests see nobody of the workspace, so their "@" names nobody.
// Who may not read the page or record is filtered by commentRecipients.
export async function commentTextMentions(author: Identity, page: Page, body: string) {
  if (!body.includes("@") || await isGuest(author, page.workspace_id)) return [];
  const u = usersTable,
    mb = membersTable;
  const members = (await orm
    .select({ id: u.id, name: u.name, email: sql<string>`coalesce(${u.email}, '')` })
    .from(u)
    .innerJoin(mb, eq(mb.user_id, u.id))
    .where(and(eq(mb.workspace_id, page.workspace_id), eq(u.disabled, 0)))).flatMap((m) =>
    [m.name, m.email]
      .map((n) => n.trim().toLocaleLowerCase())
      .filter((n) => n.length > 0)
      .map((n) => ({ id: m.id, n })),
  );
  const text = body.toLocaleLowerCase();
  const found = new Set<string>();
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    if (at > 0 && /[\p{L}\p{M}\p{N}_.+-]/u.test(text[at - 1])) continue;
    const rest = text.slice(at + 1);
    let best: { id: string; n: string } | null = null;
    for (const m of members)
      if ((!best || m.n.length > best.n.length) && rest.startsWith(m.n) && !/^[\p{L}\p{M}\p{N}_]/u.test(rest.slice(m.n.length)))
        best = m;
    if (best) found.add(best.id);
  }
  return [...found];
}
