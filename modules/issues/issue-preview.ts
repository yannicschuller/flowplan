// The status of linked issues, pull requests and merge requests (#654): the
// hover card and the small state icon of a link to GitHub, GitLab or
// Forgejo/Gitea in a document (modules/editor-kit/ui/issue-links.tsx).
//
// The address is read strictly (modules/shared/issue-link-url.ts); the hosts are those
// of the issue sync (github.com, gitlab.com, codeberg.org, and others only
// from ISSUE_SYNC_ALLOWED_HOSTS – provider-api.ts decides, with
// ISSUE_SYNC_ALLOW_PRIVATE for internal addresses), and every request goes
// through its transport (modules/platform/safe-fetch.ts: pinned addresses, no redirects
// with credentials), with a short timeout.
//
// Public repositories are read without a token. A private one only with the
// token of an issue sync connection to that very server in one of the
// person's workspaces (full members) that is configured for exactly that
// repository – its default or a database's mapping (issue-connections.ts,
// issueReadCredentials): those tokens are tried first, then none. Other
// private repositories the token could read stay "private". The token never leaves the
// server and never goes to another host. Nothing of the Flowplan user goes
// to the provider: no name, no address, no cookie – a fixed user agent.
//
// Answers are kept for five minutes (refusals as well, rate limits for one),
// per address and per set of credentials the person may use, so nobody sees
// what another's token read. Each person may cause at most 60 lookups a
// minute; the rest answer "rate_limited" until then.
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { allow } from "@/modules/platform/action-limits";
import { baseHeaders, str as providerString, issueEndpoint, issueRateLimited, issueSyncHosts, issueTransport, type Endpoint } from "./provider-api";
import { issueReadCredentials, issueServersOf, type IssueReadCredential } from "./issue-connections";
import { jsonMembers, type JsonValue } from "@/modules/shared/json-value";
import { MAX_PREVIEW_URLS, type IssuePreview, type IssuePreviewResult, type IssueLabel, type IssueProvider } from "@/modules/shared/issue-types";
import { parseIssueUrl, type IssueLinkKind, type IssueLinkRef } from "@/modules/shared/issue-link-url";
import type { Identity } from "@/modules/shared/types";

const TTL = 5 * 60_000;
const RATE_LIMITED_TTL = 60_000;
const MAX_CACHE = 2000;
const PER_MINUTE = 60;
const TIMEOUT = 4000;
const MAX_BYTES = 400_000;
const EXCERPT = 200;

/* ---------- Plain text from Markdown ---------- */

// The beginning of an issue's body as plain text: no HTML, no Markdown
// marks, no images, link texts without their address, at most `max`
// characters (with "…" when cut).
export function plainExcerpt(markdown: string, max = EXCERPT) {
  let text = String(markdown || "").slice(0, 20_000);
  text = text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/~~~[\s\S]*?(~~~|$)/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/^\s{0,3}\[[^\]]+\]:\s*\S+.*$/gm, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, " ")
    .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/&(?:nbsp|#160);/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/* ---------- The providers' answers ---------- */

type PreviewField = JsonValue | undefined;
const str = (v: PreviewField, max = 300) => providerString(v).slice(0, max);
const color = (v: PreviewField) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(providerString(v).trim());
  return m ? `#${m[1].toLowerCase()}` : "";
};
const labelsOf = (raw: PreviewField): IssueLabel[] =>
  (Array.isArray(raw) ? raw : [])
    .map((label) => z.util.isObject(label) ? { name: str(label.name, 60), color: color(label.color) } : { name: str(label, 60), color: "" })
    .filter((l) => l.name)
    .slice(0, 12);
const date = (v: PreviewField) => {
  const ms = Date.parse(str(v, 40));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
};
type Mapped = Omit<IssuePreview, "url" | "provider" | "host" | "repo">;

