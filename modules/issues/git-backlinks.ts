// Back-link comments of the Git connection (#184): with an access token
// stored for the connection, a pull/merge request that names ticket numbers
// of the database gets one comment linking to those records ("Linked in
// Flowplan: [WEB-12 Login](…)"). Later events of the same request (an edited
// title, merged, closed) update that comment instead of writing another;
// git_backlinks remembers its id per database and request (schema 98).
//
// What the comment shows: the ticket number and the title of a record; for
// a private record (row access) or a database behind a journal PIN only the
// ticket number. Nothing for databases in the trash or in encrypted spaces.
//
// The token is sealed (modules/platform/sealed-values.ts) and bound to the provider and
// address it was entered for: a webhook from another provider or server
// does not get it. Addresses and the transport are provider-api.ts's. The comment is written in the background once the
// webhook's transaction has ended, one request after the other per
// connection and at most PER_MINUTE writes a minute; a failure is logged
// (without the token) and shown in the connection's settings.
import { errorMessage } from "@/modules/platform/error-message";
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { audit, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { gitBacklinksTable } from "./db-schema/git-backlinks";
import { afterTransaction } from "@/modules/platform/db-driver/context";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { databaseSettings, storeSettings } from "@/modules/databases/database-settings-store";
import { inPinJournal } from "@/modules/page-locks/page-locks";
import { cellText } from "@/modules/shared/cell-text";
import { ticketId } from "@/modules/database-model/ticket-ids";
import { IssueRateLimit, ProviderError, issueEndpoint, providerCall, str } from "./provider-api";
import { ISSUE_PROVIDERS, type IssueProvider } from "@/modules/shared/issue-types";
import { jsonMembers, type JsonValue } from "@/modules/shared/json-value";
import { openGitAccess, sealGitAccess } from "@/modules/platform/sealed-values";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

const MINUTE = 60_000;
const MAX_RECORDS = 20;
const MAX_PENDING = 100;
const MARKER = "<!-- flowplan-backlink -->";

/* ---------- The request a webhook is about ---------- */

type BackLinkTarget = {
  provider: IssueProvider;
  // The server's web address (https://github.com, https://git.example.org/gitlab).
  web: string;
  // owner/name (GitHub, Forgejo/Gitea) or group/project (GitLab).
  repo: string;
  number: number;
  url: string;
};
const REPO = /^[\w.-]+(\/[\w.-]+)+$/;
// The server address: the repository's web address without its path.
function serverOf(repoUrl: string, repo: string) {
  const suffix = `/${repo}`.toLowerCase();
  const url = repoUrl.replace(/\/+$/, "");
  return url.toLowerCase().endsWith(suffix) ? url.slice(0, -suffix.length) : "";
}
export function backLinkTarget(provider: IssueProvider, event: string, payload: JsonValue | undefined): BackLinkTarget | null {
  const p = jsonMembers(payload);
  let target: BackLinkTarget;
  if (provider === "gitlab" && event === "Merge Request Hook") {
    const project = jsonMembers(p.project);
    const mr = jsonMembers(p.object_attributes);
    const repo = str(project.path_with_namespace);
    target = { provider, repo, web: serverOf(str(project.web_url), repo), number: Number(mr.iid), url: str(mr.url) };
  } else if (provider !== "gitlab" && event === "pull_request") {
    const repository = jsonMembers(p.repository);
    const pr = jsonMembers(p.pull_request);
    const repo = str(repository.full_name);
    target = {
      provider,
      repo,
      web: serverOf(str(repository.html_url), repo),
      number: Number(pr.number ?? p.number),
      url: str(pr.html_url),
    };
  } else return null;
  if (!REPO.test(target.repo) || target.repo.length > 300 || (target.provider !== "gitlab" && target.repo.split("/").length !== 2)) return null;
  if (!Number.isInteger(target.number) || target.number < 1 || target.number > 1e9) return null;
  if (!target.web.startsWith("https://") || !/^https?:\/\//.test(target.url)) return null;
  return target;
}

/* ---------- Access token (settings) ---------- */

const accessInput = z.object({
  provider: z.enum(ISSUE_PROVIDERS),
  baseUrl: z.string().max(500).default(""),
  token: z.string().trim().min(1).max(1000),
});
// git.token: stores the access token for the provider and address, or
// removes it ({ remove: true }). Never returned.
export async function gitAccessCommand(user: Identity, page: Page, b: z.core.$loose["in"]) {
  const settings = await databaseSettings(page.id);
  if (!settings.git) throw new HttpError(400, "Bitte zuerst die Git-Anbindung einrichten.");
  if (b.remove === true) {
    const { access: _removed, ...git } = settings.git;
    await storeSettings(page.id, { ...settings, git });
    await audit(user.id, "git.token", page.id, "removed");
    return { ok: true, access: null };
  }
  const input = accessInput.parse(b);
  const endpoint = issueEndpoint(input.provider, input.baseUrl);
  const access = { provider: input.provider, web: endpoint.web, sealed: sealGitAccess(page.id, input.token), setAt: new Date().toISOString() };
  await storeSettings(page.id, { ...settings, git: { ...settings.git, access } });
  await audit(user.id, "git.token", page.id, `${input.provider} ${new URL(endpoint.web).host}`);
  return { ok: true, access: publicAccess(access) };
}
export const publicAccess = (access: { provider: IssueProvider; web: string; setAt: string } | undefined) =>
  access ? { provider: access.provider, web: access.web, setAt: access.setAt } : null;

// The last attempt of the connection: when, and the error if it failed.
export async function gitBackLinkStatus(pageId: string) {
  const t = gitBacklinksTable;
  const [last] = await orm.select({ url: t.url, status: t.status, error: t.error, at: t.at }).from(t).where(eq(t.page_id, pageId)).orderBy(desc(t.at)).limit(1);
  return last ? { url: last.url, at: Number(last.at), status: last.status === null ? null : Number(last.status), error: last.error } : null;
}

/* ---------- Queue ---------- */

type Job = { pageId: string; target: BackLinkTarget; rowIds: string[] };
type Queue = { pending: Map<string, Job>; running: boolean; sent: number[]; backoffUntil: number; timer?: ReturnType<typeof setTimeout> };
const runtime: typeof globalThis & { flowplanGitBackLinks?: Map<string, Queue>; flowplanGitBackLinkLimit?: number } = globalThis;
const queues = () => (runtime.flowplanGitBackLinks ??= new Map());
const perMinute = () => runtime.flowplanGitBackLinkLimit ?? 30;
// Tests lower the writes per minute and connection; undefined restores 30.
export function setGitBackLinkLimit(limit?: number) {
  runtime.flowplanGitBackLinkLimit = limit;
  for (const [pageId, q] of queues()) {
    clearTimeout(q.timer);
    q.timer = undefined;
    wake(pageId);
  }
}
function queueOf(pageId: string) {
  let q = queues().get(pageId);
  if (!q) queues().set(pageId, (q = { pending: new Map(), running: false, sent: [], backoffUntil: 0 }));
  return q;
}

// Called by the webhook inside its transaction: the comment follows once it
// has ended. A newer event of the same request replaces a waiting one.
export function queueBackLink(job: Job) {
  afterTransaction(() => {
    const q = queueOf(job.pageId);
    q.pending.delete(job.target.url);
    q.pending.set(job.target.url, job);
    if (q.pending.size > MAX_PENDING) q.pending.delete(q.pending.keys().next().value!);
    wake(job.pageId);
  });
}
function waitFor(q: Queue, now = Date.now()) {
  q.sent = q.sent.filter((at) => at > now - MINUTE);
  if (q.backoffUntil > now) return q.backoffUntil - now;
  return q.sent.length >= perMinute() ? q.sent[0] + MINUTE - now : 0;
}
function wake(pageId: string) {
  const q = queueOf(pageId);
  if (q.running || q.timer || !q.pending.size) return;
  q.timer = setTimeout(() => {
    q.timer = undefined;
    pump(pageId).catch((error) => console.error("Git back-link queue failed", errorMessage(error) || "Unknown error"));
  }, waitFor(q));
  // A later write must not keep a stopping server (or a test) alive.
  if (waitFor(q) > 0) q.timer.unref?.();
}
async function pump(pageId: string) {
  const q = queueOf(pageId);
  if (q.running) return;
  q.running = true;
  try {
    while (q.pending.size && !waitFor(q)) {
      const [url, job] = q.pending.entries().next().value!;
      q.pending.delete(url);
      try {
        await deliver(job, q);
      } catch (error) {
        console.error("Git back-link failed", error instanceof Error ? error.message : error);
      }
    }
  } finally {
    q.running = false;
  }
  wake(pageId);
}
// Tests: resolves once no comment waits or is being written (or after `ms`).
export async function gitBackLinksSettled(ms = 5000) {
  const until = Date.now() + ms;
  const busy = () => [...queues().values()].some((q) => q.running || (q.pending.size && !waitFor(q)));
  while (busy() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 10));
}
export const gitBackLinksWaiting = (pageId: string) => queues().get(pageId)?.pending.size ?? 0;

/* ---------- The comment ---------- */

// A title as plain link text: no Markdown, no mentions or references.
function plain(text: string) {
  return text
    .replace(/(?=\p{ASCII})\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/[\\`*_{}[\]()<>~]/g, "\\$&")
    .replace(/@/g, "@⁠");
}
async function commentBody(page: Page, rowIds: string[]) {
  const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1);
  const fields: Field[] = JSON.parse(db?.fields || "[]");
  const idField = fields.find((f) => f.type === "id" && f.prefix);
  if (!idField) return [];
  const titleField = fields.find((f) => f.type !== "id");
  // Nobody has entered a PIN: a database below a locked journal shows numbers only.
  const locked = await inPinJournal(page);
  const rows: { id: string; cells: string; number: number; access: string | null }[] = [];
  for (const rowId of [...new Set(rowIds)].slice(0, MAX_RECORDS)) {
    const [row] = await orm
      .select({ id: rowsTable.id, cells: rowsTable.cells, number: rowsTable.number, access: rowsTable.access })
      .from(rowsTable)
      .where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, page.id)))
      .limit(1);
    if (row && row.number !== null) rows.push({ ...row, number: Number(row.number) });
  }
  const base = appUrl().replace(/\/$/, "");
  return rows
    .sort((a, b) => a.number - b.number)
    .map((row) => {
      const key = ticketId(idField, row.number);
      const restricted = locked || row.access === "private";
      let title = "";
      if (!restricted)
        try {
          const cells: Row["cells"] = JSON.parse(row.cells);
          title = plain(cellText(cells[titleField?.id || "title"]));
        } catch (error) {
          console.warn(`Git back-link: record ${row.id} has unreadable cells: ${errorMessage(error) || "Unknown error"}`);
        }
      return `[${title ? `${key} ${title}` : key}](${base}/#page=${page.id}&row=${row.id})`;
    });
}
function renderComment(lines: string[]) {
  if (!lines.length) return `${MARKER}\nNo longer linked in Flowplan.`;
  if (lines.length === 1) return `${MARKER}\nLinked in Flowplan: ${lines[0]}`;
  return `${MARKER}\nLinked in Flowplan:\n${lines.map((line) => `- ${line}`).join("\n")}`;
}

function paths(target: BackLinkTarget, commentId?: string) {
  if (target.provider === "gitlab") {
    const base = `/projects/${encodeURIComponent(target.repo)}/merge_requests/${target.number}/notes`;
    return commentId ? { method: "PUT", path: `${base}/${encodeURIComponent(commentId)}` } : { method: "POST", path: base };
  }
  const [owner, name] = target.repo.split("/").map(encodeURIComponent);
  return commentId
    ? { method: "PATCH", path: `/repos/${owner}/${name}/issues/comments/${encodeURIComponent(commentId)}` }
    : { method: "POST", path: `/repos/${owner}/${name}/issues/${target.number}/comments` };
}
const sameServer = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

async function record(pageId: string, url: string, values: { commentId: string | null; hash: string; status: number | null; error: string | null }) {
  const t = gitBacklinksTable;
  await orm
    .insert(t)
    .values({ page_id: pageId, url: url.slice(0, 1000), comment_id: values.commentId, body_hash: values.hash, status: values.status, error: values.error, at: Date.now() })
    .onConflictDoUpdate({
      target: [t.page_id, t.url],
      set: { comment_id: sql`excluded.comment_id`, body_hash: sql`excluded.body_hash`, status: sql`excluded.status`, error: sql`excluded.error`, at: sql`excluded.at` },
    });
}

async function deliver(job: Job, q: Queue) {
  const { pageId, target } = job;
  const settings = await databaseSettings(pageId);
  const access = settings.git?.access;
  if (!access) return;
  // Raw: read as a Page (every column of pages).
  const page = await one<Page & { space_deleted: string | null; encrypted: number | null }>(
    "SELECT p.*,s.deleted_at AS space_deleted,s.encrypted FROM pages p LEFT JOIN spaces s ON s.id=p.space_id WHERE p.id=?",
    pageId,
  );
  if (!page || page.deleted_at || page.space_deleted || Number(page.encrypted) === 1) return;
  const [before] = await orm
    .select({ comment_id: gitBacklinksTable.comment_id, body_hash: gitBacklinksTable.body_hash })
    .from(gitBacklinksTable)
    .where(and(eq(gitBacklinksTable.page_id, pageId), eq(gitBacklinksTable.url, target.url)))
    .limit(1);
  try {
    if (target.provider !== access.provider) throw new HttpError(400, "Der Webhook kommt von einem anderen Git-Anbieter als dem des Zugangstokens.");
    // The allow-list and address rules as they are now.
    const endpoint = issueEndpoint(access.provider, access.web);
    if (!sameServer(target.web, endpoint.web)) throw new HttpError(400, "Das Repository liegt auf einem anderen Server als dem des Zugangstokens.");
    const token = openGitAccess(pageId, access.sealed);
    if (!token) throw new HttpError(400, "Das Zugangstoken lässt sich auf dieser Instanz nicht öffnen.");
    const lines = await commentBody(page, job.rowIds);
    // Nothing linked and nothing written yet: nothing to say.
    if (!lines.length && !before?.comment_id) return;
    const body = renderComment(lines);
    const hash = createHash("sha256").update(body).digest("hex");
    if (before?.comment_id && before.body_hash === hash) return;
    q.sent.push(Date.now());
    let commentId = before?.comment_id || null;
    if (commentId) {
      const { method, path } = paths(target, commentId);
      try {
        await providerCall(access.provider, endpoint, token, method, path, { body });
      } catch (error) {
        // Deleted on the provider: a new one.
        if (!(error instanceof ProviderError && error.providerStatus === 404)) throw error;
        commentId = null;
      }
    }
    if (!commentId) {
      const { method, path } = paths(target);
      const made = await providerCall(access.provider, endpoint, token, method, path, { body });
      const id = z.union([z.number(), z.string()]).safeParse(jsonMembers(made).id);
      commentId = id.success ? String(id.data).slice(0, 64) : "";
      if (!/^\d+$/.test(commentId)) throw new HttpError(502, "Der Git-Anbieter hat keinen Kommentar erstellt.", { service: "git", host: endpoint.api });
    }
    await record(pageId, target.url, { commentId, hash, status: null, error: null });
  } catch (error) {
    if (error instanceof IssueRateLimit) {
      q.backoffUntil = error.until;
      // Again once the provider allows it, unless a newer event is waiting.
      if (!q.pending.has(target.url)) q.pending.set(target.url, job);
    }
    const status = error instanceof ProviderError ? error.providerStatus : error instanceof IssueRateLimit ? 429 : null;
    const message = error instanceof HttpError ? error.message : "Der Git-Anbieter ist nicht erreichbar.";
    console.warn(`Git back-link for ${target.url} failed: ${status ?? ""} ${message}`.replace(/\s+/g, " "));
    await record(pageId, target.url, { commentId: before?.comment_id ?? null, hash: before?.body_hash ?? "", status, error: message.slice(0, 500) });
  }
}
