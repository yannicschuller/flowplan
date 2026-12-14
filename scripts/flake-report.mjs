// The flake report of the nightly browser run (.github/workflows/browser.yml):
// every spec ran twice (--repeat-each=2) with one retry, on all shards.
// Reads their Playwright JSON reports and counts per test how often it
// passed at once, passed only on the retry (flaky), failed or was skipped.
//
//   node scripts/flake-report.mjs <dir with *.json reports> [--json out.json] [--issue]
//
// Prints Markdown (for $GITHUB_STEP_SUMMARY). A test that both passed and
// failed – on a retry or between its repeats – is flaky; one that failed
// every time is failing (shown, but that is a red run, not a flake).
// --issue: when tests are flaky, opens or updates the one open issue
// "Flaky browser specs" (labels bug, status: triage) with the list, using
// GITHUB_TOKEN; never a second one. Plain Node, no dependencies.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const ISSUE_TITLE = "Flaky browser specs";
const ISSUE_LABELS = ["bug", "status: triage"];

// Per test (spec file and line, project, title): the counts.
export function collect(reports) {
  const tests = new Map();
  for (const report of reports) {
    const where = (spec) => relative(process.cwd(), join(report.config?.rootDir ?? "", spec.file)) || spec.file;
    const walk = (suite, titles = []) => {
      const path = suite.title && !suite.title.endsWith(".ts") ? [...titles, suite.title] : titles;
      for (const spec of suite.specs ?? [])
        for (const test of spec.tests ?? []) {
          const key = `${where(spec)}:${spec.line}|${test.projectName}|${[...path, spec.title].join(" › ")}`;
          const row = tests.get(key) ?? { spec: `${where(spec)}:${spec.line}`, project: test.projectName ?? "", title: [...path, spec.title].join(" › "), runs: 0, passed: 0, flaky: 0, failed: 0, skipped: 0, error: "" };
          row.runs++;
          if (test.status === "expected") row.passed++;
          else if (test.status === "flaky") row.flaky++;
          else if (test.status === "unexpected") row.failed++;
          else row.skipped++;
          if (!row.error && test.status !== "expected" && test.status !== "skipped") {
            const failed = (test.results ?? []).find((r) => r.status !== "passed" && r.status !== "skipped");
            row.error = firstLine((failed?.error ?? failed?.errors?.[0])?.message);
          }
          tests.set(key, row);
        }
      for (const child of suite.suites ?? []) walk(child, path);
    };
    for (const suite of report.suites ?? []) walk(suite);
  }
  const rows = [...tests.values()].sort((a, b) => a.spec.localeCompare(b.spec, "en", { numeric: true }) || a.project.localeCompare(b.project));
  return {
    total: rows.length,
    flaky: rows.filter((r) => r.flaky > 0 || (r.failed > 0 && r.passed > 0)),
    failing: rows.filter((r) => r.failed > 0 && r.passed === 0 && r.flaky === 0),
  };
}

function firstLine(text = "") {
  return (
    String(text)
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;]*m/g, "")
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? ""
  );
}
const cell = (text) => String(text).replace(/\|/g, "\\|").slice(0, 160);
const table = (rows) => [
  "| Spec | Project | Test | Runs | Passed at once | Passed on retry | Failed | First error |",
  "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
  ...rows.map((r) => `| \`${r.spec}\` | ${r.project} | ${cell(r.title)} | ${r.runs} | ${r.passed} | ${r.flaky} | ${r.failed} | ${cell(r.error)} |`),
];

export function markdown(result, { heading = "Flake report (nightly browser run)", run = "" } = {}) {
  const lines = [`### ${heading}`, "", `${result.total} tests, ${result.flaky.length} flaky, ${result.failing.length} failing every time.${run ? ` Run: ${run}` : ""}`, ""];
  if (result.flaky.length) lines.push("**Flaky:** passed and failed in the same night (on a retry or between the two repeats).", "", ...table(result.flaky), "");
  if (result.failing.length) lines.push("**Failing every time:**", "", ...table(result.failing), "");
  if (!result.flaky.length && !result.failing.length) lines.push("No flaky or failing specs.", "");
  return lines.join("\n");
}

async function github(method, path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "flowplan-flake-report",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${path.replace(/\?.*$/, "")}: HTTP ${response.status}`);
  return response.json();
}

// The one open issue, opened or updated; returns its URL.
async function upsertIssue(result, run) {
  const repo = process.env.GITHUB_REPOSITORY;
  const date = new Date().toISOString().slice(0, 10);
  const body = [
    `The nightly browser run of ${date} ran every spec twice with one retry; these were flaky: they passed and failed in the same night.`,
    "",
    ...table(result.flaky),
    "",
    run ? `Run with the traces (artifacts browser-results-*): ${run}` : "",
    "",
    "This issue is kept up to date by the nightly run (scripts/flake-report.mjs). Close it once the specs are stable; a new flake opens a new one.",
  ].join("\n");
  const open = [];
  for (let page = 1; page <= 5; page++) {
    const issues = await github("GET", `/repos/${repo}/issues?state=open&per_page=100&page=${page}`);
    open.push(...issues.filter((i) => !i.pull_request && i.title === ISSUE_TITLE));
    if (issues.length < 100) break;
  }
  if (open.length) {
    const issue = open.sort((a, b) => a.number - b.number)[0];
    await github("PATCH", `/repos/${repo}/issues/${issue.number}`, { body });
    return issue.html_url;
  }
  const created = await github("POST", `/repos/${repo}/issues`, { title: ISSUE_TITLE, body, labels: ISSUE_LABELS });
  return created.html_url;
}

async function main() {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : "";
  if (!dir || !existsSync(dir)) {
    console.log(`### Flake report\n\nNo reports in ${dir || "(no folder given)"}.`);
    return;
  }
  const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".json"));
  const reports = [];
  for (const file of files) {
    try {
      reports.push(JSON.parse(readFileSync(join(dir, file), "utf8")));
    } catch {
      console.error(`flake-report: ${file} is not a JSON report, skipped`);
    }
  }
  const result = collect(reports);
  const run = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";
  if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify({ date: new Date().toISOString(), reports: reports.length, ...result }, null, 2)}\n`);
  let text = markdown(result, { run });
  if (args.includes("--issue") && result.flaky.length) {
    try {
      text += `\nIssue: ${await upsertIssue(result, run)}\n`;
    } catch (error) {
      text += `\nThe issue "${ISSUE_TITLE}" could not be written: ${error instanceof Error ? error.message : "error"}\n`;
      process.exitCode = 1;
    }
  }
  console.log(text);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
