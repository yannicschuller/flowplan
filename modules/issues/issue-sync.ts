// Two-way sync between a database and the issues of GitHub, GitLab or
// Forgejo/Gitea repositories (git-integration.ts only links commits and pull
// requests). The connections and mappings it runs on are issue-connections.ts,
// the providers' APIs provider-api.ts.
//
// The sync acts as the person who set up the connection: it needs edit
// rights on the database, and records that person may not read are skipped.
//
// Pull: issues updated since the cursor (updated_at), bounded per run.
// Push: records queued by the write paths (modules/database-model/issue-sync-queue.ts) or found
// changed by the poll. Each record and issue are linked once in issue_links
// (unique per provider, repository and issue), with the last state seen on
// either side; when both changed since then, the later change wins and the
// decision is written to the audit log. Webhooks of the provider (issues,
// comments) start a pull at once; a worker polls every 10 minutes. 403/429
// answers with Retry-After or an exhausted rate limit pause the connection.
import { errorMessage } from "@/modules/platform/error-message";
import { personCell, personIds } from "@/modules/database-model/person-values";
import { createHash } from "node:crypto";
import { and, asc, eq, getTableColumns, gte, isNull, notExists, or, sql, type SQL } from "drizzle-orm";
import { all, audit, id, one, transaction, nowText, sql as dialect } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { issueConnectionsTable } from "@/modules/platform/db-schema/issue-connections";
import { issueSyncMapsTable } from "@/modules/platform/db-schema/issue-sync-maps";
import { issueSyncQueueTable } from "@/modules/database-model/db-schema/issue-sync-queue";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { issueCommentLinksTable } from "./db-schema/issue-comment-links";
import { issueLinksTable } from "./db-schema/issue-links";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { journalLocked, requireUnlocked } from "@/modules/page-locks/page-locks";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { rowChanged, rowCreated } from "@/modules/workflows/automations";
import { cellText } from "@/modules/shared/cell-text";
import { validDateValue } from "@/modules/shared/date-values";
import { markdownSource } from "@/modules/import-export/markdown";
import { markdownToHtml } from "@/modules/import-export/markdown-import";
import { openSecret } from "@/modules/platform/secret-box";
import { onIssueQueued, quietly } from "@/modules/database-model/issue-sync-queue";
import type { IssueSyncConfig } from "@/modules/database-model/issue-sync-config";
import { noteWorkerRun } from "@/modules/platform/worker-run-notes";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { IssueRateLimit, hookJson, issueApi, providerName, requireHookToken, webhookEvent, type Client, type IssueApi, type IssueChange, type RemoteIssue } from "./provider-api";
import {
  checkConfig,
  clientFor,
  connector,
  databaseFields,
  dropRepository,
  ensureRepositoryOptions,
  firstConnection,
  hookAad,
  lockMapping,
  mapConfig,
  mapOf,
  parse,
  saveConnectionState,
  sqlTime,
  type ConnectionRow,
  type ConnectionState,
  type LinkRow,
  type MapRow,
  type People,
} from "./issue-connections";
import { optionOf, parseMapState, publicMapState, repoNames, repositoryOption, reposOf, sameRepo, type MapState, type PublicMapState, type RepoState } from "./issue-sync-repos";

const MINUTE = 60_000;
const POLL_EVERY = 10 * MINUTE;
const MAX_PUSH = 25;
const MAX_COMMENTS = 20;
const C = issueConnectionsTable,
  M = issueSyncMapsTable,
  L = issueLinksTable,
  CL = issueCommentLinksTable,
  Q = issueSyncQueueTable;
const linkColumns = { ...getTableColumns(L), provider: sql<LinkRow["provider"]>`${L.provider}` };
const firstLink = async (where: SQL | undefined): Promise<LinkRow | undefined> =>
  (await orm.select(linkColumns).from(L).where(where).limit(1))[0];
const runtime: typeof globalThis & {
  flowplanIssueRunning?: Set<string>;
  flowplanIssueTimer?: ReturnType<typeof setInterval>;
  flowplanIssuePushTimers?: Map<string, ReturnType<typeof setTimeout>>;
} = globalThis;

/* ---------- Mapping values ---------- */

type Cells = Row["cells"];
type LocalView = { title: string; body?: string | null; status?: string; labels?: string[]; assignee?: string | string[]; due?: string };
type RowData = { id: string; cells: string; created_at: string | null; updated_at: string | null; access: string; created_by: string | null };
const fromSql = (text: string | null | undefined) => (text ? Date.parse(text.replace(" ", "T") + (text.endsWith("Z") ? "" : "Z")) || 0 : 0);
const hash = (value: LocalView | (RemoteView[keyof RemoteView] | undefined)[]) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sorted = (list: string[]) => [...new Set(list)].sort();
const statusLabels = (config: IssueSyncConfig) => new Set((config.status?.map || []).map((m) => m.label).filter(Boolean));