// GitHub's issues API answers pull requests too (with `pull_request`).
export function githubPreview(answer: PreviewField): Mapped {
  const i = jsonMembers(answer);
  const pull = !!i.pull_request;
  const merged = pull && !!jsonMembers(i.pull_request).merged_at;
  const closed = i.state === "closed";
  return {
    number: Number(i.number) || 0,
    kind: pull ? "pull" : "issue",
    state: merged ? "merged" : closed ? "closed" : pull && i.draft ? "draft" : "open",
    title: str(i.title),
    author: str(jsonMembers(i.user).login, 100),
    createdAt: date(i.created_at),
    excerpt: plainExcerpt(str(i.body, 20_000)),
    labels: labelsOf(i.labels),
  };
}
export function gitlabPreview(answer: PreviewField, kind: IssueLinkKind): Mapped {
  const i = jsonMembers(answer);
  const state = str(i.state, 20);
  return {
    number: Number(i.iid) || 0,
    kind,
    state:
      state === "merged" ? "merged" : state === "closed" || state === "locked" ? "closed" : kind === "pull" && (i.draft || i.work_in_progress) ? "draft" : "open",
    title: str(i.title),
    author: str(jsonMembers(i.author).username, 100),
    createdAt: date(i.created_at),
    excerpt: plainExcerpt(str(i.description, 20_000)),
    labels: labelsOf(i.labels),
  };
}
// Forgejo and Gitea: pull requests are issues with `pull_request`; a draft
// is marked by `draft` (newer servers) or a "WIP:"/"[WIP]" title.
export function forgejoPreview(answer: PreviewField): Mapped {
  const i = jsonMembers(answer);
  const pullRequest = jsonMembers(i.pull_request);
  const pull = !!i.pull_request;
  const merged = pull && (!!pullRequest.merged || !!pullRequest.merged_at);
  const title = str(i.title);
  const draft = pull && (!!pullRequest.draft || /^\s*(wip:|\[wip\])/i.test(title));
  return {
    number: Number(i.number) || 0,
    kind: pull ? "pull" : "issue",
    state: merged ? "merged" : i.state === "closed" ? "closed" : draft ? "draft" : "open",
    title,
    author: str(jsonMembers(i.user).login, 100),
    createdAt: date(i.created_at),
    excerpt: plainExcerpt(str(i.body, 20_000)),
    labels: labelsOf(i.labels),
  };
}

/* ---------- Fetching ---------- */

const apiPath = (provider: IssueProvider, ref: IssueLinkRef) =>
  provider === "gitlab"
    ? `/projects/${encodeURIComponent(ref.repo)}/${ref.kind === "pull" ? "merge_requests" : "issues"}/${ref.number}`
    : `/repos/${ref.repo}/issues/${ref.number}`;

type Attempt = { kind: "ok"; data: JsonValue } | { kind: "refused" } | { kind: "limited" } | { kind: "failed" };
async function attempt(endpoint: Endpoint, path: string, headers: Record<string, string>): Promise<Attempt> {
  try {
    const response = await issueTransport()({
      method: "GET",
      url: endpoint.api + path,
      headers,
      allowPrivate: endpoint.allowPrivate,
      timeout: TIMEOUT,
      maxBytes: MAX_BYTES,
    });
    if (issueRateLimited(response.status, response.headers)) return { kind: "limited" };
    if (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 410) return { kind: "refused" };
    if (response.status < 200 || response.status >= 300) return { kind: "failed" };
    const data: JsonValue = JSON.parse(response.body || "null");
    return z.util.isObject(data) ? { kind: "ok", data } : { kind: "failed" };
  } catch (error) {
    console.warn(`Issue preview: ${new URL(endpoint.api).host} did not answer: ${errorMessage(error) || "Unknown error"}`);
    return { kind: "failed" };
  }
}

// What to try for a link: per candidate provider its API and the
// credentials the person may use there.
type Plan = { provider: IssueProvider; endpoint: Endpoint; credentials: IssueReadCredential[] }[];
async function planFor(user: Identity, ref: IssueLinkRef): Promise<Plan> {
  const plan: Plan = [];
  for (const provider of ref.providers) {
    let endpoint: Endpoint;
    try {
      // The issue sync's host rules (allowed hosts, internal addresses).
      endpoint = issueEndpoint(provider, ref.web);
    } catch {
      continue;
    }
    const credentials = (await issueReadCredentials(user, provider, endpoint.web, ref.repo))
      // The token only to the API of the server it belongs to.
      .filter((c) => new URL(c.endpoint.api).origin === new URL(endpoint.api).origin)
      .slice(0, 2);
    plan.push({ provider, endpoint, credentials });
  }
  return plan;
}

