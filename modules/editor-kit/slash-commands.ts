// The "/" block menu: filtering ("/h2", "/todo" or "/tab" find their block by
// name, short alias or description; the best match comes first so Enter picks
// it), the sections of the menu and the recently used blocks.
export type SlashGroup =
  | "recent"
  | "ai"
  | "basic"
  | "media"
  | "database"
  | "advanced"
  | "layout"
  | "inline"
  | "extensions"
  // Only for a typed query: one flat list of every match.
  | "filtered";
// The order of the sections when nothing is typed (Notion's: basic blocks, media, database, advanced, layout, inline).
// "extensions": block types of the workspace's block extensions (modules/marketplace/plugins.ts).
export const SLASH_GROUPS: SlashGroup[] = ["ai", "basic", "media", "database", "advanced", "layout", "inline", "extensions"];

// The order inside a group, as Notion lists its blocks; blocks not named here
// follow in the order the editor registers them.
const SLASH_ORDER = [
  "text", "h1", "h2", "h3", "h4", "bullets", "numbered", "todo", "toggle", "subpage", "callout", "quote", "table", "divider", "page-link-card",
  "file", "media-library", "embed", "code", "draw", "clip", "voice", "whiteboard", "meet", "scan",
  "query", "task-query", "linked-database", "metric", "dashboard",
  "toc", "math", "mermaid", "flow", "drawio", "plot", "synced", "synced-insert", "workflow-button", "sub-pages", "recent-pages", "citation", "bibliography", "footnote", "page-embed", "page-break", "cloze", "spoiler",
  "columns", "tabs",
  "mention", "status", "fraction", "inline-math",
];
const orderOf = (command: { id?: string }) => {
  const index = command.id ? SLASH_ORDER.indexOf(command.id) : -1;
  return index < 0 ? SLASH_ORDER.length : index;
};

export type SlashCommand = {
  // Stable identifier, remembered as recently used ("h2", "callout-tip" …).
  id?: string;
  name: string;
  description: string;
  keywords: string[];
  group?: SlashGroup;
  // The markdown that makes the same block while typing ("#", "-", "1."),
  // shown grey at the right of its row.
  shortcut?: string;
  // Listed only while filtering (the callout kinds: "/tip" finds the tip
  // callout, the plain menu shows one Callout).
  searchOnly?: boolean;
  // A second level: choosing the entry shows these instead of inserting
  // (the callout kinds). They are also found directly when typing.
  children?: SlashCommand[];
};

export type SlashSection<T extends SlashCommand> = { group: SlashGroup; items: T[] };

const normalize = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, "");

function score(command: SlashCommand, query: string) {
  const name = normalize(command.name),
    words = command.name.split(/[\s-]+/).map(normalize),
    keywords = command.keywords.map(normalize),
    description = normalize(command.description);
  // The name itself, in the person's language, before anyone's alias: "/Zitat"
  // is the quote, not the citation that is also found by that word (#1587).
  if (name === query) return 0;
  if (keywords.includes(query)) return 1;
  if (name.startsWith(query)) return 2;
  if (keywords.some((k) => k.startsWith(query))) return 3;
  if (words.some((w) => w.startsWith(query))) return 4;
  if (name.includes(query) || keywords.some((k) => k.includes(query)))
    return 5;
  if (description.includes(query)) return 6;
  return -1;
}

export function rankCommands<T extends SlashCommand>(
  commands: T[],
  query: string,
): T[] {
  const q = normalize(query);
  if (!q) return commands;
  return commands
    .map((command, index) => ({ command, index, rank: score(command, q) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.command);
}

// Every command and every second-level entry, in menu order.
export function flattenCommands<T extends Omit<SlashCommand, "children">>(commands: (T & { children?: T[] })[]): T[] {
  return commands.flatMap((command) => [command, ...(command.children || [])]);
}

// The sections of the menu. Without a query: the recently used blocks first,
// then every group in its order. With a query: one flat "filtered" list of
// the matches (second-level entries included, so "/tip" finds the tip callout
// right away), the best match first. Matches of the name come before the
// others and hide them ("/head" finds the headings, not the table of contents,
// whose keyword is "headings").
export function slashSections<T extends Omit<SlashCommand, "children">>(
  commands: (T & { children?: T[] })[],
  query: string,
  recents: string[] = [],
): SlashSection<T>[] {
  if (!query.trim()) {
    const sections: SlashSection<T>[] = [];
    const all = flattenCommands(commands);
    const recent = recents
      .map((id) => all.find((command) => command.id === id))
      .filter((command): command is T => !!command)
      .slice(0, MAX_RECENTS);
    if (recent.length) sections.push({ group: "recent", items: recent });
    for (const group of SLASH_GROUPS) {
      const items = commands
        .filter((command) => (command.group || "advanced") === group && !command.searchOnly)
        .map((command, index) => ({ command, index }))
        .sort((a, b) => orderOf(a.command) - orderOf(b.command) || a.index - b.index)
        .map((entry) => entry.command);
      if (items.length) sections.push({ group, items });
    }
    return sections;
  }
  const all = flattenCommands(commands);
  const q = normalize(query);
  const ranked = rankCommands(all, query);
  // The label first: matches that start the name (or are an alias of it) hide
  // the weaker ones; without those, matches of a name or keyword hide
  // matches of the description.
  const best = ranked.filter((command) => score(command, q) <= 2);
  const named = ranked.filter((command) => score(command, q) < 6);
  const items = best.length ? best : named.length ? named : ranked;
  return items.length ? [{ group: "filtered", items }] : [];
}

// Recently used blocks, kept in this browser.
export const MAX_RECENTS = 5;
const RECENTS_KEY = "flowplan.slash-recents";
export function readSlashRecents(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").slice(0, MAX_RECENTS) : [];
  } catch (error) {
    console.warn("Slash menu: recently used blocks unreadable.", error instanceof Error ? error.name : "unknown");
    return [];
  }
}
export function rememberSlashCommand(id: string, current = readSlashRecents()): string[] {
  const next = [id, ...current.filter((other) => other !== id)].slice(0, MAX_RECENTS);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch (error) {
    console.warn("Slash menu: recently used blocks not stored.", error instanceof Error ? error.name : "unknown");
  }
  return next;
}

// "/Seite" (#444): a new sub-page of this page (of a record: below the
// record), linked where the cursor is. Found by these words as well; it
// comes before "Seitenumbruch", whose words start the same.
export const SUB_PAGE_KEYWORDS = ["page", "seite", "newpage", "neueseite", "neue seite", "subpage", "unterseite", "sub-page", "new page", "nouvellepage", "sous-page", "子页面", "新页面", "страница", "подстраница"];