// Null: the document has no Markdown form (a table over 1,000 rows), and
// the record is not pushed – an empty body would blank the issue.
async function documentMarkdown(rowId: string): Promise<string | null> {
  const html = (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1))[0]?.html || "";
  if (!html.trim()) return "";
  try {
    return markdownSource(html).markdown.trim();
  } catch (error) {
    console.warn(`Issue sync: the document of record ${rowId} has no Markdown form: ${errorMessage(error) || "Unknown error"}`);
    return null;
  }
}
// What of a record the mapping covers, comparable between runs.
async function localView(config: IssueSyncConfig, people: Map<string, string>, rowId: string, cells: Cells) {
  const view: LocalView = { title: cellText(cells[config.title]).trim() };
  if (config.body) view.body = config.body === "@document" ? (await documentMarkdown(rowId)) : cellText(cells[config.body]).trim();
  if (config.status) view.status = cellText(cells[config.status.field]);
  if (config.labels) {
    const labels = cells[config.labels];
    view.labels = sorted(Array.isArray(labels) ? labels : []);
  }
  // Several people (#535): their logins as a sorted list; one as before.
  if (config.assignee)
    view.assignee = Array.isArray(cells[config.assignee])
      ? sorted(personIds(cells[config.assignee]).map((id) => people.get(id) || "").filter(Boolean))
      : people.get(String(cells[config.assignee] || "")) || "";
  if (config.milestone) view.due = String(cells[config.milestone] || "").slice(0, 10);
  return view;
}
type RemoteView = { title: string; body: string; state: string; labels: string[]; assignees: string[]; due: string | null };
const remoteView = (issue: RemoteIssue): RemoteView => ({
  title: issue.title,
  body: issue.body.trim(),
  state: issue.state,
  labels: sorted(issue.labels),
  assignees: sorted(issue.assignees),
  due: issue.milestone?.due || null,
});
// The parts of an issue the mapping covers (to tell whether it changed).
function remoteProjection(config: IssueSyncConfig, view: Partial<RemoteView>) {
  return hash([
    view.title,
    config.body ? view.body : null,
    config.status ? view.state : null,
    config.status || config.labels ? view.labels : null,
    config.assignee ? view.assignees : null,
    config.milestone ? view.due : null,
  ]);
}

// Property values from an issue (only the mapped ones).
function cellsFromIssue(config: IssueSyncConfig, fields: Field[], users: Map<string, string>, issue: RemoteIssue, current: Cells, repo: string) {
  const patch: Cells = {};
  patch[config.title] = issue.title.slice(0, 10000);
  if (config.body && config.body !== "@document") patch[config.body] = issue.body.slice(0, 10000);
  if (config.status) {
    const labels = new Set(issue.labels);
    const candidates = config.status.map.filter((m) => m.state === issue.state);
    const fits = (m: { label: string }) => !m.label || labels.has(m.label);
    const now = String(current[config.status.field] || "");
    const keep = candidates.find((m) => m.value === now && fits(m));
    const pick = keep || candidates.find((m) => m.label && labels.has(m.label)) || candidates.find((m) => !m.label) || candidates[0];
    if (pick) patch[config.status.field] = pick.value;
  }
  if (config.labels) {
    const field = fields.find((f) => f.id === config.labels);
    const own = statusLabels(config);
    patch[config.labels] = issue.labels.filter((l) => !own.has(l) && field?.options?.includes(l));
  }
  if (config.assignee) {
    // Every assignee for a property with "Mehrere Personen" (#535), else the first.
    const uids = issue.assignees.map((login) => users.get(login.toLowerCase())).filter((v): v is string => !!v);
    const field = fields.find((f) => f.id === config.assignee);
    patch[config.assignee] = field ? personCell(field, uids) : uids[0] || "";
  }
  if (config.milestone) patch[config.milestone] = issue.milestone?.due && validDateValue(issue.milestone.due) ? issue.milestone.due : "";
  Object.assign(patch, readOnlyCells(config, fields, issue, repo));
  return patch;
}
function readOnlyCells(config: IssueSyncConfig, fields: Field[], issue: Pick<RemoteIssue, "number" | "url">, repo: string) {
  const patch: Cells = {};
  if (config.number) patch[config.number] = fields.find((f) => f.id === config.number)?.type === "number" ? issue.number : `#${issue.number}`;
  if (config.url) patch[config.url] = issue.url;
  if (config.repository) patch[config.repository] = optionOf(fields.find((f) => f.id === config.repository)?.options, repo) || repositoryOption(repo);
  return patch;
}

// The issue fields from a record (only the mapped ones).
function issueFromView(
  config: IssueSyncConfig,
  fields: Field[],
  view: LocalView,
  previous: RemoteView | null,
  milestones: { id: number; due: string | null }[] | null,
): IssueChange {
  const change: IssueChange = { title: String(view.title || "").slice(0, 250) || "Ohne Titel" };
  if (config.body) change.body = String(view.body || "");
  let labels: string[] | null = null;
  if (config.status || config.labels) {
    const own = statusLabels(config);
    const field = config.labels ? fields.find((f) => f.id === config.labels) : null;
    const managed = new Set([...own, ...(field?.options || [])]);
    labels = (previous?.labels || []).filter((l) => !managed.has(l));
  }
  if (config.status) {
    const entry = config.status.map.find((m) => m.value === view.status);
    if (entry) {
      change.state = entry.state;
      if (entry.label) labels!.push(entry.label);
    }
  }
  if (config.labels) labels!.push(...(view.labels || []));
  if (labels) change.labels = sorted(labels);
  if (config.assignee) change.assignees = Array.isArray(view.assignee) ? view.assignee.map(String) : view.assignee ? [String(view.assignee)] : [];
  if (config.milestone && milestones) {
    const due = String(view.due || "");
    if (!due) change.milestone = null;
    else {
      const match = milestones.find((m) => m.due === due);
      if (match) change.milestone = match.id;
    }
  }
  return change;
}

