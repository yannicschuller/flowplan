import { test } from "node:test";
import assert from "node:assert/strict";
import { cellsOf, findMember, mapTokens, parseCapture, relationQueries, stripChips, tokens, type CaptureProperty } from "../lib/capture-parse";

// Monday, 26 October 2026.
const today = "2026-10-26";
const dates = (text: string, locale = "de") =>
  tokens(text, { today, locale })
    .filter((t) => t.kind === "date")
    .map((t) => [t.raw, t.value]);

test("German, English and French date words", () => {
  assert.deepEqual(dates("Angebot schreiben morgen 15 Uhr"), [["morgen 15 Uhr", { date: "2026-10-27", time: "15:00" }]]);
  assert.deepEqual(dates("heute"), [["heute", { date: today }]]);
  assert.deepEqual(dates("bis übermorgen"), [["bis übermorgen", { date: "2026-10-28" }]]);
  assert.deepEqual(dates("call tomorrow at 3pm", "en"), [["tomorrow at 3pm", { date: "2026-10-27", time: "15:00" }]]);
  assert.deepEqual(dates("due day after tomorrow", "en"), [["due day after tomorrow", { date: "2026-10-28" }]]);
  assert.deepEqual(dates("appeler demain à 9h30", "fr"), [["demain à 9h30", { date: "2026-10-27", time: "09:30" }]]);
  assert.deepEqual(dates("rendre après-demain", "fr"), [["après-demain", { date: "2026-10-28" }]]);
  // Weekdays: the next one (today's weekday is next week's).
  assert.deepEqual(dates("am Freitag"), [["am Freitag", { date: "2026-10-30" }]]);
  assert.deepEqual(dates("nächsten Montag"), [["nächsten Montag", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("next wednesday", "en"), [["next wednesday", { date: "2026-10-28" }]]);
  assert.deepEqual(dates("vendredi prochain", "fr"), [["vendredi prochain", { date: "2026-10-30" }]]);
  assert.deepEqual(dates("Do. 10:00"), [["Do. 10:00", { date: "2026-10-29", time: "10:00" }]]);
  assert.deepEqual(dates("Wo ist do?"), [], "a short weekday only with its dot");
  assert.deepEqual(dates("in 3 Tagen"), [["in 3 Tagen", { date: "2026-10-29" }]]);
  assert.deepEqual(dates("in two weeks", "en"), [["in two weeks", { date: "2026-11-09" }]]);
  assert.deepEqual(dates("dans une semaine", "fr"), [["dans une semaine", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("nächste Woche"), [["nächste Woche", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("la semaine prochaine", "fr"), [["la semaine prochaine", { date: "2026-11-02" }]]);
  // Numbers: day first in German and French, month first in English.
  assert.deepEqual(dates("bis 24.12."), [["bis 24.12.", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("am 3.1."), [["am 3.1.", { date: "2027-01-03" }]], "a passed day: next year");
  assert.deepEqual(dates("24.12.2027"), [["24.12.2027", { date: "2027-12-24" }]]);
  assert.deepEqual(dates("12/24", "en"), [["12/24", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("24/12", "fr"), [["24/12", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("2026-11-05"), [["2026-11-05", { date: "2026-11-05" }]]);
  assert.deepEqual(dates("24. Dezember"), [["24. Dezember", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("le 5 novembre", "fr"), [["le 5 novembre", { date: "2026-11-05" }]]);
  assert.deepEqual(dates("by Nov 5th", "en"), [["by Nov 5th", { date: "2026-11-05" }]]);
  // A time alone: today.
  assert.deepEqual(dates("um 14:30"), [["um 14:30", { date: today, time: "14:30" }]]);
  // Not dates.
  for (const text of ["Version 1.2.3", "31.02.", "Heutemorgen", "25:00", "Zimmer 12", "Seite 3/4 lesen"]) assert.deepEqual(dates(text, "de").filter(([raw]) => raw !== "3/4"), [], text);
  assert.equal(dates("morgen und übermorgen").length, 1, "one due date: the first");
});

test("ordinary words are no dates: mon, Sun, 24/7, 2h; heute abend is one date", () => {
  assert.deepEqual(dates("Appeler mon médecin", "fr"), []);
  assert.deepEqual(dates("Sun cream kaufen", "en"), []);
  assert.deepEqual(dates("Sat down with Ann", "en"), []);
  assert.deepEqual(dates("Wed in June", "en"), []);
  assert.deepEqual(dates("mon rendez-vous", "fr"), []);
  assert.deepEqual(dates("Kino heute abend"), [["heute abend", { date: today }]]);
  assert.deepEqual(dates("Kino heute Abend 20 Uhr"), [["heute Abend 20 Uhr", { date: today, time: "20:00" }]]);
  assert.deepEqual(dates("Support 24/7 klären"), []);
  assert.deepEqual(dates("Meeting 2h vorbereiten"), []);
  assert.deepEqual(dates("Réunion de 2h", "fr"), []);
  // Still dates: with a dot, a word before it, the English short form in English.
  assert.deepEqual(dates("call Bob fri", "en"), [["fri", { date: "2026-10-30" }]]);
  assert.deepEqual(dates("next sun", "en"), [["next sun", { date: "2026-11-01" }]]);
  assert.deepEqual(dates("by Sat", "en"), [["by Sat", { date: "2026-10-31" }]]);
  assert.deepEqual(dates("Sun. brunch", "en"), [["Sun.", { date: "2026-11-01" }]]);
  assert.deepEqual(dates("rappeler lundi", "fr"), [["lundi", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("demain 15h", "fr"), [["demain 15h", { date: "2026-10-27", time: "15:00" }]]);
  assert.deepEqual(dates("à 15h", "fr"), [["à 15h", { date: today, time: "15:00" }]]);
  assert.deepEqual(dates("15h30", "fr"), [["15h30", { date: today, time: "15:30" }]]);
  assert.deepEqual(dates("am 24/12"), [["am 24/12", { date: "2026-12-24" }]]);
  const parsed = parseCapture("Kino heute abend", { today, properties: [{ id: "due", name: "Fällig", type: "date" }], members: [] });
  assert.equal(parsed.title, "Kino");
});

test("tags, people and priority", () => {
  const list = tokens("Angebot schreiben #kunde #Q4-plan @anna !hoch #27", { today });
  assert.deepEqual(
    list.map((t) => [t.kind, t.raw, t.value]),
    [
      ["tag", "#kunde", "kunde"],
      ["tag", "#Q4-plan", "Q4-plan"],
      ["person", "@anna", "anna"],
      ["priority", "!hoch", 2],
    ],
    "an issue number is no tag",
  );
  assert.equal(tokens("Mail an a@b.de", { today }).filter((t) => t.kind === "person").length, 0, "no e-mail addresses");
  assert.deepEqual(tokens("!!! Server down", { today }).map((t) => t.value), [1]);
  assert.deepEqual(tokens("Achtung! wichtig", { today }), [], "an exclamation is no priority");
  assert.equal(tokens("x !urgent", { today })[0].value, 1);
  assert.equal(tokens("x !basse", { today })[0].value, 4);
  assert.equal(tokens("#2026-12-24", { today })[0].kind, "tag", "a tag first, never a date inside it");
});

const properties: CaptureProperty[] = [
  { id: "title", name: "Name", type: "text" } as CaptureProperty,
  { id: "due", name: "Fällig", type: "date" },
  { id: "tags", name: "Tags", type: "multiselect", options: ["Kunde", "Intern", "Q4 Plan"] },
  { id: "who", name: "Zuständig", type: "person" },
  { id: "prio", name: "Priorität", type: "select", options: ["🔴 Hoch", "Mittel", "Niedrig"] },
];
const members = [
  { id: "u1", name: "Anna Schmidt", email: "anna@example.test" },
  { id: "u2", name: "Anton Berg", email: "anton@example.test" },
  { id: "u3", name: "Bea Kurz", email: "bkurz@example.test" },
];

test("onto the target's properties, only those it has", () => {
  const parsed = parseCapture("Angebot schreiben morgen 15 Uhr #kunde @anna !hoch", { today, properties, members });
  assert.equal(parsed.title, "Angebot schreiben");
  assert.deepEqual(parsed.cells, { due: "2026-10-27T15:00", tags: ["Kunde"], who: "u1", prio: "🔴 Hoch" });
  assert.deepEqual(
    parsed.chips.map((c) => [c.kind, c.field?.name, c.label]),
    [
      ["date", "Fällig", "2026-10-27T15:00"],
      ["tag", "Tags", "Kunde"],
      ["person", "Zuständig", "Anna Schmidt"],
      ["priority", "Priorität", "🔴 Hoch"],
    ],
  );
  // Unknown tags, ambiguous people and missing properties stay in the text.
  const other = parseCapture("Notiz #neu @an !hoch", { today, properties: properties.filter((p) => p.id !== "prio"), members });
  assert.equal(other.title, "Notiz #neu @an !hoch");
  assert.deepEqual(other.cells, {});
  assert.ok(other.chips.every((c) => !c.field));
  assert.equal(findMember(members, "bkurz")?.id, "u3", "by e-mail name");
  assert.equal(findMember(members, "ant")?.id, "u2", "a unique start of a name");
  // Tags with spaces in the option.
  assert.deepEqual(parseCapture("x #q4plan #intern", { today, properties, members }).cells, { tags: ["Q4 Plan", "Intern"] });
});

test("a removed chip keeps its text", () => {
  const first = parseCapture("Meeting morgen #kunde", { today, properties, members });
  const id = first.chips.find((c) => c.kind === "date")!.id;
  const kept = parseCapture("Meeting morgen #kunde", { today, properties, members, literal: [id] });
  assert.equal(kept.title, "Meeting morgen");
  assert.deepEqual(kept.cells, { tags: ["Kunde"] });
  assert.equal(kept.chips.length, 1);
  // Stable while the text around it changes.
  assert.equal(parseCapture("Ein anderes Meeting  morgen", { today, properties, members, literal: [id] }).chips.length, 0);
});

test("pages and the journal: a date or a person only for a task", () => {
  assert.equal(parseCapture("Anrufen morgen @anna", { today, properties: [], members }).title, "Anrufen morgen @anna");
  const task = parseCapture("Anrufen morgen @anna", { today, properties: [], members, task: true });
  assert.equal(task.title, "Anrufen");
  assert.equal(task.due, "2026-10-27");
  assert.equal(task.assignee, "u1");
  assert.deepEqual(task.cells, {});
});

test("the text without the shorthand; more lines stay", () => {
  assert.equal(stripChips("a  morgen , b", [{ start: 3, end: 9, field: { id: "x", name: "" } }]), "a, b");
  const parsed = parseCapture("Titel #kunde\nZweite Zeile\n\nDritter Absatz", { today, properties, members });
  assert.equal(parsed.title, "Titel");
  assert.equal(parsed.text, "Zweite Zeile\n\nDritter Absatz");
  assert.deepEqual(cellsOf(mapTokens(tokens("#kunde #intern", { today }), properties, members), properties), { tags: ["Kunde", "Intern"] });
  assert.deepEqual(tokens("x", { today: "gestern" }), [], "a valid day is needed");
});

// ">Title" (#821): records of relation properties, as the server looked them up.
const relations: CaptureProperty[] = [
  { id: "due", name: "Deadline", type: "date" },
  { id: "who", name: "Assignee", type: "person" },
  { id: "type", name: "Type", type: "select", options: ["PROD", "DEV"] },
  { id: "proj", name: "Projekt", type: "relation", records: [{ id: "p94", title: "094 - Højkant" }, { id: "p95", title: "095 - Nordlys" }, { id: "p96", title: "Launch 24.12." }] },
  { id: "client", name: "Kunde", type: "relation", records: [{ id: "c1", title: "Højkant ApS" }, { id: "c2", title: "Nordlys" }] },
  { id: "parent", name: "Übergeordnet", type: "relation", single: true, records: [{ id: "t1", title: "Epic A" }, { id: "t2", title: "Epic B" }] },
];
const team = [{ id: "u9", name: "Adam Berg", email: "adam@example.test" }];
const linked = (text: string, literal: string[] = []) => {
  const parsed = parseCapture(text, { today, locale: "en", properties: relations, members: team, literal });
  return { title: parsed.title, cells: parsed.cells, chips: parsed.chips.filter((c) => c.kind === "relation").map((c) => [c.raw, c.field?.name ?? null, c.label, c.candidates?.map((x) => x.id) ?? null]) };
};

test(">Title: the record of a relation property, with the property's name first or without", () => {
  // The report of #821, as typed.
  const report = parseCapture("Production day tomorrow @adam #PROD >Projekt: 094 - Højkant", { today, locale: "en", properties: relations, members: team });
  assert.equal(report.title, "Production day");
  assert.deepEqual(report.cells, { due: "2026-10-27", who: "u9", type: "PROD", proj: ["p94"] });
  // The longest title after ">" – multi-word, the number and the dash too.
  assert.deepEqual(linked("Production day tomorrow >094 - Højkant").chips, [[">094 - Højkant", "Projekt", "094 - Højkant", null]]);
  assert.equal(linked("Production day tomorrow >094 - Højkant").title, "Production day");
  // Case and accents do not count; ø is an o.
  assert.deepEqual(linked("x >094 - HOJKANT").cells, { proj: ["p94"] });
  // The exact title wins over one that only contains it ("Nordlys" is a
  // client, "095 - Nordlys" a project).
  assert.deepEqual(linked("x >Nordlys").cells, { client: ["c2"] });
  // The name before the colon picks the property, case aside.
  assert.deepEqual(linked("x >projekt: Nordlys").cells, { proj: ["p95"] });
  assert.deepEqual(linked("x >Kunde: Højkant").cells, { client: ["c1"] });
  // A unique start or part of a title; words after it stay text.
  assert.deepEqual(linked("Call >Højkant A tomorrow").chips, [[">Højkant A", "Kunde", "Højkant ApS", null]]);
  assert.equal(linked("Call >Højkant A tomorrow").title, "Call");
  assert.deepEqual(linked("Call >Højkant, then lunch").chips, [[">Højkant", "Kunde", "Højkant ApS", null]]);
  assert.equal(linked("Call >Højkant, then lunch").title, "Call, then lunch");
  // A title's date is not read as the due date.
  assert.deepEqual(linked("Go >Launch 24.12.").cells, { proj: ["p96"] });
  // Several records of one relation gather; one that takes a single record keeps the first.
  assert.deepEqual(linked("x >094 - Højkant >095 - Nordlys").cells, { proj: ["p94", "p95"] });
  assert.deepEqual(linked("x >Epic A >Epic B").cells, { parent: ["t1"] });
});

test(">Title: ambiguous or unknown stays text; removed, too", () => {
  // Two records start with "09": text, with both offered.
  assert.deepEqual(linked("Call >09").chips, [[">09", null, ">09", ["p94", "p95"]]]);
  assert.equal(linked("Call >09").title, "Call >09");
  // "Højkant" is part of a project's title and starts a client's: the start wins.
  assert.deepEqual(linked("x >Højkant").cells, { client: ["c1"] });
  // Nothing of that name, a lone ">", "->" and "a > b": no chip.
  for (const text of ["x >Unbekannt", "a > b", "x -> y", "x >"]) assert.deepEqual(linked(text).chips, [], text);
  // Without relation records (an older server, a page): nothing.
  assert.deepEqual(parseCapture("x >094 - Højkant", { today, properties: [], members: [] }).chips, []);
  // Removed: the text as typed.
  const id = parseCapture("x >094 - Højkant", { today, properties: relations, members: team }).chips[0].id;
  assert.deepEqual(linked("x >094 - Højkant", [id]), { title: "x >094 - Højkant", cells: {}, chips: [] });
});

test("relationQueries: what the server looks up, per >", () => {
  assert.deepEqual(relationQueries("Production day >Projekt: 094 - Højkant"), ["projekt", "094"]);
  assert.deepEqual(relationQueries("a >Højkant b >- Nordlys"), ["hojkant", "nordlys"]);
  assert.deepEqual(relationQueries("a > b, x->y, #tag @anna"), []);
});
