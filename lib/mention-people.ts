// The people of the mention dialog (components/mention-picker.tsx) for a
// search: by name. In a task's line (#997) the person writing comes first –
// a task is most often one's own – else those with a word of the name that
// begins with what is searched.
export function mentionPeople<T extends { id: string; name: string }>(members: readonly T[], term: string, selfFirst?: string | null): T[] {
  const wanted = term.trim().toLowerCase();
  const found = members.filter((u) => !wanted || u.name.toLowerCase().includes(wanted));
  const byName = wanted ? [...found.filter((u) => namedBy(u.name, wanted)), ...found.filter((u) => !namedBy(u.name, wanted))] : found;
  return selfFirst ? [...byName.filter((u) => u.id === selfFirst), ...byName.filter((u) => u.id !== selfFirst)] : byName;
}

// Whether the search names this person: a word of the name begins with it
// ("ben" and "ben ö" Ben Özgür). Those come before the pages; a name that
// only contains it ("plan" in Kaplan) does not take the place of a page
// that is called so.
export function namedBy(name: string, term: string) {
  const wanted = term.trim().toLowerCase(),
    lower = name.toLowerCase();
  for (let at = lower.indexOf(wanted); wanted && at >= 0; at = lower.indexOf(wanted, at + 1))
    if (!at || !/[\p{L}\p{N}]/u.test([...lower.slice(0, at)].at(-1)!)) return true;
  return false;
}

// What stands in the dialog, from the top. An exact date ("morgen") and the
// journal's day come before all but the people of a task's line; then the
// people the search names, pages, records, and passages of pages last.
// `own`: in a record's text, its own properties (#2006) above all other hits
// but the people a task is given to.
export type MentionPart = "own" | "people" | "dates" | "day" | "pages" | "records" | "passages" | "files";
export function mentionOrder({ peopleFirst, named, dates, own }: { own?: boolean; peopleFirst: boolean; named: boolean; dates: "first" | "after-journal" | "after-pages" }): MentionPart[] {
  return [
    ...(peopleFirst ? (["people"] as const) : []),
    ...(own ? (["own"] as const) : []),
    ...(dates === "first" ? (["dates"] as const) : []),
    "day",
    ...(dates === "after-journal" ? (["dates"] as const) : []),
    ...(!peopleFirst && named ? (["people"] as const) : []),
    "pages",
    ...(dates === "after-pages" ? (["dates"] as const) : []),
    "records",
    ...(!peopleFirst && !named ? (["people"] as const) : []),
    "passages",
    "files",
  ];
}

// The properties of the record one writes in (#2006) for a search: by name,
// those that begin with it first. None for a bare "@": people and pages
// keep their place at the top.
export function ownProperties<T extends { name: string }>(fields: readonly T[], term: string, limit = 5): T[] {
  const wanted = term.trim().toLowerCase();
  if (!wanted) return [];
  const rank = (name: string) => (name.toLowerCase().startsWith(wanted) ? 0 : namedBy(name, wanted) ? 1 : 2);
  return fields
    .filter((f) => f.name.toLowerCase().includes(wanted))
    .sort((a, b) => rank(a.name) - rank(b.name))
    .slice(0, limit);
}
