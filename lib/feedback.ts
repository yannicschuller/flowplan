// "Feedback" (#846): where people report a bug, suggest an idea or ask in
// Discord – the help menu (the "?" at the bottom of the sidebar), the
// phone's "Mehr" sheet and the command palette.
//
// The instance setting "Feedback geht an" (lib/instance-settings.ts
// `feedback`, resolved per person by lib/feedback-target.ts) decides what
// the entries do:
// - "github" (default): the project's issue forms on GitHub
//   (.github/ISSUE_TEMPLATE/bug_report.yml, feature_request.yml) and the
//   Discord invitation, in a new tab;
// - "form": a form of this instance (/forms/<token>), prefilled with the
//   same diagnostic fields where the form has matching properties
//   (formPrefill below);
// - "off": no entries (Settings → Über Flowplan keeps the project's links).
//
// What goes into a link is diagnostic only: the version, the browser, the
// operating system and the kind of page – never a title, an id, an
// address of the instance, a name or an e-mail address.
//
// No server-only imports: the menu builds the links in the page.
import { DISCORD_URL } from "./about";
import { ISSUE_REPOSITORY } from "./error-report";

export const FEEDBACK_TARGETS = ["github", "form", "off"] as const;
export type FeedbackTarget = (typeof FEEDBACK_TARGETS)[number];
export type FeedbackKind = "bug" | "idea";

// What each person's boot data says (lib/feedback-target.ts feedbackFor):
// with a form, its token – null when this person may not fill it in.
export type FeedbackView = { target: "github" } | { target: "off" } | { target: "form"; token: string | null };

// The diagnostic fields of one report.
export type FeedbackContext = {
  // "0.12.6"; "" when not known.
  version: string;
  // "beta" | "release" | ""
  channel?: string;
  // The build's commit (7 characters are used).
  commit?: string;
  // "Firefox 140"; inside the apps "Flowplan app 1.1.7" or "Flowplan desktop 1.3.14".
  browser: string;
  // "Windows", "iOS 27.0.1"
  os: string;
  // feedbackArea(): "document", "database (board view)" …
  area: string;
};

export const FEEDBACK_FIELD_MAX = 80;
// GitHub accepts far longer addresses; this keeps every link short enough
// for every browser and mail client it might be pasted into.
export const FEEDBACK_URL_MAX = 2000;

export const ISSUE_NEW_URL = `https://github.com/${ISSUE_REPOSITORY}/issues/new`;
export { DISCORD_URL };

// One diagnostic value as it may leave the page: letters, digits, spaces
// and . _ + - ( ) , only; words that look like an address (an e-mail, a
// URL, a host name like "intranet.example.org") are dropped; at most
// `max` characters, cut at a word.
export function cleanDiagnostic(value: unknown, max = FEEDBACK_FIELD_MAX): string {
  const words = (typeof value === "string" ? value : "")
    .replace(/[^\p{L}\p{N} ._+\-(),@:/]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !/[@:/]/.test(word))
    .filter((word) => !/\p{L}[\p{L}\p{N}-]*\.\p{L}{2,}/u.test(word));
  let text = "";
  for (const word of words) {
    const next = text ? `${text} ${word}` : word;
    if (next.length > max) break;
    text = next;
  }
  return text;
}

const cleanVersion = (value: unknown) => (typeof value === "string" && /^[0-9A-Za-z.+-]{1,40}$/.test(value) ? value : "");
const cleanCommit = (value: unknown) => (typeof value === "string" && /^[0-9a-f]{7,40}$/.test(value) ? value.slice(0, 7) : "");
const cleanChannel = (value: unknown) => (value === "beta" || value === "release" ? value : "");

/* ---------- The kind of page ---------- */

// The screens of the app (components/workspace-app.tsx) by their English name.
const SCREEN_AREAS: Record<string, string> = {
  home: "home page",
  trash: "trash",
  inbox: "inbox",
  tasks: "my tasks",
  graph: "graph",
  media: "media",
  settings: "settings",
  tags: "tags",
  collection: "collection",
  library: "library",
  study: "flashcards",
  subspace: "sub-space overview",
};
const PAGE_KINDS = ["document", "database", "whiteboard", "journal", "dashboard", "notebook", "workflow", "folder"];
const VIEW_TYPES = ["table", "board", "calendar", "gallery", "list", "timeline", "form", "chart", "feed", "sprint", "study", "checklist", "flowlet"];

// What kind of place the report comes from – a fixed word, never the
// page's title or id: "document", "database (board view)", "database
// record", "whiteboard", "settings" …; "other" for anything unknown.
export function feedbackArea(where: { screen?: string; pageKind?: string; viewType?: string; record?: boolean }): string {
  if (where.screen && where.screen !== "page") return SCREEN_AREAS[where.screen] ?? "other";
  const kind = where.pageKind && PAGE_KINDS.includes(where.pageKind) ? where.pageKind : "";
  if (!kind) return where.screen === "page" ? "page" : "other";
  if (kind !== "database") return kind;
  if (where.record) return "database record";
  return where.viewType && VIEW_TYPES.includes(where.viewType) ? `database (${where.viewType} view)` : "database";
}

/* ---------- GitHub ---------- */

