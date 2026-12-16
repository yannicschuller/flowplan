// Git connection: GitHub, GitLab and Gitea/Forgejo send webhooks to
// /api/git/<token> of a database. Commits and pull/merge requests that
// mention a ticket number (WEB-123) appear on that record; "closes WEB-123"
// marks it done once the commit is on the default branch or the request is
// merged. Every request is checked against the database's secret. Token
// and secret are kept sealed (modules/platform/sealed-values.ts); the address is found
// by a hash of the token.
import { errorMessage } from "@/modules/platform/error-message";
import { and, desc, eq, isNull, like, or, sql } from "drizzle-orm";
import { id, one, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { gitLinksTable } from "@/modules/platform/db-schema/git-links";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requireRow } from "@/modules/record-access/require-row";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { doneRule, isDone } from "@/modules/database-model/database-settings-schema";
import { resolveTicket } from "@/modules/database-model/ticket-refs";
import { rowChanged } from "@/modules/workflows/automations";
import { TICKET_REF } from "@/modules/database-model/ticket-ids";
import { gitTokenHash, openGit } from "@/modules/platform/sealed-values";
export { gitSetup } from "./git-setup";
import { hookJson, issueSyncHosts, requireHookToken, same, str, webhookEvent, webhookProvider } from "./provider-api";
import type { IssueProvider } from "@/modules/shared/issue-types";
import { jsonMembers, requiredMembers, type JsonValue } from "@/modules/shared/json-value";
import { backLinkTarget, gitBackLinkStatus, publicAccess, queueBackLink } from "./git-backlinks";
import type { Field, Identity, Page } from "@/modules/shared/types";

type Item = { kind: "commit" | "pr"; ref: string; title: string; text: string; url: string; author: string; state: string; closes: boolean };

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|schließt|behebt)\s*:?\s+#?([A-Z][A-Z0-9]{0,9}-\d{1,7})\b/gi;

// Which provider sent it, and is it really from there?
function verify(headers: Headers, body: string, secret: string) {
  const provider = webhookProvider(headers);
  const event = provider && webhookEvent(provider, headers, body, secret);
  return provider && event ? { provider, event } : null;
}

function items(provider: IssueProvider, event: string, payload: JsonValue): Item[] {
  const p = requiredMembers(payload);
  if (event === "push" || event === "Push Hook") {
    const branch = str(p.ref).replace(/^refs\/heads\//, "");
    const main = str(jsonMembers(p.repository).default_branch || jsonMembers(p.project).default_branch) || "main";
    return (Array.isArray(p.commits) ? p.commits : []).slice(0, 100).map(requiredMembers).map((c) => ({
      kind: "commit" as const,
      ref: str(c.id).slice(0, 40),
      title: str(c.message).split("\n")[0].slice(0, 300),
      text: str(c.message),
      url: str(c.url),
      author: str(jsonMembers(c.author).name || jsonMembers(c.author).username),
      state: branch,
      closes: branch === main,
    }));
  }
  if (provider === "gitlab" && event === "Merge Request Hook") {
    const mr = jsonMembers(p.object_attributes);
    const merged = mr.state === "merged" || mr.action === "merge";
    return [
      {
        kind: "pr",
        ref: String(mr.iid ?? mr.id ?? ""),
        title: str(mr.title).slice(0, 300),
        text: `${str(mr.title)}\n${str(mr.description)}`,
        url: str(mr.url),
        author: str(jsonMembers(p.user).name || jsonMembers(p.user).username),
        state: merged ? "merged" : str(mr.state) || "opened",
        closes: merged,
      },
    ];
  }
  if (event === "pull_request") {
    const pr = jsonMembers(p.pull_request);
    const merged = !!pr.merged;
    return [
      {
        kind: "pr",
        ref: String(pr.number ?? ""),
        title: str(pr.title).slice(0, 300),
        text: `${str(pr.title)}\n${str(pr.body)}\n${str(jsonMembers(pr.head).ref)}`,
        url: str(pr.html_url),
        author: str(jsonMembers(pr.user).login),
        state: merged ? "merged" : str(pr.state) || "open",
        closes: merged,
      },
    ];
  }
  return [];
}

// Marks a record done (the database's done rule) as the Git connection.
async function closeRecord(pageId: string, rowId: string) {
  // Raw: read as a Page (every column of pages).
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  const fields: Field[] = JSON.parse(db!.fields);
  const rule = doneRule(fields, await databaseSettings(pageId));
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1);
  if (!rule || !row) return false;
  const before = JSON.parse(row.cells);
  if (isDone(rule, before)) return false;
  const after = { ...before, [rule.field.id]: rule.field.type === "checkbox" ? true : rule.values[0] };
  await orm
    .update(rowsTable)
    .set({ cells: JSON.stringify(after), version: sql`${rowsTable.version} + 1`, updated_at: nowText() })
    .where(eq(rowsTable.id, rowId));
  // Workflow and automations as for any change; a refused step stays open.
  try {
    await rowChanged("system", page, rowId, before, after, fields);
  } catch (error) {
    console.warn(`Git connection: record ${rowId} not closed: ${errorMessage(error) || "Unknown error"}`);
    await orm
      .update(rowsTable)
      .set({ cells: JSON.stringify(before), version: sql`${rowsTable.version} + 1` })
      .where(eq(rowsTable.id, rowId));
    return false;
  }
  return true;
}

