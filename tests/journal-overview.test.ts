// The journal's own page (#2015): the range of the heatmap, the days by year
// and month, the settings, and what each reader gets of the page properties
// chosen for the list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-overview-"));
const { one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, pageData } = await import("../lib/api");
const { rollJournal } = await import("../lib/journal");
const { journalSettings, inPinJournal } = await import("../lib/journal-extras");
const { MIN_WEEKS, firstOpen, groupDays, heatmapCells, heatmapPeriods, periodOf, shows } = await import("../lib/journal-overview");
const { shiftDate } = await import("../lib/journal-nav");

// ---- Pure ----

test("the heatmap starts at the first entry and grows to a year", () => {
  // 2026-12-31 is a Thursday.
  const today = "2026-12-31";
  const [fresh, ...older] = heatmapPeriods([today], today);
  assert.deepEqual(older, []);
  assert.deepEqual([fresh.from, fresh.to, fresh.start], [today, today, "2026-12-28"]);
  let cells = heatmapCells(fresh);
  assert.equal(cells.length, MIN_WEEKS * 7);
  assert.deepEqual(cells.slice(0, 5).map((c) => c.state), ["outside", "outside", "outside", "in", "future"]);

  // Half a year: from the week of the first entry to this week.
  const [half, ...none] = heatmapPeriods(["2026-07-01", today], today);
  assert.deepEqual(none, []);
  cells = heatmapCells(half);
  assert.equal(cells[0].date, "2026-06-29");
  assert.equal(cells.at(-1)!.date, "2027-01-03");
  assert.equal(cells.filter((c) => c.state === "in").length, 184);

  // No entry at all, and one after today: no gap, no loop.
  assert.equal(heatmapPeriods([], today)[0].from, today);
  assert.equal(heatmapPeriods(["2027-02-01"], today)[0].from, today);
});

test("a journal older than a year has its earlier years, the first from its first entry", () => {
  const today = "2026-06-10";
  const periods = heatmapPeriods(["2026-06-10", "2023-05-17", "2025-01-02"], today);
  assert.deepEqual(periods.map((p) => p.key), ["recent", "2025", "2024", "2023"]);
  assert.equal(heatmapCells(periods[0]).length % 7, 0);
  assert.equal(heatmapCells(periods[0]).length, 53 * 7);
  assert.equal(periods[3].from, "2023-05-17");
  const year = heatmapCells(periods[2]);
  assert.equal(year.filter((c) => c.state === "in").length, 366);
  assert.ok(year.every((c) => (c.state === "in") === c.date.startsWith("2024")));
  // Every day from the first entry on lies in some period, without a gap.
  for (let day = "2023-05-17"; day <= today; day = shiftDate(day, 1)) assert.ok(periods.some((p) => day >= p.from && day <= p.to), day);
  assert.equal(periodOf(periods, "2024-02-29"), 2);
  assert.equal(periodOf(periods, "2026-06-01"), 0);
  assert.equal(periodOf(periods, "2020-01-01"), 0);
  assert.equal(periodOf(periods, undefined), 0);
});

test("days by year and month, newest or oldest first; the first months are unfolded", () => {
  const days = ["2025-12-31", "2026-01-01", "2024-02-29", "2026-01-15"].map((journal_date) => ({ journal_date }));
  const newest = groupDays(days, "newest");
  assert.deepEqual(newest.map((y) => [y.key, y.count, y.months.map((m) => m.key)]), [["2026", 2, ["2026-01"]], ["2025", 1, ["2025-12"]], ["2024", 1, ["2024-02"]]]);
  assert.deepEqual(newest[0].months[0].days.map((d) => d.journal_date), ["2026-01-15", "2026-01-01"]);
  const oldest = groupDays(days, "oldest");
  assert.deepEqual(oldest.map((y) => y.key), ["2024", "2025", "2026"]);
  assert.deepEqual(oldest[2].months[0].days.map((d) => d.journal_date), ["2026-01-01", "2026-01-15"]);
  assert.deepEqual([...firstOpen(newest, 3)], ["2026", "2026-01", "2025", "2025-12"]);
  assert.deepEqual([...firstOpen([])], []);
  // Ten years: only the first two months are rendered.
  const long = [];
  for (let day = "2016-12-31"; day <= "2026-12-30"; day = shiftDate(day, 1)) long.push({ journal_date: day });
  assert.deepEqual([...firstOpen(groupDays(long, "newest"))], ["2026", "2026-12", "2026-11"]);
});

// ---- Server ----

const person = async (name: string): Promise<Identity> => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const owner = await person("Olga"),
  editor = await person("Emil"),
  viewer = await person("Vera");
const wid = await createWorkspace(owner.id, "Tagebuch");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (b: Record<string, unknown>, who = owner) => (await command(who, { workspaceId: wid, ...b })) as { id: string } & Record<string, unknown>;
const journalId = (await act({ action: "page.create", spaceId: space, title: "Tagebuch", kind: "journal" })).id;
const journal = async () => (await one<Page>("SELECT * FROM pages WHERE id=?", journalId))!;
const roll = async (date: string) => {
  const dayId = (await rollJournal(owner, await journal(), date, date)).dayId;
  await run("UPDATE documents SET state=NULL,html=? WHERE page_id=?", "<p>Geschrieben</p>", dayId);
  return dayId;
};
const first = await roll("2026-10-26"),
  second = await roll("2026-10-27");
