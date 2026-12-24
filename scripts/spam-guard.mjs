// Spam guard (.github/workflows/reusable-spam-guard.yml, which this and the
// other Flowplan repositories call): deletes malware lures –
// comments that tell people to paste a download-and-execute command, such as
// "open PowerShell (Win+X) and paste: iex (irm ("s{0}slab.{1}bs" -f "y","s"))".
//
// Only text by authors GitHub calls NONE, FIRST_TIMER or
// FIRST_TIME_CONTRIBUTOR is checked; owners, members, collaborators,
// contributors, bots and the maintainer never are. On a hit a comment is
// deleted; an issue (which GITHUB_TOKEN cannot delete) is closed as not
// planned, its title and body are replaced with a neutral note and it is
// locked. The job summary names the author, the link, the matched rules and
// the start of the text (defanged), so the maintainer can block and report.
//
// Plain Node, no dependencies. The event comes from GITHUB_EVENT_PATH, never
// from the workflow's expressions; the only network is api.github.com with
// GITHUB_TOKEN, which is never printed.
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The maintainer of the calling repository (the reusable workflow's input
// "maintainer").
export const MAINTAINER = (process.env.SPAM_GUARD_MAINTAINER || "yannicschuller").toLowerCase();
export const CHECKED_ASSOCIATIONS = new Set(["NONE", "FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR"]);

// Hosts this project links to legitimately: downloads from them, and piping
// Flowplan's own installer (curl -fsSL https://flowplan.org/install.sh | sh)
// to a shell, never count.
const ALLOWED_HOSTS = [/^(?:[a-z0-9-]+\.)*flowplan\.org$/];
const ALLOWED_URL_PREFIXES = ["github.com/yannicschuller/", "ghcr.io/yannicschuller/", "raw.githubusercontent.com/yannicschuller/", "objects.githubusercontent.com/"];

/** Who is never checked. */
export function trusted({ login = "", type = "", association = "" } = {}) {
  const name = String(login).toLowerCase();
  if (name === MAINTAINER) return true;
  if (type === "Bot" || name.endsWith("[bot]")) return true;
  return !CHECKED_ASSOCIATIONS.has(String(association).toUpperCase());
}

// ---------------------------------------------------------------- normalise

/** PowerShell's -f operator on literal strings: "s{0}slab.{1}bs" -f "y","s". */
function undoFormat(text) {
  const re = /(["'])((?:(?!\1)[^\n])*?\{\d+\}(?:(?!\1)[^\n])*?)\1\s*\)?\s*-f\s*((?:["'][^"'\n]*["']\s*,\s*)*["'][^"'\n]*["'])/gi;
  return text.replace(re, (_all, quote, template, args) => {
    const values = [...args.matchAll(/["']([^"'\n]*)["']/g)].map((m) => m[1]);
    return quote + template.replace(/\{(\d+)\}/g, (m, i) => (values[Number(i)] ?? m)) + quote;
  });
}

/** ('i','e','x' -join '') and -join('i','e','x'). */
function undoJoin(text) {
  return text
    .replace(/\(\s*((?:["'][^"'\n]*["']\s*,\s*)+["'][^"'\n]*["'])\s*\)?\s*-join\s*(["'])\2\s*\)?/gi, (_all, list) =>
      `"${[...list.matchAll(/["']([^"'\n]*)["']/g)].map((m) => m[1]).join("")}"`)
    .replace(/-join\s*\(\s*((?:["'][^"'\n]*["']\s*,\s*)+["'][^"'\n]*["'])\s*\)/gi, (_all, list) =>
      `"${[...list.matchAll(/["']([^"'\n]*)["']/g)].map((m) => m[1]).join("")}"`);
}

/**
 * Text as a shell would see it, in lower case on one line: Markdown and
 * HTML markup gone, simple obfuscation undone (caret escapes, PowerShell
 * backticks, empty quotes, 'ht'+'tps' concatenation, -f and -join).
 */
export function normalize(input) {
  let text = String(input ?? "").normalize("NFKC");
  text = text.replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, ""); // zero-width
  text = text.replace(/[\u2018\u2019\u201a\u201b]/g, "'").replace(/[\u201c\u201d\u201e\u201f]/g, '"');
  text = text.replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/?[a-z][^>]*>/gi, " ");
  text = text.replace(/`/g, ""); // code spans, fences, PowerShell escapes
  text = text.replace(/\^(?=\S)/g, ""); // cmd caret escapes: p^o^w^e^r^s^h^e^l^l
  text = text.replace(/\*\*|__/g, "");
  for (let i = 0; i < 4; i++) {
    const before = text;
    text = text.replace(/(["'])\s*\+\s*(["'])/g, ""); // 'ht'+'tps' → 'https'
    text = text.replace(/(\w)(?:''|"")(?=\w)/g, "$1"); // i''ex → iex
    text = undoFormat(text);
    text = undoJoin(text);
    if (text === before) break;
  }
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

// ---------------------------------------------------------------- hosts

const HOST_RE = /(?:https?:\/\/|\b)((?:[a-z0-9-]+\.)+[a-z][a-z0-9-]{1,23})(\/[^\s"'()<>|;]*)?/g;
const NOT_A_TLD = new Set(["exe", "msi", "scr", "bat", "cmd", "ps1", "vbs", "hta", "zip", "sh", "py", "js", "json", "md", "txt", "dll", "log", "yml", "yaml", "ts", "tsx", "mjs", "png", "jpg", "html", "net", "webclient", "downloadstring", "downloadfile"]);

/** Host-like tokens ("example.com/x", "https://a.b/c") in normalised text. */
export function hosts(text) {
  const found = [];
  for (const m of text.matchAll(HOST_RE)) {
    const host = m[1];
    const tld = host.slice(host.lastIndexOf(".") + 1);
    const explicit = m[0].startsWith("http");
    if (!explicit && NOT_A_TLD.has(tld)) continue; // Flowplan.exe, net.webclient
    found.push({ host, path: (m[2] ?? "").replace(/[.,!?:]+$/, ""), url: m[0], index: m.index });
  }
  return found;
}

export function allowedHost({ host, path }) {
  if (ALLOWED_HOSTS.some((re) => re.test(host))) return true;
  const full = `${host}${path}/`;
  return ALLOWED_URL_PREFIXES.some((prefix) => full.startsWith(prefix));
}

const foreignHosts = (segment) => hosts(segment).filter((h) => !allowedHost(h));

// ---------------------------------------------------------------- rules

const EXEC_PS = /(?:\biex\b|\binvoke-expression\b|\[scriptblock\]::create)/;
const DOWNLOAD_PS = /(?:\birm\b|\biwr\b|\binvoke-restmethod\b|\binvoke-webrequest\b|\bdownloadstring\b|\bdownloaddata\b|\bnet\.webclient\b|\bstart-bitstransfer\b|\bcurl\.exe\b)/;
const ENCODED_PS = /\b(?:powershell|pwsh)(?:\.exe)?\b[^|;&]{0,200}?\s[-/](?:e|ec|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\s+["']?[a-z0-9+/]{40,}={0,2}/;
const MSHTA = /\bmshta(?:\.exe)?\s+["']?(?:https?:|vbscript:|javascript:|\\\\)/;
const PIPE_SHELL = /\b(?:curl|wget)\b[^|;&]{0,300}?\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:ba|z|da|k|fi)?sh\b|\b(?:curl|wget)\b[^|;&]{0,300}?\|\s*(?:sudo\s+)?(?:python[0-9.]*|perl|ruby|node)\b/g;
const SHELL_C = /\b(?:ba|z|da)?sh\s+-c\s+["']?\$\(\s*(?:curl|wget)\b[^)]{0,300}\)/g;
const SOURCE_PROC = /\b(?:ba|z)?sh\s+<\(\s*(?:curl|wget)\b[^)]{0,300}\)/g;
const CERTUTIL = /\bcertutil(?:\.exe)?\b[^|;&]{0,120}?[-/]urlcache\b/;
const RUNDLL = /\brundll32(?:\.exe)?\b[^|;&]{0,200}?(?:https?:|\\\\[a-z0-9.-]+\\)/;
const REGSVR = /\bregsvr32(?:\.exe)?\b[^|;&]{0,200}?\/i:\s*["']?https?:/;
const RUN_DIALOG = /\b(?:win(?:dows)?(?:\s*key)?\s*\+\s*[rx]|win-[rx]|run dialog|ausführen-dialog|terminal \(admin\)|powershell \(admin\))/;
const PASTE = /\b(?:paste|ctrl\s*\+\s*v|einfügen|eingeben|type in|copy and paste)\b/;
const SHELL_WORD = /\b(?:powershell|pwsh|cmd(?:\.exe)?|terminal|mshta|command prompt|eingabeaufforderung)\b/;
const RISKY_FILE = /\.(?:exe|msi|scr|bat|cmd|ps1|vbs|hta|zip)(?=$|[?#\s"')<>\],;!])/;
const RUN_WORD = /\b(?:run|open|execute|launch|start|double[- ]click|ausführen|öffnen|starten)\b/;

// A ZIP uploaded to GitHub itself is how people attach a test file to a
// report (#1718, removed by mistake), and also how lures ship their "fix".
// It counts only with what makes it bait around the link: a password, an
// installer, or the promise of a fix.
const GITHUB_ZIP = /^github\.com\/user-attachments\/files\/\d+\/[^/?#]+\.zip$/;
const BAIT = /\b(?:password|passwort|passcode|pw|setup|installer|run as admin|as administrator|antivirus|defender)\b|\.(?:exe|msi|scr|bat|cmd|ps1|vbs|hta)\b|\b(?:fix|hotfix|patch|solution|solved|workaround)\b/;
const BAIT_DISTANCE = 200;
const harmlessUpload = (text, h) =>
  GITHUB_ZIP.test(`${h.host}${h.path}`) && !BAIT.test(text.slice(Math.max(0, h.index - BAIT_DISTANCE), h.index + h.url.length + BAIT_DISTANCE));

/** Applies `re` (global) and keeps the matches that reach a foreign host. */
function foreignMatches(re, text) {
  return [...text.matchAll(re)].filter((m) => foreignHosts(m[0]).length > 0 || (hosts(m[0]).length === 0 && /\$\w|\$\{/.test(m[0])));
}

/**
 * Decides whether a text is a malware lure. Returns the rules that matched;
 * `spam` is true when at least one did.
 */
export function checkText(input) {
  const text = normalize(input);
  const reasons = [];
  const remoteExec = [];
  if (EXEC_PS.test(text) && DOWNLOAD_PS.test(text)) {
    // Flowplan's own scripts would be fine; any other host (or one hidden in
    // a variable) is not.
    const foreign = foreignHosts(text);
    if (foreign.length > 0 || hosts(text).length === 0) remoteExec.push("PowerShell download-and-execute (iex/Invoke-Expression + irm/iwr/DownloadString/WebClient)");
  }
  if (ENCODED_PS.test(text)) remoteExec.push("PowerShell with an encoded command (-EncodedCommand + base64)");
  if (MSHTA.test(text)) remoteExec.push("mshta with a remote script");
  if (foreignMatches(PIPE_SHELL, text).length) remoteExec.push("download piped into a shell or interpreter (curl/wget … | sh)");
  if (foreignMatches(SHELL_C, text).length || foreignMatches(SOURCE_PROC, text).length) remoteExec.push('shell running a download (bash -c "$(curl …)")');
  if (CERTUTIL.test(text)) remoteExec.push("certutil -urlcache download");
  if (RUNDLL.test(text)) remoteExec.push("rundll32 with a remote file");
  if (REGSVR.test(text)) remoteExec.push("regsvr32 /i: with a remote script");
  reasons.push(...remoteExec);

  const runDialog = RUN_DIALOG.test(text) && PASTE.test(text);
  if (runDialog && remoteExec.length) {
    reasons.push("instructions to paste it into Win+R / Win+X / a terminal");
  } else if (runDialog && SHELL_WORD.test(text) && foreignHosts(text).length > 0) {
    reasons.push("instructions to paste a command reaching a foreign host into Win+R / Win+X / a terminal");
  }

  if (RUN_WORD.test(text)) {
    const files = hosts(text).filter((h) => !allowedHost(h) && RISKY_FILE.test(h.path) && !harmlessUpload(text, h));
    if (files.length) reasons.push(`executable download from a foreign host plus "run/open" (${[...new Set(files.map((f) => f.host))].join(", ")})`);
  }
  return { spam: reasons.length > 0, reasons };
}

/** checkText for an author; trusted authors are never spam. */
export function decide({ text, login, type, association }) {
  if (trusted({ login, type, association })) return { spam: false, reasons: [], skipped: true };
  return { ...checkText(text), skipped: false };
}

// ---------------------------------------------------------------- the event

/**
 * What an event is about: which text, by whom, and how to remove it.
 * null for events the guard does not handle.
 */
export function target(eventName, event) {
  const repo = event.repository?.full_name;
  const sender = event.sender?.login;
  if (eventName === "issue_comment" || eventName === "pull_request_review_comment" || eventName === "discussion_comment") {
    const c = event.comment;
    if (!c) return null;
    const kind = eventName === "issue_comment" ? "issue-comment" : eventName === "pull_request_review_comment" ? "review-comment" : "discussion-comment";
    return {
      kind,
      repo,
      sender,
      id: c.id,
      nodeId: c.node_id,
      number: event.issue?.number ?? event.pull_request?.number ?? event.discussion?.number,
      url: c.html_url,
      text: c.body ?? "",
      login: c.user?.login,
      type: c.user?.type,
      association: c.author_association,
    };
  }
  if (eventName === "issues") {
    const i = event.issue;
    if (!i) return null;
    return {
      kind: "issue",
      repo,
      sender,
      number: i.number,
      url: i.html_url,
      text: `${i.title ?? ""}\n${i.body ?? ""}`,
      login: i.user?.login,
      type: i.user?.type,
      association: i.author_association,
    };
  }
  return null;
}

/** URLs and domains made unclickable: hxxps://example[.]com. */
export function defang(text) {
  return String(text)
    .replace(/\bhttp(s?):\/\//gi, "hxxp$1://")
    .replace(/([a-z0-9-])\.(?=[a-z0-9-]+\b)/gi, "$1[.]");
}

/** The job summary for a hit (Markdown). */
export function summary(t, result, outcome) {
  const excerpt = defang(String(t.text).slice(0, 200));
  const longest = Math.max(2, ...[...excerpt.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const login = String(t.login ?? "unknown").replace(/[^A-Za-z0-9-[\]]/g, "");
  return [
    "## Spam guard: malicious content removed",
    "",
    `- Author: @${login} (association: ${t.association ?? "unknown"})`,
    `- Where: ${t.url ?? `${t.repo}#${t.number}`} (${t.kind})`,
    `- Action: ${outcome}`,
    `- Matched: ${result.reasons.join("; ")}`,
    "",
    "Original text (first 200 characters, defanged):",
    "",
    fence,
    excerpt,
    fence,
    "",
    `Block: https://github.com/settings/blocked_users · Report: https://github.com/contact/report-abuse?report=${login}`,
    "",
  ].join("\n");
}

async function github(method, path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "flowplan-spam-guard",
      ...(!!body && { "Content-Type": "application/json" }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${path.replace(/\?.*$/, "")}: HTTP ${response.status}`);
  return response.status === 204 ? null : jsonOrNull(response);
}

async function jsonOrNull(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Removes the content; returns what was done. */
async function remove(t) {
  const [owner, repo] = String(t.repo).split("/");
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  if (t.kind === "issue-comment") {
    await github("DELETE", `${base}/issues/comments/${Number(t.id)}`);
    return "comment deleted";
  }
  if (t.kind === "review-comment") {
    await github("DELETE", `${base}/pulls/comments/${Number(t.id)}`);
    return "review comment deleted";
  }
  if (t.kind === "discussion-comment") {
    await github("POST", "/graphql", {
      query: "mutation($id: ID!) { deleteDiscussionComment(input: {id: $id}) { clientMutationId } }",
      variables: { id: String(t.nodeId) },
    });
    return "discussion comment deleted";
  }
  const number = Number(t.number);
  await github("PATCH", `${base}/issues/${number}`, {
    title: "Removed: malicious content",
    body: "This issue contained a malware lure (instructions to download and run a remote script) and was removed automatically.",
    state: "closed",
    state_reason: "not_planned",
  });
  await github("PUT", `${base}/issues/${number}/lock`, { lock_reason: "spam" });
  return "issue closed as not planned, title and body replaced, locked";
}

async function main() {
  const eventName = process.env.GITHUB_EVENT_NAME ?? "";
  const event = JSON.parse(readFileSync(String(process.env.GITHUB_EVENT_PATH), "utf8"));
  const t = target(eventName, event);
  if (!t) return console.log(`spam-guard: ${eventName} not handled`);
  if (String(t.sender ?? "").toLowerCase() === MAINTAINER) return console.log("spam-guard: edited by the maintainer, skipped");
  const result = decide(t);
  if (!result.spam) return console.log(`spam-guard: ${result.skipped ? "trusted author, skipped" : "no match"}`);
  console.log(`spam-guard: match (${result.reasons.join("; ")})`);
  let outcome;
  let failed = false;
  try {
    outcome = await remove(t);
  } catch (error) {
    failed = true;
    // A pull request from a fork gets a read-only token: then remove it by hand.
    outcome = `NOT removed (${error instanceof Error ? error.message : "error"}) – remove it by hand`;
  }
  console.log(`spam-guard: ${outcome}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(t, result, outcome));
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`spam-guard: ${error instanceof Error ? error.message : "error"}`);
    process.exitCode = 1;
  });
}