/* ---------- The sync ---------- */

type Context = {
  page: Page;
  map: MapRow;
  config: IssueSyncConfig;
  connection: ConnectionRow;
  who: Identity;
  // One context per repository; `repo` is its state in the map.
  api: IssueApi;
  repo: RepoState;
  several: boolean;
  fields: Field[];
  // Flowplan user ID → login, login (lower case) → user ID.
  logins: Map<string, string>;
  users: Map<string, string>;
  hidden: Set<string>;
  state: MapState;
  milestones: { id: number; due: string | null }[] | null;
};
async function peopleMaps(connection: ConnectionRow) {
  const logins = new Map<string, string>(),
    users = new Map<string, string>();
  for (const entry of parse<People>(connection.people, [])) {
    const [member] = await orm
      .select({ id: usersTable.id })
      .from(usersTable)
      .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
      .where(and(eq(membersTable.workspace_id, connection.workspace_id), eq(sql`lower(${usersTable.email})`, entry.email.toLowerCase())))
      .limit(1);
    if (!member) continue;
    logins.set(member.id, entry.login);
    users.set(entry.login.toLowerCase(), member.id);
  }
  return { logins, users };
}
// What a run found out goes into the map as it is now: repositories added
// or removed while it ran stay added or removed.
async function saveRun(map: MapRow, patch: MapState, results: RepoState[]) {
  await lockMapping(map.page_id);
  const row = await mapOf(map.page_id);
  if (!row || row.connection_id !== map.connection_id || row.created_at !== map.created_at) return;
  const repos = reposOf(row).map((r) => {
    const mine = results.find((x) => sameRepo(x.repo, r.repo) && x.since === r.since);
    return mine ? { ...mine, repo: r.repo } : r;
  });
  for (const r of results) if (!repos.some((x) => sameRepo(x.repo, r.repo))) await dropRepository(map.page_id, r.repo);
  const { repos: _repos, gone: _gone, ...rest } = patch;
  await orm.update(M).set({ state: JSON.stringify({ ...parseMapState(row.state), ...rest, cursor: repos[0].cursor, repos }) }).where(eq(M.page_id, map.page_id));
}
const rowOf = async (ctx: Context, rowId: string): Promise<RowData | undefined> =>
  (
    await orm
      .select({ id: rowsTable.id, cells: rowsTable.cells, created_at: rowsTable.created_at, updated_at: rowsTable.updated_at, access: rowsTable.access, created_by: rowsTable.created_by })
      .from(rowsTable)
      .where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, ctx.page.id)))
      .limit(1)
  )[0];
const localUpdated = async (rowId: string, row: RowData) =>
  Math.max(
    fromSql(row.updated_at),
    fromSql((await orm.select({ updated_at: rowDocumentsTable.updated_at }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1))[0]?.updated_at),
  );
const linkOfIssue = async (ctx: Context, issueId: string) =>
  await firstLink(and(eq(L.provider, ctx.connection.provider), eq(L.repo, ctx.repo.repo), eq(L.issue_id, issueId)));
const currentHash = async (ctx: Context, rowId: string) => {
  const row = await rowOf(ctx, rowId);
  return row ? hash(await localView(ctx.config, ctx.logins, rowId, parse<Cells>(row.cells, {}))) : "";
};