export async function receiveGitWebhook(token: string, headers: Headers, body: string) {
  requireHookToken(token);
  // Sealed connections by the hash of their token, older ones by the token.
  const candidates = await orm
    .select({ page_id: databasesTable.page_id, workspace_id: pagesTable.workspace_id })
    .from(databasesTable)
    .innerJoin(pagesTable, eq(pagesTable.id, databasesTable.page_id))
    .where(
      and(
        isNull(pagesTable.deleted_at),
        or(like(databasesTable.settings, `%"tokenHash":"${gitTokenHash(token)}"%`), like(databasesTable.settings, `%"token":"${token}"%`)),
      ),
    );
  let db: (typeof candidates)[number] | undefined, git: Awaited<ReturnType<typeof openGit>> = null;
  for (const candidate of candidates) {
    const found = openGit(candidate.page_id, (await databaseSettings(candidate.page_id)).git);
    if (found && same(found.token, token)) [db, git] = [candidate, found];
    if (db) break;
  }
  if (!db || !git) throw new HttpError(404, "Nicht gefunden.");
  const source = verify(headers, body, git.secret);
  if (!source) throw new HttpError(401, "Signatur ungültig.");
  if (source.event === "ping") return { ok: true, linked: 0, closed: 0 };
  const payload = hookJson<JsonValue>(body);
  let linked = 0,
    closed = 0;
  const backLinks = !!(await databaseSettings(db.page_id)).git?.access;
  for (const item of items(source.provider, source.event, payload)) {
    if (!item.url || !/^https?:\/\//.test(item.url)) continue;
    const records: string[] = [];
    const keys = new Set([...item.text.matchAll(TICKET_REF)].map((m) => m[0]));
    const closing = new Set([...item.text.matchAll(CLOSING)].map((m) => m[1].toUpperCase()));
    for (const key of keys) {
      const ticket = await resolveTicket(null, db.workspace_id!, key);
      // The connection belongs to this database: only its own tickets.
      if (!ticket || ticket.pageId !== db.page_id) continue;
      await orm
        .insert(gitLinksTable)
        .values({
          id: id(),
          page_id: ticket.pageId,
          row_id: ticket.rowId,
          kind: item.kind,
          ref: item.ref,
          title: item.title,
          url: item.url.slice(0, 1000),
          author: item.author.slice(0, 120),
          state: item.state.slice(0, 60),
          at: Date.now(),
        })
        .onConflictDoUpdate({
          target: [gitLinksTable.row_id, gitLinksTable.url],
          set: { title: sql`excluded.title`, state: sql`excluded.state`, at: sql`excluded.at` },
        });
      linked++;
      records.push(ticket.rowId);
      if (item.closes && closing.has(key) && await closeRecord(ticket.pageId, ticket.rowId)) closed++;
    }
    // The comment on the request, after the transaction (also when no
    // ticket is named any more: an earlier comment then says so).
    const target = backLinks && item.kind === "pr" ? backLinkTarget(source.provider, source.event, payload) : null;
    if (target && target.url === item.url) queueBackLink({ pageId: db.page_id, target, rowIds: records });
  }
  return { ok: true, linked, closed };
}

// Address and secret for setting up the webhook: only for people who may
// change the database (a reader with the secret could close records).
// Behind a protection or a journal PIN only while it is unlocked (423
// otherwise, also for API tokens): the settings name repository and host.
export async function gitConfig(user: Identity, pageId: string) {
  await requireUnlocked(user, await requirePage(user, pageId, true));
  const settings = await databaseSettings(pageId);
  const git = openGit(pageId, settings.git);
  // The access token itself is never returned: only for which server.
  return git && { ...git, access: publicAccess(settings.git?.access), backLink: await gitBackLinkStatus(pageId), allowedHosts: issueSyncHosts() };
}

export async function gitLinks(user: Identity, pageId: string, rowId: string) {
  await requirePage(user, pageId);
  await requireRow(user, pageId, rowId);
  const t = gitLinksTable;
  return await orm
    .select({ id: t.id, kind: t.kind, ref: t.ref, title: t.title, url: t.url, author: t.author, state: t.state, at: t.at })
    .from(t)
    .where(eq(t.row_id, rowId))
    .orderBy(desc(t.at))
    .limit(100);
}
