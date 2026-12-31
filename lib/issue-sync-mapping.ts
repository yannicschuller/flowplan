// The mapping of the issue sync (lib/issue-sync.ts), client-safe: which
// property types fit which issue field, the type a missing property is
// created with (#1184), and the suggested status mapping – which status
// means a closed issue and which label marks the statuses in between.
import { isDoneWord, plainName } from "./database-settings-schema";
import type { Field, FieldType } from "./types";

export const ISSUE_FIELDS = ["title", "body", "status", "labels", "assignee", "milestone", "number", "url", "repository"] as const;
export type IssueField = (typeof ISSUE_FIELDS)[number];

// The property types the sync reads and writes per issue field.
export const ISSUE_FIELD_TYPES: Record<IssueField, readonly FieldType[]> = {
  title: ["text", "url", "email", "phone"],
  body: ["text"],
  status: ["select"],
  labels: ["multiselect"],
  assignee: ["person"],
  milestone: ["date"],
  number: ["number", "text"],
  url: ["url", "text"],
  repository: ["select"],
};
// The type of a property created for a field without one.
export const CREATE_TYPE: Record<IssueField, FieldType> = {
  title: "text",
  body: "text",
  status: "select",
  labels: "multiselect",
  assignee: "person",
  milestone: "date",
  number: "number",
  url: "url",
  repository: "select",
};

export type StatusEntry = { value: string; state: "open" | "closed"; label: string };

// The mapping of a database (issueSyncConfigSchema in lib/issue-sync.ts):
// per issue field the id of the property, "" for none.
export type IssueMapping = {
  direction: "both" | "pull" | "push";
  title: string;
  body: string;
  status: { field: string; map: StatusEntry[] } | null;
  labels: string;
  assignee: string;
  milestone: string;
  number: string;
  url: string;
  repository: string;
  comments: { pull: boolean; push: boolean };
  importExisting: boolean;
};
// The property an issue field is mapped to ("" when none).
export const mappedProperty = (mapping: IssueMapping, key: IssueField) => (key === "status" ? mapping.status?.field || "" : mapping[key]);

// A new mapping: the title, the record's document and the first property
// of each fitting type; the status mapping is suggested (completeStatusMap).
export function suggestedMapping(fields: readonly Field[]): IssueMapping {
  const of = (type: FieldType) => fields.find((f) => f.type === type)?.id || "";
  const status = of("select");
  return {
    direction: "both",
    title: fields[0]?.id || "",
    body: "@document",
    status: status ? { field: status, map: [] } : null,
    labels: of("multiselect"),
    assignee: of("person"),
    milestone: "",
    number: "",
    url: "",
    repository: "",
    comments: { pull: true, push: false },
    importExisting: false,
  };
}
// A mapping not saved yet, for the properties the database has now: what
// was chosen stays while its property exists and still fits; what is not
// mapped gets the suggestion, unless that property is used already (each
// can be mapped once).
export function currentMapping(mapping: IssueMapping, fields: readonly Field[]): IssueMapping {
  const suggested = suggestedMapping(fields);
  const fits = (key: IssueField, id: string) => (key === "body" && id === "@document") || fields.some((f) => f.id === id && ISSUE_FIELD_TYPES[key].includes(f.type));
  const kept = ISSUE_FIELDS.filter((key) => fits(key, mappedProperty(mapping, key)));
  const used = new Set(kept.map((key) => mappedProperty(mapping, key)));
  const next = { ...mapping };
  for (const key of ISSUE_FIELDS) {
    if (kept.includes(key)) continue;
    const free = !used.has(mappedProperty(suggested, key));
    if (key === "status") next.status = free ? suggested.status : null;
    else next[key] = free ? suggested[key] : "";
    used.add(mappedProperty(next, key));
  }
  return next;
}

