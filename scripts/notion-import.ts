// Imports Notion pages and databases below a Flowplan page, through the
// server's Notion import (POST /api/import/notion, a background job):
//
//   NOTION_TOKEN=ntn_… FLOWPLAN_URL=https://flowplan.example FLOWPLAN_TOKEN=fp_… \
//     pnpm notion:import <page id or URL>… [db:<database id or URL>]… \
//       --workspace <id> --space <id> --parent <page id>
//
// The tokens come from the environment only (a secret runner fills them)
// and are never printed. The Notion token goes to the server in the request
// body, as the in-app import sends it; the server keeps it in the job's
// memory only. FLOWPLAN_TOKEN is an API token with write access
// (Settings → API & AI assistants). The integration must be connected to
// the chosen Notion pages ("…" → Connections).
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { z } from "zod";

type Item = { id: string; kind: "page" | "database" };
// The answers of POST /api/import/notion and GET /api/import/source/job.
const started = z.object({ job: z.string().optional(), code: z.string().optional(), error: z.string().optional() }).catch({});
const jobState = z.discriminatedUnion("status", [
  z.object({ status: z.literal("running"), progress: z.number().nullish(), step: z.object({ phase: z.string(), done: z.number().optional(), total: z.number().optional() }).partial().catch({}).optional() }),
  z.object({
    status: z.literal("done"),
    result: z.object({
      rootIds: z.array(z.string()),
      warnings: z.array(z.string()).default([]),
      report: z.object({ pageId: z.string(), total: z.number() }).optional(),
    }),
  }),
  z.object({ status: z.literal("failed"), code: z.union([z.number(), z.string()]).optional(), error: z.string().optional() }),
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POST_ATTEMPTS = 4;
const POLL_MS = 2000;

const fail = (message: string): never => {
  console.error(`notion-import: ${message}`);
  process.exit(1);
};

// The 32 hex digits of a Notion id or URL (the last ones in a URL, after
// the title slug); "db:" marks a database.
function notionItem(arg: string): Item {
  const database = arg.startsWith("db:");
  const text = database ? arg.slice(3) : arg;
  const path = /^https?:\/\//i.test(text) ? new URL(text).pathname : text;
  // At the end: a title slug before it may end in hex letters ("Cafe-…").
  const hex = /([0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})\/?$/i.exec(path)?.[1]?.replaceAll("-", "");
  if (!hex) return fail(`not a Notion id or URL: ${arg}`);
  return { id: hex.toLowerCase(), kind: database ? "database" : "page" };
}

const env = (name: string) => process.env[name]?.trim() || fail(`${name} is not set`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { workspace: { type: "string" }, space: { type: "string" }, parent: { type: "string" } },
  });
  const ids = { workspaceId: values.workspace, spaceId: values.space, parentId: values.parent };
  for (const [name, value] of Object.entries(ids)) if (!value || !UUID.test(value)) fail(`--${name.replace(/Id$/, "")} <uuid> is required`);
  if (!positionals.length) fail("name at least one Notion page or database");
  const items = positionals.map(notionItem);
  const base = env("FLOWPLAN_URL").replace(/\/+$/, "");
  const headers = { authorization: `Bearer ${env("FLOWPLAN_TOKEN")}`, "content-type": "application/json" };
  const body = JSON.stringify({ action: "import", token: env("NOTION_TOKEN"), items, ...ids });

  // One key for every attempt: a retry after a lost answer gets the same
  // job back instead of a second import.
  const key = randomUUID();
  let job: string | undefined;
  for (let attempt = 1; !job; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${base}/api/import/notion`, { method: "POST", headers: { ...headers, "idempotency-key": key }, body });
    } catch (error) {
      if (attempt >= POST_ATTEMPTS) return fail(`no answer from ${base}: ${error instanceof Error ? error.message : String(error)}`);
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    const answer = started.parse(await response.json().catch(() => ({})));
    if (response.status === 202 && answer.job) job = answer.job;
    // The first attempt is still being answered: wait and ask again.
    else if (response.status === 409 && answer.code === "idempotency_in_progress" && attempt < POST_ATTEMPTS)
      await sleep(Math.max(1, Number(response.headers.get("retry-after")) || 2) * 1000);
    else return fail(`HTTP ${response.status}: ${answer.error || answer.code || "no message"}`);
  }
  console.log(`job ${job} started`);

  let shown = "";
  for (;;) {
    await sleep(POLL_MS);
    const response = await fetch(`${base}/api/import/source/job?id=${encodeURIComponent(job)}`, { headers });
    if (response.status === 410) return fail("the job is gone (expired or the server restarted); check the parent page before importing again");
    if (!response.ok) return fail(`job status: HTTP ${response.status}`);
    const state = jobState.parse(await response.json());
    if (state.status === "running") {
      const step = state.step?.phase ? `${state.step.phase}${state.step.total ? ` ${state.step.done ?? 0}/${state.step.total}` : ""}` : "running";
      const line = `${step}${state.progress != null ? ` ${Math.round(state.progress * 100)}%` : ""}`;
      if (line !== shown) console.log(line);
      shown = line;
      continue;
    }
    if (state.status === "failed") return fail(`import failed${state.code ? ` (${state.code})` : ""}: ${state.error || "no message"}`);
    const { rootIds, warnings, report } = state.result;
    for (const id of rootIds) console.log(`imported: ${base}/w/page/${id}`);
    for (const warning of warnings) console.warn(`warning: ${warning}`);
    if (report) console.warn(`import report (${report.total} entries): ${base}/w/page/${report.pageId}`);
    if (!rootIds.length) fail("nothing was imported");
    return;
  }
}

await main();