// Writes an issue into its record (new or existing), as the connecting
// person, with workflow and automations; returns false when refused.
async function applyIssue(ctx: Context, issue: RemoteIssue, link: LinkRow | undefined): Promise<boolean> {
  try {
    return await transaction(async () =>
      await quietly(async () => {
        let rowId = link?.row_id;
        if (rowId && !(await rowOf(ctx, rowId))) return false; // in the trash
        if (!rowId) {
          rowId = id();
          const cells = cellsFromIssue(ctx.config, ctx.fields, ctx.users, issue, {}, ctx.repo.repo);
          await orm
            .insert(rowsTable)
            .values({ id: rowId, page_id: ctx.page.id, cells: JSON.stringify(cells), position: Date.now(), created_by: ctx.who.id, updated_by: ctx.who.id });
          if (ctx.config.body === "@document" && issue.body.trim()) await replaceRowDocument(rowId, markdownToHtml(issue.body), ctx.who.id);
          await rowCreated(ctx.who, ctx.page, rowId);
        } else {
          const row = (await rowOf(ctx, rowId))!;
          const before = parse<Cells>(row.cells, {});
          const after = { ...before, ...cellsFromIssue(ctx.config, ctx.fields, ctx.users, issue, before, ctx.repo.repo) };
          if (JSON.stringify(after) !== JSON.stringify(before)) {
            await orm
              .update(rowsTable)
              .set({ cells: JSON.stringify(after), updated_at: nowText(), updated_by: ctx.who.id, version: sql`${rowsTable.version} + 1` })
              .where(eq(rowsTable.id, rowId));
            await rowChanged(ctx.who, ctx.page, rowId, before, after, ctx.fields);
          }
          // A document without a Markdown form is kept: the issue body cannot stand for it.
          const current = ctx.config.body === "@document" ? await documentMarkdown(rowId) : null;
          if (current !== null && current !== issue.body.trim())
            await replaceRowDocument(rowId, issue.body.trim() ? markdownToHtml(issue.body) : "", ctx.who.id);
        }
        await storeLink(ctx, rowId, issue, await currentHash(ctx, rowId), link);
        return true;
      }),
    );
  } catch (error) {
    ctx.repo.error = errorMessage(error) || "Unknown error";
    return false;
  }
}
async function storeLink(ctx: Context, rowId: string, issue: RemoteIssue, localHash: string, link?: LinkRow) {
  await orm
    .insert(L)
    .values({
      id: link?.id || id(),
      page_id: ctx.page.id,
      row_id: rowId,
      provider: ctx.connection.provider,
      repo: ctx.repo.repo,
      issue_id: issue.id,
      number: issue.number,
      url: issue.url.slice(0, 1000),
      remote: JSON.stringify(remoteView(issue)),
      local_hash: localHash,
      remote_updated: issue.updatedAt,
      synced_at: Date.now(),
    })
    .onConflictDoUpdate({
      target: L.row_id,
      set: {
        issue_id: sql`excluded.issue_id`,
        number: sql`excluded.number`,
        url: sql`excluded.url`,
        remote: sql`excluded.remote`,
        local_hash: sql`excluded.local_hash`,
        remote_updated: sql`excluded.remote_updated`,
        synced_at: sql`excluded.synced_at`,
      },
    });
}
// Both sides changed since the last sync: the later change wins.
async function conflict(ctx: Context, rowId: string, issue: RemoteIssue, remoteWins: boolean) {
  ctx.state.conflicts = (ctx.state.conflicts || 0) + 1;
  await transaction(async () =>
    await audit(ctx.who.id, "issueSync.conflict", rowId, `${providerName[ctx.connection.provider]} ${ctx.several ? ctx.repo.repo : ""}#${issue.number}: ${remoteWins ? "remote" : "local"}`),
  );
}

async function pullComments(ctx: Context, rowId: string, issue: RemoteIssue) {
  // Comments switched off for the instance (#794): none are brought in.
  if (!ctx.config.comments.pull || !issue.comments || (await moduleOff("comments"))) return;
  const comments = await ctx.api.comments(issue.number);
  let added = 0;
  for (const c of comments) {
    if (added >= MAX_COMMENTS) break;
    const [known] = await orm
      .select({ one: sql`1` })
      .from(CL)
      .where(and(eq(CL.provider, ctx.connection.provider), eq(CL.repo, ctx.repo.repo), eq(CL.remote_id, c.id)))
      .limit(1);
    if (known) continue;
    const text = `${c.body.trim()}\n\n— ${c.author || "?"} (${providerName[ctx.connection.provider]})${c.url ? ` ${c.url}` : issue.url ? ` ${issue.url}` : ""}`;
    await transaction(async () => {
      const cid = id();
      await orm.insert(commentsTable).values({ id: cid, page_id: ctx.page.id, row_id: rowId, author_id: ctx.who.id, body: text.slice(0, 5000) });
      await orm.insert(CL).values({ comment_id: cid, page_id: ctx.page.id, provider: ctx.connection.provider, repo: ctx.repo.repo, remote_id: c.id });
    });
    added++;
  }
}
async function pushComments(ctx: Context, rowId: string, number: number) {
  if (!ctx.config.comments.push) return;
  // Imported history (#1263, #1285: notes, internal, system lines) stays here.
  const linked = orm.select({ one: sql`1` }).from(CL).where(eq(CL.comment_id, commentsTable.id));
  const comments = await orm
    .select({ id: commentsTable.id, body: commentsTable.body, name: usersTable.name })
    .from(commentsTable)
    .leftJoin(usersTable, eq(usersTable.id, commentsTable.author_id))
    .where(
      and(
        eq(commentsTable.page_id, ctx.page.id),
        eq(commentsTable.row_id, rowId),
        gte(commentsTable.created_at, sqlTime(ctx.map.created_at)),
        notExists(linked),
        isNull(commentsTable.import_author),
        isNull(commentsTable.import_ref),
        isNull(commentsTable.internal),
        isNull(commentsTable.system),
      ),
    )
    .orderBy(asc(commentsTable.created_at))
    .limit(MAX_COMMENTS);
  for (const c of comments) {
    const posted = await ctx.api.comment(number, `**${c.name || "K-Note"}** (K-Note):\n\n${c.body}`);
    await transaction(async () =>
      await orm
        .insert(CL)
        .values({ comment_id: c.id, page_id: ctx.page.id, provider: ctx.connection.provider, repo: ctx.repo.repo, remote_id: posted.id })
        .onConflictDoNothing(),
    );
  }
}