// Statuses that close an issue beyond "done": given up, rejected, duplicates.
const CLOSED_WORDS = /^(abgebrochen|abgelehnt|verworfen|storniert|cancell?ed|rejected|wont ?fix|won'?t fix|invalid|ungultig|duplikat|duplicate|obsolet|obsolete|archiviert|archived)$/;
export const isClosedStatus = (option: string) => isDoneWord(option) || CLOSED_WORDS.test(plainName(option));

// Status names and the labels repositories commonly use for them.
const STATUS_LABELS: { names: RegExp; labels: string[]; closed?: true }[] = [
  {
    names: /^(in arbeit|in bearbeitung|in umsetzung|in entwicklung|laufend|in progress|doing|wip|work in progress|in development|started|en cours|in corso|en progreso)$/,
    labels: ["in progress", "in-progress", "status: in progress", "wip", "doing", "work in progress"],
  },
  {
    names: /^(in review|review|in prufung|prufung|zur prufung|code review|needs review|testing|im test|in test|qa)$/,
    labels: ["review", "needs review", "in review", "status: review", "needs-review", "code review"],
  },
  { names: /^(blockiert|blocked|wartet|warten|waiting|on hold|pausiert|paused)$/, labels: ["blocked", "on hold", "waiting", "status: blocked"] },
  { names: /^(abgebrochen|abgelehnt|verworfen|cancell?ed|rejected|wont ?fix|won'?t fix)$/, labels: ["wontfix", "won't fix", "cancelled", "canceled", "rejected"], closed: true },
  { names: /^(duplikat|duplicate)$/, labels: ["duplicate"], closed: true },
  { names: /^(ungultig|invalid)$/, labels: ["invalid"], closed: true },
];

// The repository's label for a status name: the same name, or a usual
// label for it (case and accents aside); "" when the repository has none.
export function labelFor(option: string, repoLabels: readonly string[]) {
  const byName = new Map(repoLabels.map((l) => [plainName(l), l]));
  const name = plainName(option);
  if (byName.has(name)) return byName.get(name)!;
  for (const entry of STATUS_LABELS) if (entry.names.test(name)) for (const label of entry.labels) if (byName.has(label)) return byName.get(label)!;
  return "";
}

// The suggested mapping of a status property: a status in the database's
// "done" values (its own groups, Statusregeln und Erledigt) or named like
// done, closed or cancelled closes the issue; every other one keeps it
// open. The first open and the first closed status need no label; the
// others in between get the repository's matching label, if it has one.
export function suggestStatusMap(field: Pick<Field, "id" | "options">, repoLabels: readonly string[] = [], done?: { field: string; values: string[] } | null): StatusEntry[] {
  const options = field.options || [];
  const closed = done && done.field === field.id ? new Set(done.values) : new Set(options.filter(isClosedStatus));
  const plain = new Set<"open" | "closed">();
  return options.map((value) => {
    const state = closed.has(value) ? "closed" : "open";
    if (!plain.has(state)) {
      plain.add(state);
      // A status named like a label of its own still gets it ("bug").
      return { value, state, label: "" };
    }
    return { value, state, label: labelFor(value, repoLabels) };
  });
}
// The stored entries, completed with suggestions for statuses without one
// (a new mapping, or options added since it was saved).
export function completeStatusMap(field: Pick<Field, "id" | "options">, saved: readonly StatusEntry[], repoLabels: readonly string[] = [], done?: { field: string; values: string[] } | null): StatusEntry[] {
  const suggested = suggestStatusMap(field, repoLabels, done);
  return (field.options || []).map((value, index) => saved.find((m) => m.value === value) || suggested[index]);
}

// A new status property for the sync: open and closed, with the
// repository's status-like labels between (open) and after (closed) them.
export function newStatusOptions(repoLabels: readonly string[], names: { open: string; closed: string }) {
  const used = new Set<string>();
  const like = (closed: boolean) =>
    STATUS_LABELS.filter((entry) => !!entry.closed === closed)
      .flatMap((entry) => entry.labels)
      .flatMap((wanted) => repoLabels.filter((l) => plainName(l) === wanted))
      .filter((l) => !used.has(plainName(l)) && !!used.add(plainName(l)));
  const openish = like(false);
  const closedish = like(true);
  const taken = new Set([plainName(names.open), plainName(names.closed)]);
  const own = (list: string[]) => list.filter((l) => !taken.has(plainName(l))).map((l) => l.slice(0, 100));
  const map: StatusEntry[] = [
    { value: names.open, state: "open", label: "" },
    ...own(openish).map((l) => ({ value: l, state: "open" as const, label: l })),
    { value: names.closed, state: "closed", label: "" },
    ...own(closedish).map((l) => ({ value: l, state: "closed" as const, label: l })),
  ];
  return { options: map.map((m) => m.value), map };
}
