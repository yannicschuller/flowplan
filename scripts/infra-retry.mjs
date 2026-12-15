// Re-runs the failed jobs of a workflow run once when they failed because of
// GitHub's infrastructure, not because of the code: a job that never got a
// runner or lost it, a runner shut down mid-job, a job cancelled while no
// newer run of the same branch replaced it. Used by the reusable workflow
// .github/workflows/reusable-infra-retry.yml (workflow_run, completed),
// which every Flowplan repository can call.
//
//   RUN_ID=123 GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo node scripts/infra-retry.mjs
//
// Only the first attempt of a run is ever retried (run_attempt 1), so a run
// is re-run at most once. Writes what it decided to $GITHUB_STEP_SUMMARY.
// Plain Node, no dependencies; the only network is api.github.com with
// GITHUB_TOKEN (actions: write, checks: read), which is never printed.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// What GitHub writes into a job's annotations when its infrastructure, not
// the job, failed.
export const INFRA_MESSAGES = [
  /The job was not acquired by Runner/i,
  /lost communication with the server/i,
  /The runner has received a shutdown signal/i,
  /The hosted runner encountered an error/i,
  /Runner .* did not respond/i,
];
// A job that ran out of its own time limit is the job's problem.
const OWN_LIMIT = /exceeded the maximum execution time/i;
// The steps GitHub adds around a job's own.
const FRAME_STEPS = new Set(["Set up job", "Complete job"]);

const failedConclusion = (c) => c === "failure" || c === "cancelled" || c === "timed_out" || c === "startup_failure";

/**
 * Why a failed job counts as an infrastructure failure ("" when it does not).
 * job: a job of the Actions API ({ conclusion, steps }); annotations: the
 * messages of its check run; replaced: a newer run of the same workflow on
 * the same branch exists.
 */
export function infraReason(job, annotations = [], replaced = false) {
  if (!failedConclusion(job.conclusion)) return "";
  if (annotations.some((m) => OWN_LIMIT.test(m))) return "";
  const hit = annotations.find((m) => INFRA_MESSAGES.some((re) => re.test(m)));
  if (hit) return `annotation: ${hit.split("\n")[0].slice(0, 160)}`;
  const own = (job.steps ?? []).filter((s) => !FRAME_STEPS.has(s.name));
  const ran = own.some((s) => s.conclusion && s.conclusion !== "skipped");
  const setup = (job.steps ?? []).find((s) => s.name === "Set up job");
  if (job.conclusion !== "cancelled" && (!ran || (setup && failedConclusion(setup.conclusion))))
    return "failed before any of its own steps ran";
  if (job.conclusion === "cancelled" && !replaced) return "cancelled without a newer run of the same branch";
  return "";
}

/** The decision for a run: { retry, reasons: [{ job, reason }], note }. */
export function decide(run, jobs, annotationsByJob = {}, replaced = false) {
  if ((run.run_attempt ?? 1) > 1) return { retry: false, reasons: [], note: `attempt ${run.run_attempt}: retried once already` };
  if (!failedConclusion(run.conclusion)) return { retry: false, reasons: [], note: `concluded ${run.conclusion}` };
  let reasons = [];
  let ownFailure = false;
  for (const job of jobs) {
    const reason = infraReason(job, annotationsByJob[job.id] ?? [], replaced);
    if (reason) reasons.push({ job: job.name, reason, cancelled: job.conclusion === "cancelled" });
    else if (failedConclusion(job.conclusion) && job.conclusion !== "cancelled") ownFailure = true;
  }
  // A job that failed on its own cancels its siblings (fail-fast): those
  // cancellations are not the infrastructure's.
  if (ownFailure) reasons = reasons.filter((r) => !r.cancelled);
  reasons = reasons.map(({ job, reason }) => ({ job, reason }));
  return { retry: reasons.length > 0, reasons, note: reasons.length ? "" : "the failures came from the jobs themselves" };
}

async function github(method, path) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "flowplan-infra-retry",
    },
  });
  if (!response.ok) throw new Error(`${method} ${path.replace(/\?.*$/, "")}: HTTP ${response.status}`);
  return response.status === 201 || response.status === 204 ? null : jsonOrNull(response);
}

async function jsonOrNull(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function main() {
  const repo = String(process.env.GITHUB_REPOSITORY);
  const id = Number(process.env.RUN_ID);
  if (!Number.isInteger(id) || id <= 0) throw new Error("RUN_ID is not a run id");
  const run = await github("GET", `/repos/${repo}/actions/runs/${id}`);
  const jobs = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await github("GET", `/repos/${repo}/actions/runs/${id}/attempts/${run.run_attempt}/jobs?per_page=100&page=${page}`);
    jobs.push(...batch.jobs);
    if (batch.jobs.length < 100) break;
  }
  const failed = jobs.filter((j) => failedConclusion(j.conclusion));
  const annotations = {};
  for (const job of failed.slice(0, 50)) {
    const list = await github("GET", `/repos/${repo}/check-runs/${job.id}/annotations?per_page=50`).catch(() => []);
    annotations[job.id] = (list ?? []).map((a) => `${a.title ?? ""} ${a.message ?? ""}`.trim());
  }
  // A newer run of the same workflow on the same branch: then a cancelled
  // run was replaced (concurrency), not lost.
  const newer = await github("GET", `/repos/${repo}/actions/workflows/${run.workflow_id}/runs?branch=${encodeURIComponent(run.head_branch ?? "")}&per_page=20`);
  const replaced = (newer?.workflow_runs ?? []).some((r) => r.id !== run.id && Date.parse(r.created_at) > Date.parse(run.created_at));
  const result = decide(run, failed, annotations, replaced);
  const lines = [`### Infrastructure retry: ${run.name} #${run.run_number} (attempt ${run.run_attempt})`, ""];
  if (result.retry) {
    await github("POST", `/repos/${repo}/actions/runs/${id}/rerun-failed-jobs`);
    lines.push(`Re-ran the failed jobs of ${run.html_url} once:`, "", ...result.reasons.map((r) => `- ${r.job}: ${r.reason}`));
  } else lines.push(`No retry (${result.note}): ${run.html_url}`);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`infra-retry: ${error instanceof Error ? error.message : "error"}`);
    process.exitCode = 1;
  });
}
