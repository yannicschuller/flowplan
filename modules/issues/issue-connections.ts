// The settings of the issue sync (issue-sync.ts): the connections of a
// workspace to GitHub, GitLab or Forgejo/Gitea, the mapping of a database
// to its repositories (issue-sync-repos.ts), what the settings and the database dialog show, and the
// tokens a link preview (issue-preview.ts) may read a private repository with.
//
// A workspace owner (or an administrator) connects a provider with an
// access token (sealed with modules/platform/secret-box.ts). Per database, a mapping
// names the repositories, which properties match which parts of an issue and
// the direction (both ways, or only one). The sync acts as the person who
// set up the connection (connector) while they still may.
import { errorMessage } from "@/modules/platform/error-message";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { and, asc, count, eq, getTableColumns, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { all, audit, id, one, transaction, lockFor, sql as dialect } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { issueConnectionsTable } from "@/modules/platform/db-schema/issue-connections";
import { issueSyncMapsTable } from "@/modules/platform/db-schema/issue-sync-maps";
import { issueSyncQueueTable } from "@/modules/database-model/db-schema/issue-sync-queue";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { issueCommentLinksTable } from "./db-schema/issue-comment-links";
import { issueLinksTable } from "./db-schema/issue-links";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, memberRole, pageRole, requirePage } from "@/modules/workspaces/permissions";
import { pageLock, requireUnlocked } from "@/modules/page-locks/page-locks";
import { requireRow } from "@/modules/record-access/require-row";
import { openSecret, sealSecret } from "@/modules/platform/secret-box";
import { issueSyncConfigSchema, type IssueSyncConfig } from "@/modules/database-model/issue-sync-config";
import { ISSUE_PROVIDERS, type IssueProvider } from "@/modules/shared/issue-types";
import type { Field, FieldType, Identity, Page, User } from "@/modules/shared/types";
import { colorOptions, hasOwnOptions } from "@/modules/shared/option-colors";
import { mapAsync } from "@/modules/shared/each-async";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { database } from "@/modules/databases/database-row";
import { readableDatabase } from "@/modules/database-model/visible-fields";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { completeStatusMap, CREATE_TYPE, ISSUE_FIELD_TYPES, ISSUE_FIELDS, newStatusOptions, type IssueField } from "./issue-sync-mapping";
import {
  MAX_SYNC_REPOS,
  optionOf,
  parseMapState,
  publicMapState,
  repoNames,
  repositoryOption,
  reposOf,
  sameRepo,
  withRepositoryOptions,
  type MapState,
  type RepoState,
} from "./issue-sync-repos";
import { PUBLIC_HOST, authHeaders, checkedRepo, issueApi, issueEndpoint, issueSyncHosts, providerName, type Client, type Endpoint } from "./provider-api";

const peopleSchema = z.array(z.object({ login: z.string().trim().min(1).max(100), email: z.string().trim().toLowerCase().max(200) })).max(500);
export type People = z.infer<typeof peopleSchema>;

// The rows as the schema reads them; the provider is one of ISSUE_PROVIDERS.
export type ConnectionRow = Omit<typeof issueConnectionsTable.$inferSelect, "provider"> & { provider: IssueProvider };
export type MapRow = typeof issueSyncMapsTable.$inferSelect;
export type LinkRow = Omit<typeof issueLinksTable.$inferSelect, "provider"> & { provider: IssueProvider };
const C = issueConnectionsTable,
  M = issueSyncMapsTable,
  L = issueLinksTable,
  CL = issueCommentLinksTable,
  Q = issueSyncQueueTable;
const connectionColumns = { ...getTableColumns(C), provider: sql<IssueProvider>`${C.provider}` };
export const firstConnection = async (where: SQL | undefined): Promise<ConnectionRow | undefined> =>
  (await orm.select(connectionColumns).from(C).where(where).limit(1))[0];
