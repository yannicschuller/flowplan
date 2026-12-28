// The APIs of GitHub, GitLab and Forgejo/Gitea as the issue sync
// (issue-sync.ts), the link previews (issue-preview.ts) and the back-link
// comments of the Git connection (git-backlinks.ts) call them: which servers
// are allowed, the transport, the providers' refusals and rate limits, an
// issue as all three describe it, and the webhook signatures. Forgejo and
// Gitea share one REST API (/api/v1) and are one provider here ("forgejo").
//
// Hosts: github.com, gitlab.com and codeberg.org (Forgejo; its address is
// still entered – there is no default) always; a self-hosted GitHub
// Enterprise or GitLab and any other Forgejo/Gitea server only when its host
// is listed in ISSUE_SYNC_ALLOWED_HOSTS
// (and with ISSUE_SYNC_ALLOW_PRIVATE=true it may have an internal address). All
// requests go through modules/platform/safe-fetch.ts (resolved and pinned addresses, no
// redirects with credentials).
import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { privateAddress, safeFetch } from "@/modules/platform/safe-fetch";
import type { IssueProvider } from "@/modules/shared/issue-types";
import { jsonMembers, requiredMembers, type JsonValue } from "@/modules/shared/json-value";

const MINUTE = 60_000;
const PER_PAGE = 50;
const MAX_PULL_PAGES = 4;
const MAX_BACKOFF = 60 * MINUTE;
// Forgejo/Gitea list issues by creation, not by change: the issues changed
// since the cursor are fetched completely (a window narrowed with `before`
// until it fits) and sorted here. Probes narrowing the window, at most.
const MAX_WINDOW_PROBES = 32;
export const providerName = { github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo/Gitea" } as const;

export const issueSyncHosts = () =>
  (process.env.ISSUE_SYNC_ALLOWED_HOSTS || "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
type PublicHosts = { github: string; gitlab: string; forgejo?: never };
export const PUBLIC_HOST: PublicHosts = { github: "github.com", gitlab: "gitlab.com" };
const API_PATH = { github: "/api/v3", gitlab: "/api/v4", forgejo: "/api/v1" } as const;
const CODEBERG = "codeberg.org";

// The web and API address of a provider. github.com, gitlab.com and (for
// Forgejo) codeberg.org are always allowed; any other server only when the
// administrator listed it. Forgejo/Gitea has no default: its address is
// always needed.
export function issueEndpoint(provider: IssueProvider, raw: string) {
  const text = raw.trim().replace(/\/+$/, "");
  const fallback = PUBLIC_HOST[provider];
  if (!text && !fallback) throw new HttpError(400, "Für Forgejo / Gitea bitte die Adresse des Servers angeben.");
  let url: URL;
  try {
    url = new URL(text || `https://${fallback}`);
  } catch {
    throw new HttpError(400, "Ungültige Adresse.");
  }
  if (url.protocol !== "https:") throw new HttpError(400, "Nur https-Adressen sind erlaubt.");
  if (url.username || url.password || url.search || url.hash)
    throw new HttpError(400, "Die Adresse darf keine Zugangsdaten enthalten – das Token gehört in sein eigenes Feld.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const path = url.pathname.replace(/\/+$/, "");
  if (fallback && (host === fallback || (provider === "github" && host === "api.github.com"))) {
    return {
      web: `https://${fallback}`,
      api: provider === "github" ? "https://api.github.com" : "https://gitlab.com/api/v4",
      allowPrivate: false,
      selfHosted: false,
    };
  }
  // codeberg.org, the public Forgejo, like github.com and gitlab.com. Its
  // address is stored all the same (`selfHosted`): Forgejo has no default.
  if (provider === "forgejo" && url.host.toLowerCase() === CODEBERG)
    return { web: `https://${CODEBERG}`, api: `https://${CODEBERG}/api/v1`, allowPrivate: false, selfHosted: true };
  const hosts = issueSyncHosts();
  if (!hosts.includes(host) && !hosts.includes(url.host.toLowerCase()))
    throw new HttpError(400, "Dieser Git-Server ist für die Issue-Synchronisierung nicht freigegeben (ISSUE_SYNC_ALLOWED_HOSTS).");
  const allowPrivate = process.env.ISSUE_SYNC_ALLOW_PRIVATE === "true";
  if (!allowPrivate && isIP(host) && privateAddress(host)) throw new HttpError(400, "Interne Adressen sind nicht erlaubt.");
  const web = `${url.origin}${path}`;
  return { web, api: `${web}${API_PATH[provider]}`, allowPrivate, selfHosted: true };
}
export function checkedRepo(provider: IssueProvider, raw: string) {
  const repo = z.string().trim().max(300).parse(raw).replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  const ok = provider === "gitlab" ? /^(\d+|[\w.-]+(\/[\w.-]+)+)$/.test(repo) : /^[\w.-]+\/[\w.-]+$/.test(repo);
  if (!ok) throw new HttpError(400, provider === "gitlab" ? "Projekt bitte als „gruppe/projekt“ oder Projekt-ID angeben." : "Repository bitte als „besitzer/name“ angeben.");
  return repo;
}

/* ---------- HTTP ---------- */

// `timeout` and `maxBytes`: shorter for the link previews (issue-preview.ts).
export type IssueHttpRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  allowPrivate: boolean;
  timeout?: number;
  maxBytes?: number;
};
export type IssueHttpResponse = { status: number; headers: Record<string, string>; body: string };
type IssueHttp = (request: IssueHttpRequest) => Promise<IssueHttpResponse>;
const safeTransport: IssueHttp = async (request) => {
  const response = await safeFetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    allowPrivate: request.allowPrivate,
    accept: "application/json",
    timeout: request.timeout ?? 15_000,
    maxBytes: request.maxBytes ?? 5_000_000,
  });
  return { status: response.status, headers: response.headers, body: response.body };
};
const runtime: typeof globalThis & { flowplanIssueHttp?: IssueHttp } = globalThis;
// Tests replace the transport; undefined restores the real one.
export function setIssueSyncTransport(http?: IssueHttp) {
  runtime.flowplanIssueHttp = http;
}
// Also the transport of the link previews (issue-preview.ts).
export const issueTransport = () => runtime.flowplanIssueHttp || safeTransport;

