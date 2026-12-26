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
// index. The HTML table gives the page ids, but the view and _all.csv
// can sort rows of the same title differently. Match those by properties
// first, keeping the table order where the properties don't distinguish them.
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
  const rowsByTitle = new Map<string, number[]>();
  records.forEach((_, i) => {
    const same = rowsByTitle.get(title(i));
    if (same) same.push(i);
    else rowsByTitle.set(title(i), [i]);
  });
  const tableRow = new Map<RecordPage, number>();
  if (table.length === records.length && table.every((row, i) => plain(row.title) === title(i))) {
    const byId = new Map(pages.map((page) => [notionIdOf(page.key), page]));
    table.forEach((row, i) => {
      const page = byId.get(row.id);
      if (page && !tableRow.has(page)) tableRow.set(page, i);
    });
  }
  const pagesByTitle = new Map<string, RecordPage[]>();
  for (const page of left) {
    const index = tableRow.get(page);
    const name = index === undefined ? plain(page.title) : title(index);
    const same = pagesByTitle.get(name);
    if (same) same.push(page);
    else pagesByTitle.set(name, [page]);
  }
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
    const byProperties = (page: RecordPage) => {
      let best = rows[0],
        most = 0,
        tied = false;
      const properties = page.properties();
      for (const row of rows) {
        let score = 0;
        for (let c = 1; c < header.length; c++) {
          const cell = plain(records[row][c] || "");
          if (cell && cell === plain(properties.get(header[c]) || "")) score++;
        }
        if (score > most) [best, most, tied] = [row, score, false];
        else if (score === most) tied = true;
      }
      return { best, unique: most > 0 && !tied };
    };
    // A shared property (e.g. Status) must not take a later page's
    // unique match. Leave ties to the table ids below.
    if (compare && rows.length > 1) {
      for (const page of same) {
        if (!rows.length) break;
        if (!tableRow.has(page)) continue;
        const { best, unique } = byProperties(page);
        if (unique) take(page, best);
      }
    }
    for (const page of same) {
      const index = tableRow.get(page);
      if (left.has(page) && index !== undefined && !matched.has(index)) take(page, index);
    }
    for (const page of same) {
      if (!rows.length) break;
      if (left.has(page)) take(page, compare && !tableRow.has(page) ? byProperties(page).best : rows[0]);
    }
  }
  return { matched, unmatched: [...left].map((page) => page.key) };
}