async function pull(ctx: Context) {
  let cursor = ctx.repo.cursor ?? (ctx.config.importExisting ? null : ctx.repo.since);
  let pulled = 0;
  for await (const issues of ctx.api.changed(cursor ?? null)) {
    for (const issue of issues) {
      if (issue.pull) continue;
      const link = await linkOfIssue(ctx, issue.id);
      const remoteChanged = !link || remoteProjection(ctx.config, parse<Partial<RemoteView>>(link.remote, {})) !== remoteProjection(ctx.config, remoteView(issue));
      if (link && (!(await rowOf(ctx, link.row_id)) || ctx.hidden.has(link.row_id))) {
        ctx.state.skipped = (ctx.state.skipped || 0) + 1;
        continue;
      }
      if (remoteChanged) {
        let apply = true;
        if (link) {
          const row = (await rowOf(ctx, link.row_id))!;
          const localChanged = ctx.config.direction !== "pull" && (await currentHash(ctx, link.row_id)) !== link.local_hash;
          if (localChanged) {
            apply = issue.updatedAt > (await localUpdated(link.row_id, row));
            await conflict(ctx, link.row_id, issue, apply);
            // The record wins: the push overwrites this state of the issue.
            if (!apply)
              await transaction(async () => {
                await orm.update(L).set({ remote: JSON.stringify(remoteView(issue)), remote_updated: issue.updatedAt }).where(eq(L.id, link.id));
                await orm.insert(Q).values({ row_id: link.row_id, page_id: ctx.page.id, at: Date.now() }).onConflictDoNothing();
              });
          }
        }
        if (apply && await applyIssue(ctx, issue, link)) pulled++;
      } else if (link && issue.updatedAt > link.remote_updated)
        await transaction(async () => await orm.update(L).set({ remote_updated: issue.updatedAt }).where(eq(L.id, link.id)));
      const current = await linkOfIssue(ctx, issue.id);
      if (current && (!link || issue.updatedAt > link.remote_updated)) await pullComments(ctx, current.row_id, issue);
      cursor = Math.max(cursor || 0, issue.updatedAt);
    }
  }
  ctx.repo.cursor = cursor ?? undefined;
  ctx.repo.lastPull = Date.now();
  return pulled;
}

// The "Repository" property follows the link: filled for records linked
// before it was mapped, and put back when it was changed (an issue stays
// in its repository). A copy like number and address: nothing is pushed.
async function restoreRepositories(ctx: Context, repos: RepoState[]) {
  const key = ctx.config.repository;
  if (!key) return;
  const options = ctx.fields.find((f) => f.id === key)?.options;
  for (const { repo } of repos) {
    const option = optionOf(options, repo) || repositoryOption(repo);
    // Raw: the property's value, with the dialect's JSON path (jsonKey).
    const rows = await all<{ id: string }>(
      `SELECT r.id FROM issue_links l JOIN rows r ON r.id=l.row_id AND r.page_id=l.page_id WHERE l.page_id=? AND l.repo=? AND COALESCE(${dialect.jsonKey("r.cells")},'')<>?`,
      ctx.page.id,
      repo,
      key,
      option,
    );
    for (let i = 0; i < rows.length; i += 200)
      await transaction(async () => {
        for (const { id: rowId } of rows.slice(i, i + 200)) {
          const row = ctx.hidden.has(rowId) ? undefined : await rowOf(ctx, rowId);
          if (row)
            await orm
              .update(rowsTable)
              .set({ cells: JSON.stringify({ ...parse<Cells>(row.cells, {}), [key]: option }), version: sql`${rowsTable.version} + 1` })
              .where(eq(rowsTable.id, rowId));
        }
      });
  }
}

// Records to push: queued ones and, on the poll, those changed since the
// last scan (also documents, whose edits do not pass the record hooks).
// `repo`: of the issue already linked.
type Candidate = { id: string; repo: string | null; scanned?: true };
async function pushCandidates(ctx: Context, scan: boolean) {
  const list: Candidate[] = await orm
    .select({ id: Q.row_id, repo: L.repo })
    .from(Q)
    .leftJoin(L, eq(L.row_id, Q.row_id))
    .where(eq(Q.page_id, ctx.page.id))
    .orderBy(asc(Q.at));
  if (scan) {
    const queued = new Set(list.map((c) => c.id));
    const since = sqlTime(ctx.state.scanAt ?? ctx.map.created_at);
    for (const c of await orm
      .select({ id: rowsTable.id, repo: L.repo })
      .from(rowsTable)
      .leftJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, rowsTable.id))
      .leftJoin(L, eq(L.row_id, rowsTable.id))
      .where(and(eq(rowsTable.page_id, ctx.page.id), or(gte(rowsTable.updated_at, since), gte(rowDocumentsTable.updated_at, since))))
      .orderBy(asc(rowsTable.updated_at))
      .limit(MAX_PUSH * 4))
      if (!queued.has(c.id)) list.push({ ...c, scanned: true });
    ctx.state.scanAt = Date.now() - 1000;
  }
  return list;
}