// "Flowplan 0.12.6 (release, build 28c0c38)"
export function versionLine(c: Pick<FeedbackContext, "version" | "channel" | "commit">): string {
  const details = [cleanChannel(c.channel), cleanCommit(c.commit) ? `build ${cleanCommit(c.commit)}` : ""].filter(Boolean);
  return `Flowplan ${cleanVersion(c.version) || "(version unknown)"}${details.length ? ` (${details.join(", ")})` : ""}`;
}

// The bug form's "Installation details" (its field `diagnostics`), in the
// shape of "Für Bug-Report kopieren" (lib/diagnostics-text.ts).
export function bugDiagnostics(c: FeedbackContext): string {
  const client = [cleanDiagnostic(c.browser), cleanDiagnostic(c.os)].filter(Boolean).join(", ") || "unknown";
  const area = cleanDiagnostic(c.area);
  return `${versionLine(c)} · Frontend: ${client}${area ? ` · Page: ${area}` : ""}`;
}

const issueAddress = (fields: Record<string, string>) => {
  const url = `${ISSUE_NEW_URL}?${new URLSearchParams(fields).toString()}`;
  // Never longer than the limit: without the prefilled fields then.
  return url.length <= FEEDBACK_URL_MAX ? url : `${ISSUE_NEW_URL}?${new URLSearchParams({ template: fields.template }).toString()}`;
};

// "Fehler melden": GitHub's bug form with the installation details.
export const bugReportUrl = (c: FeedbackContext) => issueAddress({ template: "bug_report.yml", diagnostics: bugDiagnostics(c) });

// "Idee vorschlagen": GitHub's feature request form with the version.
export const ideaUrl = (c: Pick<FeedbackContext, "version" | "channel" | "commit">) => issueAddress({ template: "feature_request.yml", context: versionLine(c) });

/* ---------- A form of this instance ---------- */

// The form's address with the diagnostic fields as parameters
// (/forms/<token>?feedback=bug&version=…). Read by app/forms/[token] with
// formPrefill.
export function feedbackFormUrl(token: string, kind: FeedbackKind, c: FeedbackContext): string {
  const params = new URLSearchParams({ feedback: kind });
  const version = cleanVersion(c.version);
  if (version) params.set("version", version);
  for (const key of ["browser", "os", "area"] as const) {
    const value = cleanDiagnostic(c[key]);
    if (value) params.set(key, value);
  }
  return `/forms/${encodeURIComponent(token)}?${params.toString()}`;
}

// Property names (lower case) each diagnostic field fills.
const PREFILL_NAMES: Record<"version" | "browser" | "os" | "area" | "type", string[]> = {
  version: ["version", "flowplan version", "flowplan-version"],
  browser: ["browser"],
  os: ["betriebssystem", "os", "operating system", "system"],
  area: ["bereich", "area", "seite", "page"],
  type: ["art", "type", "typ", "kategorie", "category"],
};
// Options of a select property "Art"/"Type" that mean a bug or an idea.
const KIND_OPTIONS: Record<FeedbackKind, string[]> = {
  bug: ["fehler", "bug", "fehlerbericht", "bug report", "problem"],
  idea: ["idee", "idea", "vorschlag", "suggestion", "feature request", "feature", "wunsch"],
};
const norm = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");

type PrefillField = { id: string; name: string; type: string; options?: string[] };
type Params = { get(name: string): string | null } | Record<string, string | string[] | undefined>;
const param = (params: Params, name: string): string => {
  const value = typeof (params as { get?: unknown }).get === "function" ? (params as { get(name: string): string | null }).get(name) : (params as Record<string, string | string[] | undefined>)[name];
  return typeof value === "string" ? value : "";
};

// The answers a feedback link fills in: only with "feedback=bug|idea",
// only text and select properties among the form's questions, matched by
// their name (Version, Browser, Betriebssystem/OS, Bereich/Area,
// Art/Type). A select takes a value only when it is one of its options
// (Art/Type: an option meaning "Fehler"/"Bug" or "Idee"/"Idea"); a text
// property takes the cleaned value, at most FEEDBACK_FIELD_MAX characters.
// `kindText`: what a text property "Art"/"Type" gets, in the reader's
// language. Everything else stays empty – the person sees and changes
// what is filled in before sending.
export function formPrefill(fields: readonly PrefillField[], params: Params, kindText: Record<FeedbackKind, string>): Record<string, string> {
  const kind = param(params, "feedback");
  if (kind !== "bug" && kind !== "idea") return {};
  const values: Record<"version" | "browser" | "os" | "area", string> = {
    version: cleanVersion(param(params, "version")),
    browser: cleanDiagnostic(param(params, "browser")),
    os: cleanDiagnostic(param(params, "os")),
    area: cleanDiagnostic(param(params, "area")),
  };
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  for (const key of ["type", "version", "browser", "os", "area"] as const) {
    const field = fields.find((f) => !taken.has(f.id) && (f.type === "text" || f.type === "select") && PREFILL_NAMES[key].includes(norm(f.name)));
    if (!field) continue;
    if (field.type === "select") {
      const options = field.options ?? [];
      const wanted = key === "type" ? KIND_OPTIONS[kind] : values[key] ? [norm(values[key])] : [];
      const option = options.find((o) => wanted.includes(norm(o)));
      if (!option) continue;
      out[field.id] = option;
    } else {
      const value = key === "type" ? cleanDiagnostic(kindText[kind]) : values[key];
      if (!value) continue;
      out[field.id] = value;
    }
    taken.add(field.id);
  }
  return out;
}
