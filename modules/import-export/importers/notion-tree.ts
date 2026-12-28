// The page tree of an export ZIP from its names (modules/import-export/zip-import.ts, and the
// import wizard's preview in modules/import-export/import-wizard.ts): a folder named like a
// page holds what is below that page.
//
// Notion writes "Title <32 hex digits>.html" for every page. Its folder was
// named the same, id included; since 2026 the folder is only "Title"
// (#1719): "DB Projets <id>.csv" with its records in "DB Projets/". Two
// pages of the same title beside each other then share one folder.
export const NOTION_ID = /\s+([0-9a-f]{32})$/i;
export const notionIdOf = (key: string) => NOTION_ID.exec(baseOf(key))?.[1].toLowerCase();

const baseOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);
export const folderOf = (key: string) => (key.includes("/") ? key.slice(0, key.lastIndexOf("/")) : ".");
const fold = (name: string) => name.normalize("NFC").trim();

// Which pages a folder may belong to, from the keys of all pages (paths
// without extension): the one of exactly that name, else those named like
// it before their id.
export function folderPages(keys: Iterable<string>) {
  const known = new Set(keys);
  const byName = new Map<string, string[]>();
  for (const key of known) {
    if (!NOTION_ID.test(baseOf(key))) continue;
    const name = `${folderOf(key)}\u0000${fold(baseOf(key).replace(NOTION_ID, ""))}`;
    byName.set(name, [...(byName.get(name) || []), key]);
  }
  return (folder: string): string[] => (known.has(folder) ? [folder] : byName.get(`${folderOf(folder)}\u0000${fold(baseOf(folder))}`) || []);
}

// The records' pages of a database matched to the rows of its CSV, by row
// index. `ids`: Notion's ids of the rows in the order of the database's
// HTML table, used where it lists the same rows as the CSV. Otherwise by
// title; of several with the same title the one whose properties say what
// the row says (filled and empty ones), then the next in order. What matches
// no row is returned.
export type RecordPage = { key: string; title: string; properties: () => Map<string, string> };
const plain = (text: string) =>
  text
    .normalize("NFC")
    .replace(/\((?:https?:\/\/[^\s()]+|[^\s()]+\.(?:md|html?))\)/gi, "")
    .replace(/[\s,@]+/g, " ")
    .trim()
    .toLowerCase();
export function matchRecordPages(header: string[], records: string[][], pages: RecordPage[], table: { id: string; title: string }[] = []) {
  const matched = new Map<number, string>();
  const left = new Set(pages);
  const title = (i: number) => plain(records[i][0] || "");
  if (table.length === records.length && table.every((row, i) => plain(row.title) === title(i))) {
    const byId = new Map(pages.map((page) => [notionIdOf(page.key), page]));
    table.forEach((row, i) => {
      const page = byId.get(row.id);
      if (!page || !left.delete(page)) return;
      matched.set(i, page.key);
    });
  }
  const rowsByTitle = new Map<string, number[]>();
  records.forEach((_, i) => {
    if (matched.has(i)) return;
    const same = rowsByTitle.get(title(i));
    if (same) same.push(i);
    else rowsByTitle.set(title(i), [i]);
  });
  const pagesByTitle = new Map<string, RecordPage[]>();
  for (const page of left) pagesByTitle.set(plain(page.title), [...(pagesByTitle.get(plain(page.title)) || []), page]);
  for (const [name, same] of pagesByTitle) {
    const rows = rowsByTitle.get(name);
    if (!rows) continue;
    const take = (page: RecordPage, row: number) => {
      matched.set(row, page.key);
      left.delete(page);
      rows.splice(rows.indexOf(row), 1);
    };
    // (Many records without a title of their own: in order.)
    const compare = same.length + rows.length > 2 && same.length * rows.length <= 10_000;
    for (const page of same) {
      if (!rows.length) break;
      let best = rows[0],
        most = -Infinity;
      if (compare) {
        const properties = page.properties();
        for (const row of rows) {
          let score = 0;
          for (let c = 1; c < header.length; c++) {
            const cell = plain(records[row][c] || ""),
              property = plain(properties.get(header[c]) || "");
            // Filled on one side only: against this row.
            if (!cell !== !property) score--;
            else if (cell && cell === property) score++;
          }
          if (score > most) [best, most] = [row, score];
        }
      }
      take(page, best);
    }
  }
  return { matched, unmatched: [...left].map((page) => page.key) };
}
