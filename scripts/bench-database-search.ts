// Times the search of a large database (#1170): a generated database of
// ROWS records (default 65,000) with text, number, select, date, person and
// formula properties; then the view's search (modules/api/row-window.ts windowRows,
// the first window with the footer, as the table asks for it) and the
// global search (modules/search/search-index.ts searchWorkspace) for a name, an order
// number and a short text. On SQLite by default; with DATABASE_URL on
// PostgreSQL (a schema of its own, tests/helpers/postgres-backend.ts).
//
//   node --import tsx --import ./tests/helpers/cleanup.mjs scripts/bench-database-search.ts [rows]
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-bench-search-"));
const ROWS = Number(process.argv[2] || 65_000);
const { id, run, transaction } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { windowRows } = await import("../modules/api/row-window");
const { searchWorkspace, drainSearchIndex } = await import("../modules/search/search-index");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana: Identity = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(ana.id, "Bench");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const pid = z.object({ id: z.string() }).parse(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Aufträge", kind: "database" })).id;
const fields = [
  { id: "title", name: "Kunde", type: "text" },
  { id: "order", name: "Auftragsnummer", type: "text" },
  { id: "city", name: "Ort", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Bezahlt", "Versandt", "Storniert"] },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "date", name: "Datum", type: "date" },
  { id: "owner", name: "Zuständig", type: "person" },
  { id: "gross", name: "Brutto", type: "formula", formula: "Betrag * 1.19" },
] satisfies Field[];
const views = [{ id: "all", name: "Alle", type: "table", filters: [], sorts: [] }] satisfies View[];
await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pid);
const names = ["Müller", "Schmidt", "Schneider", "Fischer", "Weber", "Meyer", "Wagner", "Becker", "Schulz", "Hoffmann", "Koch", "Richter", "Klein", "Wolf", "Schröder"];
const first = ["Anna", "Ben", "Clara", "David", "Eva", "Felix", "Greta", "Hannes", "Ida", "Jonas"];
const cities = ["Berlin", "Hamburg", "München", "Köln", "Leipzig", "Dresden", "Bremen"];
let seed = 1170;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
let t = performance.now();
for (let start = 0; start < ROWS; start += 5000)
  await transaction(async () => {
    for (let i = start; i < Math.min(ROWS, start + 5000); i++)
      await run(
        "INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)",
        id(),
        pid,
        JSON.stringify({
          title: `${pick(first)} ${pick(names)}${i % 997 === 0 ? " Zebrafink" : ""}`,
          order: `A-${String(100000 + i)}`,
          city: pick(cities),
          status: pick(["Offen", "Bezahlt", "Versandt", "Storniert"]),
          amount: Math.round(rand() * 100000) / 100,
          date: `2026-${String(1 + Math.floor(rand() * 12)).padStart(2, "0")}-${String(1 + Math.floor(rand() * 28)).padStart(2, "0")}`,
          owner: rand() < 0.5 ? ana.id : "",
        }),
        i,
        ana.id,
      );
  });
console.log(`${ROWS} records written in ${Math.round(performance.now() - t)} ms`);

// `fn` answers how many records it found.
async function time(label: string, fn: () => Promise<number>, times = 3) {
  const ms: number[] = [];
  let total = 0;
  for (let i = 0; i < times; i++) {
    const s = performance.now();
    total = await fn();
    ms.push(performance.now() - s);
  }
  console.log(`${label.padEnd(44)} ${ms.map((m) => `${Math.round(m)}`.padStart(6)).join(" ")} ms   (${total} found)`);
}
const order = `A-${100000 + Math.floor(ROWS * 0.9)}`;
const { syncCellSearch } = await import("../modules/databases/cell-search");
t = performance.now();
await syncCellSearch(pid);
console.log(`cell index built in ${Math.round(performance.now() - t)} ms`);
await time("view: no search (first window)", async () => (await windowRows(ana, pid, { view: "all", offset: 0, limit: 200 })).total);
for (const q of ["Zebrafink", "Müller", order, "Ber", "kö", "x"]) await time(`view: "${q}"`, async () => (await windowRows(ana, pid, { view: "all", query: q, offset: 0, limit: 200 })).total);
t = performance.now();
await drainSearchIndex();
console.log(`global index built in ${Math.round(performance.now() - t)} ms`);
// Several words (#1608): next to each other, in another order, frequent ones, an exact phrase.
for (const q of ["Zebrafink", "Müller", order, "Anna Müller", "Müller Anna", "Offen Berlin Müller", '"Anna Müller"']) await time(`global: "${q}"`, async () => (await searchWorkspace(ana, wid, q)).length);
process.exit(0);
