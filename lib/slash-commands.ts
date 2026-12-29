// The "/" block menu: filtering ("/h2", "/todo" or "/tab" find their block by
// name, short alias or description; the best match comes first so Enter picks
// it) and the sections of the menu.
export type SlashGroup =
  | "common"
  | "ai"
  | "text"
  | "lists"
  | "blocks"
  | "media"
  | "math"
  | "database"
  | "extensions"
  | "advanced";
// The order of the sections when nothing is typed.
// "extensions": block types of the workspace's block extensions (lib/plugins.ts).
export const SLASH_GROUPS: SlashGroup[] = ["ai", "text", "lists", "blocks", "media", "math", "database", "extensions", "advanced"];

// Without a query the ones used most come first, in this order (they do not
// appear a second time in their own group).
export const SLASH_COMMON = ["text", "h1", "h2", "h3", "bullets", "numbered", "todo", "table", "file", "subpage", "database"];

export type SlashCommand = {
  // Stable identifier ("h2", "callout-tip" …).
  id?: string;
  name: string;
  description: string;
  keywords: string[];
  group?: SlashGroup;
  // A second level: choosing the entry shows these instead of inserting
  // (the callout kinds). They are also found directly when typing.
  children?: SlashCommand[];
};

export type SlashSection<T extends SlashCommand> = { group: SlashGroup; items: T[] };

// Hangul is searched letter by letter: while "제목" is typed, its second
// syllable's first letter stands for a moment at the end of the first
// ("젬"), and a single letter is a character of its own ("ㅈ"). Final
// letters become the initial ones they turn into (#1919).
const FINALS = "ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".normalize("NFKD").split(" ");
const hangulLetters = (value: string) =>
  value.replace(/[ㄱ-ㅣ]/g, (letter) => letter.normalize("NFKD")).replace(/[\u11a8-\u11c2]/g, (final) => FINALS[final.charCodeAt(0) - 0x11a8]);

const normalize = (value: string) => hangulLetters(foldLatin(value));
const foldLatin = (value: string) =>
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
export function flattenCommands<T extends SlashCommand>(commands: T[]): T[] {
  return commands.flatMap((command) => [command, ...((command.children as T[] | undefined) || [])]);
}

// The sections of the menu. Without a query: the common blocks first, then
// the others, every group in its order. With a query: the matches (second-level
// entries included, so "/tip" finds the tip callout right away) grouped, the
// groups ordered by their best match, so the first entry is the best one.
export function slashSections<T extends SlashCommand>(
  commands: T[],
  query: string,
): SlashSection<T>[] {
  if (!query.trim()) {
    const sections: SlashSection<T>[] = [];
    const common = SLASH_COMMON.map((id) => commands.find((command) => command.id === id)).filter((command): command is T => !!command);
    if (common.length) sections.push({ group: "common", items: common });
    for (const group of SLASH_GROUPS) {
      const items = commands.filter((command) => (command.group || "advanced") === group && !common.includes(command));
      if (items.length) sections.push({ group, items });
    }
    return sections;
  }
  const ranked = rankCommands(flattenCommands(commands), query);
  const sections: SlashSection<T>[] = [];
  for (const command of ranked) {
    const group = command.group || "advanced";
    const section = sections.find((s) => s.group === group);
    if (section) section.items.push(command);
    else sections.push({ group, items: [command] });
  }
  return sections;
}

// "/Seite" (#444): a new sub-page of this page (of a record: below the
// record), linked where the cursor is. Found by these words as well; it
// comes before "Seitenumbruch", whose words start the same.
export const SUB_PAGE_KEYWORDS = ["page", "seite", "newpage", "neueseite", "neue seite", "subpage", "unterseite", "sub-page", "new page", "nouvellepage", "sous-page", "子页面", "新页面", "страница", "подстраница", "하위 페이지", "새 페이지"];