// A connection's token first (private repositories), then without one.
async function lookup(plan: Plan, ref: IssueLinkRef): Promise<IssuePreviewResult> {
  if (!plan.length) return { url: ref.url, error: "unsupported" };
  let limited = false,
    failed = false,
    withToken = false;
  for (const { provider, endpoint, credentials } of plan) {
    const tries = [...credentials.map((c) => ({ endpoint: c.endpoint, headers: c.headers, token: true })), { endpoint, headers: baseHeaders(provider, "Flowplan-IssuePreview"), token: false }];
    for (const one of tries) {
      const result = await attempt(one.endpoint, apiPath(provider, ref), one.headers);
      if (result.kind === "ok") {
        const mapped = provider === "github" ? githubPreview(result.data) : provider === "gitlab" ? gitlabPreview(result.data, ref.kind) : forgejoPreview(result.data);
        // An answer about another number is no answer for this link.
        if (mapped.number !== ref.number) return { url: ref.url, error: "not_found" };
        return { ...mapped, url: ref.url, provider, host: ref.host, repo: ref.repo };
      }
      if (one.token) withToken = true;
      if (result.kind === "limited") limited = true;
      if (result.kind === "failed") failed = true;
    }
  }
  if (limited) return { url: ref.url, error: "rate_limited" };
  if (failed) return { url: ref.url, error: "unavailable" };
  return { url: ref.url, error: withToken ? "not_found" : "private" };
}

/* ---------- Cache ---------- */

type Kept = { at: number; ttl: number; result: IssuePreviewResult };
const runtime: typeof globalThis & { flowplanIssuePreviews?: Map<string, Kept>; flowplanIssuePreviewsRunning?: Map<string, Promise<IssuePreviewResult>> } = globalThis;
const cache = () => (runtime.flowplanIssuePreviews ??= new Map());
const running = () => (runtime.flowplanIssuePreviewsRunning ??= new Map());
// Tests start over.
export function clearIssuePreviewCache() {
  cache().clear();
  running().clear();
}
function keep(key: string, result: IssuePreviewResult) {
  const kept = cache();
  kept.delete(key);
  kept.set(key, { at: Date.now(), ttl: "error" in result && result.error === "rate_limited" ? RATE_LIMITED_TTL : TTL, result });
  while (kept.size > MAX_CACHE) kept.delete(kept.keys().next().value!);
}

// The previews of up to MAX_PREVIEW_URLS addresses, keyed by the address
// as asked. Signed-in people only (the route checks).
export async function issuePreviews(user: Identity, urls: readonly string[]): Promise<Record<string, IssuePreviewResult>> {
  const allowedHosts = issueSyncHosts();
  const servers = allowedHosts.length ? await issueServersOf(user) : [];
  const out: Record<string, IssuePreviewResult> = {};
  await Promise.all(
    [...new Set(urls)].slice(0, MAX_PREVIEW_URLS).map(async (raw) => {
      const ref = parseIssueUrl(raw, { allowedHosts, servers });
      if (!ref) {
        out[raw] = { url: raw, error: "unsupported" };
        return;
      }
      // Who may see the answer: an answer without a token is everyone's,
      // but the person's tokens could read more – so the key names the
      // connections they may use for this server.
      const plan = await planFor(user, ref);
      const scope = plan
        .flatMap((p) => p.credentials.map((c) => c.connectionId))
        .sort()
        .join(",");
      const key = `${scope}|${ref.url}`;
      const kept = cache().get(key);
      if (kept && Date.now() - kept.at < kept.ttl) {
        out[raw] = { ...kept.result, url: raw };
        return;
      }
      let job = running().get(key);
      if (!job) {
        if (!allow(`issue-preview:${user.id}`, PER_MINUTE, 60_000)) {
          out[raw] = { url: raw, error: "rate_limited" };
          return;
        }
        job = lookup(plan, ref).then((result) => {
          keep(key, result);
          return result;
        });
        running().set(key, job);
        const release = () => running().delete(key);
        job.then(release, release);
      }
      out[raw] = { ...(await job), url: raw };
    }),
  );
  return out;
}