type Day = { id: string; excerpt: string; properties?: Record<string, unknown> };
const daysFor = async (who = owner) => ((await pageData(who, journalId)) as unknown as { journal?: { days: Day[] } }).journal?.days;
const dayFor = async (dayId: string, who = owner) => (await daysFor(who))!.find((d) => d.id === dayId)!;
const property = async (input: Record<string, unknown>) => (await act({ action: "property.save", ...input })).id;

const people = (await act({ action: "page.create", spaceId: space, title: "Personen", kind: "database" })).id;
const record = async (title: string) => (await act({ action: "row.create", pageId: people, cells: { title } })).id;
const ada = await record("Ada"),
  secret = await record("Geheim");
await run("UPDATE rows SET access='private',created_by=? WHERE id=?", owner.id, secret);
const met = await property({ name: "Getroffen", type: "relation", relationPage: people });
const howMany = await property({ name: "Anzahl", type: "rollup", relationField: met, aggregate: "count" });
const who = await property({ name: "Wen", type: "rollup", relationField: met, rollupField: "title", aggregate: "show_original" });
const weather = await property({ name: "Wetter", type: "text" });
const creator = await property({ name: "Angelegt von", type: "created_by" });
await act({ action: "page.properties", pageId: first, values: { [met]: [ada, secret], [weather]: "Regen" } });

test("the overview's settings: everything on by default, checked, only for who may write", async () => {
  const { options } = await journalSettings(journalId);
  assert.ok(shows(options, "showStreak") && shows(options, "listPhoto") && shows(undefined, "showTrends"));
  assert.equal(options.dayOverview, false);
  await act({ action: "journal.settings", pageId: journalId, options: { showStreak: false, listMood: false } });
  await act({ action: "journal.settings", pageId: journalId, options: { showTrends: false, dayOverview: true } }, editor);
  const next = (await journalSettings(journalId)).options;
  assert.deepEqual([next.showStreak, next.showTrends, next.showCounts, next.listMood, next.listExcerpt, next.dayOverview], [false, false, true, false, true, true]);
  // The day page learns whether it shows the squares.
  assert.equal(((await pageData(owner, first)) as unknown as { journalDay: { options: { dayOverview: boolean } } }).journalDay.options.dayOverview, true);
  await assert.rejects(act({ action: "journal.settings", pageId: journalId, options: { showStreak: "yes" } }));
  await assert.rejects(act({ action: "journal.settings", pageId: journalId, options: { listProperties: "all" } }));
  await assert.rejects(act({ action: "journal.settings", pageId: journalId, options: { listTrackers: ["A B"] } }));
  await assert.rejects(act({ action: "journal.settings", pageId: journalId, options: { showHeatmap: false } }, viewer), /Berechtigung/);
  assert.equal((await journalSettings(journalId)).options.showHeatmap, true);
});

test("the list brings only the chosen properties, each as its reader may read it", async () => {
  assert.equal((await dayFor(first)).properties, undefined, "nothing chosen, nothing sent");
  // An id nobody knows drops out.
  await act({ action: "journal.settings", pageId: journalId, options: { listProperties: [met, who, howMany, creator, id()] } });
  assert.deepEqual((await journalSettings(journalId)).options.listProperties, [met, who, howMany, creator]);
  const mine = (await dayFor(first)).properties!;
  assert.equal(mine[met], "Ada, Geheim");
  assert.match(String(mine[who]), /Geheim/);
  assert.equal(mine[howMany], "2");
  assert.equal(mine[creator], owner.id);
  assert.equal(mine[weather], undefined, "not chosen");
  for (const reader of [editor, viewer]) {
    const theirs = (await dayFor(first, reader)).properties!;
    assert.equal(theirs[met], "Ada");
    assert.equal(theirs[howMany], "1");
    assert.ok(!JSON.stringify(await daysFor(reader)).includes("Geheim"));
    assert.ok(!JSON.stringify(await daysFor(reader)).includes(secret));
  }
  // A rollup alone reads its relation without showing it.
  await act({ action: "journal.settings", pageId: journalId, options: { listProperties: [howMany, weather] } });
  assert.deepEqual((await dayFor(first)).properties, { [howMany]: "2", [weather]: "Regen" });
  assert.equal((await dayFor(second)).properties?.[weather], undefined);
});

test("the properties of a day follow its lock and the PIN of its journal", async () => {
  await run("UPDATE pages SET protected_at=? WHERE id=?", "2026-10-28 10:00:00", first);
  const day = await dayFor(first);
  assert.equal(day.properties, undefined);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", first);
  assert.equal((await dayFor(first)).properties![weather], "Regen");

  await act({ action: "journal.lock", pageId: journalId, pin: "246813" });
  assert.ok(await inPinJournal(await journal()));
  assert.equal((await dayFor(first)).properties![weather], "Regen", "unlocked for whoever set it");
  const locked = await pageData(editor, journalId);
  assert.ok((locked as { locked?: unknown }).locked);
  assert.equal((locked as { journal?: unknown }).journal, undefined);
  assert.ok(!JSON.stringify(locked).includes("Regen"));
});