// The repository a record without an issue becomes one in; null for none.
function repositoryFor(contexts: Context[], row: RowData, cells: Cells) {
  const { map, config, state, several } = contexts[0];
  // Only records created after the mapping become new issues (with some
  // leeway: a record's time is in whole seconds), and none from before a
  // repository was removed: it may stand for an issue there.
  const created = fromSql(row.created_at);
  if (created < map.created_at - 1000) return null;
  const chosen = config.repository ? cellText(cells[config.repository]).trim() : "";
  const matching = chosen ? contexts.filter((c) => sameRepo(repositoryOption(c.repo.repo), chosen)) : [];
  // Mapped before two long names with the same end were refused: never guess.
  if (matching.length > 1) return null;
  const named = matching.at(0);
  if (named) return named.repo.from === undefined || created > named.repo.from ? named : null;
  // Several repositories: only once one of them is chosen. A single one
  // takes every new record, except those of a repository removed since.
  if (several) return null;
  const gone = Object.entries(state.gone || {});
  if (chosen && gone.some(([repo]) => sameRepo(repositoryOption(repo), chosen))) return null;
  return gone.every(([, at]) => created > at) ? contexts[0] : null;
}

// Whether the database still syncs with this repository, as it did when the
// run began: it may have been removed, or removed and added again, since.
async function stillMapped({ map, repo }: Pick<Context, "map" | "repo">) {
  const now = await mapOf(map.page_id);
  return !!now && now.connection_id === map.connection_id && now.created_at === map.created_at && reposOf(now).some((r) => sameRepo(r.repo, repo.repo) && r.since === repo.since);
}
// Nothing private goes to a repository that was removed meanwhile
// (issueApi, mayWrite).
class RepositoryRemoved extends Error {}

// Pushes the candidates, each to its repository. A repository that fails
// (`attempt` answers false) is left alone for the rest of the run: its
// records stay queued and do not use up the others' share.
async function push(contexts: Context[], scan: boolean, failed: Set<Context>, attempt: (ctx: Context, fn: () => Promise<void>) => Promise<boolean>) {
  const { state, hidden, page } = contexts[0];
  let handled = 0,
    pushed = 0;
  for (const { id: rowId, repo, scanned } of await pushCandidates(contexts[0], scan)) {
    const later = async (sent = false) => {
      if (scanned || sent) await transaction(async () => await orm.insert(Q).values({ row_id: rowId, page_id: page.id, at: Date.now() }).onConflictDoNothing());
    };
    let ctx = repo ? contexts.find((c) => sameRepo(c.repo.repo, repo)) : undefined;
    if (ctx && failed.has(ctx)) {
      await later();
      continue;
    }
    if (handled >= MAX_PUSH) continue;
    const row = await rowOf(contexts[0], rowId);
    const done = async () => {
      await transaction(async () => await orm.delete(Q).where(eq(Q.row_id, rowId)));
    };
    if (row && !hidden.has(rowId)) ctx ??= repositoryFor(contexts, row, parse<Cells>(row.cells, {})) || undefined;
    if (ctx && failed.has(ctx)) {
      await later();
      continue;
    }
    handled++;
    if (!row || hidden.has(rowId) || !ctx) {
      if (row && hidden.has(rowId)) state.skipped = (state.skipped || 0) + 1;
      await done();
      continue;
    }
    const target = ctx;
    // Not published there any more; the next run knows where it goes.
    if (!(await stillMapped(target))) {
      await later();
      continue;
    }
    let removed = false;
    const reached = await attempt(target, async () => {
      try {
        if (await pushRecord(target, rowId, row, done)) pushed++;
      } catch (error) {
        if (!(error instanceof RepositoryRemoved)) throw error;
        removed = true;
      }
    });
    // An issue already sent took the record out of the queue; its comments wait.
    if (!reached || removed) await later(removed);
  }
  state.lastPush = Date.now();
  state.pushed = pushed;
}

// One record to its issue (or a new one); false when there was nothing to do.
async function pushRecord(ctx: Context, rowId: string, row: RowData, done: () => Promise<void>) {
  let link = await firstLink(eq(L.row_id, rowId));
  const cells = parse<Cells>(row.cells, {});
  const view = await localView(ctx.config, ctx.logins, rowId, cells);
  if (view.body === null) {
    ctx.state.skipped = (ctx.state.skipped || 0) + 1;
    await done();
    return false;
  }
  const localHash = hash(view);
  if (link && localHash === link.local_hash) {
    await pushComments(ctx, rowId, link.number);
    await done();
    return false;
  }
  if (!view.title) {
    await done();
    return false;
  }
  let previous = link ? parse<RemoteView | null>(link.remote, null) : null;
  if (link && ctx.config.direction === "both") {
    // Changed on both sides since the last sync? The later change wins.
    const remote = await ctx.api.get(link.number);
    if (remoteProjection(ctx.config, remoteView(remote)) !== remoteProjection(ctx.config, previous || {})) {
      const remoteWins = remote.updatedAt > (await localUpdated(rowId, row));
      await conflict(ctx, rowId, remote, remoteWins);
      if (remoteWins) {
        await applyIssue(ctx, remote, link);
        await done();
        return false;
      }
    }
    previous = remoteView(remote);
  }
  if (ctx.config.milestone && !ctx.milestones) ctx.milestones = await ctx.api.milestones();
  const change = issueFromView(ctx.config, ctx.fields, view, previous, ctx.milestones);
  const issue = link ? await ctx.api.update(link.number, change) : await ctx.api.create(change);
  await transaction(async () =>
    await quietly(async () => {
      // Number and address are read-only copies of the issue.
      const fresh = await rowOf(ctx, rowId);
      if (fresh) {
        const before = parse<Cells>(fresh.cells, {});
        const after = { ...before, ...readOnlyCells(ctx.config, ctx.fields, issue, ctx.repo.repo) };
        if (JSON.stringify(after) !== JSON.stringify(before))
          await orm
            .update(rowsTable)
            .set({ cells: JSON.stringify(after), version: sql`${rowsTable.version} + 1` })
            .where(eq(rowsTable.id, rowId));
      }
      await storeLink(ctx, rowId, issue, await currentHash(ctx, rowId), link);
      await orm.delete(Q).where(eq(Q.row_id, rowId));
    }),
  );
  link = await firstLink(eq(L.row_id, rowId));
  if (link) await pushComments(ctx, rowId, link.number);
  return true;
}