export const mapOf = async (pageId: string) => (await orm.select().from(M).where(eq(M.page_id, pageId)).limit(1))[0];
const deleteMappingData = async (pageId: string) => {
  await orm.delete(L).where(eq(L.page_id, pageId));
  await orm.delete(CL).where(eq(CL.page_id, pageId));
  await orm.delete(Q).where(eq(Q.page_id, pageId));
};
export type ConnectionState = { checkedAt?: number; account?: string; error?: string | null; backoffUntil?: number; admin?: boolean };
export const mapConfig = (map: Pick<MapRow, "config">) => parse<IssueSyncConfig>(map.config, issueSyncConfigSchema.parse({ title: "" }));
export async function saveConnectionState(connectionId: string, patch: ConnectionState) {
  const [row] = await orm.select({ state: C.state }).from(C).where(eq(C.id, connectionId)).limit(1);
  if (row) await orm.update(C).set({ state: JSON.stringify({ ...parse<ConnectionState>(row.state, {}), ...patch }) }).where(eq(C.id, connectionId));
}
// A time as the database writes it (UTC, whole seconds).
export const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
export const parse = <T>(raw: string | null | undefined, fallback: T): T => {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

/* ---------- Permissions ---------- */

// Connections: workspace owners and administrators (as full members).
async function managerRefusal(user: Identity, workspaceId: string) {
  if (user.demo) return "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.";
  const role = await memberRole(user, workspaceId);
  if (!role || await isGuest(user, workspaceId) || (role !== "owner" && !user.isAdmin))
    return "Nur Eigentümer des Arbeitsbereichs und Administratoren verbinden GitHub, GitLab oder Forgejo/Gitea.";
  return null;
}
async function requireConnectionManager(user: Identity, workspaceId: string) {
  const refusal = await managerRefusal(user, workspaceId);
  if (refusal) throw new HttpError(403, refusal);
}
const mayManage = async (user: Identity, workspaceId: string) => !(await managerRefusal(user, workspaceId));
// The person the sync acts as, while they still may: an active account,
// a full member who is owner (or was an administrator when connecting).
export async function connector(connection: ConnectionRow): Promise<Identity | null> {
  // Raw: read as a User (every column of users).
  const user = await one<User>("SELECT * FROM users WHERE id=? AND disabled=0", connection.created_by);
  if (!user) return null;
  const who: Identity = { ...user, groups: [], isAdmin: false };
  const role = await memberRole(who, connection.workspace_id);
  if (!role || await isGuest(who, connection.workspace_id)) return null;
  if (role !== "owner" && !parse<ConnectionState>(connection.state, {}).admin) return null;
  return who;
}

/* ---------- Connections ---------- */

// The server stored with a connection: empty for github.com and gitlab.com.
const storedBase = (endpoint: Endpoint) => (endpoint.selfHosted ? endpoint.web : "");
const tokenAad = (connectionId: string) => `issue-sync:${connectionId}`;
export const hookAad = (connectionId: string) => `issue-sync-hook:${connectionId}`;
const connectionInput = z.object({
  id: z.string().uuid().optional(),
  provider: z.enum(ISSUE_PROVIDERS),
  baseUrl: z.string().max(500).default(""),
  repo: z.string().max(300).default(""),
  token: z.string().trim().max(1000).optional(),
  people: peopleSchema.optional(),
});
async function connectionRow(workspaceId: string, connectionId: string) {
  const row = await firstConnection(and(eq(C.id, connectionId), eq(C.workspace_id, workspaceId)));
  if (!row) throw new HttpError(404, "Verbindung nicht gefunden.");
  return row;
}
export function clientFor(connection: Pick<ConnectionRow, "id" | "provider" | "base_url" | "token">, repo: string): Client {
  return {
    provider: connection.provider,
    endpoint: issueEndpoint(connection.provider, connection.base_url),
    token: openSecret(connection.token, tokenAad(connection.id)),
    repo,
  };
}
async function saveConnection(user: Identity, workspaceId: string, raw: z.core.$loose["in"]) {
  await requireConnectionManager(user, workspaceId);
  const input = connectionInput.parse(raw);
  const endpoint = issueEndpoint(input.provider, input.baseUrl);
  const base = storedBase(endpoint);
  const repo = input.repo.trim() ? checkedRepo(input.provider, input.repo) : "";
  const people = JSON.stringify(input.people || []);
  if (input.id) {
    const row = await connectionRow(workspaceId, input.id);
    // Another server needs the token again: it must not travel elsewhere.
    if ((row.base_url !== base || row.provider !== input.provider) && !input.token)
      throw new HttpError(400, "Für einen anderen Server bitte das Token erneut eingeben.");
    const token = input.token ? sealSecret(input.token, tokenAad(row.id)) : row.token;
    // A new token makes the person saving it the one the sync acts as.
    const state = { ...parse<ConnectionState>(row.state, {}), error: null, ...(!!input.token && { admin: user.isAdmin }) };
    await orm
      .update(C)
      .set({
        provider: input.provider,
        base_url: base,
        repo,
        token,
        people: input.people ? people : row.people,
        state: JSON.stringify(state),
        created_by: input.token ? user.id : row.created_by,
      })
      .where(eq(C.id, row.id));
    await audit(user.id, "issueSync.connection", row.id, `${input.provider} ${base || PUBLIC_HOST[input.provider]}`);
    return { id: row.id };
  }
  if (!input.token) throw new HttpError(400, "Bitte ein Zugangstoken eingeben.");
  await lockFor(`issue-connections:${workspaceId}`);
  if (((await orm.select({ n: count() }).from(C).where(eq(C.workspace_id, workspaceId)))[0]?.n || 0) >= 20)
    throw new HttpError(400, "Höchstens 20 Verbindungen je Arbeitsbereich.");
  const cid = id();
  await orm.insert(C).values({
    id: cid,
    workspace_id: workspaceId,
    provider: input.provider,
    base_url: base,
    repo,
    token: sealSecret(input.token, tokenAad(cid)),
    hook_token: randomBytes(24).toString("base64url"),
    hook_secret: sealSecret(randomBytes(24).toString("base64url"), hookAad(cid)),
    people,
    state: JSON.stringify({ admin: user.isAdmin && (await memberRole(user, workspaceId)) !== "owner" }),
    created_by: user.id,
    created_at: Date.now(),
  });
  await audit(user.id, "issueSync.connection", cid, `${input.provider} ${base || PUBLIC_HOST[input.provider]}`);
  return { id: cid };
}

// "Test": one API call with the entered (or stored) token.
export async function testIssueConnection(user: Identity, raw: z.core.$loose["in"]) {
  const input = connectionInput.extend({ workspaceId: z.string().uuid() }).parse(raw);
  await requireConnectionManager(user, input.workspaceId);
  const endpoint = issueEndpoint(input.provider, input.baseUrl);
  let token = input.token || "";
  if (!token && input.id) {
    const row = await connectionRow(input.workspaceId, input.id);
    if (row.provider !== input.provider || row.base_url !== storedBase(endpoint))
      throw new HttpError(400, "Für einen anderen Server bitte das Token erneut eingeben.");
    token = openSecret(row.token, tokenAad(row.id));
  }
  if (!token) throw new HttpError(400, "Bitte ein Zugangstoken eingeben.");
  const repo = checkedRepo(input.provider, input.repo);
  const result = await issueApi({ provider: input.provider, endpoint, token, repo }).verify();
  if (input.id) await transaction(async () => await saveConnectionState(input.id!, { checkedAt: Date.now(), error: null }));
  return { ok: true, repo: result.name };
}

/* ---------- Link previews (#654) ---------- */

// The issue sync connections in the person's workspaces – full members
// only, never guests.
async function memberConnections(user: Identity) {
  const rows = await orm
    .select(connectionColumns)
    .from(C)
    .innerJoin(membersTable, and(eq(membersTable.workspace_id, C.workspace_id), eq(membersTable.user_id, user.id)))
    .orderBy(asc(C.created_at));
  const kept: ConnectionRow[] = [];
  for (const row of rows) if (!(await isGuest(user, row.workspace_id))) kept.push(row);
  return kept;
}
const connectionWeb = (row: Pick<ConnectionRow, "provider" | "base_url">) => row.base_url || `https://${PUBLIC_HOST[row.provider] || ""}`;
// Self-hosted servers connected there: their provider and web address, to
// read links to them (modules/shared/issue-link-url.ts). Still only listed hosts.
export async function issueServersOf(user: Identity) {
  return (await memberConnections(user)).filter((row) => row.base_url).map((row) => ({ provider: row.provider, web: row.base_url }));
}
// What a link preview may read a private repository with: the tokens of
// those connections to exactly this server (provider and web address) –
// the token goes only to the API of the server it was entered for – while
// the person who connected it may still act for it – and only for a
// repository the connection is configured for: its default repository or
// one mapped to a database. A token never reveals other private
// repositories it happens to read; those stay "private".
// Only the request headers leave this module, never to the browser.
export type IssueReadCredential = { connectionId: string; endpoint: Endpoint; headers: Record<string, string> };
export async function issueReadCredentials(user: Identity, provider: IssueProvider, web: string, repo: string): Promise<IssueReadCredential[]> {
  const found: IssueReadCredential[] = [];
  const wanted = repo.toLowerCase();
  for (const row of await memberConnections(user)) {
    if (row.provider !== provider || connectionWeb(row).toLowerCase() !== web.toLowerCase() || !row.token) continue;
    const repos = [row.repo, ...(await orm.select({ repo: M.repo, state: M.state }).from(M).where(eq(M.connection_id, row.id))).flatMap(repoNames)];
    if (!repos.some((r) => !!r && r.toLowerCase() === wanted)) continue;
    if (!(await connector(row))) continue;
    let client: Client;
    try {
      client = clientFor(row, repo);
    } catch (error) {
      // The server is no longer allowed, or the key of the token is missing.
      console.warn(`Issue sync connection ${row.id} skipped for a link preview: ${errorMessage(error) || "Unknown error"}`);
      continue;
    }
    found.push({ connectionId: row.id, endpoint: client.endpoint, headers: authHeaders(client) });
  }
  return found;
}

/* ---------- Mapping ---------- */

const fieldTypes = ISSUE_FIELD_TYPES;
export function checkConfig(fields: Field[], config: IssueSyncConfig, repos = 1) {
  if (repos > 1 && !config.repository) throw new HttpError(400, "Bei mehreren Repositorys bitte die Eigenschaft „Repository“ zuordnen.");
  const want = (key: keyof typeof fieldTypes, value: string) => {
    if (!value || (key === "body" && value === "@document")) return;
    const field = fields.find((f) => f.id === value);
    const types: readonly FieldType[] = fieldTypes[key];
    if (!field || !types.includes(field.type)) throw new HttpError(400, "Die Zuordnung passt nicht zu den Eigenschaften der Datenbank.");
  };
  want("title", config.title);
  want("body", config.body);
  want("labels", config.labels);
  want("assignee", config.assignee);
  want("milestone", config.milestone);
  want("number", config.number);
  want("url", config.url);
  want("repository", config.repository);
  // The sync adds the repositories as options: not where the workspace's tags are the options.
  if (config.repository && !hasOwnOptions(fields.find((f) => f.id === config.repository))) throw new HttpError(400, "Die Zuordnung passt nicht zu den Eigenschaften der Datenbank.");
  if (config.status) {
    want("status", config.status.field);
    const field = fields.find((f) => f.id === config.status!.field)!;
    if (config.status.map.some((m) => !field.options?.includes(m.value))) throw new HttpError(400, "Unbekannte Auswahl.");
  }
  const used = [config.title, config.body, config.labels, config.assignee, config.milestone, config.number, config.url, config.repository, config.status?.field].filter(
    (v) => v && v !== "@document",
  );
  if (new Set(used).size !== used.length) throw new HttpError(400, "Jede Eigenschaft nur einmal zuordnen.");
}
export const databaseFields = async (pageId: string) =>
  parse<Field[]>((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.fields, []);

// The repositories of a request: the list (`repos`), else the single one
// (`repo`, as before there were several), else the connection's. A single
// one the database already has leaves the others in place.
function wantedRepos(connection: ConnectionRow, input: { repo?: string; repos?: string[] }, current: string[] = []) {
  const list = (input.repos || []).filter((r) => r.trim()).map((r) => checkedRepo(connection.provider, r));
  if (!list.length) {
    const single = checkedRepo(connection.provider, input.repo?.trim() || connection.repo);
    if (current.some((r) => sameRepo(r, single))) return current.map((r) => (sameRepo(r, single) ? single : r));
    list.push(single);
  }
  const unique = list.filter((r, i) => list.findIndex((o) => sameRepo(o, r)) === i);
  if (unique.length > MAX_SYNC_REPOS) throw new HttpError(400, "Höchstens 20 Repositorys je Datenbank.");
  return unique;
}
// The repositories as options of their property; true when one was added.
export async function ensureRepositoryOptions(pageId: string, config: IssueSyncConfig, repos: readonly string[]) {
  if (!config.repository) return false;
  const before = await databaseFields(pageId);
  const fields = structuredClone(before);
  const field = fields.find((f) => f.id === config.repository);
  if (!field || repos.every((r) => optionOf(field.options, r))) return false;
  field.options = withRepositoryOptions(field.options, repos);
  colorOptions(fields, before);
  await orm.update(databasesTable).set({ fields: JSON.stringify(fields), version: sql`${databasesTable.version} + 1` }).where(eq(databasesTable.page_id, pageId));
  return true;
}
// Ends the sync of one repository: its links go, the records stay.
export async function dropRepository(pageId: string, repo: string) {
  const linked = orm.select({ row_id: L.row_id }).from(L).where(and(eq(L.page_id, pageId), eq(L.repo, repo)));
  await orm.delete(Q).where(and(eq(Q.page_id, pageId), inArray(Q.row_id, linked)));
  await orm.delete(L).where(and(eq(L.page_id, pageId), eq(L.repo, repo)));
  await orm.delete(CL).where(and(eq(CL.page_id, pageId), eq(CL.repo, repo)));
}

// Changing a mapping and storing what a run found out both read the list of
// repositories and write it back: they take turns, or a repository removed
// at the end of a run would come back.
export const lockMapping = (pageId: string) => lockFor(`issue-sync-map:${pageId}`);

async function saveMapping(user: Identity, raw: z.core.$loose["in"]) {
  const input = z
    .object({ pageId: z.string().uuid(), connectionId: z.string().uuid(), repo: z.string().max(300).optional(), repos: z.array(z.string().max(300)).max(100).optional(), config: z.unknown() })
    .parse(raw);
  const page = await requirePage(user, input.pageId, true);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  await requireConnectionManager(user, page.workspace_id);
  const connection = await connectionRow(page.workspace_id, input.connectionId);
  await lockMapping(page.id);
  const existing = await mapOf(page.id);
  const current = existing && existing.connection_id === connection.id ? reposOf(existing) : [];
  const repos = wantedRepos(connection, input, current.map((r) => r.repo));
  const config = issueSyncConfigSchema.parse(input.config);
  checkConfig(await databaseFields(page.id), config, repos.length);
  // A record names its repository by the option: two must not share one.
  if (config.repository && new Set(repos.map((r) => repositoryOption(r).toLowerCase())).size < repos.length)
    throw new HttpError(400, "Zwei Repositorys mit sehr langen Namen enden gleich und lassen sich in einer Datenbank nicht unterscheiden.");
  // One repository feeds one database.
  const added = repos.filter((repo) => !current.some((r) => r.repo === repo));
  if (added.length)
    for (const other of await orm
      .select({ page_id: M.page_id, repo: M.repo, state: M.state })
      .from(M)
      .innerJoin(C, eq(C.id, M.connection_id))
      .where(and(eq(C.provider, connection.provider), eq(C.base_url, connection.base_url), ne(M.page_id, page.id)))) {
      const names = repoNames(other);
      const taken = added.find((repo) => names.some((name) => sameRepo(name, repo)));
      if (taken) throw await repositoryTaken(user, other.page_id, repos.length > 1 ? taken : undefined);
    }
  // Statuses without an entry (a new mapping sent without one, options
  // added since): the suggestion – "Erledigt" closes, the rest stays open.
  const status = config.status;
  if (status) {
    const field = (await databaseFields(page.id)).find((f) => f.id === status.field);
    if (field) status.map = completeStatusMap(field, status.map, [], (await databaseSettings(page.id)).done);
  }
  const now = Date.now();
  // None of the repositories in common (or another connection) starts
  // over: links of the old ones no longer apply.
  const kept = existing && current.some((r) => repos.some((repo) => sameRepo(repo, r.repo))) ? existing : undefined;
  let state: MapState;
  let list = repos.map((repo): RepoState => ({ repo, since: now }));
  if (!kept) {
    if (existing) await deleteMappingData(page.id);
    state = { repos: list };
  } else {
    // The others keep their links, cursor and state.
    state = parseMapState(kept.state);
    const gone = { ...state.gone };
    for (const old of current) {
      const same = repos.find((repo) => sameRepo(repo, old.repo));
      if (!same) {
        await dropRepository(page.id, old.repo);
        gone[old.repo.toLowerCase()] = now;
      } else if (same !== old.repo) {
        // The same repository, written differently.
        await orm.update(L).set({ repo: same }).where(and(eq(L.page_id, page.id), eq(L.repo, old.repo)));
        await orm.update(CL).set({ repo: same }).where(and(eq(CL.page_id, page.id), eq(CL.repo, old.repo)));
      }
    }
    list = repos.map((repo) => {
      const old = current.find((r) => sameRepo(r.repo, repo));
      return old ? { ...old, repo } : { repo, since: now, from: gone[repo.toLowerCase()] ? now : undefined };
    });
    state.repos = list;
    state.gone = Object.fromEntries(Object.entries(gone).sort((a, b) => b[1] - a[1]).slice(0, 100));
    state.cursor = list[0].cursor;
    if (repos.length < current.length) state.error = list.find((r) => r.error)?.error || null;
  }
  await orm
    .insert(M)
    .values({ page_id: page.id, connection_id: connection.id, repo: repos[0], config: JSON.stringify(config), state: JSON.stringify(state), created_by: user.id, created_at: kept?.created_at ?? now })
    .onConflictDoUpdate({
      target: M.page_id,
      set: {
        connection_id: sql`excluded.connection_id`,
        repo: sql`excluded.repo`,
        config: sql`excluded.config`,
        state: sql`excluded.state`,
        created_by: sql`excluded.created_by`,
        created_at: sql`excluded.created_at`,
      },
    });
  await ensureRepositoryOptions(page.id, config, repos);
  // Records that already name a repository added just now.
  if (kept && config.repository && config.direction !== "pull")
    for (const r of list.filter((x) => added.includes(x.repo) && x.since === now && x.from === undefined))
      // Raw: the property's value, with the dialect's JSON path (jsonKey).
      for (const row of await all<{ id: string }>(
        `SELECT r.id FROM rows r WHERE r.page_id=? AND r.created_at>=? AND lower(${dialect.jsonKey("r.cells")})=? AND NOT EXISTS(SELECT 1 FROM issue_links l WHERE l.row_id=r.id)`,
        page.id,
        sqlTime(kept.created_at),
        config.repository,
        repositoryOption(r.repo).toLowerCase(),
      ))
        await orm.insert(Q).values({ row_id: row.id, page_id: page.id, at: now }).onConflictDoNothing();
  await audit(user.id, "issueSync.map", page.id, `${connection.provider}:${repos.join(",")} ${config.direction}`);
  return { ok: true };
}

// "Dieses Repository ist schon mit einer anderen Datenbank verbunden." (#1184):
// with the database (id and title, for a link to it and its sync settings)
// only for a person who may open it; for anyone else the neutral message
// alone – nothing about another database's name or place.
export const REPOSITORY_TAKEN = "Dieses Repository ist schon mit einer anderen Datenbank verbunden.";
export class RepositoryTaken extends HttpError {
  constructor(public extra: { database?: { id: string; title: string }; repo?: string }) {
    super(409, REPOSITORY_TAKEN);
  }
}
// `repo`: which one of several, as the person entered it.
async function repositoryTaken(user: Identity, pageId: string, repo?: string) {
  const which = repo ? { repo } : {};
  try {
    const other = await requirePage(user, pageId);
    return new RepositoryTaken({ database: { id: other.id, title: other.title }, ...which });
  } catch {
    return new RepositoryTaken(which);
  }
}

// issueSync.connect, .disconnect, .map, .unmap (modules/api/api.ts).
export async function issueSyncCommand(user: Identity, action: string, b: z.core.$loose["in"]) {
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (action === "issueSync.connect") return await saveConnection(user, z.string().uuid().parse(b.workspaceId), b);
  if (action === "issueSync.disconnect") {
    const workspaceId = z.string().uuid().parse(b.workspaceId);
    await requireConnectionManager(user, workspaceId);
    const row = await connectionRow(workspaceId, z.string().uuid().parse(b.id));
    for (const m of await orm.select({ page_id: M.page_id }).from(M).where(eq(M.connection_id, row.id))) await dropMapping(m.page_id);
    await orm.delete(C).where(eq(C.id, row.id));
    await audit(user.id, "issueSync.disconnect", row.id, row.provider);
    return { ok: true };
  }
  if (action === "issueSync.map") return await saveMapping(user, b);
  if (action === "issueSync.unmap") {
    const page = await requirePage(user, z.string().uuid().parse(b.pageId), true);
    await requireUnlocked(user, page);
    await requireConnectionManager(user, page.workspace_id);
    await dropMapping(page.id);
    await audit(user.id, "issueSync.unmap", page.id, "");
    return { ok: true };
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}
async function dropMapping(pageId: string) {
  await orm.delete(M).where(eq(M.page_id, pageId));
  await deleteMappingData(pageId);
}

/* ---------- Status for the settings ---------- */

/* ---------- Properties for the mapping (#1184) ---------- */

// A database the person may map: an unlocked database they may edit, in a
// workspace where they manage the connections.
async function mappableDatabase(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId, true);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  await requireConnectionManager(user, page.workspace_id);
  return page;
}
// The labels of the repositories a mapping would use, each once; none of a
// repository the provider cannot be asked for (the properties are still
// created).
async function repositoryLabels(page: Page, connectionId: string, input: { repo?: string; repos?: string[] }) {
  const connection = await connectionRow(page.workspace_id, connectionId);
  const lists = await Promise.all(
    wantedRepos(connection, input).map(async (repo) => {
      try {
        return (await issueApi(clientFor(connection, repo)).labels()).slice(0, 300);
      } catch {
        return [];
      }
    }),
  );
  return [...new Set(lists.flat())].slice(0, 1000);
}
const labelsInput = z.object({ pageId: z.string().uuid(), connectionId: z.string().uuid(), repo: z.string().max(300).optional(), repos: z.array(z.string().max(300)).max(100).optional() });
// POST /api/issue-sync { op: "labels" }: for the suggested status labels.
export async function issueSyncLabels(user: Identity, raw: z.core.$loose["in"]) {
  const input = labelsInput.parse(raw);
  const page = await mappableDatabase(user, input.pageId);
  return { labels: await repositoryLabels(page, input.connectionId, input) };
}
const createInput = labelsInput.extend({
  connectionId: z.string().uuid().optional(),
  fields: z.array(z.enum(ISSUE_FIELDS)).min(1).max(ISSUE_FIELDS.length),
  // The names in the person's language (the dialog's texts).
  names: z.partialRecord(z.enum(ISSUE_FIELDS), z.string().trim().min(1).max(200)).default({}),
  states: z.object({ open: z.string().trim().min(1).max(100), closed: z.string().trim().min(1).max(100) }).default({ open: "Offen", closed: "Geschlossen" }),
});
const defaultNames = {
  title: "Titel",
  body: "Beschreibung",
  status: "Status",
  labels: "Labels",
  assignee: "Zuständig",
  milestone: "Meilenstein fällig",
  number: "Issue-Nummer",
  url: "Issue-Adresse",
  repository: "Repository",
} satisfies Record<IssueField, string>;
// POST /api/issue-sync { op: "createFields" }: a property of the right
// type for each named issue field ("Eigenschaft erstellen", "Alle fehlenden
// erstellen") – through the property dialog's command ("database.update",
// modules/api/api.ts, through modules/platform/command-runner.ts) with all of its
// checks – and, when the database is already mapped, mapped at once.
// Returns the new property per field, and the status mapping of a new
// status property.
export async function createIssueSyncFields(user: Identity, raw: z.core.$loose["in"]) {
  const input = createInput.parse(raw);
  const page = await mappableDatabase(user, input.pageId);
  const wanted = [...new Set(input.fields)];
  // Labels only from the provider, before any write (no request inside a transaction).
  const labels = input.connectionId && (wanted.includes("labels") || wanted.includes("status")) ? await repositoryLabels(page, input.connectionId, input) : [];
  const map = await mapOf(page.id);
  // The repositories entered in the dialog and those already synced.
  const repos = wanted.includes("repository")
    ? [...(input.connectionId ? wantedRepos(await connectionRow(page.workspace_id, input.connectionId), input) : []), ...(map ? repoNames(map) : [])]
    : [];
  const command = registeredCommandRunner();
  const stored = await database(page.id);
  const fields = (await readableDatabase(user, page, stored)).fields.map((f) => structuredClone(f));
  const taken = new Set(fields.map((f) => f.name.trim().toLocaleLowerCase()));
  const unique = (name: string) => {
    let next = name;
    for (let n = 2; taken.has(next.toLocaleLowerCase()); n++) next = `${name.slice(0, 190)} ${n}`;
    taken.add(next.toLocaleLowerCase());
    return next;
  };
  const created: Partial<Record<IssueField, string>> = {};
  const properties: Field[] = [];
  let status: { field: string; map: { value: string; state: "open" | "closed"; label: string }[] } | null = null;
  const statusOptions = newStatusOptions(labels, input.states);
  for (const key of wanted) {
    const field: Field = { id: randomUUID(), name: unique(input.names[key] || defaultNames[key]), type: CREATE_TYPE[key] };
    if (key === "status") {
      field.options = statusOptions.options;
      status = { field: field.id, map: statusOptions.map };
    }
    if (key === "labels") {
      // The repository's labels, without those that stand for a status.
      const own = new Set(wanted.includes("status") ? statusOptions.map.map((m) => m.label).filter(Boolean) : []);
      field.options = labels.filter((l) => !own.has(l)).map((l) => l.slice(0, 100)).filter((l, i, all) => all.indexOf(l) === i).slice(0, 200);
    }
    if (key === "repository") field.options = withRepositoryOptions([], repos);
    // Several assignees on GitHub, GitLab and Forgejo: several people.
    if (key === "assignee") field.multiPerson = true;
    fields.push(field);
    properties.push(field);
    created[key] = field.id;
  }
  await command(user, { action: "database.update", pageId: page.id, version: stored.version, fields, views: stored.views });
  // An existing mapping takes the new properties for its unmapped fields.
  if (map) {
    const config = mapConfig(map);
    for (const key of wanted) {
      if (key === "status") {
        if (!config.status && status) config.status = status;
      } else if (!config[key]) config[key] = created[key] ?? "";
    }
    checkConfig(await databaseFields(page.id), config);
    await orm.update(M).set({ config: JSON.stringify(config) }).where(eq(M.page_id, page.id));
  }
  await audit(user.id, "issueSync.createFields", page.id, wanted.join(","));
  // As stored (option colours), for the dialog until the database reloads.
  const saved = await database(page.id);
  return { fields: created, properties: properties.map((f) => saved.fields.find((s) => s.id === f.id) || f), status };
}


const hookUrl = (token: string) => `${appUrl().replace(/\/$/, "")}/api/issue-sync/hook/${token}`;
export async function issueSyncOverview(user: Identity, workspaceId: string) {
  if (!(await mayManage(user, workspaceId))) return { available: false as const };
  const connections = await orm.select(connectionColumns).from(C).where(eq(C.workspace_id, workspaceId)).orderBy(asc(C.created_at));
  return {
    available: true as const,
    allowedHosts: issueSyncHosts(),
    connections: await mapAsync(connections, async (c) => {
      let secret = "";
      try {
        secret = openSecret(c.hook_secret, hookAad(c.id));
      } catch (error) {
        // The key is missing: the settings show no secret.
        console.warn(`Issue sync connection ${c.id}: webhook secret unreadable: ${errorMessage(error) || "Unknown error"}`);
      }
      const state = parse<ConnectionState>(c.state, {});
      return {
        id: c.id,
        provider: c.provider,
        baseUrl: c.base_url,
        repo: c.repo,
        tokenSet: !!c.token,
        people: parse<People>(c.people, []),
        hookUrl: hookUrl(c.hook_token),
        hookSecret: secret,
        connectedBy: (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, c.created_by)).limit(1))[0]?.name || "",
        active: !!(await connector(c)),
        checkedAt: state.checkedAt || null,
        error: state.error || null,
        backoffUntil: state.backoffUntil && state.backoffUntil > Date.now() ? state.backoffUntil : null,
        // A database behind a protection or a journal PIN the person has
        // not unlocked: only its title (it stays visible in the tree), not
        // its repository or sync state.
        databases: await mapAsync(await orm
          .select({ page_id: M.page_id, title: pagesTable.title, repo: M.repo, state: M.state })
          .from(M)
          .innerJoin(pagesTable, eq(pagesTable.id, M.page_id))
          .where(and(eq(M.connection_id, c.id), isNull(pagesTable.deleted_at))), async (m) =>
          (await pageLock(user, { id: m.page_id }))
            ? { pageId: m.page_id, title: m.title, repo: "", repos: [], state: {}, locked: true }
            : { pageId: m.page_id, title: m.title, repo: m.repo, repos: repoNames(m), state: publicMapState(m) }),
      };
    }),
  };
}
// The mapping dialog of a database.
// Behind a protection or a journal PIN only while it is unlocked (423).
export async function issueSyncDatabase(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  const map = await mapOf(pageId);
  const manage = await mayManage(user, page.workspace_id) && (await pageRole(user, page)) !== "viewer";
  return {
    manage,
    connections: manage
      ? (await orm
          .select({ id: C.id, provider: connectionColumns.provider, base_url: C.base_url, repo: C.repo })
          .from(C)
          .where(eq(C.workspace_id, page.workspace_id))
          .orderBy(asc(C.created_at))).map((c) => ({ id: c.id, provider: c.provider, baseUrl: c.base_url, repo: c.repo }))
      : [],
    map: map
      ? {
          connectionId: manage ? map.connection_id : "",
          provider: (await orm.select({ provider: connectionColumns.provider }).from(C).where(eq(C.id, map.connection_id)).limit(1))[0]?.provider || "github",
          repo: map.repo,
          repos: repoNames(map),
          config: mapConfig(map),
          state: publicMapState(map),
          links: (await orm.select({ n: count() }).from(L).where(eq(L.page_id, pageId)))[0]?.n || 0,
        }
      : null,
  };
}
// "GitHub #123" on a record.
export async function issueLinkOf(user: Identity, pageId: string, rowId: string) {
  await requirePage(user, pageId);
  await requireRow(user, pageId, rowId);
  const [link] = await orm
    .select({ provider: sql<IssueProvider>`${L.provider}`, number: L.number, url: L.url })
    .from(L)
    .where(and(eq(L.row_id, rowId), eq(L.page_id, pageId)))
    .limit(1);
  const provider = link?.provider;
  return link ? { provider, label: `${providerName[provider]} #${link.number}`, number: link.number, url: link.url } : null;
}