export class IssueRateLimit extends HttpError {
  constructor(public until: number) {
    super(429, "Der Git-Anbieter begrenzt gerade die Anfragen – die Synchronisierung macht später weiter.");
  }
}
// A refusal of the provider (502 to our caller) with the provider's own
// HTTP status (the Git connection's back-link shows it) – a failing
// third-party service for the monitoring (#514).
export class ProviderError extends HttpError {
  constructor(
    message: string,
    public providerStatus: number,
    host?: string,
  ) {
    super(502, message, { service: "git", host });
  }
}
// How long to wait after a 403/429: Retry-After (seconds or a date), else
// the reset time of the rate limit, else a minute; at most an hour.
export function retryAfter(headers: Record<string, string>, now = Date.now()) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  let wait = MINUTE;
  const retry = h["retry-after"];
  const reset = Number(h["x-ratelimit-reset"] || h["ratelimit-reset"]);
  if (retry && /^\d+$/.test(retry.trim())) wait = Number(retry) * 1000;
  else if (retry && !Number.isNaN(Date.parse(retry))) wait = Date.parse(retry) - now;
  else if (reset > 0) wait = reset * 1000 - now;
  return now + Math.min(MAX_BACKOFF, Math.max(1000, wait));
}
// A refusal for too many requests (403 with an exhausted limit, 429).
export const issueRateLimited = (status: number, headers: Record<string, string>) => {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return status === 429 || (status === 403 && (h["x-ratelimit-remaining"] === "0" || h["ratelimit-remaining"] === "0" || !!h["retry-after"]));
};