// One run for a database: pull, then push (so a remote change that won is
// not overwritten). `scan` (the poll) also looks for changed records.
// `repos` (lower case): pull only these, for a webhook. A repository that
// fails keeps its error and does not stop the others; a rate limit counts
// for the connection and ends the run.
type IssueSyncResult = Partial<PublicMapState> & { ok: boolean; running?: boolean; backoffUntil?: number };
export async function syncIssues(pageId: string, options: { scan?: boolean; pushOnly?: boolean; repos?: string[] } = {}): Promise<IssueSyncResult> {
  const running = (runtime.flowplanIssueRunning ??= new Set());
  if (running.has(pageId)) return { ok: false, running: true };
  running.add(pageId);
  try {
    const map = await mapOf(pageId);
    if (!map) return { ok: false };
    const connection = (await firstConnection(eq(C.id, map.connection_id)))!;
    // Raw: read as a Page (every column of pages).
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
    if (!page) return { ok: false };
    const cstate = parse<ConnectionState>(connection.state, {});
    if (cstate.backoffUntil && cstate.backoffUntil > Date.now()) return { ok: false, backoffUntil: cstate.backoffUntil };
    const state: MapState = { ...parseMapState(map.state), error: null, conflicts: 0, skipped: 0 };
    const stored = reposOf(map);
    const who = await connector(connection);
    const fail = async (message: string) => {
      await transaction(async () => await saveRun(map, { error: message }, stored.map((r) => ({ ...r, error: null }))));
      return { ok: false, error: message };
    };
    if (!who) return await fail("Die Person, die die Verbindung eingerichtet hat, ist nicht mehr Eigentümer des Arbeitsbereichs – bitte neu verbinden.");
    const role = await pageRole(who, page);
    if (!role || role === "viewer" || page.locked) return await fail("Die verbindende Person darf diese Datenbank nicht bearbeiten.");
    // Below a journal behind a PIN nothing goes out to the repository.
    if (await journalLocked(who, page)) return await fail("Dieses Journal ist gesperrt.");
    const config = mapConfig(map);
    let fields = await databaseFields(pageId);
    try {
      checkConfig(fields, config, stored.length);
    } catch (error) {
      return await fail(errorMessage(error) || "Unknown error");
    }
    // An option removed or renamed by hand comes back.
    if (await transaction(async () => await ensureRepositoryOptions(pageId, config, stored.map((r) => r.repo)))) fields = await databaseFields(pageId);
    let client: Client;
    try {
      client = clientFor(connection, map.repo);
    } catch (error) {
      return await fail(errorMessage(error) || "Unknown error");
    }
    const shared = { page, map, config, connection, who, fields, ...(await peopleMaps(connection)), hidden: await hiddenRowIds(who, page), state, several: stored.length > 1 };
    const contexts = stored.map((r): Context => {
      const repo = { ...r, error: null };
      const api = issueApi({ ...client, repo: r.repo }, async () => {
        if (!(await stillMapped({ map, repo }))) throw new RepositoryRemoved();
      });
      return { ...shared, repo, api, milestones: null };
    });
    const failed = new Set<Context>();
    // Repositories this run reached; the others keep the error they had.
    const reached = new Set<Context>(contexts.length === 1 ? contexts : []);
    const attempt = async (ctx: Context, fn: () => Promise<void>) => {
      try {
        await fn();
        reached.add(ctx);
        return true;
      } catch (error) {
        if (error instanceof IssueRateLimit) throw error;
        ctx.repo.error = errorMessage(error) || "Unknown error";
        reached.add(ctx);
        failed.add(ctx);
        return false;
      }
    };
    try {
      await restoreRepositories(contexts[0], stored);
      if (config.direction !== "push" && !options.pushOnly) {
        let pulled: number | undefined;
        for (const ctx of contexts)
          if (!options.repos || options.repos.includes(ctx.repo.repo.toLowerCase()))
            await attempt(ctx, async () => {
              pulled = (pulled || 0) + (await pull(ctx));
              state.lastPull = Date.now();
            });
        if (pulled !== undefined) state.pulled = pulled;
      }
      if (config.direction !== "pull" && failed.size < contexts.length) await push(contexts, !!options.scan, failed, attempt);
      if (options.scan) for (const ctx of contexts) reached.add(ctx);
    } catch (error) {
      if (error instanceof IssueRateLimit) await transaction(async () => await saveConnectionState(connection.id, { backoffUntil: error.until }));
      state.error = errorMessage(error) || "Unknown error";
    }
    const results = contexts.map((ctx, i) => (reached.has(ctx) ? ctx.repo : { ...ctx.repo, error: stored[i].error }));
    const ok = !state.error && !contexts.some((ctx) => ctx.repo.error);
    state.error ||= results.find((r) => r.error)?.error || null;
    await transaction(async () => await saveRun(map, state, results));
    return { ok, ...publicMapState({ repo: map.repo, state: JSON.stringify({ ...state, cursor: results[0].cursor, repos: results }) }) };
  } finally {
    running.delete(pageId);
  }
}

