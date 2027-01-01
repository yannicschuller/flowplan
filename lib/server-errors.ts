// GET /api/server-errors: the error details of the monitoring
// (lib/error-details.ts) for an outside monitoring tool with
// FLOWPLAN_METRICS_TOKEN. Stricter than the administrators' own page,
// because it leaves the instance: nothing about persons or workspaces.
//
// Never: single occurrences (request ids, roles, instance names), marks and
// issue addresses, and the values inside a message. The stored messages are
// scrubbed of secrets and addresses, but can still quote what somebody typed
// (the start of a text that is no JSON, a file name, a server's name):
// exportMessage keeps only the wording.
import { buildInfo } from "./build-info";
import { errorGroups, upstreamRows } from "./error-details";
import { messageTemplate, type StackFrame } from "./error-report";

const HOUR = 3_600_000;
export const SERVER_ERRORS = { defaultHours: 24, maxHours: 336, limit: 100 } as const;

// Whole hours from 1 to 336; null: not valid.
export function hoursParam(raw: string | null): number | null {
  if (raw === null) return SERVER_ERRORS.defaultHours;
  const hours = /^[1-9]\d{0,2}$/.test(raw) ? Number(raw) : 0;
  return hours >= 1 && hours <= SERVER_ERRORS.maxHours ? hours : null;
}

// The fixed addresses of public services. Any other host may be somebody's
// own server (a calendar, Git or mail server, a linked page) and is left out.
const PUBLIC_HOSTS = new Set([
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "api.mistral.ai",
  "api.github.com",
  "gitlab.com",
  "api.notion.com",
  "api.openverse.org",
  "api.pexels.com",
  "pixabay.com",
  "api.giphy.com",
  "tenor.googleapis.com",
  "api.telegram.org",
  "doi.org",
]);

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The wording of a message: the public report's template (quoted values,
// addresses, absolute paths, numbers), and what that may leave standing.
export function exportMessage(message: string, host = ""): string {
  let out = message;
  if (host) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}.-])${escaped(host)}(?![\\p{L}\\p{N}-])`, "giu"), "[host]");
  // V8 quotes the text that is no JSON as it is, with its own quotes inside.
  if (/JSON/.test(out)) out = out.replace(/"[^]*"/, '"…"');
  // A server's name without a dot: "getaddrinfo ENOTFOUND nas".
  out = out.replace(/\b(ENOTFOUND|EAI_AGAIN)\s+\S+/g, "$1 [host]");
  out = out.replace(/<[^<>]*>/g, "<…>");
  // An HTTP status says something and is no value.
  out = messageTemplate(out.replace(/\bHTTP ([1-5]\d\d)\b/g, "HTTP$1")).replace(/\bHTTP([1-5]\d\d)\b/g, "HTTP $1");
  // A quote left open (the message was cut).
  out = out.replace(/[„“‘«`][^“”’»`]*$/, '"…"');
  // Relative paths, then file and server names ("t.map is not a function"
  // is code and stays).
  out = out.replace(/[^\s"'()<>[\]]*\/[^\s"'()<>]*/g, (part) => (/[\p{L}\p{N}]/u.test(part) ? "[path]" : part));
  return out.replace(/(?<![\p{L}\p{N}_.$-])[\p{L}\p{N}_$-]+(?:\.[\p{L}\p{N}_$-]+)*\.[\p{L}\p{N}_$-]{2,}(?![\p{L}\p{N}_$-])(?! is (?:not (?:a (?:function|constructor)|iterable)|undefined))/gu, "[name]");
}

// Route patterns keep plain lower-case words (lib/metrics.ts routeKey).
// Where a folder's or link's own name stands in the address, such a word
// can be that name.
export const exportRoute = (route: string) =>
  route
    .replace(/^([A-Z]+ \/api\/webdav)\/.*$/, "$1")
    .replace(/^([A-Z]+ \/api\/(?:share|forms|tickets|collect|public-templates|git|print|inbound-mail|workflow-hooks))\/[^/\s]+(?:\/:id)?/, "$1/:id");

// "HTTP 503" (an answer without an exception) or a class name; an error may
// set any text as its name.
const exportName = (name: string) => (/^(?:HTTP \d{3}|[A-Za-z_$][\w$]{0,79})$/.test(name) ? name : "Error");
// Files outside the project would name folders of the server.
const exportFrame = (f: StackFrame) => ({ file: /^(?:[\\/~]|\.\.|[A-Za-z]:[\\/])/.test(f.file) ? "[external]" : f.file, function: f.fn, line: f.line });
const iso = (ms: number) => new Date(ms).toISOString();

export type ServerErrors = Awaited<ReturnType<typeof serverErrors>>;
// What was seen in the last `hours`, newest first, at most 100 of each;
// `count` is within these hours (beyond 48 in whole hours), `first` and
// `last` overall.
export async function serverErrors(hours: number, now = Date.now()) {
  const windowMs = hours * HOUR;
  const { groups } = await errorGroups(now, windowMs, now - windowMs, SERVER_ERRORS.limit);
  const { items } = await upstreamRows(now, windowMs, now - windowMs, SERVER_ERRORS.limit);
  return {
    version: buildInfo().version || null,
    hours,
    errors: groups.map((g) => ({
      id: g.fingerprint,
      kind: g.kind,
      route: exportRoute(g.route),
      command: g.action || null,
      name: exportName(g.name),
      message: exportMessage(g.message),
      status: g.status,
      count: g.inRange,
      first: iso(g.firstSeen),
      last: iso(g.lastSeen),
      frames: g.frames.map(exportFrame),
    })),
    upstream: items.map((u) => ({
      place: `${exportRoute(u.route)}${u.action ? ` · ${u.action}` : ""}`,
      service: u.service,
      host: PUBLIC_HOSTS.has(u.host) ? u.host : null,
      status: u.status,
      message: exportMessage(u.message, u.host),
      count: u.inRange,
      first: iso(u.firstSeen),
      last: iso(u.lastSeen),
    })),
  };
}