export type Endpoint = ReturnType<typeof issueEndpoint>;
export type Client = { provider: IssueProvider; endpoint: Endpoint; token: string; repo: string };

// What every request to the provider sends, with a fixed user agent.
export function baseHeaders(provider: IssueProvider, agent: string): Record<string, string> {
  return provider === "github"
    ? { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": agent }
    : { accept: "application/json", "user-agent": agent };
}
export function authHeaders(client: Client): IssueHttpRequest["headers"] {
  const auth: Record<string, string> =
    client.provider === "github"
      ? { authorization: `Bearer ${client.token}` }
      : client.provider === "gitlab"
        ? { "private-token": client.token }
        : { authorization: `token ${client.token}` };
  return { ...auth, ...baseHeaders(client.provider, "Flowplan-IssueSync") };
}
async function call(client: Client, method: string, path: string, body?: z.util.JSONType): Promise<JsonValue> {
  return (await request(client, method, path, body)).data;
}
// The answer with its headers (Forgejo/Gitea: X-Total-Count, Link).
async function request(client: Client, method: string, path: string, body?: z.util.JSONType): Promise<{ data: JsonValue; headers: Record<string, string> }> {
  const headers = authHeaders(client);
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await issueTransport()({
    method,
    url: client.endpoint.api + path,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    allowPrivate: client.endpoint.allowPrivate,
  });
  if (issueRateLimited(response.status, response.headers)) throw new IssueRateLimit(retryAfter(response.headers));
  const refused = (message: string) => new ProviderError(message, response.status, client.endpoint.api);
  if (response.status === 401) throw refused("Der Git-Anbieter lehnt das Token ab.");
  if (response.status === 403) throw refused("Dem Token fehlt die Berechtigung für dieses Repository.");
  if (response.status === 404) throw refused("Repository oder Issue nicht gefunden – oder das Token hat keinen Zugriff.");
  if (response.status < 200 || response.status >= 300) throw refused(`Der Git-Anbieter antwortet mit HTTP ${response.status}.`);
  const lower = Object.fromEntries(Object.entries(response.headers).map(([k, v]) => [k.toLowerCase(), v]));
  try {
    return { data: response.body ? JSON.parse(response.body) : null, headers: lower };
  } catch {
    throw new HttpError(502, `Der Git-Anbieter antwortet mit HTTP ${response.status}.`, { service: "git", host: client.endpoint.api });
  }
}

// One authenticated call to a provider's API outside of the issue sync
// (the back-link comments of the Git connection, git-backlinks.ts):
// the same transport, address checks and error handling.
export async function providerCall(provider: IssueProvider, endpoint: Endpoint, token: string, method: string, path: string, body?: z.util.JSONType): Promise<JsonValue> {
  return await call({ provider, endpoint, token, repo: "" }, method, path, body);
}

// An issue as both providers describe it.
export type RemoteIssue = {
  id: string;
  number: number;
  url: string;
  title: string;
  body: string;
  state: "open" | "closed";
  labels: string[];
  assignees: string[];
  milestone: { id: number; due: string | null } | null;
  updatedAt: number;
  comments: number;
  pull: boolean;
};
export type RemoteComment = { id: string; author: string; body: string; url: string };
export type IssueChange = { title?: string; body?: string; state?: "open" | "closed"; labels?: string[]; assignees?: string[]; milestone?: number | null };
type GitLabIssueChange = {
  title?: string;
  description?: string;
  labels?: string;
  milestone_id?: number;
  assignee_ids?: number[];
  state_event?: "close" | "reopen";
};
const providerText = z.string();
export const str = (v: JsonValue | undefined) => providerText.safeParse(v).data ?? "";
const issueLabels = (labels: JsonValue | undefined) =>
  (Array.isArray(labels) ? labels : []).map((label) => str(z.util.isObject(label) ? label.name : label)).filter(Boolean);
const assigneesOf = (i: ReturnType<typeof requiredMembers>, name: string) =>
  (Array.isArray(i.assignees) ? i.assignees : i.assignee ? [i.assignee] : []).map((a) => str(jsonMembers(a)[name])).filter(Boolean);

function githubIssue(answer: JsonValue | undefined): RemoteIssue {
  const i = requiredMembers(answer);
  return {
    id: String(i.id),
    number: Number(i.number),
    url: str(i.html_url),
    title: str(i.title),
    body: str(i.body),
    state: i.state === "closed" ? "closed" : "open",
    labels: issueLabels(i.labels),
    assignees: assigneesOf(i, "login"),
    milestone: i.milestone ? { id: Number(jsonMembers(i.milestone).number), due: str(jsonMembers(i.milestone).due_on).slice(0, 10) || null } : null,
    updatedAt: Date.parse(String(i.updated_at)) || 0,
    comments: Number(i.comments) || 0,
    pull: !!i.pull_request,
  };
}
function gitlabIssue(answer: JsonValue | undefined): RemoteIssue {
  const i = requiredMembers(answer);
  return {
    id: String(i.id),
    number: Number(i.iid),
    url: str(i.web_url),
    title: str(i.title),
    body: str(i.description),
    state: i.state === "closed" ? "closed" : "open",
    labels: issueLabels(i.labels),
    assignees: assigneesOf(i, "username"),
    milestone: i.milestone ? { id: Number(jsonMembers(i.milestone).id), due: str(jsonMembers(i.milestone).due_date).slice(0, 10) || null } : null,
    updatedAt: Date.parse(String(i.updated_at)) || 0,
    comments: Number(i.user_notes_count) || 0,
    pull: false,
  };
}

// Forgejo and Gitea (the same API): pull requests are issues too, marked by
// `pull_request` (and left out by type=issues).
function forgejoIssue(answer: JsonValue | undefined): RemoteIssue {
  const i = requiredMembers(answer);
  return {
    id: String(i.id),
    number: Number(i.number),
    url: str(i.html_url),
    title: str(i.title),
    body: str(i.body),
    state: i.state === "closed" ? "closed" : "open",
    labels: issueLabels(i.labels),
    assignees: assigneesOf(i, "login"),
    milestone: i.milestone ? { id: Number(jsonMembers(i.milestone).id), due: str(jsonMembers(i.milestone).due_on).slice(0, 10) || null } : null,
    updatedAt: Date.parse(String(i.updated_at)) || 0,
    comments: Number(i.comments) || 0,
    pull: !!i.pull_request,
  };
}
// Whether a Forgejo/Gitea list goes on: X-Total-Count, else
// the Link header, else a full page.
function morePages(headers: Record<string, string>, got: number, seen: number) {
  const total = Number(headers["x-total-count"]);
  if (headers["x-total-count"] !== undefined && Number.isFinite(total)) return got > 0 && seen < total;
  if (headers.link !== undefined) return /rel="?next"?/.test(headers.link);
  return got >= PER_PAGE;
}
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

// The provider's API, reduced to what the sync needs. `mayWrite` is asked right
// before everything that is sent into the repository and throws when it may
// not go there any more: preparing a change can take several questions.
export function issueApi(client: Client, mayWrite: () => Promise<void> = async () => {}) {
  const write = async (method: "POST" | "PUT" | "PATCH", path: string, body: z.util.JSONType) => {
    await mayWrite();
    return await call(client, method, path, body);
  };
  const gh = client.provider === "github";
  const gl = client.provider === "gitlab";
  const fj = client.provider === "forgejo";
  const repo = gl ? `/projects/${encodeURIComponent(client.repo)}` : `/repos/${client.repo}`;
  const toIssue = gh ? githubIssue : gl ? gitlabIssue : forgejoIssue;
  const userIds = new Map<string, number | null>();
  const gitlabBody = async (change: IssueChange) => {
    const body: GitLabIssueChange = {};
    if (change.title !== undefined) body.title = change.title;
    if (change.body !== undefined) body.description = change.body;
    if (change.labels) body.labels = change.labels.join(",");
    if (change.milestone !== undefined) body.milestone_id = change.milestone ?? 0;
    if (change.assignees) {
      const ids: number[] = [];
      for (const login of change.assignees) {
        if (!userIds.has(login)) {
          const found = await call(client, "GET", `/users?username=${encodeURIComponent(login)}`);
          const id = Array.isArray(found) ? jsonMembers(found[0]).id : undefined;
          userIds.set(login, id ? Number(id) : null);
        }
        const uid = userIds.get(login);
        if (uid) ids.push(uid);
      }
      body.assignee_ids = ids.length ? ids : [0];
    }
    return body;
  };
  const githubBody = (change: IssueChange) => {
    const body: IssueChange = {};
    if (change.title !== undefined) body.title = change.title;
    if (change.body !== undefined) body.body = change.body;
    if (change.state) body.state = change.state;
    if (change.labels) body.labels = change.labels;
    if (change.assignees) body.assignees = change.assignees;
    if (change.milestone !== undefined) body.milestone = change.milestone;
    return body;
  };
  // Forgejo/Gitea lists: `limit` per page, as long as X-Total-Count or the
  // Link header say there is more (a server may allow fewer than asked).
  const pagedList = async (path: string, pages: number) => {
    const items: JsonValue[] = [];
    for (let page = 1; page <= pages; page++) {
      const { data, headers } = await request(client, "GET", `${path}${path.includes("?") ? "&" : "?"}limit=${PER_PAGE}&page=${page}`);
      const list = Array.isArray(data) ? data : [];
      items.push(...list);
      if (!morePages(headers, list.length, items.length)) break;
    }
    return items;
  };
  // Forgejo/Gitea set labels by ID: those of the repository and of its
  // organisation; a missing one is created – as GitHub and GitLab do.
  let labelIds: Map<string, number> | null = null;
  const forgejoLabels = async (names: string[]) => {
    if (!labelIds) {
      const known = new Map<string, number>();
      try {
        for (const l of (await pagedList(`/orgs/${encodeURIComponent(client.repo.split("/")[0])}/labels`, 5)).map(jsonMembers)) if (str(l.name)) known.set(str(l.name), Number(l.id));
      } catch (error) {
        // A person's repository has no organisation (404), or the token may not read it.
        if (error instanceof IssueRateLimit) throw error;
      }
      for (const l of (await pagedList(`${repo}/labels`, 20)).map(jsonMembers)) if (str(l.name)) known.set(str(l.name), Number(l.id));
      labelIds = known;
    }
    const ids: number[] = [];
    for (const name of names) {
      if (!labelIds.has(name)) labelIds.set(name, Number(jsonMembers(await write("POST", `${repo}/labels`, { name, color: "#9e9e9e" })).id));
      ids.push(labelIds.get(name)!);
    }
    return ids;
  };
  const forgejoBody = (change: IssueChange) => {
    const body: Omit<IssueChange, "labels"> = {};
    if (change.title !== undefined) body.title = change.title;
    if (change.body !== undefined) body.body = change.body;
    if (change.state) body.state = change.state;
    if (change.assignees) body.assignees = change.assignees;
    if (change.milestone !== undefined) body.milestone = change.milestone ?? 0;
    return body;
  };
  // Forgejo/Gitea: issues (no pull requests) changed between `since` and
  // `before` (both inclusive, to the second), and how many there are.
  const forgejoQuery = (since: number | null, before: number | null) =>
    `${repo}/issues?state=all&type=issues${since ? `&since=${iso(since)}` : ""}${before ? `&before=${iso(before)}` : ""}`;
  const forgejoCount = async (since: number | null, before: number | null) => {
    const { data, headers } = await request(client, "GET", `${forgejoQuery(since, before)}&limit=1&page=1`);
    const total = Number(headers["x-total-count"]);
    if (headers["x-total-count"] !== undefined && Number.isFinite(total)) return total;
    return Array.isArray(data) && data.length ? null : 0;
  };
  // The issues changed since the cursor, oldest change first – at most
  // about one run's share: when more changed, the window ends earlier
  // (`before`, halved until it fits) and the next run goes on from the
  // cursor. Forgejo/Gitea sort by creation, so the window is read whole.
  const forgejoChanged = async (since: number | null) => {
    const budget = MAX_PULL_PAGES * PER_PAGE;
    let before: number | null = null;
    const total = await forgejoCount(since, null);
    if (total === 0) return [];
    if (total !== null && total > budget) {
      let lo = Math.floor((since ?? Date.UTC(2005, 0, 1)) / 1000);
      let hi = Math.ceil(Date.now() / 1000) + 60;
      for (let probe = 0; probe < MAX_WINDOW_PROBES && hi - lo > 1; probe++) {
        const mid = Math.floor((lo + hi) / 2);
        if (((await forgejoCount(since, mid * 1000)) ?? 0) > budget) hi = mid;
        else lo = mid;
      }
      // More than a run's share within one second (an imported repository):
      // that second whole.
      before = Math.max(lo, Math.floor((since ?? 0) / 1000) + 1) * 1000;
    }
    const issues = new Map<string, RemoteIssue>();
    for (const item of await pagedList(forgejoQuery(since, before), 40)) {
      const issue = forgejoIssue(item);
      issues.set(issue.id, issue);
    }
    return [...issues.values()].sort((a, b) => a.updatedAt - b.updatedAt || a.number - b.number);
  };
  const list = async (since: number | null, page: number) => {
    const params = gh
      ? `state=all&sort=updated&direction=asc&per_page=${PER_PAGE}&page=${page}${since ? `&since=${new Date(since).toISOString()}` : ""}`
      : `scope=all&order_by=updated_at&sort=asc&per_page=${PER_PAGE}&page=${page}${since ? `&updated_after=${new Date(since).toISOString()}` : ""}`;
    const data = await call(client, "GET", `${repo}/issues?${params}`);
    return (Array.isArray(data) ? data : []).map(toIssue);
  };
  return {
    async verify() {
      const data = await call(client, "GET", repo);
      return { name: str(gl ? jsonMembers(data).path_with_namespace : jsonMembers(data).full_name) || client.repo };
    },
    // Issues updated since the cursor, a page at a time, oldest change first.
    async *changed(since: number | null): AsyncGenerator<RemoteIssue[]> {
      if (fj) {
        const issues = await forgejoChanged(since);
        for (let i = 0; i < issues.length; i += PER_PAGE) yield issues.slice(i, i + PER_PAGE);
        return;
      }
      for (let page = 1; page <= MAX_PULL_PAGES; page++) {
        const issues = await list(since, page);
        yield issues;
        if (issues.length < PER_PAGE) break;
      }
    },
    async get(number: number) {
      return toIssue(await call(client, "GET", `${repo}/issues/${number}`));
    },
    async create(change: IssueChange) {
      const body = gh
        ? githubBody({ ...change, state: undefined })
        : gl
          ? await gitlabBody(change)
          : { ...forgejoBody({ ...change, state: undefined }), ...(!!change.labels && { labels: await forgejoLabels(change.labels) }) };
      const created = toIssue(await write("POST", `${repo}/issues`, body));
      // New issues start open; a closed status follows in a second step.
      return change.state === "closed" ? this.update(created.number, { state: "closed" }) : created;
    },
    async update(number: number, change: IssueChange) {
      if (gh) return toIssue(await write("PATCH", `${repo}/issues/${number}`, githubBody(change)));
      if (fj) {
        // Labels have a call of their own; the edit after it answers with the whole issue.
        if (change.labels) await write("PUT", `${repo}/issues/${number}/labels`, { labels: await forgejoLabels(change.labels) });
        return toIssue(await write("PATCH", `${repo}/issues/${number}`, forgejoBody(change)));
      }
      const body = await gitlabBody(change);
      if (change.state) body.state_event = change.state === "closed" ? "close" : "reopen";
      return toIssue(await write("PUT", `${repo}/issues/${number}`, body));
    },
    async comments(number: number): Promise<RemoteComment[]> {
      const data = fj
        ? await pagedList(`${repo}/issues/${number}/comments`, 2)
        : await call(client, "GET", gh ? `${repo}/issues/${number}/comments?per_page=100` : `${repo}/issues/${number}/notes?sort=asc&order_by=created_at&per_page=100`);
      return (Array.isArray(data) ? data : [])
        .map(requiredMembers)
        .filter((c) => !gl || !c.system)
        .map((c) => ({
          id: String(c.id),
          author: str(gl ? jsonMembers(c.author).name || jsonMembers(c.author).username : jsonMembers(c.user).login),
          body: str(c.body),
          url: gl ? "" : str(c.html_url),
        }));
    },
    async comment(number: number, body: string): Promise<RemoteComment> {
      const c = await write("POST", gl ? `${repo}/issues/${number}/notes` : `${repo}/issues/${number}/comments`, { body });
      return { id: String(jsonMembers(c).id ?? ""), author: "", body, url: gl ? "" : str(jsonMembers(c).html_url) };
    },
    // The repository's labels (#1184: options of a new labels property and
    // the status labels); one page on GitHub and GitLab is enough for that.
    async labels(): Promise<string[]> {
      const data = fj ? await pagedList(`${repo}/labels`, 5) : await call(client, "GET", `${repo}/labels?per_page=100`);
      return [...new Set(issueLabels(data))];
    },
    async milestones() {
      const data = fj ? await pagedList(`${repo}/milestones?state=all`, 10) : await call(client, "GET", `${repo}/milestones?${gh ? "state=all&" : ""}per_page=100`);
      return (Array.isArray(data) ? data : []).map(requiredMembers).map((m) => ({ id: Number(gh ? m.number : m.id), due: str(gh || fj ? m.due_on : m.due_date).slice(0, 10) || null }));
    },
  };
}
export type IssueApi = ReturnType<typeof issueApi>;

/* ---------- Webhooks ---------- */

// The address of a webhook names its connection by a token.
export function requireHookToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404, "Nicht gefunden.");
}
export function hookJson<T>(body: string): T {
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, "Nur JSON-Webhooks werden unterstützt.");
  }
}
// The provider whose event headers a webhook carries (Forgejo and Gitea
// first: Forgejo sends Gitea's headers as well).
export function webhookProvider(headers: Headers): IssueProvider | null {
  if (headers.get("x-gitea-event") || headers.get("x-forgejo-event")) return "forgejo";
  if (headers.get("x-gitlab-event")) return "gitlab";
  if (headers.get("x-github-event")) return "github";
  return null;
}
export function same(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
const hmac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("hex");
// The event a webhook of the provider names, when its signature fits the
// secret: GitHub X-Hub-Signature-256, GitLab X-Gitlab-Token, Forgejo/Gitea
// X-Forgejo-Signature or X-Gitea-Signature (the HMAC of the body in hex;
// Forgejo sends both its own headers and Gitea's). Null otherwise.
export function webhookEvent(provider: IssueProvider, headers: Headers, body: string, secret: string): string | null {
  if (provider === "github") {
    const event = headers.get("x-github-event") || "";
    return event && same(headers.get("x-hub-signature-256") || "", `sha256=${hmac(secret, body)}`) ? event : null;
  }
  if (provider === "gitlab") {
    const event = headers.get("x-gitlab-event") || "";
    return event && same(headers.get("x-gitlab-token") || "", secret) ? event : null;
  }
  const event = headers.get("x-forgejo-event") || headers.get("x-gitea-event") || "";
  const signature = headers.get("x-forgejo-signature") || headers.get("x-gitea-signature") || "";
  return event && same(signature, hmac(secret, body)) ? event : null;
}