// "Sync now" in the database dialog.
export async function runIssueSync(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  if (!(await orm.select({ one: sql`1` }).from(M).where(eq(M.page_id, page.id)).limit(1)).length) throw new HttpError(404, "Diese Datenbank ist mit keinem Repository verbunden.");
  return syncIssues(page.id, { scan: true });
}

/* ---------- Webhooks ---------- */

// Checks a webhook (webhookEvent) and names the databases to pull, and the
// repository.
export async function receiveIssueWebhook(token: string, headers: Headers, body: string): Promise<{ ok: boolean; pages: string[]; repos: string[] }> {
  requireHookToken(token);
  const connection = await firstConnection(eq(C.hook_token, token));
  if (!connection) throw new HttpError(404, "Nicht gefunden.");
  let secret: string;
  try {
    secret = openSecret(connection.hook_secret, hookAad(connection.id));
  } catch (error) {
    console.warn(`Issue sync connection ${connection.id}: webhook secret unreadable: ${errorMessage(error) || "Unknown error"}`);
    throw new HttpError(401, "Signatur ungültig.");
  }
  const event = webhookEvent(connection.provider, headers, body, secret);
  if (!event) throw new HttpError(401, "Signatur ungültig.");
  if (event === "ping") return { ok: true, pages: [], repos: [] };
  // Forgejo/Gitea name label, assignee and milestone changes "issues" (their
  // X-Gitea-Event-Type is finer); the finer names are taken as well.
  if (
    !["issues", "issue_comment", "issue_label", "issue_assign", "issue_milestone", "Issue Hook", "Note Hook", "Confidential Issue Hook", "Confidential Note Hook"].includes(event)
  )
    return { ok: true, pages: [], repos: [] };
  const payload = hookJson<{ repository?: { full_name?: string }; project?: { path_with_namespace?: string; id?: number } }>(body);
  const repos = new Set(
    [payload.repository?.full_name, payload.project?.path_with_namespace, payload.project?.id !== undefined ? String(payload.project.id) : undefined]
      .filter((v): v is string => !!v)
      .map((v) => v.toLowerCase()),
  );
  const pages = (await orm.select({ page_id: M.page_id, repo: M.repo, state: M.state }).from(M).where(eq(M.connection_id, connection.id)))
    .filter((m) => repoNames(m).some((name) => repos.has(name.toLowerCase())))
    .map((m) => m.page_id);
  return { ok: true, pages, repos: [...repos] };
}

/* ---------- Worker ---------- */

async function pollAll() {
  let failure: unknown;
  for (const { page_id } of await orm.select({ page_id: M.page_id }).from(M)) {
    try {
      await syncIssues(page_id, { scan: true });
    } catch (error) {
      failure = error;
      console.error("Issue sync failed", error);
    }
  }
  // For the operations dashboard (Administration → Operations).
  await noteWorkerRun("issue-sync", failure);
}
// Every 10 minutes; a queued record is pushed a few seconds after the change.
export function startIssueSyncWorker() {
  if (runtime.flowplanIssueTimer) return;
  // Cluster mode: the poll on the leader only (modules/platform/cluster/leader.ts); the
  // quick pushes below on the instance where the change was made.
  const poll = () =>
    leaderDuty("issue-sync", () =>
      workersPaused().then(async (paused) => {
        if (!paused) await pollAll();
      }),
    ).catch((error) => console.error("Issue sync poll failed", errorMessage(error) || "Unknown error"));
  runtime.flowplanIssueTimer = setInterval(poll, POLL_EVERY);
  runtime.flowplanIssueTimer.unref();
  setTimeout(poll, 90_000).unref();
  const timers = (runtime.flowplanIssuePushTimers ??= new Map());
  onIssueQueued((pageId) => {
    clearTimeout(timers.get(pageId));
    const timer = setTimeout(() => {
      timers.delete(pageId);
      workersPaused()
        .then(async (paused) => {
          if (!paused) await syncIssues(pageId, { pushOnly: true });
        })
        .catch((error) => console.error("Issue push failed", error));
    }, 5000);
    timer.unref();
    timers.set(pageId, timer);
  });
}
